#!/usr/bin/env node
// Platform renewal: shared contract code and the Manager (docs/STORAGE_DIET.md § 7, D28). The same keys are
// renewed from the web at /platform; this is the command-line path.
//
// Every DAO deployed from a WASM hash shares that code entry, and contracts only ever bump code a few days
// (`common::ttl::CODE_TTL_EXTEND_TO`), so shared code is the platform's to renew. This script extends:
//   - every code hash in use or about to be: the Manager's running `wasm_hash()`, the Manager's
//     `current_implementations()` (what `create_dao` and `create_module` deploy) and each name's latest
//     implementation, the hash every known DAO module runs (every entry of the Token's module registry,
//     ClaimMinters included), plus the artifact's hashes and any --hash;
//   - the Manager instance, each hash's `Implementation(hash)` record (every `version()` reads it),
//     each `LatestImplementation(name)` record and each approved vote source's `ApprovedVoteSource(source)`
//     record (docs/designs/governance-adapter.md), with that source's instance and code. Vote sources come
//     from --vote-source and, with DATABASE_URL set, the indexer (manager.vote_sources).
// DAO-owned keys (module instances, artwork, proposals, holdings) are renewed by each DAO's own sweep
// (scripts/renew-dao.mjs).
//
// DAOs are found from the DAO deploy artifacts for this Manager in deploys/, any --token, and, with
// DATABASE_URL set, every DAO the indexer knows (manager.module_versions). A DAO that upgraded runs a
// hash no registry pointer names any more; reading what each DAO runs is how those stay alive.
//
// Each extension is simulated first. One that would carry more than SAFE_RESOURCE_FEE_STROOPS (a fresh
// large code entry to 170 days comes close to the u32 total-fee cap) is done in steps.
//
// Usage: node scripts/renew-code-ttl.mjs <deploys/<label>-<network>-manager.json>
//          [--days 170] [--identity <name>] [--hash <hex>]... [--token <C...>]... [--vote-source <C...>]... [--dry-run]
// --days defaults to 170 and must be above the 4 days contracts bump code to themselves.
// --identity is the `stellar keys` identity that pays: RENEW_IDENTITY, else `<network>-renewer`. Extending
// a TTL needs no admin rights, so the payer is a separate low-value key, not the Manager admin
// (docs/KEY_CUSTODY.md); the admin is refused unless --allow-admin-payer is passed. The stellar CLI signs; no secret is read here. DATABASE_URL reaches psql through
// a service file and password file (pg-env.mjs), not on its command line.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { withPgEnv } from './pg-env.mjs';
import {
  collectLatest,
  DEFAULT_CODE_TTL_DAYS,
  extendWithinFeeCap,
  invokeView,
  namespacedKeyXdr,
  parseCodeTtlDays,
  positionalArg,
  runQuiet,
  scv
} from './lib.mjs';

const MODULE_NAMES = ['Manager', 'Token', 'Metadata', 'Auction', 'Governor', 'Treasury', 'Marketplace', 'ClaimMinter'];

const args = process.argv.slice(2);
const artifactPath = positionalArg(args, ['--dry-run', '--allow-admin-payer']);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const flags = (name) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]] : []));
if (!artifactPath) {
  console.error(
    'Usage: node scripts/renew-code-ttl.mjs <deploys/<label>-<network>-manager.json> [--days 170] [--identity <name>] [--hash <hex>]... [--token <C...>]... [--vote-source <C...>]... [--dry-run]'
  );
  process.exit(1);
}

let days;
try {
  days = parseCodeTtlDays(flag('--days', process.env.EXTEND_CODE_TTL_DAYS || DEFAULT_CODE_TTL_DAYS));
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const dryRun = args.includes('--dry-run');

const artifact = JSON.parse(readFileSync(artifactPath, 'utf8'));
const network = artifact.network;
const source = flag('--identity', process.env.RENEW_IDENTITY?.trim() || `${network}-renewer`);
const manager = artifact.manager;
const payer = runQuiet('stellar', ['keys', 'address', source]);
if (!payer.ok) {
  console.error(
    `No stellar key named ${source}. Renewal is paid by a separate low-value key: create one ` +
      `(stellar keys generate ${source}${network === 'mainnet' ? '' : ' --fund'}), fund it, and run again, or pass --identity.`
  );
  process.exit(1);
}
// The admin key signs nothing it doesn't need to: renewal is permissionless.
if (payer.stdout.trim() === artifact.config?.adminAddress && !args.includes('--allow-admin-payer')) {
  console.error(
    `The payer ${source} is the Manager admin. Renewal needs no admin rights: pay with a separate low-value key ` +
      '(docs/KEY_CUSTODY.md), or pass --allow-admin-payer.'
  );
  process.exit(1);
}
const indexer = (sql) => withPgEnv(process.env.DATABASE_URL, (env) => runQuiet('psql', ['-At', '-c', sql], { env }));
const view = (id, method, callArgs = []) => invokeView(id, method, callArgs, { network, source });
const tryView = (id, method, callArgs = []) => {
  try {
    return view(id, method, callArgs);
  } catch {
    return null;
  }
};

// --- Collect hashes.
const hashes = new Map(); // hash -> label
const add = (hash, label) => {
  if (typeof hash === 'string' && /^[0-9a-f]{64}$/i.test(hash) && !hashes.has(hash)) hashes.set(hash, label);
};
// The Manager must answer: if its code or instance has archived, a silent run would renew only
// what the artifact names and report success (STORAGE_DIET contract review L5).
const managerHash = tryView(manager, 'wasm_hash');
if (typeof managerHash !== 'string') {
  console.error(
    `Cannot read manager.wasm_hash() on ${manager}: its code or instance may have archived. ` +
      'Restore it (stellar contract restore --id <manager>, then --wasm-hash <hash>) before renewing.'
  );
  process.exit(1);
}
add(managerHash, 'Manager (running)');
const current = tryView(manager, 'current_implementations');
if (current && typeof current === 'object') {
  for (const [module, hash] of Object.entries(current)) add(hash, `${module} (current)`);
}
// The NQG adapter code new NQG tribes get (Manager 0.6.0+; an older Manager has no such view).
const nqgVotes = tryView(manager, 'current_nqg_votes');
if (typeof nqgVotes === 'string') add(nqgVotes, 'NqgVotes (current)');
const latest = collectLatest((method, name) => tryView(manager, method, ['--name', name]), MODULE_NAMES);
for (const { hash, label } of latest.hashes) add(hash, label);

// DAOs: artifacts for this Manager, --token, and the indexer.
const tokens = new Set(flags('--token'));
const deploysDir = dirname(artifactPath);
for (const file of readdirSync(deploysDir)) {
  if (!/-dao-\d+\.json$/.test(file)) continue;
  try {
    const dao = JSON.parse(readFileSync(join(deploysDir, file), 'utf8'));
    if (dao.manager === manager && dao.addresses?.token) tokens.add(dao.addresses.token);
  } catch {
    // not a DAO artifact
  }
}
if (!process.env.DATABASE_URL) {
  console.warn(
    'Indexer not consulted (DATABASE_URL unset): only DAOs with a deploy artifact or passed with --token are checked. ' +
      'A DAO created from the web app that skipped an upgrade may run a hash this run does not see.'
  );
}
if (process.env.DATABASE_URL) {
  const r = indexer(`SELECT DISTINCT current_hash FROM manager.module_versions WHERE deployment_id = 'manager:${manager}'`);
  if (r.ok) {
    for (const hash of r.stdout.split('\n')) add(hash.trim(), 'in use (indexer)');
  } else {
    console.warn(`Indexer lookup skipped: ${(r.stderr || r.stdout).trim().split('\n')[0]}`);
  }
}
for (const token of tokens) {
  const modules = { token };
  for (const getter of ['metadata', 'treasury']) {
    const address = tryView(token, getter);
    if (typeof address === 'string' && address.startsWith('C')) modules[getter] = address;
  }
  // The registry lists every module, built-in or added later (create_module, external modules).
  const registry = tryView(token, 'modules');
  for (const [i, entry] of (Array.isArray(registry) ? registry : []).entries()) {
    if (typeof entry?.address === 'string') modules[`${entry.kind ?? 'module'}#${i}`] = entry.address;
  }
  if (modules.treasury) {
    const governor = tryView(modules.treasury, 'governor');
    if (typeof governor === 'string') modules.governor = governor;
  }
  for (const [module, address] of Object.entries(modules)) {
    add(tryView(address, 'wasm_hash'), `${module} of ${token.slice(0, 6)}… (running)`);
  }
}
// Approved vote sources: --vote-source and the indexer. The chain can't list them.
const voteSources = new Set(flags('--vote-source'));
if (process.env.DATABASE_URL) {
  const r = indexer(`SELECT source FROM manager.vote_sources WHERE deployment_id = 'manager:${manager}'`);
  if (r.ok) {
    for (const source of r.stdout.split('\n')) if (source.trim().startsWith('C')) voteSources.add(source.trim());
  } else {
    console.warn(`Vote source lookup skipped: ${(r.stderr || r.stdout).trim().split('\n')[0]}`);
  }
}
for (const source of voteSources) add(tryView(source, 'wasm_hash'), `vote source ${source.slice(0, 6)}…`);
for (const [label, hash] of Object.entries(artifact.implementations || {})) add(hash, `${label} (artifact)`);
for (const hash of flags('--hash')) add(hash, 'extra');

// --- Extend.
let failures = 0;
function extend(label, selector) {
  try {
    const steps = extendWithinFeeCap(selector, days, {
      network,
      source,
      dryRun
    });
    const detail = steps.map((s) => `${s.days} d for ${(Number(s.fee) / 1e7).toFixed(2)} XLM`).join(', then ');
    console.log(`${dryRun ? 'Would extend' : 'Extended'} ${label}: ${detail}`);
  } catch (e) {
    failures += 1;
    console.error(`FAILED ${label}: ${e.message.split('\n').slice(-2).join(' ')}`);
  }
}

for (const [hash, label] of hashes) {
  extend(`${label} code ${hash.slice(0, 12)}…`, ['--wasm-hash', hash]);
  const record = tryView(manager, 'get_implementation', ['--wasm_hash', hash]);
  if (record && typeof record === 'object') {
    const key = namespacedKeyXdr('Implementation', scv.bytes(Buffer.from(hash, 'hex')));
    extend(`${label} registry record`, ['--id', manager, '--key-xdr', key]);
  }
}
for (const name of latest.pointerNames) {
  extend(`latest ${name} pointer`, [
    '--id',
    manager,
    '--key-xdr',
    namespacedKeyXdr('LatestImplementation', scv.string(name))
  ]);
}
for (const source of voteSources) {
  if (tryView(manager, 'is_vote_source_approved', ['--source', source]) !== true) continue;
  extend(`approved vote source ${source.slice(0, 6)}…`, [
    '--id',
    manager,
    '--key-xdr',
    namespacedKeyXdr('ApprovedVoteSource', scv.address(source))
  ]);
  extend(`vote source ${source.slice(0, 6)}… instance`, ['--id', source]);
}
extend('Manager instance', ['--id', manager]);

if (failures > 0) {
  console.error(`${failures} entr${failures === 1 ? 'y' : 'ies'} not renewed.`);
  process.exit(1);
}
console.log(
  dryRun
    ? `Dry run: nothing was sent (${hashes.size} code hashes, ${tokens.size} DAOs).`
    : `Platform entries renewed to ~${days} days on ${network} (${hashes.size} code hashes, ${tokens.size} DAOs). Repeat before the lifetime runs out.`
);

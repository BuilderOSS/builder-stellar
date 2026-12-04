#!/usr/bin/env node
/**
 * Register the NQG vote adapter code (`contracts/nqg-votes`, built as nqg_votes.wasm) on a Manager and make
 * it the code `create_dao` deploys for a tribe that chooses NQG (docs/designs/governance-adapter.md §9).
 *
 * Usage:
 *   WASM_DIR=target/wasm-build/<commit>/wasm DEPLOY_IDENTITY=testnet-admin \
 *     node scripts/register-nqg-votes.mjs <network-config.json>
 *
 * Steps, each safe to rerun: upload the WASM and extend its code TTL, `register_implementation("NqgVotes",
 * <release version>, hash)` unless it is already registered, then `set_current_nqg_votes(hash)`, and read
 * `current_nqg_votes` back. The Manager must already run code with `set_current_nqg_votes` (0.6.0 or later).
 *
 * Like scripts/upgrade-contract.mjs, it refuses anything but the published build of a pushed release tag
 * before any network call (docs/REPRODUCIBLE_BUILDS.md). There is no per-tribe step: each NQG tribe gets
 * its own adapter from the Manager at creation.
 *
 * Env: DEPLOY_IDENTITY (the Manager admin key; default <network>-admin), WASM_DIR (default
 *      target/wasm32v1-none/release), EXTEND_CODE_TTL_DAYS.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { DEFAULT_CODE_TTL_DAYS, extendWithinFeeCap, invokeView, parseCodeTtlDays, runQuiet } from './lib.mjs';
import { assertUploadProvenance } from './wasm-build.mjs';

/** The crate's WASM file name and release manifest key, and its registry name. */
export const NQG_VOTES_CRATE = 'nqg_votes';
export const NQG_VOTES_NAME = 'NqgVotes';

const [networkConfigPath] = process.argv.slice(2);
if (!networkConfigPath) throw new Error('Usage: node scripts/register-nqg-votes.mjs <network-config.json>');
const networkConfig = JSON.parse(readFileSync(networkConfigPath, 'utf8'));
const managerArtifactPath = `deploys/${networkConfig.label}-${networkConfig.network}-manager.json`;
if (!existsSync(managerArtifactPath)) throw new Error(`Manager artifact not found: ${managerArtifactPath}`);
const manager = JSON.parse(readFileSync(managerArtifactPath, 'utf8')).manager;
const identity = process.env.DEPLOY_IDENTITY?.trim() || `${networkConfig.network}-admin`;
const network = networkConfig.network;
const wasmDir = process.env.WASM_DIR?.trim() || 'target/wasm32v1-none/release';
const wasmPath = `${wasmDir}/${NQG_VOTES_CRATE}.wasm`;
const codeTtlDays = parseCodeTtlDays(process.env.EXTEND_CODE_TTL_DAYS || DEFAULT_CODE_TTL_DAYS);

if (!existsSync(wasmPath)) {
  throw new Error(`Missing ${wasmPath}. Build the release with node scripts/build-wasm.mjs and set WASM_DIR to its wasm/ folder.`);
}
const version = JSON.parse(readFileSync('releases/contracts.json', 'utf8'))[NQG_VOTES_CRATE];
if (!version) throw new Error(`releases/contracts.json has no ${NQG_VOTES_CRATE} version`);
// Provenance before any network call: a pushed release tag, committed inputs, and exactly the published hash.
const provenance = assertUploadProvenance({ crate: NQG_VOTES_CRATE, wasmPath });

const view = (method, args = []) => invokeView(manager, method, args, { network, source: identity });
function invoke(method, params) {
  const result = runQuiet('stellar', [
    'contract', 'invoke', '--id', manager, '--source-account', identity, '--network', network, '--',
    method, ...Object.entries(params).flatMap(([name, value]) => [`--${name}`, value])
  ]);
  if (!result.ok) throw new Error(`${method} failed: ${result.stderr || result.stdout}`);
}

// The Manager must have the NQG entry points (0.6.0+): check before uploading anything.
const probe = runQuiet('stellar', [
  'contract', 'invoke', '--id', manager, '--source-account', identity, '--network', network, '--send', 'no', '--',
  'current_nqg_votes'
]);
if (!probe.ok) {
  throw new Error(`The Manager ${manager} has no current_nqg_votes: upgrade it to 0.6.0 or later first.\n${probe.stderr || probe.stdout}`);
}

const hash = createHash('sha256').update(readFileSync(wasmPath)).digest('hex');
if (hash !== provenance.sha256) {
  throw new Error(`${wasmPath} changed after its provenance check (${provenance.sha256} -> ${hash}); rerun.`);
}
const upload = runQuiet('stellar', ['contract', 'upload', '--wasm', wasmPath, '--source-account', identity, '--network', network]);
if (!upload.ok && !upload.stderr.includes('already exists') && !upload.stdout.includes(hash)) {
  throw new Error(`Failed to upload ${wasmPath}: ${upload.stderr || upload.stdout}`);
}
const steps = extendWithinFeeCap(['--wasm-hash', hash], codeTtlDays, { network, source: identity });
console.log(
  `Uploaded ${NQG_VOTES_NAME} ${version} (${hash.slice(0, 12)}...), code extended: ` +
    steps.map((s) => `${s.days} d for ${(Number(s.fee) / 1e7).toFixed(2)} XLM`).join(', then ')
);

const record = view('get_implementation', ['--wasm_hash', hash]);
if (record && typeof record === 'object') {
  if (record.name !== NQG_VOTES_NAME) throw new Error(`${hash} is already registered as ${record.name}, not ${NQG_VOTES_NAME}`);
  console.log(`${NQG_VOTES_NAME} ${hash.slice(0, 12)}... already registered (${record.version}).`);
} else {
  invoke('register_implementation', { name: NQG_VOTES_NAME, version, wasm_hash: hash });
  console.log(`Registered ${NQG_VOTES_NAME} ${version}.`);
}

if (view('current_nqg_votes') === hash) {
  console.log(`${NQG_VOTES_NAME} ${hash.slice(0, 12)}... is already current.`);
} else {
  invoke('set_current_nqg_votes', { wasm_hash: hash });
  const current = view('current_nqg_votes');
  if (current !== hash) throw new Error(`current_nqg_votes reads ${current}, expected ${hash}`);
  console.log(`New NQG tribes now get ${NQG_VOTES_NAME} ${version} (${hash}).`);
}
console.log(`Release tag ${provenance.tag} (${provenance.commit.slice(0, 12)}).`);

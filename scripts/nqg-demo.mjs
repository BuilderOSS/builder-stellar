#!/usr/bin/env node
/**
 * TESTNET demonstration of Neural Quorum Governance in a Tribe Builder tribe (docs/designs/nqg-compatibility.md):
 * SCF's own NQG governance contract, seeded with SCF's example neuron outputs, feeds an `nqg-votes` adapter, and a
 * tribe with a locked membership token votes with the scores through the real Governor.
 *
 * Usage:
 *   node scripts/nqg-demo.mjs <phase|all> [--state .e2e/nqg-demo-state.json] [--keep-going] [--redo]
 *   phases: preflight(0) build-nqg(1) deploy-manager(2) deploy-nqg(3) enable-nqg(4) create-dao(5) sync(6)
 *           launch(7) governance(8) report(9)
 *
 *   preflight       sends nothing: CLI, keys, balances, built WASMs, the generated DAO config.
 *   build-nqg       fetches stellar/stellar-community-fund-contracts at c9db8e8 into target/scf-nqg and builds its
 *                   `governance` contract with this repository's pinned toolchain.
 *   deploy-manager  a throwaway Manager built from this checkout (deploy-manager.mjs --allow-unpublished), so the
 *                   dev and production Managers are never touched.
 *   deploy-nqg      deploys SCF's governance contract at round 1, adds SCF's example layers (Neuron1 + Neuron2
 *                   summed, Neuron3 as a product), uploads examples/data/neurons_output.json with its users mapped
 *                   to the demo accounts, and runs calculate_voting_powers.
 *   enable-nqg      uploads the `nqg-votes` WASM, registers it as `NqgVotes` and makes it current
 *                   (set_current_nqg_votes): what a platform does once to offer NQG.
 *   create-dao      create_dao with `governance.nqg` (VoteSource::Nqg): the Manager deploys the tribe's adapter,
 *                   wired to its locked, members-only Token and its Treasury, with no per-tribe approval; then
 *                   admin_checklist (one token each to four members; the fifth scored account is never a member).
 *   sync            the keeper (scripts/nqg-keeper.mjs) copies round 1 into epoch 1: scores clamped, scaled to 9
 *                   decimals and gated by membership. Epoch 1 counts after the activation delay (about 24 hours).
 *   launch          launch_dao, which needs the adapter's nonzero total.
 *   governance      NQG publishes round 2, which gives DAO_OWNER enough to defeat a proposal, and the keeper stages
 *                   it as epoch 2. Shortly before epoch 2 can count (about 24 hours later), MEMBER_A proposes that
 *                   the Treasury change the adapter's activation delay; the keeper activates epoch 2 before the
 *                   vote opens. The proposal is still counted on epoch 1 (its snapshot): MEMBER_A for, DAO_OWNER
 *                   against, it succeeds, is queued, and the Treasury executes it on the adapter.
 *   report          assertions, transactions and contract links; writes .e2e/nqg-demo-report.json.
 *
 * Identities (local `stellar keys` names; env overrides). Only public addresses are read or printed.
 *   NQG_MANAGER_ADMIN (testnet-admin)       deploys the demo Manager; registers the NqgVotes implementation
 *   NQG_ADMIN         (testnet-admin)       NQG's admin: deploys SCF's contract, uploads neuron results
 *   NQG_KEEPER        (testnet-admin)       runs the keeper and queues and executes the proposal (anyone could)
 *   NQG_DAO_OWNER     (testnet-dev)         deployer and launch admin; member (SCF example user1); votes against
 *   NQG_MEMBER_A      (alice)               member (user2); proposes and votes for
 *   NQG_MEMBER_B      (e2e-show-member-a)   member (user3); address only
 *   NQG_MEMBER_C      (e2e-show-member-b)   member (user4); address only
 *   NQG_OUTSIDER      (e2e-show-operator)   scored by NQG (user5, the highest score) but never a member
 * Never run this next to another script that signs with the same identities (TxBadSeq).
 *
 * The run before VoteSource::Nqg existed deployed and approved the adapter itself; docs/qa/NQG_DEMO.md records both.
 * About two days: the activation delay must be at least the Governor's cycle plus a day (87,300s here), and the
 * run waits it out twice (epoch 1 before launch, epoch 2 before the vote). Costs testnet XLM in fees only.
 * Safety: refuses any network other than `testnet` (see e2e-testnet.mjs). Never run it in CI.
 * On this Mac, native builds need SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.sdk.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { run } from './lib.mjs';
import {
  ADDRESS_RE, EXPLORER_TX, MIN_BALANCE_STROOPS, NETWORK, TESTNET_PASSPHRASE, TESTNET_RPC,
  artifactTxs, big, cli, descriptionHash, encodeActions, nativeBalance, nativeSac, normalizeState, nowS, paramArgs, readJson,
  redact, replacer, runPhases, runScript, sleep, txHashFrom, val, view, waitFor, write
} from './e2e-testnet.mjs';
import { cliCaller, sync as keeperSync } from './nqg-keeper.mjs';

export const NQG_PHASES = [
  'preflight', 'build-nqg', 'deploy-manager', 'deploy-nqg', 'enable-nqg', 'create-dao', 'sync', 'launch', 'governance', 'report'
];

/** SCF's contracts at the commit nqg-compatibility.md cites. */
export const SCF_REPO = 'https://github.com/stellar/stellar-community-fund-contracts.git';
export const SCF_COMMIT = 'c9db8e83dcef11fba1401f85965637482268e4c6';
export const SCF_DIR = 'target/scf-nqg';
export const SCF_WASM = `${SCF_DIR}/contracts/target/wasm32v1-none/release/governance.wasm`;
export const ADAPTER_WASM = 'target/wasm32v1-none/release/nqg_votes.wasm';

/** 10^18: a weight of 1.0 in NQG's fixed point. */
export const NQG_ONE = 10n ** 18n;
/** Adapter decimals and the scale from NQG's 18. */
export const DECIMALS = 9;
export const SCALE = 10n ** BigInt(18 - DECIMALS);
/** The demo tribe's Governor timings: the 300s minimums, so a proposal runs in about 15 minutes. */
export const DEMO_GOVERNANCE = { votingDelay: 300, votingPeriod: 300, queueDelay: 300 };
/** common::MIN_NQG_ACTIVATION_DELAY: one day for members to check a copied round. */
export const MIN_NQG_ACTIVATION_DELAY_S = 86_400;
/**
 * The shortest wait the Manager accepts at create_dao (InvalidNqgConfig): voting delay + voting period + queue
 * delay + one day, so members could pass a proposal that drops a bad round before it counts. 87,300s.
 */
export const ACTIVATION_DELAY_S =
  DEMO_GOVERNANCE.votingDelay + DEMO_GOVERNANCE.votingPeriod + DEMO_GOVERNANCE.queueDelay + MIN_NQG_ACTIVATION_DELAY_S;
/** What the proposal sets the activation delay to: two days, within the adapter's 1..=30 day bounds. */
export const PROPOSED_DELAY_S = 172_800;
/**
 * How long before epoch 2 can count MEMBER_A proposes. Shorter than the voting delay, so the proposal's
 * snapshot is on epoch 1 and epoch 2 counts before the vote opens.
 */
export const PROPOSE_LEAD_S = 120;
/** Waits that span an activation delay: the delay plus an hour of slack. */
const ACTIVATION_WAIT_S = ACTIVATION_DELAY_S + 3600;

/** SCF's example layers (examples/scripts/governance_deploy.sh): [[neuron, weight]], aggregator. */
export const LAYERS = [
  { neurons: [['Neuron1', NQG_ONE], ['Neuron2', NQG_ONE]], aggregator: 'Sum' },
  { neurons: [['Neuron3', NQG_ONE]], aggregator: 'Product' }
];
/**
 * (layer_id, neuron_id) of each example neuron (examples/scripts/governance_upload_neurons_results.sh). Both are
 * Soroban Strings, which the stellar CLI takes as quoted JSON (`'"0"'`); SCF's script passes `{"string":"0"}`,
 * which a current CLI stores as that literal text.
 */
export const NEURON_SLOTS = { Neuron1: ['0', '0'], Neuron2: ['0', '1'], Neuron3: ['1', '0'] };
/** SCF's example users and the demo roles they become. */
export const USER_ROLES = { user1: 'DAO_OWNER', user2: 'MEMBER_A', user3: 'MEMBER_B', user4: 'MEMBER_C', user5: 'OUTSIDER' };
export const MEMBER_ROLES = ['DAO_OWNER', 'MEMBER_A', 'MEMBER_B', 'MEMBER_C'];
/** Round 2: user1's Neuron2 output rises from 80 to 200, enough to defeat the proposal if round 2 counted. */
export const ROUND_2_OVERRIDES = { Neuron2: { user1: (200n * NQG_ONE).toString() } };

export function roleNames(env = process.env) {
  return {
    MANAGER_ADMIN: env.NQG_MANAGER_ADMIN || 'testnet-admin',
    NQG_ADMIN: env.NQG_ADMIN || 'testnet-admin',
    KEEPER: env.NQG_KEEPER || 'testnet-admin',
    DAO_OWNER: env.NQG_DAO_OWNER || 'testnet-dev',
    MEMBER_A: env.NQG_MEMBER_A || 'alice',
    MEMBER_B: env.NQG_MEMBER_B || 'e2e-show-member-a',
    MEMBER_C: env.NQG_MEMBER_C || 'e2e-show-member-b',
    OUTSIDER: env.NQG_OUTSIDER || 'e2e-show-operator'
  };
}
/** Roles that sign transactions and so need a funded account. */
export const SIGNING_ROLES = ['MANAGER_ADMIN', 'NQG_ADMIN', 'KEEPER', 'DAO_OWNER', 'MEMBER_A'];

/**
 * SCF's example neuron outputs with each example user replaced by its demo address, and `overrides`
 * ({ neuron: { user: value } }) applied. Values stay decimal strings of 18-decimal fixed point.
 */
export function neuronResults(output, addressOf, overrides = {}) {
  const out = {};
  for (const [neuron, byUser] of Object.entries(output)) {
    out[neuron] = {};
    for (const [user, value] of Object.entries({ ...byUser, ...(overrides[neuron] ?? {}) })) {
      const role = USER_ROLES[user];
      if (!role) throw new Error(`example user ${user} has no demo role`);
      out[neuron][addressOf(role)] = String(value);
    }
  }
  return out;
}

/** The adapter's expected power from an NQG score: clamped at 0, floor-scaled to `DECIMALS`, members only. */
export function expectedPower(score, isMember) {
  const s = BigInt(score);
  return isMember && s > 0n ? s / SCALE : 0n;
}

export function demoDaoConfig(template, { nonce, owner, founders, nqgSource, runId }) {
  const config = {
    ...template,
    deployer: owner,
    launchAdmin: owner,
    nonce,
    slug: `nqg-demo-${nonce}`,
    token: { name: `NQG Demo ${nonce}`, symbol: 'NQG' },
    metadata: {
      ...template.metadata,
      profile: { ...template.metadata.profile, description: `NQG demonstration tribe (run ${runId}). Votes are Neural Quorum Governance scores. Safe to ignore.` }
    },
    governance: {
      ...DEMO_GOVERNANCE,
      quorumBps: 1000,
      // In adapter units: a score of 1.0.
      proposalThreshold: 10 ** DECIMALS,
      // The Manager deploys the adapter (VoteSource::Nqg).
      nqg: { source: nqgSource, decimals: DECIMALS, activationDelay: ACTIVATION_DELAY_S }
    },
    founders: founders.map((address) => ({ address, amount: 1 })),
    tokenSettings: { transfersLocked: true, membersOnlyDelegation: true, daoRecovery: false },
    launch: { launchAuction: false, launchMarketplace: false }
  };
  for (const key of ['$comment', 'auction', 'marketplace', 'claims', 'transferAgents']) delete config[key];
  return config;
}

export const proposalDescription = (runId) => `NQG demo ${runId}: set the adapter's activation delay to ${PROPOSED_DELAY_S}s`;

// ---------------------------------------------------------------------------------------------
// Chain helpers
// ---------------------------------------------------------------------------------------------

/** stellar contract deploy; returns { id, txHash }. */
function deploy(ctx, wasm, role, ctor) {
  const result = cli(['contract', 'deploy', '--wasm', wasm, '--source-account', ctx.name(role), '--network', NETWORK, '--', ...paramArgs(ctor)], { timeout: 300_000 });
  const text = `${result.stderr}\n${result.stdout}`;
  if (!result.ok) throw new Error(`deploy ${wasm} failed: ${redact(text).slice(0, 800)}`);
  const id = result.stdout.trim().split('\n').pop().trim();
  if (!/^C[A-Z2-7]{55}$/.test(id)) throw new Error(`deploy ${wasm} printed no contract id: ${redact(text).slice(0, 400)}`);
  return { id, txHash: txHashFrom(text) };
}

const sha256File = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

function resolveRoles(ctx) {
  ctx.state.identities = ctx.state.identities ?? {};
  for (const [role, name] of Object.entries(roleNames())) {
    const result = cli(['keys', 'address', name], { timeout: 30_000 });
    const address = result.stdout.trim();
    const ok = result.ok && ADDRESS_RE.test(address);
    ctx.check(`identity ${role}=${name} resolves to a public address`, ok, ok ? address : redact(result.stderr).slice(0, 200));
    if (ok) ctx.state.identities[role] = { name, address };
  }
  ctx.save();
}

/** NQG's current voting powers as { address: BigInt }. */
function nqgPowers(ctx) {
  const map = view(ctx, ctx.state.nqg, 'get_voting_powers', {}, 'NQG_ADMIN');
  return Object.fromEntries(Object.entries(map ?? {}).map(([a, v]) => [a, BigInt(String(v))]));
}

/** Upload one round's neuron results and calculate its voting powers (NQG admin). */
function publishRound(ctx, round, overrides) {
  const s = ctx.state;
  const output = readJson(join(ctx.root, SCF_DIR, 'examples/data/neurons_output.json'));
  const results = neuronResults(output, (role) => ctx.id(role), overrides);
  if (Number(view(ctx, s.nqg, 'get_current_round', {}, 'NQG_ADMIN')) !== round) {
    write(ctx, s.nqg, 'set_current_round', { round: String(round) }, 'NQG_ADMIN', `nqg.round${round}.set_round`);
  }
  for (const [neuron, [layer, slot]] of Object.entries(NEURON_SLOTS)) {
    write(ctx, s.nqg, 'set_neuron_result', { layer_id: JSON.stringify(layer), neuron_id: JSON.stringify(slot), result: results[neuron] },
      'NQG_ADMIN', `nqg.round${round}.${neuron}`);
  }
  write(ctx, s.nqg, 'calculate_voting_powers', {}, 'NQG_ADMIN', `nqg.round${round}.calculate`);
  const powers = nqgPowers(ctx);
  s.rounds = s.rounds ?? {};
  s.rounds[round] = Object.fromEntries(Object.entries(USER_ROLES).map(([, role]) => [role, String(powers[ctx.id(role)] ?? 0n)]));
  ctx.save();
  return powers;
}

/**
 * `write`, for a step whose effect can be read back: if the send fails (often a lost reply on testnet RPC), wait
 * and check `landed()` a few times before failing, so a transaction that went through is not repeated.
 */
async function writeOrConfirm(ctx, id, method, params, role, txName, landed) {
  try {
    return write(ctx, id, method, params, role, txName);
  } catch (error) {
    for (let i = 0; i < 4; i++) {
      await sleep(10_000);
      if (landed()) {
        console.log(`  ${method}: the reply was lost, but it landed`);
        return { value: undefined, txHash: null };
      }
    }
    throw error;
  }
}

function keeper(ctx) {
  return cliCaller({ source: ctx.name('KEEPER'), network: NETWORK });
}

// ---------------------------------------------------------------------------------------------
// Phases
// ---------------------------------------------------------------------------------------------

async function preflight(ctx) {
  const s = ctx.state;
  const version = cli(['--version'], { timeout: 30_000 });
  if (!ctx.check('stellar CLI present', version.ok, version.stdout.split('\n')[0])) return;
  const nets = cli(['network', 'ls', '--long'], { timeout: 30_000 });
  ctx.check('`testnet` network alias uses the testnet passphrase', nets.ok && (nets.stdout + nets.stderr).includes(TESTNET_PASSPHRASE));
  resolveRoles(ctx);
  if (Object.keys(s.identities).length < Object.keys(roleNames()).length) return;
  const people = ['DAO_OWNER', 'MEMBER_A', 'MEMBER_B', 'MEMBER_C', 'OUTSIDER'].map((r) => ctx.id(r));
  ctx.check('the five scored accounts are different', new Set(people).size === 5);
  ctx.check('the NQG and Manager admins are not tribe members', !MEMBER_ROLES.some((r) => [ctx.id('MANAGER_ADMIN'), ctx.id('NQG_ADMIN')].includes(ctx.id(r))));
  nativeSac(ctx);
  for (const role of SIGNING_ROLES) {
    try {
      const balance = nativeBalance(ctx, ctx.id(role));
      ctx.check(`${role} balance > 100 XLM`, balance > MIN_BALANCE_STROOPS, `${Number(balance) / 1e7} XLM`);
    } catch (e) {
      ctx.check(`${role} balance readable (fund the key with friendbot)`, false, e.message);
    }
  }
  const wasms = ['manager', 'token', 'metadata', 'auction', 'governor', 'treasury', 'marketplace', 'minter', 'nqg_votes'];
  const missing = wasms.filter((n) => !existsSync(join(ctx.root, `target/wasm32v1-none/release/${n}.wasm`)));
  ctx.check('contract WASMs built (incl. nqg_votes)', missing.length === 0, missing.length ? `missing: ${missing.join(', ')} (run: stellar contract build)` : '');

  // A placeholder NQG source validates the config's shape; create-dao writes the real one in.
  const template = readJson(join(ctx.root, 'configs/testnet-builder-claims-dao.json'));
  const founders = MEMBER_ROLES.map((r) => ctx.id(r));
  const probe = demoDaoConfig(template, { nonce: s.nonce, owner: ctx.id('DAO_OWNER'), founders, nqgSource: 'C'.padEnd(56, 'A'), runId: s.runId });
  mkdirSync(join(ctx.root, '.e2e'), { recursive: true });
  const probePath = join('.e2e', `nqg-dao-${s.nonce}.json`);
  writeFileSync(join(ctx.root, probePath), `${JSON.stringify(probe, null, 2)}\n`);
  try {
    run('node', [join(ctx.scriptsDir, 'deploy-dao.mjs'), '--validate-only', probePath], { cwd: ctx.root, stdio: 'pipe' });
    ctx.check('deploy-dao.mjs --validate-only on the demo DAO config', true, probePath);
  } catch (e) {
    ctx.check('deploy-dao.mjs --validate-only on the demo DAO config', false, redact(e.stderr || e.message).slice(0, 400));
  }
}

async function buildNqg(ctx) {
  const dir = join(ctx.root, SCF_DIR);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, '.git'))) run('git', ['init', '-q'], { cwd: dir });
  const fetch = (args) => run('git', args, { cwd: dir, stdio: 'pipe' });
  try { fetch(['remote', 'add', 'origin', SCF_REPO]); } catch { /* already there */ }
  fetch(['fetch', '-q', '--depth', '1', 'origin', SCF_COMMIT]);
  fetch(['checkout', '-q', 'FETCH_HEAD']);
  const at = fetch(['rev-parse', 'HEAD']).trim();
  ctx.check(`SCF contracts checked out at ${SCF_COMMIT.slice(0, 7)}`, at === SCF_COMMIT, at);
  run('stellar', ['contract', 'build', '--locked', '--package', 'governance'], { cwd: join(dir, 'contracts') });
  const wasm = join(ctx.root, SCF_WASM);
  ctx.check('SCF governance.wasm built', existsSync(wasm), SCF_WASM);
  ctx.state.scfWasmSha256 = sha256File(wasm);
  ctx.save();
  const iface = cli(['contract', 'info', 'interface', '--wasm', wasm], { timeout: 60_000 });
  for (const fn of ['get_current_round', 'get_voting_powers', 'set_neuron_result', 'calculate_voting_powers', 'add_layer']) {
    ctx.check(`SCF governance exports ${fn}`, iface.ok && iface.stdout.includes(`fn ${fn}(`));
  }
}

async function deployManager(ctx) {
  const s = ctx.state;
  const template = readJson(join(ctx.root, 'configs/testnet-manager.json'));
  s.networkConfigPath = join('.e2e', `nqg-network-${s.nonce}.json`);
  writeFileSync(join(ctx.root, s.networkConfigPath), `${JSON.stringify({
    ...template, network: NETWORK, label: s.label, adminAddress: ctx.id('MANAGER_ADMIN'), rpcUrl: TESTNET_RPC, networkPassphrase: TESTNET_PASSPHRASE
  }, null, 2)}\n`);
  ctx.save();
  runScript(ctx, 'deploy-manager.mjs', [s.networkConfigPath, '--allow-unpublished'], 'MANAGER_ADMIN');
  const artifact = readJson(join(ctx.root, 'deploys', `${s.label}-${NETWORK}-manager.json`));
  s.manager = artifact.manager;
  for (const [k, h] of Object.entries(artifactTxs(artifact))) ctx.tx(`manager.${k}`, h);
  ctx.save();
  ctx.check('demo Manager deployed', ADDRESS_RE.test(s.manager ?? ''), s.manager);
  ctx.check('manager.get_admin == MANAGER_ADMIN', view(ctx, s.manager, 'get_admin') === ctx.id('MANAGER_ADMIN'));
}

async function deployNqg(ctx) {
  const s = ctx.state;
  if (!s.nqg) {
    const r = deploy(ctx, join(ctx.root, SCF_WASM), 'NQG_ADMIN', { admin: ctx.id('NQG_ADMIN'), current_round: '1' });
    s.nqg = r.id;
    ctx.tx('nqg.deploy', r.txHash);
    ctx.save();
  }
  ctx.check('SCF NQG governance contract deployed', ADDRESS_RE.test(s.nqg), s.nqg);
  if (!s.nqgLayers) {
    for (const [i, layer] of LAYERS.entries()) {
      write(ctx, s.nqg, 'add_layer', {
        raw_neurons: layer.neurons.map(([name, weight]) => [name, weight.toString()]),
        layer_aggregator: layer.aggregator
      }, 'NQG_ADMIN', `nqg.add_layer${i}`);
    }
    s.nqgLayers = true;
    ctx.save();
  }
  const powers = publishRound(ctx, 1, {});
  ctx.check('round 1 voting powers cover the five example users', Object.keys(powers).length === 5, JSON.stringify(s.rounds[1], replacer));
  ctx.check('the outsider (user5) has the highest NQG score', MEMBER_ROLES.every((r) => big(s.rounds[1].OUTSIDER) > big(s.rounds[1][r])), s.rounds[1].OUTSIDER);
}

async function enableNqg(ctx) {
  const s = ctx.state;
  if (!s.nqgVotesHash) {
    const r = cli(['contract', 'upload', '--wasm', join(ctx.root, ADAPTER_WASM), '--source-account', ctx.name('MANAGER_ADMIN'), '--network', NETWORK], { timeout: 300_000 });
    const hash = r.stdout.trim().split('\n').pop().trim();
    if (!r.ok || !/^[0-9a-f]{64}$/.test(hash)) throw new Error(`upload nqg_votes.wasm failed: ${redact(r.stderr).slice(0, 400)}`);
    ctx.tx('nqg_votes.upload', txHashFrom(`${r.stderr}\n${r.stdout}`));
    s.nqgVotesHash = hash;
    ctx.save();
  }
  ctx.check('uploaded nqg_votes.wasm matches the local build', s.nqgVotesHash === sha256File(join(ctx.root, ADAPTER_WASM)), s.nqgVotesHash);
  if (!view(ctx, s.manager, 'get_implementation', { wasm_hash: s.nqgVotesHash })) {
    write(ctx, s.manager, 'register_implementation', { name: '"NqgVotes"', version: '"0.1.0"', wasm_hash: s.nqgVotesHash }, 'MANAGER_ADMIN', 'manager.register_nqg_votes');
  }
  if (view(ctx, s.manager, 'current_nqg_votes') !== s.nqgVotesHash) {
    write(ctx, s.manager, 'set_current_nqg_votes', { wasm_hash: s.nqgVotesHash }, 'MANAGER_ADMIN', 'manager.set_current_nqg_votes');
  }
  ctx.check('manager.current_nqg_votes is the uploaded adapter', view(ctx, s.manager, 'current_nqg_votes') === s.nqgVotesHash);
}

async function createDao(ctx) {
  const s = ctx.state;
  const template = readJson(join(ctx.root, 'configs/testnet-builder-claims-dao.json'));
  const config = demoDaoConfig(template, { nonce: s.nonce, owner: ctx.id('DAO_OWNER'), founders: MEMBER_ROLES.map((r) => ctx.id(r)), nqgSource: s.nqg, runId: s.runId });
  s.predicted = view(ctx, s.manager, 'predict_addresses', { creator: ctx.id('DAO_OWNER'), nonce: String(s.nonce) });
  s.predictedAdapter = view(ctx, s.manager, 'predict_vote_adapter', { creator: ctx.id('DAO_OWNER'), nonce: String(s.nonce) });
  s.daoConfigPath = join('.e2e', `nqg-dao-${s.nonce}.json`);
  writeFileSync(join(ctx.root, s.daoConfigPath), `${JSON.stringify(config, null, 2)}\n`);
  s.config = config;
  ctx.save();
  const artifactPath = join(ctx.root, 'deploys', `${s.label}-${NETWORK}-dao-${s.nonce}.json`);
  if (!s.phasesDone?.created) {
    runScript(ctx, 'deploy-dao.mjs', ['create_dao', s.daoConfigPath, s.networkConfigPath], 'DAO_OWNER');
    s.phasesDone = { ...s.phasesDone, created: true };
    ctx.save();
  }
  runScript(ctx, 'deploy-dao.mjs', ['admin_checklist', s.daoConfigPath, s.networkConfigPath], 'DAO_OWNER');
  const artifact = readJson(artifactPath);
  s.dao = artifact.addresses;
  s.adapter = artifact.addresses.voteAdapter;
  for (const [k, h] of Object.entries(artifactTxs(artifact))) ctx.tx(`dao.${k}`, h);
  ctx.save();
  ctx.check('the Token is at the predicted address', s.dao.token === s.predicted.token, s.dao.token);
  ctx.check('the Manager deployed the adapter at predict_vote_adapter', s.adapter === s.predictedAdapter, s.adapter);
  ctx.check('governor.vote_source == adapter', view(ctx, s.dao.governor, 'vote_source') === s.adapter);
  const adapterConfig = view(ctx, s.adapter, 'config');
  ctx.check('adapter gates by the Token, is governed by the Treasury, reads the NQG contract',
    adapterConfig.membership_token === s.dao.token && adapterConfig.admin === s.dao.treasury && adapterConfig.source === s.nqg,
    JSON.stringify(adapterConfig));
  ctx.check('the adapter needed no per-tribe approval', view(ctx, s.manager, 'is_vote_source_approved', { source: s.adapter }) === false);
  const settings = view(ctx, s.dao.token, 'settings');
  ctx.check('Token has transfers locked and members-only delegation', settings?.transfers_locked === true && settings?.members_only_delegation === true, JSON.stringify(settings));
  for (const role of MEMBER_ROLES) ctx.check(`${role} holds one membership token`, Number(view(ctx, s.dao.token, 'balance', { account: ctx.id(role) })) === 1);
  ctx.check('OUTSIDER holds no membership token', Number(view(ctx, s.dao.token, 'balance', { account: ctx.id('OUTSIDER') })) === 0);
  ctx.check('adapter total is 0 before the first epoch (the tribe cannot launch yet)', big(view(ctx, s.adapter, 'get_total_supply')) === 0n);
}

function checkEpoch(ctx, round, label) {
  const s = ctx.state;
  let total = 0n;
  for (const role of [...MEMBER_ROLES, 'OUTSIDER']) {
    const expected = expectedPower(s.rounds[round][role], MEMBER_ROLES.includes(role));
    total += expected;
    const got = big(view(ctx, s.adapter, 'get_votes', { account: ctx.id(role) }));
    ctx.check(`${label}: ${role} power == ${expected} (score ${s.rounds[round][role]}${MEMBER_ROLES.includes(role) ? '' : ', not a member'})`, got === expected, String(got));
  }
  ctx.check(`${label}: total == members' scaled scores`, big(view(ctx, s.adapter, 'get_total_supply')) === total, String(total));
  return total;
}

async function syncPhase(ctx) {
  const s = ctx.state;
  // Epoch 1 counts only after the activation delay: poll every few minutes until then.
  const out = await keeperSync({ call: keeper(ctx), adapter: s.adapter, pollMs: 300_000, timeoutMs: ACTIVATION_WAIT_S * 1000 });
  out.txs.forEach((t, i) => ctx.tx(`keeper.round1.${i}.${t.step.split(' ')[0]}`, t.txHash));
  ctx.check('keeper activated epoch 1', out.status === 'activated' || (out.status === 'up-to-date' && Number(view(ctx, s.adapter, 'active_epoch')) === 1), JSON.stringify({ status: out.status, epoch: out.epoch }));
  const ep = view(ctx, s.adapter, 'epoch', { id: 1 });
  ctx.check('epoch 1 copies NQG round 1', Number(ep.nqg_round) === 1);
  s.epoch1Total = String(checkEpoch(ctx, 1, 'epoch 1'));
  ctx.save();
}

async function launch(ctx) {
  const s = ctx.state;
  runScript(ctx, 'deploy-dao.mjs', ['launch_dao', s.daoConfigPath, s.networkConfigPath], 'DAO_OWNER');
  ctx.check('token.is_live == true', view(ctx, s.dao.token, 'is_live') === true);
  ctx.check('governor admin is the Treasury', view(ctx, s.dao.governor, 'admin') === s.dao.treasury);
}

async function governance(ctx) {
  const s = ctx.state;
  const dao = s.dao;
  s.gov = s.gov ?? { steps: {} };
  const g = s.gov;
  g.description = g.description ?? proposalDescription(s.runId);
  g.descriptionHash = descriptionHash(g.description);
  const enc = encodeActions([{ target: s.adapter, fn: 'set_activation_delay', args: [val.u64(PROPOSED_DELAY_S)] }]);
  const stateOf = () => normalizeState(view(ctx, dao.governor, 'proposal_state', { proposal_id: g.proposalId }));
  const STAGES = ['Pending', 'Active', 'Succeeded', 'Queued', 'Executed'];
  const atLeast = (st, stage) => STAGES.indexOf(st) >= STAGES.indexOf(stage);

  // The outsider has the highest score but no membership: it cannot propose.
  const blocked = cli(['contract', 'invoke', '--id', dao.governor, '--source-account', ctx.name('MANAGER_ADMIN'), '--network', NETWORK, '--send', 'no', '--',
    'propose', ...paramArgs({ ...enc, description: `${g.description} (outsider)`, proposer: ctx.id('OUTSIDER') })]);
  ctx.check('OUTSIDER (top NQG score, not a member) cannot propose', !blocked.ok);

  // NQG publishes round 2 and the keeper stages it as epoch 2 without waiting: it counts only once the
  // activation delay has passed.
  if (!s.rounds?.[2]) publishRound(ctx, 2, ROUND_2_OVERRIDES);
  if (!g.steps.epoch2Staged) {
    const out = await keeperSync({ call: keeper(ctx), adapter: s.adapter, wait: false, pollMs: 10_000 });
    out.txs.forEach((t, i) => ctx.tx(`keeper.round2.stage.${i}.${t.step.split(' ')[0]}`, t.txHash));
    if (out.status !== 'waiting') throw new Error(`epoch 2 should wait for its activation delay, but the keeper reported ${out.status}`);
    g.steps.epoch2Staged = { epoch: out.epoch, activatesAt: out.activatesAt, at: nowS() };
    ctx.save();
  }

  // Propose shortly before epoch 2 can count: the snapshot is on epoch 1, and epoch 2 activates during the
  // voting delay (PROPOSE_LEAD_S < votingDelay), before any vote is cast.
  if (!g.steps.propose) {
    const proposeAt = g.steps.epoch2Staged.activatesAt - PROPOSE_LEAD_S;
    await waitFor('epoch 2 activation delay (propose just before it ends)', async () => {
      const left = proposeAt - nowS();
      return { done: left <= 0, note: `${left}s left` };
    }, { timeoutS: ACTIVATION_WAIT_S, every: 60_000 });
    if (Number(view(ctx, s.adapter, 'active_epoch')) !== 1) {
      throw new Error('epoch 2 already counts, so a new proposal would not be counted on epoch 1. Rerun with a fresh --state');
    }
    const predicted = view(ctx, dao.governor, 'get_proposal_id', { ...enc, description_hash: g.descriptionHash });
    const exists = () => { try { return !!normalizeState(view(ctx, dao.governor, 'proposal_state', { proposal_id: predicted })); } catch { return false; } };
    const r = await writeOrConfirm(ctx, dao.governor, 'propose', { ...enc, description: g.description, proposer: ctx.id('MEMBER_A') }, 'MEMBER_A', 'gov.propose', exists);
    g.proposalId = r.value ?? predicted;
    g.steps.propose = { tx: r.txHash, at: nowS() };
    ctx.save();
  }
  const info = view(ctx, dao.governor, 'proposal', { proposal_id: g.proposalId });
  g.snapshot = Number(info.vote_snapshot);
  ctx.save();
  ctx.check('proposal quorum is 10% of the epoch 1 total', big(info.quorum) === (big(s.epoch1Total) * 1000n + 9999n) / 10000n, String(info.quorum));

  // The keeper activates epoch 2 once its delay ends, during the proposal's voting delay.
  if (!g.steps.epoch2) {
    const out = await keeperSync({ call: keeper(ctx), adapter: s.adapter, pollMs: 10_000, timeoutMs: (PROPOSE_LEAD_S + 600) * 1000 });
    out.txs.forEach((t, i) => ctx.tx(`keeper.round2.${i}.${t.step.split(' ')[0]}`, t.txHash));
    g.steps.epoch2 = { status: out.status, at: nowS() };
    ctx.save();
  }
  ctx.check('epoch 2 (round 2) is active', Number(view(ctx, s.adapter, 'active_epoch')) === 2);
  checkEpoch(ctx, 2, 'epoch 2');
  const owner1 = expectedPower(s.rounds[1].DAO_OWNER, true);
  const owner2 = expectedPower(s.rounds[2].DAO_OWNER, true);
  const memberA1 = expectedPower(s.rounds[1].MEMBER_A, true);
  ctx.check('round 2 would let DAO_OWNER outvote MEMBER_A; round 1 does not', owner2 > memberA1 && owner1 < memberA1, `owner ${owner1} -> ${owner2}, member A ${memberA1}`);

  await waitFor('voting delay (proposal -> Active)', async () => {
    const st = stateOf();
    if (!g.steps.vote_MEMBER_A && ['Defeated', 'Expired', 'Canceled'].includes(st)) {
      throw new Error(`the proposal is ${st}: its voting window closed before the votes were cast. Rerun with a fresh --state`);
    }
    return { done: atLeast(st, 'Active'), note: `state=${st}` };
  }, { timeoutS: 1200 });
  for (const [role, support] of [['MEMBER_A', '1'], ['DAO_OWNER', '0']]) {
    const key = `vote_${role}`;
    if (!g.steps[key]) {
      const voted = () => view(ctx, dao.governor, 'has_voted', { proposal_id: g.proposalId, account: ctx.id(role) }) === true;
      const r = await writeOrConfirm(ctx, dao.governor, 'cast_vote', { proposal_id: g.proposalId, vote_type: support, reason: 'NQG demo', voter: ctx.id(role) }, role, `gov.${key}`, voted);
      // The weight a vote carried is the voter's power at the proposal's snapshot.
      const weight = r.value ?? view(ctx, s.adapter, 'get_votes_at_checkpoint', { account: ctx.id(role), ledger: String(g.snapshot) });
      g.steps[key] = { tx: r.txHash, weight: String(weight) };
      ctx.save();
    }
  }
  ctx.check('MEMBER_A voted for with its epoch 1 weight', big(g.steps.vote_MEMBER_A.weight) === memberA1, g.steps.vote_MEMBER_A.weight);
  ctx.check('DAO_OWNER voted against with its epoch 1 weight, not epoch 2\'s', big(g.steps.vote_DAO_OWNER.weight) === owner1, `${g.steps.vote_DAO_OWNER.weight} (epoch 2 would be ${owner2})`);

  await waitFor('voting period (Active -> Succeeded)', async () => {
    const st = stateOf();
    if (st === 'Defeated') throw new Error('proposal Defeated: it was counted on the wrong epoch');
    return { done: atLeast(st, 'Succeeded'), note: `state=${st}` };
  }, { timeoutS: 1200 });
  ctx.check('proposal Succeeded on epoch 1 weights', atLeast(stateOf(), 'Succeeded'));

  if (!g.steps.queue) {
    const r = await writeOrConfirm(ctx, dao.governor, 'queue', { ...enc, description_hash: g.descriptionHash, eta: '0', operator: ctx.id('KEEPER') }, 'KEEPER', 'gov.queue', () => atLeast(stateOf(), 'Queued'));
    g.steps.queue = { tx: r.txHash };
    ctx.save();
  }
  if (!g.steps.execute) {
    await waitFor('queue delay until treasury.execute simulates OK', async () => {
      const sim = cli(['contract', 'invoke', '--id', dao.treasury, '--source-account', ctx.name('KEEPER'), '--network', NETWORK, '--send', 'no', '--',
        'execute', ...paramArgs({ ...enc, description_hash: g.descriptionHash })]);
      return { done: sim.ok, note: sim.ok ? 'executable' : 'not yet' };
    }, { timeoutS: 1200 });
    const r = await writeOrConfirm(ctx, dao.treasury, 'execute', { ...enc, description_hash: g.descriptionHash }, 'KEEPER', 'gov.execute', () => stateOf() === 'Executed');
    g.steps.execute = { tx: r.txHash };
    ctx.save();
  }
  ctx.check('proposal Executed', stateOf() === 'Executed');
  ctx.check(`the Treasury set the adapter's activation delay to ${PROPOSED_DELAY_S}s`, Number(view(ctx, s.adapter, 'config').activation_delay) === PROPOSED_DELAY_S);
  const fresh = big(view(ctx, s.adapter, 'get_votes_at_checkpoint', { account: ctx.id('DAO_OWNER'), ledger: String(Number(view(ctx, s.adapter, 'checkpoint', { index: Number(view(ctx, s.adapter, 'checkpoint_count')) - 1 }).ledger)) }));
  ctx.check('a proposal created now would use epoch 2', fresh === owner2, String(fresh));
}

const EXPLORER_CONTRACT = 'https://stellar.expert/explorer/testnet/contract/';

async function report(ctx) {
  const s = ctx.state;
  const all = Object.values(s.results).flat();
  console.log('\n=== Assertions ===');
  for (const r of all) console.log(`${r.status.padEnd(4)}  ${r.phase.padEnd(15)} ${r.name}${r.detail ? `  [${r.detail.slice(0, 120)}]` : ''}`);
  const contracts = { manager: s.manager, nqg: s.nqg, adapter: s.adapter, ...(s.dao ?? {}) };
  console.log('\n=== Contracts ===');
  for (const [name, id] of Object.entries(contracts)) if (id) console.log(`${name.padEnd(12)} ${EXPLORER_CONTRACT}${id}`);
  console.log('\n=== Transactions ===');
  for (const [name, hash] of Object.entries(s.txs)) if (hash) console.log(`${name.padEnd(34)} ${EXPLORER_TX}${hash}`);
  const counts = { PASS: 0, FAIL: 0, SKIP: 0 };
  for (const r of all) counts[r.status] += 1;
  const summary = {
    runId: s.runId, network: NETWORK, counts, scfCommit: SCF_COMMIT, scfWasmSha256: s.scfWasmSha256,
    contracts, rounds: s.rounds, proposalId: s.gov?.proposalId, votes: { memberA: s.gov?.steps?.vote_MEMBER_A, owner: s.gov?.steps?.vote_DAO_OWNER },
    txs: Object.fromEntries(Object.entries(s.txs).filter(([, v]) => v).map(([k, v]) => [k, `${EXPLORER_TX}${v}`])),
    failures: all.filter((r) => r.status === 'FAIL')
  };
  mkdirSync(join(ctx.root, '.e2e'), { recursive: true });
  writeFileSync(join(ctx.root, '.e2e/nqg-demo-report.json'), `${JSON.stringify({ ...summary, assertions: all }, replacer, 2)}\n`);
  console.log('\nreport written to .e2e/nqg-demo-report.json');
}

const PHASE_FNS = {
  preflight, 'build-nqg': buildNqg, 'deploy-manager': deployManager, 'deploy-nqg': deployNqg, 'enable-nqg': enableNqg,
  'create-dao': createDao, sync: syncPhase, launch, governance, report
};

export function main(argv) {
  return runPhases({
    argv, phases: NQG_PHASES, phaseFns: PHASE_FNS, script: 'scripts/nqg-demo.mjs', defaultState: '.e2e/nqg-demo-state.json',
    // deploys/e2e-* is gitignored, so the throwaway Manager and DAO artifacts never land in deploys/.
    labelPrefix: 'e2e-nqg', title: 'NQG demonstration', viewRole: 'MANAGER_ADMIN'
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
    console.error(redact(error instanceof Error ? error.message : String(error)));
    process.exit(2);
  });
}


#!/usr/bin/env node
/**
 * End-to-end TESTNET rehearsal of the vetoer and the supermajority fast track (Governor 0.8.0). Companion of
 * scripts/e2e-testnet.mjs: it reuses that script's helpers, state file format, PASS/FAIL assertions, phase loop,
 * and its first five phases, with the generated tribe given a fast track and a vetoer.
 *
 * Usage:
 *   node scripts/e2e-governance.mjs <phase|all> [--state .e2e/governance-state.json] [--keep-going] [--redo]
 *   phases: preflight(0) deploy-manager(1) create-dao(2) setup(3) launch(4) veto(5) fast-track(6) report(7)
 *
 *   preflight .. launch  as in e2e-testnet.mjs, on a fresh throwaway Manager built from this checkout. The tribe
 *                        has the fast track on (6,000 bp, 300 s timings, 3,600 s fast queue delay capped at the
 *                        normal 300 s, early decision on) and DAO_OWNER as the vetoer for seven days
 *                        (admin_checklist names it and, as the launch admin, accepts it).
 *   veto                 P1 (normal) is vetoed by the vetoer while Pending; a non-vetoer's veto and executing P1
 *                        are refused. P2 (normal) passes its vote; P3, an urgent proposal whose one action vetoes
 *                        P2, reaches its threshold, is queued and executed by the Treasury, and P2 ends Canceled.
 *                        An urgent proposal without the `#proposer=` suffix is refused (7531).
 *   fast-track           P4 (urgent) stays Active below its threshold and passes the moment it is reached, before
 *                        its vote ends; P5 (normal, early decision) passes early the same way. Both queue with the
 *                        fast queue delay and run.
 *   report               prints assertions and transactions; writes .e2e/governance-report.json.
 *
 * Identities as in e2e-testnet.mjs (E2E_MANAGER_ADMIN testnet-admin, E2E_DAO_OWNER testnet-dev, E2E_BIDDER_A
 * alice, E2E_BIDDER_B testnet-admin). DAO_OWNER (3 tokens) is the vetoer and proposer, BIDDER_A (2 tokens) the
 * second voter, BIDDER_B queues and executes. Only public addresses are read or printed. Never run it next to
 * another script that signs with the same identities (TxBadSeq).
 *
 * Takes about 30 minutes (300 s governance minimums). Costs testnet XLM in fees only.
 * Safety: hard-refuses any network other than `testnet` (see e2e-testnet.mjs). Never run it in CI. It deploys its
 * own Manager: it never touches a shared one.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  EXPLORER_TX, HEX32_RE, PHASE_FNS, big, cli, descriptionHash, encodeActions, errorCode, expectFailure, invokeArgv,
  normalizeState, nowS, redact, replacer, runPhases, val, view, waitFor, write
} from './e2e-testnet.mjs';

export const GOVERNANCE_PHASES = ['preflight', 'deploy-manager', 'create-dao', 'setup', 'launch', 'veto', 'fast-track', 'report'];

/** The tribe's fast track: the contract minimum timings, a 60% threshold, early decision on. */
export const FAST_TRACK = { thresholdBps: 6000, votingDelay: 300, votingPeriod: 300, queueDelay: 3600, earlyDecision: true };
/** The vetoer's term from the moment the config is written. */
export const VETOER_TERM_S = 7 * 86_400;

/** Governor error codes the rehearsal expects (contracts/governor/src/error.rs). */
export const CODES = { NotVetoer: 7525, UrgentNeedsProposer: 7531 };

const STAGES = ['Pending', 'Active', 'Succeeded', 'Queued', 'Executed'];
const atLeast = (st, stage) => STAGES.indexOf(st) >= STAGES.indexOf(stage);

/** The suffix `propose_urgent` needs on the description. */
export const withProposer = (text, proposer) => `${text} #proposer=${proposer}`;

/** Adds the fast track and the vetoer to the config e2e-testnet.mjs generates. */
export function governanceOverrides(config, ctx) {
  config.governance = {
    ...config.governance,
    fastTrack: { ...FAST_TRACK },
    vetoer: ctx.id('DAO_OWNER'),
    vetoerUntil: nowS() + VETOER_TERM_S
  };
}

const stateOf = (ctx, id) => normalizeState(view(ctx, ctx.state.dao.governor, 'proposal_state', { proposal_id: id }));

/** One proposal of this rehearsal: its actions, description, and the steps done (kept in the state file). */
function proposal(ctx, key, { actions, text, urgent }) {
  const s = ctx.state;
  s.props = s.props ?? {};
  if (!s.props[key]) {
    const owner = ctx.id('DAO_OWNER');
    const description = urgent ? withProposer(`E2E ${s.runId} ${key}: ${text}`, owner) : `E2E ${s.runId} ${key}: ${text}`;
    s.props[key] = { description, hash: descriptionHash(description), urgent, steps: {} };
    ctx.save();
  }
  const p = s.props[key];
  p.enc = encodeActions(actions);
  return p;
}

function propose(ctx, key, p) {
  const dao = ctx.state.dao;
  const predicted = view(ctx, dao.governor, 'get_proposal_id', { ...p.enc, description_hash: p.hash });
  if (!p.steps.propose) {
    const method = p.urgent ? 'propose_urgent' : 'propose';
    const r = write(ctx, dao.governor, method, { ...p.enc, description: p.description, proposer: ctx.id('DAO_OWNER') }, 'DAO_OWNER', `${key}.propose`);
    p.id = typeof r.value === 'string' ? r.value : predicted;
    p.steps.propose = { tx: r.txHash, at: nowS() };
    ctx.save();
  }
  ctx.check(`${key}: ${p.urgent ? 'propose_urgent' : 'propose'} by DAO_OWNER; id matches get_proposal_id`, p.id === predicted && HEX32_RE.test(p.id), p.id);
  return p.id;
}

function vote(ctx, key, p, role) {
  const step = `vote_${role}`;
  if (!p.steps[step]) {
    const r = write(ctx, ctx.state.dao.governor, 'cast_vote', { proposal_id: p.id, vote_type: '1', reason: 'e2e governance rehearsal', voter: ctx.id(role) }, role, `${key}.${step}`);
    // The state right after the vote, kept so a resumed run still knows whether the proposal passed early.
    p.steps[step] = { tx: r.txHash, weight: String(r.value), at: nowS(), stateAfter: stateOf(ctx, p.id) };
    ctx.save();
  }
  ctx.check(`${key}: ${role} voted For`, view(ctx, ctx.state.dao.governor, 'has_voted', { proposal_id: p.id, account: ctx.id(role) }) === true, `weight ${p.steps[step].weight}`);
}

async function waitActive(ctx, key, p) {
  await waitFor(`${key} voting delay`, async () => {
    const st = stateOf(ctx, p.id);
    return { done: atLeast(st, 'Active'), note: `state=${st}` };
  }, { timeoutS: 300 + 900 });
}

/** Queue (by BIDDER_B), wait out the queue delay, execute through the Treasury. */
async function queueAndExecute(ctx, key, p) {
  const dao = ctx.state.dao;
  if (!p.steps.queue) {
    const r = write(ctx, dao.governor, 'queue', { ...p.enc, description_hash: p.hash, eta: '0', operator: ctx.id('BIDDER_B') }, 'BIDDER_B', `${key}.queue`);
    p.steps.queue = { tx: r.txHash, at: nowS() };
    ctx.save();
  }
  const info = view(ctx, dao.governor, 'proposal', { proposal_id: p.id });
  p.eta = Number(info?.eta ?? 0);
  ctx.save();
  if (!p.steps.execute) {
    await waitFor(`${key} queue delay, until treasury.execute simulates OK`, async () => {
      const sim = cli(invokeArgv({ id: dao.treasury, source: ctx.name('BIDDER_B'), send: 'no', method: 'execute', params: { ...p.enc, description_hash: p.hash } }));
      return sim.ok ? { done: true, note: 'simulation ok' } : { done: false, note: `not executable yet (code ${errorCode(sim.stderr) ?? '?'})` };
    }, { timeoutS: 300 + 900 });
    const r = write(ctx, dao.treasury, 'execute', { ...p.enc, description_hash: p.hash }, 'BIDDER_B', `${key}.execute`);
    p.steps.execute = { tx: r.txHash, at: nowS() };
    ctx.save();
  }
  ctx.check(`${key}: Executed through treasury.execute`, stateOf(ctx, p.id) === 'Executed', stateOf(ctx, p.id));
}

/** Whether a recorded vote left the proposal Succeeded (or later) before `voteEnd`. */
export const votedThrough = (steps, voteEnd) =>
  Object.entries(steps).some(([step, v]) => step.startsWith('vote_') && v.stateAfter != null && atLeast(v.stateAfter, 'Succeeded') && v.at < voteEnd);

/**
 * Whether the proposal reached Succeeded the moment a vote was cast, before its vote ended. Read from the
 * vote steps the state file records, not the clock now, so a run resumed after the vote ended still passes.
 */
function passedEarly(ctx, p) {
  const voteEnd = Number(view(ctx, ctx.state.dao.governor, 'proposal', { proposal_id: p.id })?.vote_end);
  const early = votedThrough(p.steps, voteEnd);
  return { early, note: `state=${stateOf(ctx, p.id)} vote_end=${voteEnd} votes=${JSON.stringify(Object.fromEntries(Object.entries(p.steps).filter(([k]) => k.startsWith('vote_'))))}` };
}

const quorumAction = (ctx, bps) => ({ target: ctx.state.dao.governor, fn: 'set_quorum_bps', args: [val.u32(bps)] });

async function veto(ctx) {
  const dao = ctx.state.dao;
  const owner = ctx.id('DAO_OWNER');
  const ft = view(ctx, dao.governor, 'fast_track');
  ctx.check('governor.fast_track is the configured one', Number(ft?.threshold_bps) === FAST_TRACK.thresholdBps && ft?.early_decision === true, JSON.stringify(ft));
  ctx.check('governor.vetoer == DAO_OWNER (accepted at setup)', view(ctx, dao.governor, 'vetoer') === owner);
  ctx.check('no pending vetoer after launch', view(ctx, dao.governor, 'pending_vetoer') == null);
  if (ctx.state.quorumBefore == null) {
    ctx.state.quorumBefore = Number(view(ctx, dao.governor, 'quorum_bps'));
    ctx.save();
  }

  // P1: vetoed by the vetoer while Pending.
  const p1 = proposal(ctx, 'P1', { actions: [quorumAction(ctx, 2000)], text: 'a proposal the vetoer vetoes', urgent: false });
  propose(ctx, 'P1', p1);
  const notVetoer = expectFailure(ctx, dao.governor, 'veto', { proposal_id: p1.id, caller: ctx.id('BIDDER_A') }, 'BIDDER_A');
  ctx.check(`P1: a veto by a non-vetoer is refused (NotVetoer ${CODES.NotVetoer})`, !notVetoer.unexpectedSuccess && notVetoer.code === CODES.NotVetoer, `code ${notVetoer.code}`);
  if (!p1.steps.veto) {
    const r = write(ctx, dao.governor, 'veto', { proposal_id: p1.id, caller: owner }, 'DAO_OWNER', 'P1.veto');
    p1.steps.veto = { tx: r.txHash, at: nowS() };
    ctx.save();
  }
  ctx.check('P1: Canceled by the vetoer', stateOf(ctx, p1.id) === 'Canceled', stateOf(ctx, p1.id));
  const voteP1 = expectFailure(ctx, dao.governor, 'cast_vote', { proposal_id: p1.id, vote_type: '1', reason: 'x', voter: owner }, 'DAO_OWNER');
  ctx.check('P1: voting on a vetoed proposal is refused', !voteP1.unexpectedSuccess, `code ${voteP1.code}`);

  // An urgent proposal needs the proposer suffix.
  const bare = encodeActions([quorumAction(ctx, 2000)]);
  const noSuffix = expectFailure(ctx, dao.governor, 'propose_urgent', { ...bare, description: `E2E ${ctx.state.runId} no suffix`, proposer: owner }, 'DAO_OWNER');
  ctx.check(`propose_urgent without "#proposer=" is refused (UrgentNeedsProposer ${CODES.UrgentNeedsProposer})`, !noSuffix.unexpectedSuccess && noSuffix.code === CODES.UrgentNeedsProposer, `code ${noSuffix.code}`);

  // P2 passes its vote; P3, an urgent members' veto, cancels it.
  const p2 = proposal(ctx, 'P2', { actions: [quorumAction(ctx, 3000)], text: 'a proposal the members veto', urgent: false });
  propose(ctx, 'P2', p2);
  const p3 = proposal(ctx, 'P3', {
    actions: [{ target: dao.governor, fn: 'veto', args: [val.bytes(p2.id), val.address(dao.treasury)] }],
    text: 'the members veto P2',
    urgent: true
  });
  propose(ctx, 'P3', p3);
  const record = view(ctx, dao.governor, 'proposal_fast_track', { proposal_id: p3.id });
  p3.fastVotes = String(record?.fast_votes);
  ctx.save();
  ctx.check('P3: an urgent fast-track record', record?.urgent === true && big(record.fast_votes) > 0n, JSON.stringify(record));
  await waitActive(ctx, 'P2', p2);
  await waitActive(ctx, 'P3', p3);
  vote(ctx, 'P2', p2, 'BIDDER_A');
  for (const role of ['DAO_OWNER', 'BIDDER_A']) {
    if (stateOf(ctx, p3.id) === 'Active') vote(ctx, 'P3', p3, role);
  }
  const early3 = passedEarly(ctx, p3);
  ctx.check('P3: Succeeded at its threshold, before its vote ends', early3.early, early3.note);
  // 1: P2 must have passed its vote before the members' veto runs, so the veto cancels a passed proposal.
  if (!p3.steps.execute && !p2.steps.succeeded) {
    await waitFor('P2 voting period', async () => {
      const st = stateOf(ctx, p2.id);
      return { done: st !== 'Active' && st !== 'Pending', note: `state=${st}` };
    }, { timeoutS: 300 + 900 });
    p2.steps.succeeded = { state: stateOf(ctx, p2.id), at: nowS() };
    ctx.save();
  }
  ctx.check('P2: Succeeded (passed its vote) before the members\' veto ran', p2.steps.succeeded?.state === 'Succeeded', JSON.stringify(p2.steps.succeeded));
  await queueAndExecute(ctx, 'P3', p3);
  ctx.check('P2: Canceled by the members\' veto', stateOf(ctx, p2.id) === 'Canceled', stateOf(ctx, p2.id));
  const exec2 = expectFailure(ctx, dao.treasury, 'execute', { ...p2.enc, description_hash: p2.hash }, 'BIDDER_B');
  ctx.check('P2: treasury.execute is refused', exec2.unexpectedSuccess === false, `code ${exec2.code}`);
  const quorum = Number(view(ctx, dao.governor, 'quorum_bps'));
  ctx.check(`governor.quorum_bps unchanged by the vetoed proposals (${ctx.state.quorumBefore})`, quorum === ctx.state.quorumBefore, String(quorum));
}

async function fastTrack(ctx) {
  const dao = ctx.state.dao;
  const p4 = proposal(ctx, 'P4', { actions: [quorumAction(ctx, 2500)], text: 'an urgent quorum change', urgent: true });
  const p5 = proposal(ctx, 'P5', { actions: [quorumAction(ctx, 1500)], text: 'a normal quorum change decided early', urgent: false });
  propose(ctx, 'P4', p4);
  propose(ctx, 'P5', p5);
  for (const [key, p, urgent] of [['P4', p4, true], ['P5', p5, false]]) {
    const record = view(ctx, dao.governor, 'proposal_fast_track', { proposal_id: p.id });
    p.fastVotes = String(record?.fast_votes);
    ctx.check(`${key}: fast-track record (urgent ${urgent}, fast queue delay 300 s)`, record?.urgent === urgent && Number(record?.fast_queue_delay) === 300, JSON.stringify(record));
  }
  ctx.save();
  await waitActive(ctx, 'P4', p4);
  await waitActive(ctx, 'P5', p5);
  for (const [key, p] of [['P4', p4], ['P5', p5]]) {
    // BIDDER_A's 2 votes first: below the threshold when it is above 2.
    vote(ctx, key, p, 'BIDDER_A');
    if (big(p.fastVotes) > 2n && !p.steps.queue) {
      ctx.check(`${key}: still Active below the threshold (${p.fastVotes} For votes needed)`, stateOf(ctx, p.id) === 'Active', stateOf(ctx, p.id));
    }
    if (stateOf(ctx, p.id) === 'Active') vote(ctx, key, p, 'DAO_OWNER');
    const early = passedEarly(ctx, p);
    ctx.check(`${key}: Succeeded at the threshold, before its vote ends`, early.early, early.note);
  }
  for (const [key, p, bps] of [['P4', p4, 2500], ['P5', p5, 1500]]) {
    await queueAndExecute(ctx, key, p);
    ctx.check(`${key}: queued with the fast queue delay (eta - queue <= 300 s + ledger slack)`, p.eta - p.steps.queue.at <= 360, `eta ${p.eta}, queued ~${p.steps.queue.at}`);
    ctx.check(`${key}: governor.quorum_bps == ${bps}`, Number(view(ctx, dao.governor, 'quorum_bps')) === bps);
  }
}

async function report(ctx) {
  const s = ctx.state;
  const all = Object.values(s.results).flat();
  console.log('\n=== Assertions ===');
  for (const r of all) console.log(`${r.status.padEnd(4)}  ${r.phase.padEnd(15)} ${r.name}${r.detail ? `  [${r.detail.slice(0, 120)}]` : ''}`);
  console.log('\n=== Transactions ===');
  for (const [name, hash] of Object.entries(s.txs)) console.log(`${name.padEnd(30)} ${EXPLORER_TX}${hash}`);
  const counts = { PASS: 0, FAIL: 0, SKIP: 0 };
  for (const r of all) counts[r.status] += 1;
  const summary = {
    runId: s.runId, network: s.network, counts, manager: s.manager, dao: s.dao,
    proposals: Object.fromEntries(Object.entries(s.props ?? {}).map(([k, p]) => [k, { id: p.id, urgent: p.urgent, fastVotes: p.fastVotes, description: p.description }])),
    phases: s.phases, txs: Object.fromEntries(Object.entries(s.txs).map(([k, v]) => [k, `${EXPLORER_TX}${v}`])),
    failures: all.filter((r) => r.status === 'FAIL')
  };
  mkdirSync(join(ctx.root, '.e2e'), { recursive: true });
  writeFileSync(join(ctx.root, '.e2e/governance-report.json'), `${JSON.stringify({ ...summary, assertions: all }, replacer, 2)}\n`);
  console.log('\nreport written to .e2e/governance-report.json');
}

export const GOVERNANCE_PHASE_FNS = {
  preflight: PHASE_FNS.preflight,
  'deploy-manager': PHASE_FNS['deploy-manager'],
  'create-dao': PHASE_FNS['create-dao'],
  setup: PHASE_FNS.setup,
  launch: PHASE_FNS.launch,
  veto,
  'fast-track': fastTrack,
  report
};

export function main(argv) {
  return runPhases({
    argv,
    phases: GOVERNANCE_PHASES,
    phaseFns: GOVERNANCE_PHASE_FNS,
    script: 'scripts/e2e-governance.mjs',
    defaultState: '.e2e/governance-state.json',
    labelPrefix: 'e2e-gov',
    title: 'E2E governance rehearsal (vetoer and fast track)',
    configure: (ctx) => { ctx.configOverrides = governanceOverrides; }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
    console.error(redact(error instanceof Error ? error.message : String(error)));
    process.exit(2);
  });
}

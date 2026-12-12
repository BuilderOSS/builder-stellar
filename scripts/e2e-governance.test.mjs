import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectPhases } from './e2e-testnet.mjs';
import { CODES, FAST_TRACK, GOVERNANCE_PHASES, VETOER_TERM_S, governanceOverrides, main, votedThrough, withProposer } from './e2e-governance.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const G_OWNER = 'GDQB6R74Q5K4MOCKPB3NLB7SX4BQR7DTXA3BGNKIVMZEXBEKCK4NQPFU';

test('the fast track and vetoer are added to the generated config, within the deploy-dao bounds', () => {
  const config = { governance: { queueDelay: 300, votingDelay: 300, votingPeriod: 300, quorumBps: 1000, proposalThreshold: 1 } };
  const ctx = { id: (role) => (role === 'DAO_OWNER' ? G_OWNER : assert.fail(role)) };
  const before = Math.floor(Date.now() / 1000);
  governanceOverrides(config, ctx);
  assert.deepEqual(config.governance.fastTrack, FAST_TRACK);
  assert.equal(config.governance.quorumBps, 1000);
  assert.equal(config.governance.vetoer, G_OWNER);
  assert.ok(config.governance.vetoerUntil >= before + VETOER_TERM_S && config.governance.vetoerUntil <= before + VETOER_TERM_S + 5);
  // common/src/fast_track.rs: threshold 5001..=10000, timings >= 300, fast queue delay >= 3600.
  assert.ok(FAST_TRACK.thresholdBps > 5000 && FAST_TRACK.thresholdBps <= 10000);
  assert.ok(FAST_TRACK.votingDelay >= 300 && FAST_TRACK.votingPeriod >= 300 && FAST_TRACK.queueDelay >= 3600);
  assert.ok(VETOER_TERM_S <= 365 * 86_400);
});

test('urgent descriptions end with the proposer suffix', () => {
  assert.equal(withProposer('E2E 1 P3: veto', G_OWNER), `E2E 1 P3: veto #proposer=${G_OWNER}`);
});

test('expected Governor error codes match the Rust enum', () => {
  const source = readFileSync(join(root, 'contracts/governor/src/error.rs'), 'utf8');
  const codes = Object.fromEntries([...source.matchAll(/^\s*([A-Z]\w+)\s*=\s*(\d+),/gm)].map((m) => [m[1], Number(m[2])]));
  for (const [name, code] of Object.entries(CODES)) assert.equal(codes[name], code, name);
});

test('phase selection and usage for the governance script', async () => {
  assert.deepEqual(GOVERNANCE_PHASES, ['preflight', 'deploy-manager', 'create-dao', 'setup', 'launch', 'veto', 'fast-track', 'report']);
  assert.deepEqual(selectPhases('5', GOVERNANCE_PHASES), ['veto']);
  await assert.rejects(main(['bogus']), /Usage: node scripts\/e2e-governance\.mjs <preflight\|deploy-manager\|create-dao\|setup\|launch\|veto\|fast-track\|report\|all\|0\.\.7>/);
  await assert.rejects(main(['preflight', '--wat']), /unknown argument --wat/);
});

test('an early pass is read from the recorded votes, not the clock now', () => {
  const steps = { propose: { at: 100 }, vote_BIDDER_A: { at: 700, stateAfter: 'Active' }, vote_DAO_OWNER: { at: 710, stateAfter: 'Succeeded' }, queue: { at: 2000 } };
  assert.equal(votedThrough(steps, 1000), true);
  assert.equal(votedThrough(steps, 710), false, 'a vote at vote_end is not before it');
  assert.equal(votedThrough({ vote_DAO_OWNER: { at: 710, stateAfter: 'Active' } }, 1000), false);
  assert.equal(votedThrough({ vote_DAO_OWNER: { at: 710 } }, 1000), false, 'a vote recorded without its state');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACTIVATION_DELAY_S, DEMO_GOVERNANCE, NQG_ONE, NQG_PHASES, PROPOSE_LEAD_S, PROPOSED_DELAY_S, ROUND_2_OVERRIDES, SCALE, USER_ROLES,
  demoDaoConfig, expectedPower, neuronResults, roleNames
} from './nqg-demo.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const template = JSON.parse(readFileSync(join(root, 'configs/testnet-builder-claims-dao.json'), 'utf8'));
const addr = (c) => `G${c.repeat(55)}`;
const ADDRESSES = { DAO_OWNER: addr('A'), MEMBER_A: addr('B'), MEMBER_B: addr('C'), MEMBER_C: addr('D'), OUTSIDER: addr('E') };
/** SCF's examples/data/neurons_output.json at c9db8e8. */
const EXAMPLE = {
  Neuron1: { user3: '22500000000000000000', user1: '15000000000000000000', user4: '31500000000000000000', user5: '64500000000000000000', user2: '30000000000000000000' },
  Neuron2: { user5: '64000000000000000000', user2: '75200000000000000000', user3: '44000000000000000000', user4: '0', user1: '80000000000000000000' },
  Neuron3: { user2: '21000000000000000000', user3: '15000000000000000000', user1: '18000000000000000000', user4: '9000000000000000000', user5: '24000000000000000000' }
};

test('roles default to existing local test identities; signers are funded accounts', () => {
  const names = roleNames({});
  assert.equal(names.DAO_OWNER, 'testnet-dev');
  assert.equal(names.MEMBER_A, 'alice');
  assert.equal(roleNames({ NQG_KEEPER: 'k' }).KEEPER, 'k');
  assert.deepEqual(Object.values(USER_ROLES).sort(), ['DAO_OWNER', 'MEMBER_A', 'MEMBER_B', 'MEMBER_C', 'OUTSIDER']);
  assert.equal(NQG_PHASES.at(-1), 'report');
});

test('example neuron outputs map onto the demo addresses, with overrides', () => {
  const r1 = neuronResults(EXAMPLE, (role) => ADDRESSES[role]);
  assert.equal(r1.Neuron1[ADDRESSES.DAO_OWNER], '15000000000000000000');
  assert.equal(r1.Neuron2[ADDRESSES.MEMBER_C], '0');
  assert.equal(Object.keys(r1.Neuron3).length, 5);
  const r2 = neuronResults(EXAMPLE, (role) => ADDRESSES[role], ROUND_2_OVERRIDES);
  assert.equal(r2.Neuron2[ADDRESSES.DAO_OWNER], (200n * NQG_ONE).toString());
  assert.equal(r2.Neuron2[ADDRESSES.MEMBER_A], r1.Neuron2[ADDRESSES.MEMBER_A]);
  assert.throws(() => neuronResults({ N: { user9: '1' } }, () => addr('Z')), /no demo role/);
});

test('expected power: clamped, floor-scaled, members only', () => {
  assert.equal(expectedPower(113n * NQG_ONE + 7n, true), 113n * NQG_ONE / SCALE);
  assert.equal(expectedPower(SCALE - 1n, true), 0n);
  assert.equal(expectedPower(-5n, true), 0n);
  assert.equal(expectedPower(152n * NQG_ONE, false), 0n);
});

test('the demo DAO config is locked, module-free, chooses NQG, and validates', () => {
  const nqgSource = `C${'Q'.repeat(55)}`;
  const config = demoDaoConfig(template, {
    nonce: 7, owner: ADDRESSES.DAO_OWNER, founders: [ADDRESSES.DAO_OWNER, ADDRESSES.MEMBER_A], nqgSource, runId: 'r'
  });
  assert.deepEqual(config.tokenSettings, { transfersLocked: true, membersOnlyDelegation: true, daoRecovery: false });
  // The Manager's floor: voting delay + voting period + queue delay + one day.
  assert.deepEqual(config.governance.nqg, { source: nqgSource, decimals: 9, activationDelay: 300 + 300 + 300 + 86_400 });
  assert.equal(ACTIVATION_DELAY_S, config.governance.votingDelay + config.governance.votingPeriod + config.governance.queueDelay + 86_400);
  assert.equal(config.governance.voteSource, undefined);
  assert.equal(config.governance.proposalThreshold, 1_000_000_000);
  assert.equal(config.claims, undefined);
  assert.equal(config.slug, 'nqg-demo-7');
  const dir = mkdtempSync(join(tmpdir(), 'nqg-demo-'));
  const path = join(dir, 'dao.json');
  writeFileSync(path, JSON.stringify(config));
  const r = spawnSync('node', [join(root, 'scripts/deploy-dao.mjs'), '--validate-only', path], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

test('the demo timings are ones the contracts accept', () => {
  // The adapter's set_activation_delay takes 86_400..=2_592_000; the proposal must change the value.
  assert.ok(PROPOSED_DELAY_S >= 86_400 && PROPOSED_DELAY_S <= 2_592_000);
  assert.notEqual(PROPOSED_DELAY_S, ACTIVATION_DELAY_S);
  assert.ok(ACTIVATION_DELAY_S <= 2_592_000);
  // Proposing PROPOSE_LEAD_S before epoch 2 counts leaves its activation inside the voting delay.
  assert.ok(PROPOSE_LEAD_S > 0 && PROPOSE_LEAD_S < DEMO_GOVERNANCE.votingDelay);
});

test('refuses a network other than testnet', () => {
  const r = spawnSync('node', [join(root, 'scripts/nqg-demo.mjs'), 'preflight'], {
    encoding: 'utf8', env: { ...process.env, STELLAR_NETWORK: 'mainnet' }
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /REFUSING/);
});

test('deploy-dao refuses an NQG config that is unlocked, combined, or out of bounds', () => {
  const nqgSource = `C${'Q'.repeat(55)}`;
  const base = demoDaoConfig(template, { nonce: 7, owner: ADDRESSES.DAO_OWNER, founders: [ADDRESSES.DAO_OWNER], nqgSource, runId: 'r' });
  const dir = mkdtempSync(join(tmpdir(), 'nqg-demo-'));
  const cases = [
    [{ ...base, tokenSettings: { ...base.tokenSettings, transfersLocked: false } }, /transfersLocked/],
    [{ ...base, governance: { ...base.governance, voteSource: nqgSource } }, /exclusive/],
    [{ ...base, governance: { ...base.governance, nqg: { ...base.governance.nqg, decimals: 19 } } }, /decimals/],
    [{ ...base, governance: { ...base.governance, nqg: { ...base.governance.nqg, activationDelay: 2_592_001 } } }, /activationDelay/],
    // Below the Manager's floor: the Governor's cycle plus one day.
    [{ ...base, governance: { ...base.governance, nqg: { ...base.governance.nqg, activationDelay: ACTIVATION_DELAY_S - 1 } } }, /activationDelay must be 87300\.\.=2592000/],
    // A cycle over 29 days leaves no wait the Manager accepts.
    [{ ...base, governance: { ...base.governance, votingDelay: 2_592_000, nqg: { ...base.governance.nqg, activationDelay: 2_592_000 } } }, /at most|<= 2505600/],
    [{ ...base, governance: { ...base.governance, quorumBps: 5001 } }, /quorumBps/]
  ];
  for (const [config, message] of cases) {
    const path = join(dir, 'bad.json');
    writeFileSync(path, JSON.stringify(config));
    const r = spawnSync('node', [join(root, 'scripts/deploy-dao.mjs'), '--validate-only', path], { encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr + r.stdout, message);
  }
});

import { describe, expect, it } from 'vitest';

import { feedShowsUpgrade, type Offer, planUpgrades, proposalGroups, w16Target } from '../src/upgrades.ts';

const h = (c: string) => c.repeat(64);
const on = (version: string, hash: string) => ({ version, hash });
const offer = (hash: string, version: string, approved: boolean, revoked = false): Offer => ({
  latest: { hash, version, revoked },
  approved
});

describe('planUpgrades', () => {
  it('offers each module its latest release when the path there is approved, in the app’s order', () => {
    const plan = planUpgrades({
      treasury: { state: on('0.4.0', h('1')), offer: offer(h('2'), '0.7.0', true) },
      token: { state: on('0.4.0', h('3')), offer: offer(h('4'), '0.7.0', true) },
      governor: { state: on('0.4.0', h('5')), offer: offer(h('6'), '0.8.0', false) },
      metadata: { state: on('0.7.0', h('7')), offer: offer(h('7'), '0.7.0', false) }
    });
    expect(plan.upgrades.map((u) => [u.module, u.from.version, u.to.version])).toEqual([
      ['token', '0.4.0', '0.7.0'],
      ['treasury', '0.4.0', '0.7.0']
    ]);
    expect(plan.unapproved).toEqual([{ module: 'governor', from: '0.4.0', latest: '0.8.0' }]);
  });

  it('skips a revoked latest and a module with no latest pointer', () => {
    const plan = planUpgrades({
      auction: { state: on('0.4.0', h('1')), offer: offer(h('2'), '0.7.0', true, true) },
      claims: { state: on('0.4.0', h('3')), offer: { latest: null, approved: false } }
    });
    expect(plan).toEqual({ upgrades: [], unapproved: [] });
  });
});

describe('proposalGroups', () => {
  it('puts everything but the Treasury in one proposal, and the Treasury in its own', () => {
    const plan = planUpgrades({
      token: { state: on('0.4.0', h('1')), offer: offer(h('2'), '0.7.0', true) },
      treasury: { state: on('0.4.0', h('3')), offer: offer(h('4'), '0.7.0', true) },
      marketplace: { state: on('0.4.0', h('5')), offer: offer(h('6'), '0.7.0', true) }
    });
    expect(proposalGroups(plan).map((group) => group.map((u) => u.module))).toEqual([
      ['token', 'marketplace'],
      ['treasury']
    ]);
  });

  it('makes only the Treasury proposal when nothing else is offered', () => {
    const plan = planUpgrades({ treasury: { state: on('0.4.0', h('3')), offer: offer(h('4'), '0.7.0', true) } });
    expect(proposalGroups(plan)).toHaveLength(1);
  });
});

describe('w16Target', () => {
  it('defaults to the e2e-w16 fixture and takes a tribe from the environment', () => {
    expect(w16Target({})).toEqual({
      slug: 'e2e-w16',
      artifact: 'deploys/dev-testnet-dao-16.json',
      signer: 'e2e-founder'
    });
    expect(
      w16Target({ E2E_W16_SLUG: 'e2e-w11', E2E_W16_ARTIFACT: 'deploys/dev-testnet-dao-11.json', E2E_W16_SIGNER: 'x' })
    ).toEqual({ slug: 'e2e-w11', artifact: 'deploys/dev-testnet-dao-11.json', signer: 'x' });
  });
});

describe('feedShowsUpgrade', () => {
  // As the dev read model returned one after the first W16 run (2026-11-19).
  const item = {
    event_name: 'upgraded',
    kind: 'metadata.upgraded',
    summary: 'Contract upgraded to version 0.4.1 (a378c228 -> d243d792)'
  };
  const upgrade = {
    module: 'metadata' as const,
    from: { version: '0.4.0', hash: `a378c228${'0'.repeat(56)}` },
    to: { version: '0.4.1', hash: `d243d792${'0'.repeat(56)}` }
  };

  it('finds the upgrade by its version and hashes', () => {
    expect(feedShowsUpgrade([{ kind: 'metadata.launched' }, item], upgrade)).toBe(true);
  });

  it('ignores another event or another release', () => {
    expect(feedShowsUpgrade([{ ...item, kind: 'metadata.migrated' }], upgrade)).toBe(false);
    expect(
      feedShowsUpgrade([{ ...item, summary: 'Contract upgraded to version 0.4.2 (a378c228 -> 0000aaaa)' }], upgrade)
    ).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';

import type { LaunchReadiness } from '@/components/create-dao/launch-readiness';

import { buildLaunchPlan } from './launch-steps';

const ADMIN = `G${'A'.repeat(55)}`;
function readiness(patch: Partial<LaunchReadiness> = {}): LaunchReadiness {
  return {
    pending: { launch_admin: ADMIN, slug: 'lantern-club' } as LaunchReadiness['pending'],
    supply: 0n,
    proposalThreshold: 1n,
    voteSourceSupply: null,
    voteSource: null,
    voteSourceUnread: false,
    admin: ADMIN,
    live: false,
    paymentAssetsMatch: true,
    assurance: null,
    slugTaken: false,
    ...patch
  };
}
const artwork = (layers: number[]) => ({ properties: layers.map((count, id) => ({ id, count })) });
const statuses = (plan: ReturnType<typeof buildLaunchPlan>) => plan.required.map((step) => [step.id, step.status]);

describe('buildLaunchPlan', () => {
  it('starts with artwork, then founders, and cannot launch', () => {
    const plan = buildLaunchPlan({ readiness: readiness(), artwork: artwork([]), launchAdmin: ADMIN });
    expect(statuses(plan)).toEqual([
      ['artwork', 'todo'],
      ['founders', 'todo']
    ]);
    expect(plan.required[1].caution).toMatch(/artwork first/);
    expect(plan.canLaunch).toBe(false);
    expect(plan.launchHint).toBe('Add your artwork first.');
    expect([plan.doneCount, plan.totalCount]).toEqual([0, 2]);
  });

  it('moves on to founders once artwork is in', () => {
    const plan = buildLaunchPlan({ readiness: readiness(), artwork: artwork([5, 8]), launchAdmin: ADMIN });
    expect(plan.required[0]).toMatchObject({ status: 'done', detail: '2 layers · 13 traits' });
    expect(plan.required[1].caution).toBeUndefined();
    expect(plan.launchHint).toBe('Mint founder tokens first.');
    expect(plan.doneCount).toBe(1);
  });

  it('is ready when both are done and nothing is wrong', () => {
    const plan = buildLaunchPlan({ readiness: readiness({ supply: 3n }), artwork: artwork([5]), launchAdmin: ADMIN });
    expect(plan.required[1].detail).toBe('3 voting tokens minted');
    expect(plan.proposalWarning).toBeNull();
    expect(plan.canLaunch).toBe(true);
    expect(plan.launchHint).toBe('');
    expect([plan.doneCount, plan.totalCount]).toEqual([2, 2]);
  });

  it('adds a voting-power step for a tribe with its own vote source, such as NQG', () => {
    const waiting = buildLaunchPlan({
      readiness: readiness({ supply: 3n, voteSourceSupply: 0n }),
      artwork: artwork([5]),
      launchAdmin: ADMIN
    });
    expect(statuses(waiting)).toEqual([
      ['artwork', 'done'],
      ['founders', 'done'],
      ['votes', 'todo']
    ]);
    expect(waiting.required[2].detail).toContain('bring in its scores');
    expect([waiting.canLaunch, waiting.launchHint]).toEqual([false, 'Bring in voting power first.']);
    expect([waiting.doneCount, waiting.totalCount]).toEqual([2, 3]);
    const synced = buildLaunchPlan({
      readiness: readiness({ supply: 3n, voteSourceSupply: 7n }),
      artwork: artwork([5]),
      launchAdmin: ADMIN
    });
    expect([synced.canLaunch, synced.doneCount, synced.totalCount]).toEqual([true, 3, 3]);
  });

  it('keeps launch blocked while the vote source’s voting power can’t be read', () => {
    const plan = buildLaunchPlan({
      readiness: readiness({ supply: 3n, voteSourceUnread: true }),
      artwork: artwork([5]),
      launchAdmin: ADMIN
    });
    expect(statuses(plan)).toContainEqual(['votes', 'blocked']);
    expect([plan.canLaunch, plan.launchHint]).toEqual([false, 'Refresh to check voting power first.']);
  });

  it('warns, without blocking launch, when founders hold fewer votes than a proposal needs', () => {
    const plan = buildLaunchPlan({
      readiness: readiness({ supply: 1n, proposalThreshold: 2n }),
      artwork: artwork([5]),
      launchAdmin: ADMIN
    });
    expect(plan.required[1].status).toBe('done');
    expect(plan.proposalWarning).toBe(
      'A proposal needs 2 votes. Members hold 1 vote, so no one could propose after launch. Mint 1 more founder token, or lower the proposal threshold in Voting rules.'
    );
    expect(plan.required[1].caution).toBe(plan.proposalWarning);
    expect(plan.canLaunch).toBe(true);
    // An unknown threshold (another vote source, or a failed read) never warns.
    const unknown = buildLaunchPlan({
      readiness: readiness({ supply: 1n, proposalThreshold: null }),
      artwork: artwork([5]),
      launchAdmin: ADMIN
    });
    expect(unknown.proposalWarning).toBeNull();
  });

  it('adds a blocked link step when another community took the slug', () => {
    const plan = buildLaunchPlan({
      readiness: readiness({ supply: 1n, slugTaken: true }),
      artwork: artwork([5]),
      launchAdmin: ADMIN
    });
    expect(plan.required.at(-1)).toMatchObject({ id: 'slug', status: 'blocked' });
    expect(plan.canLaunch).toBe(false);
    expect(plan.launchHint).toBe('Pick a new link first.');
    // The slug step doesn't count toward "x of 2" progress.
    expect(plan.totalCount).toBe(2);
  });

  it('blocks with a plain reason when payment assets or admin rights changed', () => {
    const plan = buildLaunchPlan({
      readiness: readiness({ supply: 1n, paymentAssetsMatch: false, admin: 'GOTHER' }),
      artwork: artwork([5]),
      launchAdmin: ADMIN
    });
    expect(plan.blockers.map((blocker) => blocker.id)).toEqual(['token-admin', 'assets']);
    expect(plan.canLaunch).toBe(false);
    expect(plan.launchHint).toBe('Fix the problem above first.');
  });

  it('shows loading until reads arrive, and nothing to do once live', () => {
    const loading = buildLaunchPlan({ readiness: undefined, artwork: undefined, launchAdmin: ADMIN });
    expect(statuses(loading)).toEqual([
      ['artwork', 'loading'],
      ['founders', 'loading']
    ]);
    expect(loading.canLaunch).toBe(false);
    const live = buildLaunchPlan({ readiness: readiness({ live: true }), artwork: artwork([1]), launchAdmin: ADMIN });
    expect(live).toMatchObject({ live: true, required: [], canLaunch: false });
  });

  it('blocks a private tribe until each chosen gate is set, without counting it as progress', () => {
    const ready = { readiness: readiness({ supply: 1n }), artwork: artwork([1]), launchAdmin: ADMIN };
    const blocked = buildLaunchPlan({ ...ready, privateGates: ['bid', 'resale'] });
    expect(blocked.required.at(-1)).toMatchObject({ id: 'gates', status: 'blocked' });
    expect(blocked.required.at(-1)?.detail).toMatch(/who can bid and who can buy resales/);
    expect(blocked.canLaunch).toBe(false);
    expect(blocked.launchHint).toBe('Choose who can join first.');
    expect([blocked.doneCount, blocked.totalCount]).toEqual([2, 2]);

    const loading = buildLaunchPlan({ ...ready, privateGates: null });
    expect(loading.required.at(-1)).toMatchObject({ id: 'gates', status: 'loading' });
    expect(loading.canLaunch).toBe(false);

    const set = buildLaunchPlan({ ...ready, privateGates: [] });
    expect(set.required.map((step) => step.id)).not.toContain('gates');
    expect(set.canLaunch).toBe(true);
  });

  it('blocks launch while a contract is on a withdrawn version, without counting it as progress', () => {
    const plan = buildLaunchPlan({
      readiness: readiness({ supply: 1n }),
      artwork: artwork([5]),
      launchAdmin: ADMIN,
      withdrawnContracts: 1
    });
    expect(plan.required.at(-1)).toMatchObject({ id: 'contracts', status: 'blocked' });
    expect(plan.canLaunch).toBe(false);
    expect(plan.launchHint).toBe('Upgrade your contracts first.');
    expect([plan.doneCount, plan.totalCount]).toEqual([2, 2]);
  });
});

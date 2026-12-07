import { beforeEach, describe, expect, it, vi } from 'vitest';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({ prisma: { appProposalList: { findMany } } }));
vi.mock('@/lib/dao-db', () => ({ getDeploymentNetwork: vi.fn(), verifyRows: vi.fn() }));

const { statusWhere, withoutVetoedCancellationRows } = await import('./goldsky');

const row = (eventName: string, proposalId: string) => ({ eventName, proposalId, daoId: 'CTOK' });

describe('vetoed proposals in the indexed reads', () => {
  beforeEach(() => {
    findMany.mockReset();
  });

  it('tells a vetoed proposal apart from a cancelled one in the status filter', () => {
    expect(statusWhere(undefined)).toEqual({});
    expect(statusWhere('Vetoed')).toEqual({ state: 'canceled', vetoedBy: { not: null } });
    expect(statusWhere('canceled')).toEqual({ state: 'canceled', vetoedBy: null });
    expect(statusWhere('Queued')).toEqual({ state: 'queued' });
  });

  it('drops the cancellation row of a vetoed proposal, even when its veto row is on another page', async () => {
    findMany.mockResolvedValue([{ daoId: 'CTOK', proposalId: 'p1' }]);
    const rows = [row('proposal_cancelled', 'p1'), row('proposal_cancelled', 'p2'), row('vote_cast', 'p1')];
    expect(await withoutVetoedCancellationRows('dep', rows)).toEqual([rows[1], rows[2]]);
    expect(findMany).toHaveBeenCalledOnce();
  });

  it('reads nothing when the page has no cancellation, and keeps rows before migration 0020', async () => {
    const rows = [row('vote_cast', 'p1')];
    expect(await withoutVetoedCancellationRows('dep', rows)).toBe(rows);
    expect(findMany).not.toHaveBeenCalled();
    findMany.mockRejectedValue(Object.assign(new Error('column "vetoed_by" does not exist'), { code: 'P2022' }));
    const cancelled = [row('proposal_cancelled', 'p1')];
    expect(await withoutVetoedCancellationRows('dep', cancelled)).toEqual(cancelled);
  });
});

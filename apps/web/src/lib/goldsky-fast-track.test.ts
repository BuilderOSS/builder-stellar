import { beforeEach, describe, expect, it, vi } from 'vitest';

const findMany = vi.hoisted(() => vi.fn());
const findFirst = vi.hoisted(() => vi.fn());
const count = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({
  prisma: { appProposalList: { findMany, count }, appProposalDetail: { findFirst } }
}));
vi.mock('@/lib/dao-db', () => ({ getDeploymentNetwork: vi.fn(), verifyRows: vi.fn() }));
vi.mock('@/lib/dao-config', () => ({ getDaoNetworkConfigById: async () => ({ tokenContractId: 'CTOK' }) }));

const { getGoldskyProposalDetail, getGoldskyProposalList } = await import('./goldsky');

const missingColumn = (column: string) =>
  Object.assign(new Error(`column "${column}" does not exist`), { code: 'P2022' });
const base = {
  proposalId: 'p1',
  proposalNumber: 1,
  proposer: 'GALICE',
  description: null,
  snapshotLedger: 9n,
  voteStartSeconds: 100n,
  voteEndSeconds: 200n,
  quorumVotes: { toFixed: () => '1' },
  etaSeconds: null,
  state: 'succeeded',
  forVotes: 5,
  againstVotes: 0,
  abstainVotes: 0,
  createdAt: null,
  createdLedger: 10n,
  updatedLedger: null,
  updatedAt: null,
  actions: []
};

describe('fast-track columns in the proposal reads (migration 0021)', () => {
  beforeEach(() => {
    findMany.mockReset();
    findFirst.mockReset();
    count.mockReset();
  });

  it('maps the fast-track record and when the proposal passed early', async () => {
    findFirst.mockResolvedValue({
      ...base,
      fastVotes: { toFixed: () => '5' },
      fastTrackUrgent: true,
      fastTrackReachedAt: 150n
    });
    const { proposal } = await getGoldskyProposalDetail('dao', 'p1');
    expect(proposal).toMatchObject({ fast_votes: '5', fast_track_urgent: true, fast_track_reached_at: 150 });
  });

  it('reads the detail without the columns before 0021, and without the veto columns before 0020', async () => {
    findFirst.mockRejectedValueOnce(missingColumn('fast_votes')).mockResolvedValueOnce(base);
    const { proposal } = await getGoldskyProposalDetail('dao', 'p1');
    expect(proposal).toMatchObject({ fast_votes: null, fast_track_urgent: false, fast_track_reached_at: null });
    expect(findFirst.mock.calls[1][0].omit).toEqual({
      fastVotes: true,
      fastTrackUrgent: true,
      fastTrackReachedAt: true
    });

    findFirst.mockReset();
    findFirst
      .mockRejectedValueOnce(missingColumn('fast_votes'))
      .mockRejectedValueOnce(missingColumn('vetoed_by'))
      .mockResolvedValueOnce(base);
    await getGoldskyProposalDetail('dao', 'p1');
    expect(findFirst.mock.calls[2][0].omit).toMatchObject({ vetoedBy: true, fastVotes: true });
  });

  it('keeps the vetoed status filter before 0021 and drops it only before 0020', async () => {
    findMany.mockRejectedValueOnce(missingColumn('fast_votes')).mockResolvedValueOnce([base]);
    count.mockResolvedValue(1);
    const list = await getGoldskyProposalList('dao', { status: 'vetoed' });
    expect(list.items[0]).toMatchObject({ fast_votes: null, fast_track_urgent: false });
    expect(findMany.mock.calls[1][0].where).toMatchObject({ state: 'canceled', vetoedBy: { not: null } });
    expect(findMany.mock.calls[1][0].omit).toEqual({
      fastVotes: true,
      fastTrackUrgent: true,
      fastTrackReachedAt: true
    });
  });
});

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  pending: null as null | { id: number; activatesAt: number | null },
  upToDate: false,
  canRestage: true,
  droppedRound: null as number | null,
  auth: true
}));
vi.mock('swr', () => ({
  default: () => ({
    data: {
      pending: state.pending,
      upToDate: state.upToDate,
      canRestage: state.canRestage,
      droppedRound: state.droppedRound
    },
    mutate: vi.fn()
  }),
  useSWRConfig: () => ({ mutate: vi.fn() })
}));
vi.mock('@/lib/transaction-feedback', () => ({
  useTransactionFeedback: () => ({ start: vi.fn(), success: vi.fn(), fail: vi.fn() })
}));
vi.mock('@/hooks/use-deadline-clock', () => ({ useDeadlineClock: () => 1_000 }));
vi.mock('@/lib/nqg-sync-chain', () => ({
  nqgSyncApi: vi.fn(),
  readHoldersAndScores: vi.fn(),
  readSyncStatus: vi.fn()
}));
vi.mock('@/stores/auth-session-store', () => ({
  useAuthSessionStore: () => ({
    authStatus: state.auth ? 'authenticated' : 'anonymous',
    address: state.auth ? `G${'A'.repeat(55)}` : null,
    walletNetworkIssue: null,
    walletNetworkPassphrase: 'test'
  })
}));

vi.stubGlobal('React', React);
const { FINISH_GRACE_SECONDS, NqgScoresAction, syncResultText, syncStepText } = await import('./nqg-scores-action');

const props = {
  config: { name: 'testnet', rpcUrl: 'https://rpc.test', passphrase: 'test' } as never,
  token: 'CTOKEN',
  adapter: 'CADAPTER',
  nqgSource: 'CNQG',
  onSynced: () => {}
};

describe('Bring in scores', () => {
  it('words each place a sync can stop', () => {
    expect(syncResultText({ status: 'activated', epoch: 1 })).toBe('Scores brought in. Members now have voting power.');
    // The network's clock hadn't reached the time yet, though this device's had.
    expect(syncResultText({ status: 'waiting', epoch: 1, activatesAt: 500 }, 600)).toBe(
      'Scores copied. The network hasn’t reached the end of the wait yet. Try Finish again in a minute.'
    );
    expect(syncResultText({ status: 'waiting', epoch: 1, activatesAt: 900 }, 600)).toMatch(
      /^Scores copied\. They can count from .+\. Come back then and select Finish\.$/
    );
    expect(syncResultText({ status: 'empty-epoch', epoch: 1 })).toContain('No member had a score');
    expect(syncResultText({ status: 'source-unavailable' })).toContain('hasn’t published scores');
  });

  it('describes the step the wallet is signing', () => {
    expect(syncStepText({ method: 'open_epoch' })).toBe('Starting the copy…');
    expect(syncStepText({ method: 'stage', remaining: 12 })).toBe('Copying scores (12 left after this batch)…');
    expect(syncStepText({ method: 'stage', remaining: 0 })).toBe('Copying the last scores…');
    expect(syncStepText({ method: 'activate' })).toBe('Making the scores count…');
    expect(syncStepText({ method: 'prune', remaining: 1 })).toBe(
      'Removing scores of accounts that no longer hold a membership…'
    );
  });

  it('offers to bring scores in, then to finish once they are copied, and asks for a wallet', () => {
    state.pending = null;
    expect(renderToStaticMarkup(<NqgScoresAction {...props} />)).toContain('Bring in scores');
    // Finish waits a little past the activation time, as the network's clock can run behind.
    state.pending = { id: 1, activatesAt: 1_000 - FINISH_GRACE_SECONDS + 1 };
    expect(renderToStaticMarkup(<NqgScoresAction {...props} />)).toMatch(/<button[^>]*disabled/);
    state.pending = { id: 1, activatesAt: 900 };
    const ready = renderToStaticMarkup(<NqgScoresAction {...props} />);
    expect(ready).toContain('Finish bringing in scores');
    expect(ready).toContain('Select Finish to make them count.');
    state.pending = { id: 1, activatesAt: 5_000 };
    const early = renderToStaticMarkup(<NqgScoresAction {...props} />);
    expect(early).toContain('Come back then and select Finish.');
    expect(early).toMatch(/<button[^>]*disabled/);
    state.auth = false;
    state.pending = null;
    expect(renderToStaticMarkup(<NqgScoresAction {...props} />)).toContain('Connect a wallet');
    state.auth = true;
  });

  it('after launch, offers each new round, and nothing when NQG has none', () => {
    state.pending = null;
    state.upToDate = false;
    const fresh = renderToStaticMarkup(<NqgScoresAction {...props} mode="manage" />);
    expect(fresh).toContain('Bring in new scores');
    expect(fresh).toContain('When NQG publishes a new round, anyone can bring it in.');
    expect(fresh).not.toMatch(/<button[^>]*disabled/);
    state.upToDate = true;
    const current = renderToStaticMarkup(<NqgScoresAction {...props} mode="manage" />);
    expect(current).toContain('Up to date: NQG’s latest round already counts.');
    expect(current).toMatch(/<button[^>]*disabled/);
    state.upToDate = false;
  });

  it('in setup, offers to copy the round that already counts again', () => {
    state.pending = null;
    state.upToDate = true;
    const setup = renderToStaticMarkup(<NqgScoresAction {...props} />);
    expect(setup).toContain('Copy scores again');
    expect(setup).toContain('Minted founder tokens since the scores were copied?');
    expect(setup).not.toMatch(/<button[^>]*disabled/);
    state.upToDate = false;
  });

  it('does not offer to copy again on an adapter from before the restage rule', () => {
    state.pending = null;
    state.upToDate = true;
    state.canRestage = false;
    const older = renderToStaticMarkup(<NqgScoresAction {...props} />);
    expect(older).not.toContain('Copy scores again');
    expect(older).not.toContain('Minted founder tokens since the scores were copied?');
    expect(older).toContain('Up to date: NQG’s latest round already counts.');
    expect(older).toMatch(/<button[^>]*disabled/);
    state.canRestage = true;
    state.upToDate = false;
  });

  it('after a vote dropped NQG’s latest round, says so instead of "Up to date" (NQG-01)', () => {
    state.pending = null;
    state.upToDate = true;
    state.droppedRound = 4;
    const html = renderToStaticMarkup(<NqgScoresAction {...props} mode="manage" />);
    expect(html).toContain('NQG round 4 was dropped by a vote');
    expect(html).not.toContain('Up to date');
    expect(html).toMatch(/<button[^>]*disabled/);
    state.droppedRound = null;
    state.upToDate = false;
  });

  it('before launch, a dropped round that Copy scores again can restage isn’t called final', () => {
    state.pending = null;
    state.upToDate = true;
    state.canRestage = true;
    state.droppedRound = 4;
    const html = renderToStaticMarkup(<NqgScoresAction {...props} mode="setup" />);
    expect(html).toContain('NQG round 4 was dropped by a vote. Before launch you can still copy it again');
    expect(html).not.toContain('won’t be copied again');
    expect(html).toContain('Copy scores again');
    state.droppedRound = null;
    state.upToDate = false;
  });
});

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const ADAPTER = `C${'A'.repeat(55)}`;
const state = vi.hoisted(() => ({
  source: null as null | { address: string; isToken: boolean; decimals: number },
  nqg: null as null | { source: string; activationDelay: number; activeEpoch: number | null },
  nqgError: undefined as Error | undefined
}));
vi.mock('@/lib/vote-source', () => ({
  useVoteSource: () => ({ voteSource: state.source, error: undefined }),
  useNqgAdapter: () => ({ data: state.nqg, error: state.nqgError, isValidating: false, mutate: vi.fn() })
}));
vi.mock('./nqg-epoch-note', () => ({
  NqgEpochNote: ({ adapter }: { adapter: string }) => <div>epoch note ({adapter})</div>
}));
vi.mock('../launch/nqg-scores-action', () => ({
  NqgScoresAction: ({ mode }: { mode: string }) => <div>scores action ({mode})</div>
}));

vi.stubGlobal('React', React);
const { VoteSourceCard } = await import('./vote-source-card');
const config = { name: 'testnet', rpcUrl: 'https://rpc.test', passphrase: 'test', tokenContractId: 'CTOKEN' } as never;

describe('VoteSourceCard', () => {
  it('lets anyone bring in new NQG rounds on an NQG tribe', () => {
    state.source = { address: ADAPTER, isToken: false, decimals: 9 };
    state.nqg = { source: `C${'B'.repeat(55)}`, activationDelay: 86_400, activeEpoch: 2 };
    const html = renderToStaticMarkup(<VoteSourceCard config={config} />);
    expect(html).toContain('Neural Quorum Governance');
    expect(html).toContain('scores action (manage)');
    expect(html).toContain(`epoch note (${ADAPTER})`);
  });

  it('has no scores action for a token-weighted tribe or another vote source', () => {
    state.nqg = null;
    state.source = { address: 'CTOKEN', isToken: true, decimals: 0 };
    expect(renderToStaticMarkup(<VoteSourceCard config={config} />)).not.toContain('scores action');
    state.source = { address: ADAPTER, isToken: false, decimals: 0 };
    expect(renderToStaticMarkup(<VoteSourceCard config={config} />)).not.toContain('scores action');
  });

  it('says when the vote source can’t be read, instead of calling it another kind', () => {
    state.nqg = null;
    state.nqgError = new Error('RPC unavailable');
    state.source = { address: ADAPTER, isToken: false, decimals: 9 };
    const html = renderToStaticMarkup(<VoteSourceCard config={config} />);
    expect(html).toContain('couldn&#x27;t be read right now');
    expect(html).toContain('Try again');
    expect(html).not.toContain('approved vote source');
    state.nqgError = undefined;
  });
});

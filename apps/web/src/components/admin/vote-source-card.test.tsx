import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const ADAPTER = `C${'A'.repeat(55)}`;
const state = vi.hoisted(() => ({
  source: null as null | { address: string; isToken: boolean; decimals: number },
  nqg: null as null | { source: string; activationDelay: number; activeEpoch: number | null }
}));
vi.mock('@/lib/vote-source', () => ({
  useVoteSource: () => ({ voteSource: state.source, error: undefined }),
  useNqgAdapter: () => ({ data: state.nqg, mutate: vi.fn() })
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
  });

  it('has no scores action for a token-weighted tribe or another vote source', () => {
    state.nqg = null;
    state.source = { address: 'CTOKEN', isToken: true, decimals: 0 };
    expect(renderToStaticMarkup(<VoteSourceCard config={config} />)).not.toContain('scores action');
    state.source = { address: ADAPTER, isToken: false, decimals: 0 };
    expect(renderToStaticMarkup(<VoteSourceCard config={config} />)).not.toContain('scores action');
  });
});

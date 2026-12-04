import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  source: null as null | { address: string; isToken: boolean; decimals: number },
  epochs: null as unknown,
  read: [] as Array<string | null>
}));
vi.mock('@/lib/vote-source', () => ({
  useVoteSource: () => ({ voteSource: state.source }),
  useNqgEpochs: (_config: unknown, address: string | null) => {
    state.read.push(address);
    return { data: address ? state.epochs : undefined };
  }
}));

vi.stubGlobal('React', React);
const { NqgEpochNote } = await import('./nqg-epoch-note');
const config = {
  rpcUrl: 'https://rpc.test',
  passphrase: 'test',
  governorContractId: 'CGOV',
  tokenContractId: 'CTOKEN'
};
const now = Math.floor(Date.now() / 1000);

describe('NqgEpochNote', () => {
  it('shows the counted round’s age for an NQG tribe', () => {
    state.source = { address: 'CADAPTER', isToken: false, decimals: 9 };
    state.epochs = { active: { id: 1, round: 3, copiedAt: now - 2 * 86_400 - 100 }, pending: null };
    const html = renderToStaticMarkup(<NqgEpochNote config={config} />);
    expect(html).toContain('Voting power comes from NQG round 3, copied in 2 days ago.');
    expect(state.read.at(-1)).toBe('CADAPTER');
  });

  it('reads nothing for a token-weighted tribe', () => {
    state.source = { address: 'CTOKEN', isToken: true, decimals: 0 };
    expect(renderToStaticMarkup(<NqgEpochNote config={config} />)).toBe('');
    expect(state.read.at(-1)).toBeNull();
  });

  it('uses the adapter it is given', () => {
    state.source = null;
    state.epochs = { active: null, pending: null };
    expect(renderToStaticMarkup(<NqgEpochNote config={config} adapter="CGIVEN" />)).toContain(
      'No NQG scores count yet'
    );
    expect(state.read.at(-1)).toBe('CGIVEN');
  });

  it('leaves out a copy in progress when asked, for places that show the sync action', () => {
    state.epochs = { active: null, pending: { id: 2, round: 5, activatesAt: null } };
    expect(renderToStaticMarkup(<NqgEpochNote config={config} adapter="CGIVEN" />)).toContain('NQG round 5');
    expect(
      renderToStaticMarkup(<NqgEpochNote config={config} adapter="CGIVEN" copyInProgress={false} />)
    ).not.toContain('NQG round 5');
  });
});

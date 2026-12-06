import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const MEMBER = `G${'M'.repeat(55)}`;
const state = vi.hoisted(() => ({ source: undefined as undefined | { isToken: boolean } }));

vi.mock('@/contexts/dao-context', () => ({
  useDaoContext: () => ({ daoConfig: { tokenContractId: 'CTOKEN' }, routeId: 'nqg-tribe' })
}));
vi.mock('@/lib/vote-source', () => ({ useVoteSource: () => ({ data: state.source }) }));
vi.mock('@/lib/goldsky-queries', () => ({
  useGoldskyMemberList: () => ({
    data: {
      total: 1,
      items: [{ address: MEMBER, voting_power: '1', owned_token_count: '1', delegated_to: MEMBER }]
    },
    error: undefined,
    isLoading: false,
    mutate: vi.fn()
  })
}));
vi.mock('@/lib/treasury-queries', () => ({ useTreasuryBalances: () => ({}) }));

vi.stubGlobal('React', React);
const { MemberPanel } = await import('./proposal-context-rail');

describe('the composer’s Members reference', () => {
  beforeEach(() => {
    state.source = undefined;
  });

  it('shows token votes on a token-weighted tribe', () => {
    state.source = { isToken: true };
    const html = renderToStaticMarkup(<MemberPanel daoTokenAddress="CTOKEN" />);
    expect(html).toContain('1 vote');
  });

  it('shows tokens, not the index’s token votes, on a tribe that votes with NQG scores', () => {
    state.source = { isToken: false };
    const html = renderToStaticMarkup(<MemberPanel daoTokenAddress="CTOKEN" />);
    expect(html).toContain('1 token');
    expect(html).not.toContain('1 vote');
    expect(html).toContain('open a member to see theirs');
    expect(html).toContain(`/dao/nqg-tribe/members/${MEMBER}`);
  });
});

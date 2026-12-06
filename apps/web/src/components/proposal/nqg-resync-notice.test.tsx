import { describe, expect, it } from 'vitest';

import { ProposalState } from '@/lib/proposal-state';

import { nqgResyncCopy } from './nqg-resync-notice';

describe('the NQG re-sync notice on membership proposals', () => {
  it('asks for a new copy once a membership proposal runs', () => {
    expect(nqgResyncCopy('now', ProposalState.Active)?.title).toBe(
      'This proposal changes who holds a membership. Bring in NQG scores again once it runs.'
    );
    expect(nqgResyncCopy('now', ProposalState.Executed)?.title).toBe(
      'This proposal changed who holds a membership. Bring in NQG scores again.'
    );
    expect(nqgResyncCopy('later', ProposalState.Queued)?.title).toContain('opens a way to join');
    expect(nqgResyncCopy('later', ProposalState.Executed)?.title).toContain('opened a way to join');
  });

  it('explains what changes and where to bring scores in', () => {
    const { description } = nqgResyncCopy('now', ProposalState.Pending)!;
    expect(description).toContain('only from the next copy of NQG scores');
    expect(description).toContain('from Voting rules');
    expect(description).toContain('copying the current round again takes its own proposal');
  });

  it('says nothing for a proposal that never runs, or one that changes no membership', () => {
    for (const state of [ProposalState.Defeated, ProposalState.Canceled, ProposalState.Expired])
      expect(nqgResyncCopy('now', state)).toBeNull();
    expect(nqgResyncCopy(null, ProposalState.Executed)).toBeNull();
  });
});

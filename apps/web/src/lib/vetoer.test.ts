import { describe, expect, it } from 'vitest';

import { proposalDisplayLabel, ProposalState, proposalStateDisplay, proposalStateTone } from './proposal-state';
import { canVeto, vetoerExpired } from './vetoer';

const VETOER = 'GBVETOER';

describe('vetoer', () => {
  it('can veto only before its end date', () => {
    const state = { vetoer: VETOER, until: 2_000, pending: null };
    expect(canVeto(state, VETOER, 1_999_999)).toBe(true);
    expect(vetoerExpired(state, 2_000_000)).toBe(true);
    expect(canVeto(state, VETOER, 2_000_000)).toBe(false);
  });

  it('never expires without an end date, and only the vetoer can veto', () => {
    const state = { vetoer: VETOER, until: null, pending: null };
    expect(canVeto(state, VETOER, Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(canVeto(state, 'GSOMEONE', 0)).toBe(false);
    expect(canVeto(state, undefined, 0)).toBe(false);
    expect(canVeto({ vetoer: null, until: null, pending: { vetoer: VETOER, until: null } }, VETOER, 0)).toBe(false);
    expect(canVeto(null, VETOER, 0)).toBe(false);
  });

  it('labels a vetoed proposal Vetoed, and a proposer’s cancel Cancelled', () => {
    expect(proposalDisplayLabel(ProposalState.Canceled, VETOER)).toBe('Vetoed');
    expect(proposalDisplayLabel(ProposalState.Canceled, null)).toBe('Canceled');
    // Only a Canceled proposal can be vetoed: a stray address on another state changes nothing.
    expect(proposalDisplayLabel(ProposalState.Executed, VETOER)).toBe('Executed');
    expect(proposalStateDisplay('Vetoed')).toBe('Vetoed');
    expect(proposalStateDisplay('Canceled')).toBe('Cancelled');
    expect(proposalStateTone('Vetoed')).toBe('danger');
  });
});

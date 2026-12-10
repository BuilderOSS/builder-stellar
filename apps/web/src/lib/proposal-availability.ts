import { ProposalState, type ProposalState as State } from '@/lib/proposal-state';

/**
 * Whether any vote (for, against or abstain) has been counted. The Governor refuses `cancel` once
 * one has (`ProposalNotCancellable`). An unreadable tally counts as a vote, so cancel stays hidden.
 */
export function hasVotes(tally: { for_votes: string; against_votes: string; abstain_votes: string }) {
  try {
    return [tally.for_votes, tally.against_votes, tally.abstain_votes].some((value) => BigInt(value || '0') > 0n);
  } catch {
    return true;
  }
}

export function proposalActionAvailability(
  detail: {
    state: State | null;
    stateSource: 'chain' | 'indexed';
    proposer: string;
    vote_end: number;
    eta: number;
    expiresAt: number | null;
    for_votes: string;
    against_votes: string;
    abstain_votes: string;
  },
  nowMs: number,
  source: string | null | undefined
) {
  const live = detail.stateSource === 'chain' && !!source;
  const unexpired = !!detail.expiresAt && nowMs < detail.expiresAt * 1000;
  return {
    vote: live && detail.state === ProposalState.Active && detail.vote_end > 0 && nowMs < detail.vote_end * 1000,
    // Only the proposer, before anyone has voted (the indexed tally).
    cancel:
      live &&
      source === detail.proposer &&
      !hasVotes(detail) &&
      (detail.state === ProposalState.Pending ||
        (detail.state === ProposalState.Active && nowMs < detail.vote_end * 1000)),
    // Caller supplies the transaction fee, not ownership/approval authority.
    queue: live && detail.state === ProposalState.Succeeded && unexpired,
    execute: live && detail.state === ProposalState.Queued && detail.eta > 0 && nowMs >= detail.eta * 1000 && unexpired
  };
}

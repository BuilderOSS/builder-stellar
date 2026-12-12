import type { ProposalFastTrackInfo } from '@/lib/fast-track';
import type { ProposalCallArgs } from '@/lib/proposal-call';
import type { ProposalExecutionReceipt } from '@/lib/proposal-execution-receipt';
import type { ProposalMetadata } from '@/lib/proposal-metadata';
import type { ProposalState } from '@/lib/proposal-state';

export type ProposalDetail = {
  proposalId: string;
  proposalNumber: number;
  metadata: ProposalMetadata;
  proposer: string;
  description: string;
  targets: string[];
  functions: string[];
  args: ProposalCallArgs;
  /** Each action's arguments as XDR-JSON ScVals, with their types; null before migration 0019. */
  argsTyped?: unknown[] | null;
  vote_end: number;
  vote_snapshot: number;
  vote_start: number;
  eta: number;
  deadline: number;
  state: ProposalState | null;
  stateSource: 'chain' | 'indexed';
  voteStartSource: 'chain' | 'indexed' | 'unavailable';
  etaSource: 'chain' | 'indexed' | 'unavailable';
  expiresAt: number | null;
  for_votes: string;
  against_votes: string;
  abstain_votes: string;
  executionReceipt: ProposalExecutionReceipt | null;
  executionReceiptStatus: 'available' | 'pending' | 'unavailable' | 'not-applicable';
  label: string;
  quorumVotes: string | null;
  /** Who vetoed it (indexed ProposalVetoed): the vetoer, or the Treasury when members vetoed it by vote (`vetoedByTribe`); null otherwise. */
  vetoedBy?: string | null;
  /** True when the members vetoed it by vote (the Treasury called `veto`). */
  vetoedByTribe?: boolean;
  /** Its fast-track record (indexed ProposalFastTracked and FastTrackReached); null without one or before migration 0021. */
  fastTrack?: ProposalFastTrackInfo | null;
};

export type ProposalVoteItem = {
  id: string;
  proposalId: string;
  voter: string;
  support: number;
  weight: string;
  reason: string;
  ledger: number;
  timestamp: number;
  txHash: string;
  contractId: string;
};

export type ProposalListItem = {
  proposalId: string;
  proposalNumber: number;
  metadata: ProposalMetadata;
  state: ProposalState | null;
  stateLabel: string;
  ledger: number;
  timestamp: number;
  txHash: string;
  contractId: string;
  voteTotals: {
    forVotes: string;
    againstVotes: string;
    abstainVotes: string;
  } | null;
};

export type ProposalListResponse = {
  items: ProposalListItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  generatedAt: string;
  message?: string;
  /** 'chain' when the indexer was unavailable and the list came from Governor state (no titles or totals). */
  source?: 'indexer' | 'chain';
};

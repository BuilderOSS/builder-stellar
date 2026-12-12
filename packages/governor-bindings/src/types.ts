import {Address, xdr} from '@stellar/stellar-sdk';

    /**
 * Governor-specific errors (block `common::error::codes::GOVERNOR`).
 * Lifecycle errors shared with OpenZeppelin's governor (proposal not found,
 * not active, already executed, ...) keep their library codes (4200s; 5000s before 0.7.0).
 */
export const CustomGovernorError = {
  /**
   * Queue delay below `MIN_QUEUE_DELAY`
   */
  7501 : { message: "InvalidQueueDelay" },
  /**
   * Proposal threshold is zero or exceeds the voting supply at the
   * previous ledger
   */
  7502 : { message: "InvalidProposalThreshold" },
  /**
   * Quorum basis points outside `1..=common::MAX_QUORUM_BPS` (1 to 5,000)
   */
  7503 : { message: "InvalidQuorumBps" },
  /**
   * Voting delay below `MIN_VOTING_DELAY`
   */
  7504 : { message: "InvalidVotingDelay" },
  /**
   * Voting period below `MIN_VOTING_PERIOD`
   */
  7505 : { message: "InvalidVotingPeriod" },
  /**
   * `launch` treasury differs from the treasury wired at construction
   */
  7506 : { message: "TreasuryMismatch" },
  /**
   * `execute` is disabled; call `treasury.execute` instead
   */
  7507 : { message: "UseTreasuryExecute" },
  /**
   * Proposal has more than `MAX_PROPOSAL_ACTIONS` actions
   */
  7508 : { message: "TooManyActions" },
  /**
   * Voting delay above `MAX_VOTING_DELAY` (30 days)
   */
  7509 : { message: "VotingDelayTooLong" },
  /**
   * Voting period above `MAX_VOTING_PERIOD` (30 days)
   */
  7510 : { message: "VotingPeriodTooLong" },
  /**
   * Queue delay above `MAX_QUEUE_DELAY` (30 days)
   */
  7511 : { message: "QueueDelayTooLong" },
  /**
   * The voter had no voting power at the proposal snapshot
   */
  7512 : { message: "ZeroVotingWeight" },
  /**
   * The proposal is queued but its ETA has not been reached
   */
  7513 : { message: "ProposalNotReady" },
  /**
   * Comment body is empty
   */
  7514 : { message: "CommentEmpty" },
  /**
   * Comment body or vote reason exceeds `MAX_PROPOSAL_COMMENT_LENGTH`
   */
  7515 : { message: "CommentTooLong" },
  /**
   * A proposal action calls this Governor's `consume`. Only
   * `treasury.execute` consumes a proposal, and only the one it runs
   */
  7516 : { message: "CannotConsume" },
  /**
   * The proposal's `mint` and `batch_mint` actions, with its other
   * actions, would publish more contract events than one
   * `treasury.execute` allows (`common::EXECUTION_EVENT_BUDGET`); split
   * them over several proposals
   */
  7517 : { message: "MintsTooLarge" },
  /**
   * The stored data layout differs from the one this code expects: a
   * migration is due (anyone may call `migrate`), or the code is older
   * than the data
   */
  7518 : { message: "StorageVersionMismatch" },
  /**
   * The description ends with `#proposer=<address>` naming an address
   * other than the proposer
   */
  7519 : { message: "ProposerMismatch" },
  /**
   * `veto` by the vetoer path, or `renounce_vetoer`, with no vetoer set
   */
  7520 : { message: "NoVetoer" },
  /**
   * `veto` at or after the vetoer's sunset (`vetoer_until`)
   */
  7521 : { message: "VetoerExpired" },
  /**
   * `veto` of a proposal that is Defeated, Expired, Executed or
   * already Canceled
   */
  7522 : { message: "ProposalNotVetoable" },
  /**
   * `set_vetoer` with a missing sunset, one not after now, or one more than
   * `MAX_VETOER_TERM` (365 days) ahead; or `accept_vetoer` after the
   * nominated sunset has passed
   */
  7523 : { message: "InvalidVetoerSunset" },
  /**
   * `accept_vetoer` with no vetoer waiting to accept
   */
  7524 : { message: "NoPendingVetoer" },
  /**
   * `veto` by an address that is neither the vetoer nor the Treasury
   */
  7525 : { message: "NotVetoer" },
  /**
   * `propose_urgent` while the fast track is off
   */
  7526 : { message: "FastTrackOff" },
  /**
   * A fast track whose `threshold_bps` is outside
   * `common::fast_track::FAST_TRACK_MIN_BPS..=10_000`
   */
  7527 : { message: "InvalidFastTrackBps" },
  /**
   * A fast track whose voting delay or period is outside the governance
   * timing bounds, or whose queue delay is outside
   * `common::fast_track::FAST_QUEUE_DELAY_MIN..=MAX_QUEUE_DELAY`
   */
  7528 : { message: "InvalidFastTrackTiming" },
  /**
   * While the fast track is on, `veto` or `set_vetoer(Some)` by the
   * Treasury from a proposal made without a fast-track record (made while
   * the fast track was off, or a normal proposal with early decision off)
   */
  7529 : { message: "VetoNotFastTrack" },
  /**
   * While the fast track is on, `veto` or `set_vetoer(Some)` by the
   * Treasury from a proposal whose For votes did not reach its threshold,
   * or whose For and Abstain votes did not reach its quorum
   */
  7530 : { message: "VetoBelowThreshold" },
  /**
   * `propose_urgent` with a description that does not end with
   * `#proposer=<proposer>`
   */
  7531 : { message: "UrgentNeedsProposer" }
}

/**
 * Emitted whenever the active vetoer or its sunset changes: by
 * `accept_vetoer`, by `set_vetoer(None, ..)` (removal), and by
 * `renounce_vetoer`. `None` is no vetoer, or no sunset.
 */
export interface VetoerChangedEvent {
  name: "VetoerChanged";
  data: {
    old_vetoer?: string | null;
    new_vetoer?: string | null;
    until?: bigint | null;
  };
}

/**
 * Emitted by `queue`. `eta` is the unix time (seconds) from which
 * `treasury.execute` can run the proposal, until 14 days after it.
 *
 * The name is OpenZeppelin's (`ProposalQueued { proposal_id, eta: u32 }`,
 * a ledger number), but this event's `eta` is a `u64` timestamp in
 * seconds. OpenZeppelin's event is never emitted by this contract; decode
 * this one with this contract's spec. Kept rather than renamed, as indexers
 * already read it.
 */
export interface ProposalQueuedEvent {
  name: "ProposalQueued";
  data: {
    proposal_id: Uint8Array;
    eta?: bigint;
  };
}

/**
 * Emitted by `veto`, after OpenZeppelin's `ProposalCancelled` for the same
 * proposal. The stored state is `Canceled` (OpenZeppelin's state enum has no
 * `Vetoed`); indexers use this event to show the proposal as vetoed.
 * `vetoed_by` is the vetoer, or the Treasury when a passed proposal vetoed
 * it (`by_tribe`).
 */
export interface ProposalVetoedEvent {
  name: "ProposalVetoed";
  data: {
    proposal_id: Uint8Array;
    vetoed_by?: string;
    by_tribe?: boolean;
  };
}

/**
 * Emitted by `set_vetoer` when it names a vetoer, who must then call
 * `accept_vetoer`. `until` is the sunset (unix seconds) it would take on.
 */
export interface VetoerNominatedEvent {
  name: "VetoerNominated";
  data: {
    changed_by: string;
    pending?: string;
    until?: bigint | null;
  };
}

/**
 * Emitted when the fast track changes: by the constructor when a tribe starts
 * with one, and by `set_fast_track`. `None` is off.
 */
export interface FastTrackChangedEvent {
  name: "FastTrackChanged";
  data: {
    changed_by: string;
    old?: FastTrack | null;
    new?: FastTrack | null;
  };
}

/**
 * Emitted by the `cast_vote` that makes a proposal pass early: For reached
 * its `fast_votes` and For plus Abstain its quorum. Voting closes with it.
 */
export interface FastTrackReachedEvent {
  name: "FastTrackReached";
  data: {
    proposal_id: Uint8Array;
    for_votes?: bigint;
    at?: bigint;
  };
}

/**
 * Emitted once when the Manager launches the governor (Setup -> Live).
 */
export interface GovernorLaunchedEvent {
  name: "GovernorLaunched";
  data: {
    treasury: string;
  };
}

/**
 * Emitted by `set_quorum_bps` (basis points). `changed_by` is the admin.
 *
 * OpenZeppelin's `set_quorum`, which the setter calls, also emits its own
 * `QuorumChanged { old_quorum, new_quorum }` with the same values as `u128`,
 * so one change produces both events. Indexers should read one of them.
 */
export interface QuorumBpsChangedEvent {
  name: "QuorumBpsChanged";
  data: {
    changed_by: string;
    old_value?: number;
    new_value?: number;
  };
}

/**
 * Emitted by `comment`: a comment on a proposal, by an author who
 * authorized it. Event-only: the body is never stored on-chain.
 */
export interface ProposalCommentedEvent {
  name: "ProposalCommented";
  data: {
    proposal_id: Uint8Array;
    author: string;
    body?: string;
  };
}

/**
 * Emitted by `propose` next to OpenZeppelin's `ProposalCreated`.
 *
 * `vote_start` / `vote_end` are unix timestamps (seconds); `snapshot_ledger`
 * is the ledger voting power and voting supply are read at; `quorum_votes` is
 * the For + Abstain total the proposal needs. Quorum is fully determined at
 * proposal time because the snapshot precedes the proposal.
 */
export interface ProposalScheduledEvent {
  name: "ProposalScheduled";
  data: {
    proposal_id: Uint8Array;
    vote_start?: bigint;
    vote_end?: bigint;
    snapshot_ledger?: number;
    quorum_votes?: bigint;
  };
}

/**
 * Emitted by `set_queue_delay` (seconds). `changed_by` is the admin.
 */
export interface QueueDelayChangedEvent {
  name: "QueueDelayChanged";
  data: {
    changed_by: string;
    old_value?: number;
    new_value?: number;
  };
}

/**
 * Emitted by `set_voting_delay` (seconds). `changed_by` is the admin.
 */
export interface VotingDelayChangedEvent {
  name: "VotingDelayChanged";
  data: {
    changed_by: string;
    old_value?: number;
    new_value?: number;
  };
}

/**
 * Emitted once, by the constructor, with every setting the Governor starts
 * with. `token_contract` is the vote source (the Token or an adapter).
 */
export interface GovernorInitializedEvent {
  name: "GovernorInitialized";
  data: {
    admin: string;
    token_contract?: string;
    treasury_contract?: string;
    voting_delay?: number;
    voting_period?: number;
    queue_delay?: number;
    proposal_threshold?: bigint;
    quorum_bps?: number;
  };
}

/**
 * Emitted by `propose` and `propose_urgent` when they write a fast-track
 * record: the For votes the proposal needs to pass early, and whether it is
 * urgent (urgent proposals pass only at the threshold).
 */
export interface ProposalFastTrackedEvent {
  name: "ProposalFastTracked";
  data: {
    proposal_id: Uint8Array;
    fast_votes?: bigint;
    urgent?: boolean;
  };
}

/**
 * Emitted by `set_voting_period` (seconds). `changed_by` is the admin.
 */
export interface VotingPeriodChangedEvent {
  name: "VotingPeriodChanged";
  data: {
    changed_by: string;
    old_value?: number;
    new_value?: number;
  };
}

/**
 * Emitted when a pending nomination is cleared without being accepted: by
 * `launch` (a setup nomination lapses there) or by `set_vetoer(None)`.
 * `vetoer` is the address that had been named.
 */
export interface VetoerNominationClearedEvent {
  name: "VetoerNominationCleared";
  data: {
    vetoer?: string;
  };
}

/**
 * Emitted by `set_proposal_threshold` (votes). `changed_by` is the admin.
 */
export interface ProposalThresholdChangedEvent {
  name: "ProposalThresholdChanged";
  data: {
    changed_by: string;
    old_value?: bigint;
    new_value?: bigint;
  };
}

/**
 * `proposal(id)`: the stored core plus the state computed now.
 */
export interface ProposalInfo {
  /**
   * Unix seconds from which `treasury.execute` can run it; 0 until queued.
   */
  eta: bigint;
  /**
   * The proposal id: the hash of its actions and description.
   */
  id: Uint8Array;
  /**
   * The account that made the proposal.
   */
  proposer: string;
  /**
   * For + Abstain votes the proposal needs (fixed at creation).
   */
  quorum: bigint;
  /**
   * Creation order (`proposal_ids` lists by it).
   */
  seq: number;
  /**
   * The state now, computed from the stored state and the clock.
   */
  state: ProposalState;
  /**
   * Unix seconds when voting closes.
   */
  vote_end: bigint;
  /**
   * The ledger votes and the quorum supply are read at (before `propose`).
   */
  vote_snapshot: number;
  /**
   * Unix seconds when voting opens.
   */
  vote_start: bigint;
}

/**
 * A vetoer named by the admin and waiting to accept (`pending_vetoer`).
 */
export interface PendingVetoer {
  /**
   * The sunset it takes on when it accepts, in unix seconds; `None` for
   * no sunset.
   */
  until: bigint | null;
  /**
   * The address that must call `accept_vetoer`.
   */
  vetoer: string;
}

/**
 * A proposal's fast-track record, fixed when it is made
 * (`proposal_fast_track`).
 */
export interface ProposalFastTrack {
  /**
   * Queue delay if it reaches the threshold: the fast queue delay, capped
   * at the normal one, when it was made.
   */
  fast_queue_delay: number;
  /**
   * For votes needed to pass early: `max(1, ceil(supply * threshold_bps /
   * 10_000))` of the voting supply at the snapshot.
   */
  fast_votes: bigint;
  /**
   * Made with `propose_urgent`: passes only at the threshold.
   */
  urgent: boolean;
}

/**
 * A tribe's fast track. Absent (`None`) means off: no urgent proposals and no
 * early decision.
 */
export interface FastTrack {
  /**
   * Whether a normal proposal that reaches the threshold also passes at
   * once. Off by default in the app: it closes voting early.
   */
  early_decision: boolean;
  /**
   * Queue delay for a proposal that reached the threshold, in seconds
   * (at least `FAST_QUEUE_DELAY_MIN`).
   */
  queue_delay: number;
  /**
   * For votes needed, in basis points of the voting supply at the proposal's
   * snapshot (`FAST_TRACK_MIN_BPS..=10_000`).
   */
  threshold_bps: number;
  /**
   * Notice before an urgent proposal's vote opens, in seconds.
   */
  voting_delay: number;
  /**
   * Length of an urgent proposal's vote, in seconds.
   */
  voting_period: number;
}

/**
 * Emitted by [`handoff`]. The emitting contract address is the event's contract id.
 *
 * Same shape as the Manager's own `AdminChanged`, so indexers decode both
 * with one schema.
 */
export interface AdminChangedEvent {
  name: "AdminChanged";
  data: {
    /**
     * The admin before the handoff (the launch admin).
     */
    old_admin: string;
    /**
     * The admin after it (the Treasury).
     */
    new_admin: string;
  };
}

/**
 * Errors shared by all module contracts (block `codes::COMMON`).
 */
export const CommonError = {
  /**
   * Operation requires the module to be live (launched).
   */
  7001 : { message: "NotLive" },
  /**
   * Operation is only valid during setup; the module is already live.
   */
  7002 : { message: "AlreadyLive" },
  /**
   * Manager address missing from storage.
   */
  7003 : { message: "ManagerNotSet" },
  /**
   * `CurrentHash` missing from storage.
   */
  7004 : { message: "CurrentHashNotSet" },
  /**
   * `from_hash` does not equal the stored `CurrentHash`.
   */
  7005 : { message: "HashMismatch" },
  /**
   * Manager did not approve this upgrade path.
   */
  7006 : { message: "UpgradeNotApproved" },
  /**
   * Manager has no registry entry for the requested hash.
   */
  7007 : { message: "ImplementationNotFound" },
  /**
   * Module admin missing from storage.
   */
  7008 : { message: "AdminNotSet" },
  /**
   * The Manager's own `CurrentManagerVersion` missing from storage.
   */
  7009 : { message: "VersionNotSet" },
  /**
   * Treasury address missing from storage.
   */
  7010 : { message: "TreasuryNotSet" },
  /**
   * Governor address missing from storage.
   */
  7011 : { message: "GovernorNotSet" },
  /**
   * `migrate` called while the stored layout is already current.
   */
  7012 : { message: "NothingToMigrate" },
  /**
   * `StorageVersion` missing from storage.
   */
  7013 : { message: "StorageVersionNotSet" },
  /**
   * `migrate` called on a stored layout older than the running code can
   * migrate from (more than one step back for `upgrade::migrate`).
   */
  7014 : { message: "MigrationUnsupported" }
}

/**
 * Emitted by [`migrate`] when the stored layout moves forward. The emitting
 * contract address is the event's contract id.
 */
export interface MigratedEvent {
  name: "Migrated";
  data: {
    /**
     * The layout version before the migration.
     */
    from_storage_version?: number;
    /**
     * The layout version after it (the code's `STORAGE_VERSION`).
     */
    to_storage_version?: number;
  };
}

/**
 * Emitted by `apply`. The emitting contract address is the event's contract id.
 */
export interface UpgradedEvent {
  name: "Upgraded";
  data: {
    /**
     * The code hash before the upgrade.
     */
    from_hash: Uint8Array;
    /**
     * The code hash after it.
     */
    to_hash: Uint8Array;
    /**
     * The registry's release version for `to_hash`.
     */
    version?: string;
  };
}

/**
 * Event emitted when a vote is cast.
 */
export interface VoteCastEvent {
  name: "VoteCast";
  data: {
    voter: string;
    proposal_id: Uint8Array;
    /**
     * The type of vote cast.
     */
    vote_type?: number;
    /**
     * The voting power used.
     */
    weight?: bigint;
    /**
     * The voter's explanation for their vote.
     */
    reason?: string;
  };
}

/**
 * Errors that can occur in governor operations.
 */
export const GovernorError = {
  /**
   * The proposal was not found.
   */
  4200 : { message: "ProposalNotFound" },
  /**
   * The proposal already exists.
   */
  4201 : { message: "ProposalAlreadyExists" },
  /**
   * The proposer does not have enough voting power.
   */
  4202 : { message: "InsufficientProposerVotes" },
  /**
   * The proposal contains no actions.
   */
  4203 : { message: "EmptyProposal" },
  /**
   * The targets, functions, and args vectors have different lengths.
   */
  4204 : { message: "InvalidProposalLength" },
  /**
   * The proposal is not in the active state.
   */
  4205 : { message: "ProposalNotActive" },
  /**
   * The proposal has not succeeded.
   */
  4206 : { message: "ProposalNotSuccessful" },
  /**
   * The proposal has not been queued.
   */
  4207 : { message: "ProposalNotQueued" },
  /**
   * The proposal has already been executed.
   */
  4208 : { message: "ProposalAlreadyExecuted" },
  /**
   * The proposal is in a non-cancellable state (`Canceled`, `Expired`, or
   * `Executed`).
   */
  4209 : { message: "ProposalNotCancellable" },
  /**
   * The voting delay has not been set.
   */
  4210 : { message: "VotingDelayNotSet" },
  /**
   * The voting period has not been set.
   */
  4211 : { message: "VotingPeriodNotSet" },
  /**
   * The proposal threshold has not been set.
   */
  4212 : { message: "ProposalThresholdNotSet" },
  /**
   * The name has not been set.
   */
  4213 : { message: "NameNotSet" },
  /**
   * The version has not been set.
   */
  4214 : { message: "VersionNotSet" },
  /**
   * Arithmetic overflow occurred.
   */
  4215 : { message: "MathOverflow" },
  /**
   * The account has already voted on this proposal.
   */
  4216 : { message: "AlreadyVoted" },
  /**
   * The vote type is invalid (must be 0, 1, or 2).
   */
  4217 : { message: "InvalidVoteType" },
  /**
   * The quorum has not been set.
   */
  4218 : { message: "QuorumNotSet" },
  /**
   * The token contract has already been set (can only be initialized once).
   */
  4219 : { message: "TokenContractAlreadySet" },
  /**
   * The token contract has not been set.
   */
  4220 : { message: "TokenContractNotSet" },
  /**
   * The proposal description exceeds the maximum allowed length.
   */
  4221 : { message: "DescriptionTooLong" },
  /**
   * Queuing is not enabled for this governor.
   */
  4222 : { message: "QueueNotEnabled" },
  /**
   * The voting period is zero, which would leave every proposal unvotable.
   */
  4223 : { message: "InvalidVotingPeriod" }
}

/**
 * The state of a proposal in its lifecycle.
 *
 * States are divided into two categories:
 *
 * ## Time-based states (derived, never stored explicitly)
 *
 * These are computed by [`get_proposal_state()`] from the current ledger
 * relative to the proposal's voting schedule. They are only returned when
 * no explicit state has been set.
 *
 * - [`Pending`](ProposalState::Pending) — voting has not started yet.
 * - [`Active`](ProposalState::Active) — voting is ongoing.
 * - [`Defeated`](ProposalState::Defeated) — voting ended **without** the
 * counting logic marking the proposal as `Succeeded`.
 *
 * ## Explicit states
 *
 * Set explicitly by the Governor or its extensions and persisted in
 * storage. Once set, they take precedence over any time-based derivation.
 *
 * - [`Canceled`](ProposalState::Canceled) — set by the Governor.
 * - [`Succeeded`](ProposalState::Succeeded) — set by the counting logic.
 * - [`Queued`](ProposalState::Queued) / [`Expired`](ProposalState::Expired) —
 * set by extensions like `TimelockControl`.
 * - [`Executed`](ProposalState::Execu
 */
export enum ProposalState {
  /**
   * The proposal is pending and voting has not started yet.
   */
  Pending = 0,
  /**
   * The proposal is active and voting is ongoing.
   */
  Active = 1,
  /**
   * The proposal was defeated (did not meet quorum or majority). This is
   * the default outcome when voting ends and the counting logic has
   * not marked the proposal as [`Succeeded`](ProposalState::Succeeded).
   */
  Defeated = 2,
  /**
   * The proposal has been cancelled. Set by the Governor.
   */
  Canceled = 3,
  /**
   * The proposal succeeded and can be executed. Set by the counting
   * logic when the proposal meets the required quorum and vote
   * thresholds. If a queuing extension is enabled, this state means the
   * proposal is ready to be queued.
   */
  Succeeded = 4,
  /**
   * The proposal is queued for execution. Set by extensions like
   * `TimelockControl`.
   */
  Queued = 5,
  /**
   * The proposal has expired and can no longer be executed. Set by
   * extensions like `TimelockControl`.
   */
  Expired = 6,
  /**
   * The proposal has been executed. Set by the Governor.
   */
  Executed = 7
}

/**
 * Event emitted when the quorum value is changed.
 */
export interface QuorumChangedEvent {
  name: "QuorumChanged";
  data: {
    old_quorum?: bigint;
    new_quorum?: bigint;
  };
}

/**
 * Event emitted when a proposal is created.
 */
export interface ProposalCreatedEvent {
  name: "ProposalCreated";
  data: {
    proposal_id: Uint8Array;
    proposer: string;
    targets?: Array<string>;
    functions?: Array<string>;
    args?: Array<Array<any>>;
    vote_snapshot?: number;
    vote_end?: number;
    description?: string;
  };
}

/**
 * Event emitted when a proposal is executed.
 */
export interface ProposalExecutedEvent {
  name: "ProposalExecuted";
  data: {
    proposal_id: Uint8Array;
  };
}

/**
 * Event emitted when a proposal is cancelled.
 */
export interface ProposalCancelledEvent {
  name: "ProposalCancelled";
  data: {
    proposal_id: Uint8Array;
  };
}
    export type ContractEvent = VetoerChangedEvent | ProposalQueuedEvent | ProposalVetoedEvent | VetoerNominatedEvent | FastTrackChangedEvent | FastTrackReachedEvent | GovernorLaunchedEvent | QuorumBpsChangedEvent | ProposalCommentedEvent | ProposalScheduledEvent | QueueDelayChangedEvent | VotingDelayChangedEvent | GovernorInitializedEvent | ProposalFastTrackedEvent | VotingPeriodChangedEvent | VetoerNominationClearedEvent | ProposalThresholdChangedEvent | AdminChangedEvent | MigratedEvent | UpgradedEvent | VoteCastEvent | QuorumChangedEvent | ProposalCreatedEvent | ProposalExecutedEvent | ProposalCancelledEvent;
    
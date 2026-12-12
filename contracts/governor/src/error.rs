use soroban_sdk::contracterror;

/// Governor-specific errors (block `common::error::codes::GOVERNOR`).
/// Lifecycle errors shared with OpenZeppelin's governor (proposal not found,
/// not active, already executed, ...) keep their library codes (4200s; 5000s before 0.7.0).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum CustomGovernorError {
    /// Queue delay below `MIN_QUEUE_DELAY`
    InvalidQueueDelay = 7501,
    /// Proposal threshold is zero or exceeds the voting supply at the
    /// previous ledger
    InvalidProposalThreshold = 7502,
    /// Quorum basis points outside `1..=common::MAX_QUORUM_BPS` (1 to 5,000)
    InvalidQuorumBps = 7503,
    /// Voting delay below `MIN_VOTING_DELAY`
    InvalidVotingDelay = 7504,
    /// Voting period below `MIN_VOTING_PERIOD`
    InvalidVotingPeriod = 7505,
    /// `launch` treasury differs from the treasury wired at construction
    TreasuryMismatch = 7506,
    /// `execute` is disabled; call `treasury.execute` instead
    UseTreasuryExecute = 7507,
    /// Proposal has more than `MAX_PROPOSAL_ACTIONS` actions
    TooManyActions = 7508,
    /// Voting delay above `MAX_VOTING_DELAY` (30 days)
    VotingDelayTooLong = 7509,
    /// Voting period above `MAX_VOTING_PERIOD` (30 days)
    VotingPeriodTooLong = 7510,
    /// Queue delay above `MAX_QUEUE_DELAY` (30 days)
    QueueDelayTooLong = 7511,
    /// The voter had no voting power at the proposal snapshot
    ZeroVotingWeight = 7512,
    /// The proposal is queued but its ETA has not been reached
    ProposalNotReady = 7513,
    /// Comment body is empty
    CommentEmpty = 7514,
    /// Comment body or vote reason exceeds `MAX_PROPOSAL_COMMENT_LENGTH`
    CommentTooLong = 7515,
    /// A proposal action calls this Governor's `consume`. Only
    /// `treasury.execute` consumes a proposal, and only the one it runs
    CannotConsume = 7516,
    /// The proposal's `mint` and `batch_mint` actions, with its other
    /// actions, would publish more contract events than one
    /// `treasury.execute` allows (`common::EXECUTION_EVENT_BUDGET`); split
    /// them over several proposals
    MintsTooLarge = 7517,
    /// The stored data layout differs from the one this code expects: a
    /// migration is due (anyone may call `migrate`), or the code is older
    /// than the data
    StorageVersionMismatch = 7518,
    /// The description ends with `#proposer=<address>` naming an address
    /// other than the proposer
    ProposerMismatch = 7519,
    /// `veto` by the vetoer path, or `renounce_vetoer`, with no vetoer set
    NoVetoer = 7520,
    /// `veto` at or after the vetoer's sunset (`vetoer_until`)
    VetoerExpired = 7521,
    /// `veto` of a proposal that is Defeated, Expired, Executed or
    /// already Canceled
    ProposalNotVetoable = 7522,
    /// `set_vetoer` with a missing sunset, one not after now, or one more than
    /// `MAX_VETOER_TERM` (365 days) ahead; or `accept_vetoer` after the
    /// nominated sunset has passed
    InvalidVetoerSunset = 7523,
    /// `accept_vetoer` with no vetoer waiting to accept
    NoPendingVetoer = 7524,
    /// `veto` by an address that is neither the vetoer nor the Treasury
    NotVetoer = 7525,
    /// `propose_urgent` while the fast track is off
    FastTrackOff = 7526,
    /// A fast track whose `threshold_bps` is outside
    /// `common::fast_track::FAST_TRACK_MIN_BPS..=10_000`
    InvalidFastTrackBps = 7527,
    /// A fast track whose voting delay or period is outside the governance
    /// timing bounds, or whose queue delay is outside
    /// `common::fast_track::FAST_QUEUE_DELAY_MIN..=MAX_QUEUE_DELAY`
    InvalidFastTrackTiming = 7528,
    /// While the fast track is on, `veto` or `set_vetoer(Some)` by the
    /// Treasury from a proposal made without a fast-track record (made while
    /// the fast track was off, or a normal proposal with early decision off)
    VetoNotFastTrack = 7529,
    /// While the fast track is on, `veto` or `set_vetoer(Some)` by the
    /// Treasury from a proposal whose For votes did not reach its threshold,
    /// or whose For and Abstain votes did not reach its quorum
    VetoBelowThreshold = 7530,
    /// `propose_urgent` with a description that does not end with
    /// `#proposer=<proposer>`
    UrgentNeedsProposer = 7531,
}

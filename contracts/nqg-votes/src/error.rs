use soroban_sdk::contracterror;

/// Errors of the NQG adapter (block `common::error::codes::NQG_VOTES`).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum NqgVotesError {
    /// A checkpoint read at the current or a future ledger (as OZ `Votes`).
    FutureLookup = 7901,
    /// `decimals` above 18, the precision of NQG scores.
    InvalidDecimals = 7902,
    /// `activation_delay` below `MIN_ACTIVATION_DELAY` (one day) or above
    /// `MAX_ACTIVATION_DELAY` (30 days).
    InvalidActivationDelay = 7903,
    /// Another epoch is open or staged: activate or abandon it first.
    EpochPending = 7904,
    /// The epoch does not exist, or is not the open or staged epoch.
    EpochNotPending = 7905,
    /// `stage` on a staged epoch, or `activate` or `prune` before staging
    /// finished.
    WrongEpochState = 7906,
    /// NQG's round is not newer than the last activated epoch's round
    /// (copying the same round again needs `open_epoch(true)`), or it went
    /// backwards.
    RoundNotNewer = 7907,
    /// NQG has no voting powers for its current round, or did not answer.
    SourceUnavailable = 7908,
    /// NQG's round or voting-power map changed since `open_epoch`: abandon
    /// the epoch and open a new one.
    SourceChanged = 7909,
    /// NQG's round has no voting powers to copy.
    EmptyRound = 7910,
    /// `stage` batch size is 0 or above `MAX_STAGE_BATCH`, or an
    /// `extend_powers` or `prune` batch above its maximum.
    InvalidBatch = 7911,
    /// The membership token no longer has transfers locked, so holding it
    /// is not a membership the DAO controls.
    MembershipUnlocked = 7912,
    /// A scaled score does not fit in `u128`, or the total is above
    /// `MAX_EPOCH_TOTAL`.
    Overflow = 7913,
    /// `activate` before `activation_delay` has passed since staging ended.
    ActivationTooEarly = 7914,
    /// The staged epoch gives no member any voting power.
    EmptyEpoch = 7915,
    /// Not returned. `abandon_epoch` by a non-admin while NQG still matches
    /// the epoch fails the admin's authorization instead: a contract cannot
    /// tell who called it without requiring that auth. Kept so the code is
    /// never reused.
    SourceUnchanged = 7916,
    /// Delegation is not supported: every member votes their own score.
    ActionNotSupported = 7917,
    /// An epoch already activated (or was reinstated) in this ledger: retry
    /// in the next one.
    ActivatedThisLedger = 7918,
    /// `reinstate_epoch` on an epoch that never activated or is active now.
    EpochNotReinstatable = 7919,
}

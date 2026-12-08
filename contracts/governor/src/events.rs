#![allow(clippy::too_many_arguments)] // emit helpers mirror the event fields 1:1

//! Events published by the Governor contract.
//!
//! OpenZeppelin's governor library emits the core lifecycle events
//! (`ProposalCreated`, `VoteCast`, `ProposalExecuted`, `ProposalCancelled`).
//! The events below add initialization, parameter changes, queueing, the
//! launch handoff, `ProposalCommented` and `ProposalScheduled`, which carries everything an indexer
//! needs to compute a proposal's state without guessing (vote window, snapshot
//! and the quorum fixed at proposal time). Admin changes are
//! `common::admin::AdminChanged`.

use soroban_sdk::{contractevent, Address, BytesN, Env, String};

use crate::storage::PendingVetoer;
use common::fast_track::FastTrack;

/// Emitted once, by the constructor, with every setting the Governor starts
/// with. `token_contract` is the vote source (the Token or an adapter).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GovernorInitialized {
    #[topic]
    pub admin: Address,
    pub token_contract: Address,
    pub treasury_contract: Address,
    pub voting_delay: u32,
    pub voting_period: u32,
    pub queue_delay: u32,
    pub proposal_threshold: u128,
    pub quorum_bps: u32,
}

/// Emitted by `propose` next to OpenZeppelin's `ProposalCreated`.
///
/// `vote_start` / `vote_end` are unix timestamps (seconds); `snapshot_ledger`
/// is the ledger voting power and voting supply are read at; `quorum_votes` is
/// the For + Abstain total the proposal needs. Quorum is fully determined at
/// proposal time because the snapshot precedes the proposal.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalScheduled {
    #[topic]
    pub proposal_id: BytesN<32>,
    pub vote_start: u64,
    pub vote_end: u64,
    pub snapshot_ledger: u32,
    pub quorum_votes: u128,
}

/// Emitted by `queue`. `eta` is the unix time (seconds) from which
/// `treasury.execute` can run the proposal, until 14 days after it.
///
/// The name is OpenZeppelin's (`ProposalQueued { proposal_id, eta: u32 }`,
/// a ledger number), but this event's `eta` is a `u64` timestamp in
/// seconds. OpenZeppelin's event is never emitted by this contract; decode
/// this one with this contract's spec. Kept rather than renamed, as indexers
/// already read it.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalQueued {
    #[topic]
    pub proposal_id: BytesN<32>,
    pub eta: u64,
}

/// Emitted by `set_queue_delay` (seconds). `changed_by` is the admin.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct QueueDelayChanged {
    #[topic]
    pub changed_by: Address,
    pub old_value: u32,
    pub new_value: u32,
}

/// Emitted by `set_voting_delay` (seconds). `changed_by` is the admin.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VotingDelayChanged {
    #[topic]
    pub changed_by: Address,
    pub old_value: u32,
    pub new_value: u32,
}

/// Emitted by `set_voting_period` (seconds). `changed_by` is the admin.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VotingPeriodChanged {
    #[topic]
    pub changed_by: Address,
    pub old_value: u32,
    pub new_value: u32,
}

/// Emitted by `set_proposal_threshold` (votes). `changed_by` is the admin.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalThresholdChanged {
    #[topic]
    pub changed_by: Address,
    pub old_value: u128,
    pub new_value: u128,
}

/// Emitted by `set_quorum_bps` (basis points). `changed_by` is the admin.
///
/// OpenZeppelin's `set_quorum`, which the setter calls, also emits its own
/// `QuorumChanged { old_quorum, new_quorum }` with the same values as `u128`,
/// so one change produces both events. Indexers should read one of them.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct QuorumBpsChanged {
    #[topic]
    pub changed_by: Address,
    pub old_value: u32,
    pub new_value: u32,
}

/// Emitted by `comment`: a comment on a proposal, by an author who
/// authorized it. Event-only: the body is never stored on-chain.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalCommented {
    #[topic]
    pub proposal_id: BytesN<32>,
    #[topic]
    pub author: Address,
    pub body: String,
}

/// Emitted once when the Manager launches the governor (Setup -> Live).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GovernorLaunched {
    #[topic]
    pub treasury: Address,
}

/// Emitted when the fast track changes: by the constructor when a tribe starts
/// with one, and by `set_fast_track`. `None` is off.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FastTrackChanged {
    #[topic]
    pub changed_by: Address,
    pub old: Option<FastTrack>,
    pub new: Option<FastTrack>,
}

/// Emitted by `propose` and `propose_urgent` when they write a fast-track
/// record: the For votes the proposal needs to pass early, and whether it is
/// urgent (urgent proposals pass only at the threshold).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalFastTracked {
    #[topic]
    pub proposal_id: BytesN<32>,
    pub fast_votes: u128,
    pub urgent: bool,
}

/// Emitted by the `cast_vote` that makes a proposal pass early: For reached
/// its `fast_votes` and For plus Abstain its quorum. Voting closes with it.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FastTrackReached {
    #[topic]
    pub proposal_id: BytesN<32>,
    pub for_votes: u128,
    pub at: u64,
}

/// Publishes `FastTrackChanged`.
pub fn emit_fast_track_changed(
    e: &Env,
    changed_by: &Address,
    old: Option<FastTrack>,
    new: Option<FastTrack>,
) {
    FastTrackChanged {
        changed_by: changed_by.clone(),
        old,
        new,
    }
    .publish(e);
}

/// Publishes `ProposalFastTracked`.
pub fn emit_proposal_fast_tracked(
    e: &Env,
    proposal_id: &BytesN<32>,
    fast_votes: u128,
    urgent: bool,
) {
    ProposalFastTracked {
        proposal_id: proposal_id.clone(),
        fast_votes,
        urgent,
    }
    .publish(e);
}

/// Publishes `FastTrackReached`.
pub fn emit_fast_track_reached(e: &Env, proposal_id: &BytesN<32>, for_votes: u128) {
    FastTrackReached {
        proposal_id: proposal_id.clone(),
        for_votes,
        at: e.ledger().timestamp(),
    }
    .publish(e);
}

/// Publishes `GovernorInitialized` from the constructor, with the starting
/// settings.
pub fn emit_governor_initialized(
    e: &Env,
    admin: &Address,
    token_contract: &Address,
    treasury_contract: &Address,
    voting_delay: u32,
    voting_period: u32,
    queue_delay: u32,
    proposal_threshold: u128,
    quorum_bps: u32,
) {
    GovernorInitialized {
        admin: admin.clone(),
        token_contract: token_contract.clone(),
        treasury_contract: treasury_contract.clone(),
        voting_delay,
        voting_period,
        queue_delay,
        proposal_threshold,
        quorum_bps,
    }
    .publish(e);
}

/// Publishes `ProposalScheduled` from `propose`: when voting opens and
/// closes, the snapshot ledger, and the quorum fixed for the proposal.
pub fn emit_proposal_scheduled(
    e: &Env,
    proposal_id: &BytesN<32>,
    vote_start: u64,
    vote_end: u64,
    snapshot_ledger: u32,
    quorum_votes: u128,
) {
    ProposalScheduled {
        proposal_id: proposal_id.clone(),
        vote_start,
        vote_end,
        snapshot_ledger,
        quorum_votes,
    }
    .publish(e);
}

/// Publishes `ProposalCommented` from `comment`. The body is event-only.
pub fn emit_proposal_commented(e: &Env, proposal_id: &BytesN<32>, author: &Address, body: &String) {
    ProposalCommented {
        proposal_id: proposal_id.clone(),
        author: author.clone(),
        body: body.clone(),
    }
    .publish(e);
}

/// Publishes `QueueDelayChanged` from `set_queue_delay`.
pub fn emit_queue_delay_changed(e: &Env, changed_by: &Address, old_value: u32, new_value: u32) {
    QueueDelayChanged {
        changed_by: changed_by.clone(),
        old_value,
        new_value,
    }
    .publish(e);
}

/// Publishes `VotingDelayChanged` from `set_voting_delay`.
pub fn emit_voting_delay_changed(e: &Env, changed_by: &Address, old_value: u32, new_value: u32) {
    VotingDelayChanged {
        changed_by: changed_by.clone(),
        old_value,
        new_value,
    }
    .publish(e);
}

/// Publishes `VotingPeriodChanged` from `set_voting_period`.
pub fn emit_voting_period_changed(e: &Env, changed_by: &Address, old_value: u32, new_value: u32) {
    VotingPeriodChanged {
        changed_by: changed_by.clone(),
        old_value,
        new_value,
    }
    .publish(e);
}

/// Publishes `ProposalThresholdChanged` from `set_proposal_threshold`.
pub fn emit_proposal_threshold_changed(
    e: &Env,
    changed_by: &Address,
    old_value: u128,
    new_value: u128,
) {
    ProposalThresholdChanged {
        changed_by: changed_by.clone(),
        old_value,
        new_value,
    }
    .publish(e);
}

/// Publishes `QuorumBpsChanged` from `set_quorum_bps`.
pub fn emit_quorum_bps_changed(e: &Env, changed_by: &Address, old_value: u32, new_value: u32) {
    QuorumBpsChanged {
        changed_by: changed_by.clone(),
        old_value,
        new_value,
    }
    .publish(e);
}

/// Publishes `ProposalQueued` from `queue`, with the earliest time the
/// Treasury may execute the proposal.
pub fn emit_proposal_queued(e: &Env, proposal_id: &BytesN<32>, eta: u64) {
    ProposalQueued {
        proposal_id: proposal_id.clone(),
        eta,
    }
    .publish(e);
}

/// Publishes `GovernorLaunched` once, from the Manager's `launch`.
pub fn emit_launched(e: &Env, treasury: &Address) {
    GovernorLaunched {
        treasury: treasury.clone(),
    }
    .publish(e);
}

/// Emitted by `veto`, after OpenZeppelin's `ProposalCancelled` for the same
/// proposal. The stored state is `Canceled` (OpenZeppelin's state enum has no
/// `Vetoed`); indexers use this event to show the proposal as vetoed.
/// `vetoed_by` is the vetoer, or the Treasury when a passed proposal vetoed
/// it (`by_tribe`).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalVetoed {
    #[topic]
    pub proposal_id: BytesN<32>,
    pub vetoed_by: Address,
    pub by_tribe: bool,
}

/// Emitted by `set_vetoer` when it names a vetoer, who must then call
/// `accept_vetoer`. `until` is the sunset (unix seconds) it would take on.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VetoerNominated {
    #[topic]
    pub changed_by: Address,
    pub pending: Address,
    pub until: Option<u64>,
}

/// Emitted whenever the active vetoer or its sunset changes: by
/// `accept_vetoer`, by `set_vetoer(None, ..)` (removal), and by
/// `renounce_vetoer`. `None` is no vetoer, or no sunset.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VetoerChanged {
    pub old_vetoer: Option<Address>,
    pub new_vetoer: Option<Address>,
    pub until: Option<u64>,
}

/// Emitted when a pending nomination is cleared without being accepted: by
/// `launch` (a setup nomination lapses there) or by `set_vetoer(None)`.
/// `vetoer` is the address that had been named.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VetoerNominationCleared {
    pub vetoer: Address,
}

/// Publishes `VetoerNominationCleared`.
pub fn emit_vetoer_nomination_cleared(e: &Env, vetoer: &Address) {
    VetoerNominationCleared {
        vetoer: vetoer.clone(),
    }
    .publish(e);
}

/// Publishes `ProposalVetoed` from `veto`.
pub fn emit_proposal_vetoed(
    e: &Env,
    proposal_id: &BytesN<32>,
    vetoed_by: &Address,
    by_tribe: bool,
) {
    ProposalVetoed {
        proposal_id: proposal_id.clone(),
        vetoed_by: vetoed_by.clone(),
        by_tribe,
    }
    .publish(e);
}

/// Publishes `VetoerNominated` from `set_vetoer`.
pub fn emit_vetoer_nominated(e: &Env, changed_by: &Address, pending: &PendingVetoer) {
    VetoerNominated {
        changed_by: changed_by.clone(),
        pending: pending.vetoer.clone(),
        until: pending.until,
    }
    .publish(e);
}

/// Publishes `VetoerChanged`.
pub fn emit_vetoer_changed(
    e: &Env,
    old_vetoer: Option<Address>,
    new_vetoer: Option<Address>,
    until: Option<u64>,
) {
    VetoerChanged {
        old_vetoer,
        new_vetoer,
        until,
    }
    .publish(e);
}

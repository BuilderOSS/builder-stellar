//! # DAO Governor Contract
//!
//! A timestamp-based governance contract implementing proposal creation, voting,
//! queueing, and execution with checkpoint-based vote tracking. Built on OpenZeppelin's
//! Governor trait for Stellar with custom timestamp-based voting periods.
//!
//! ## Key Features
//!
//! - **Timestamp-Based Voting**: Uses block timestamps instead of ledger sequences for
//!   voting periods, providing predictable voting windows regardless of network conditions
//! - **Proposal Lifecycle**: Complete state machine from creation through execution:
//!   Pending → Active → Succeeded/Defeated → Queued → Executed/Expired/Canceled
//! - **Quorum System**: Basis-points (BPS) quorum of the voting supply at the
//!   proposal snapshot (1 to 5,000 bps), with ceiling division. The voting supply excludes
//!   tokens held by the Treasury, Auction and Marketplace (see the token)
//! - **Queue Delay**: A configurable delay (5 minutes to 30 days) between approval
//!   and execution
//! - **Admin**: The launch admin configures parameters during setup; after launch
//!   the Treasury is the admin, so parameter changes need a passed proposal
//! - **Treasury Integration**: Approved proposals execute actions through a separate
//!   Treasury contract (`treasury.execute` -> `governor.consume`)
//!
//! ## Proposal Flow
//!
//! 1. **Creation**: A holder with at least `votes_needed_to_propose` votes (the
//!    `proposal_threshold`, capped at the voting supply) proposes targets, functions
//!    and arguments; votes are read at the ledger before `propose`
//! 2. **Voting Delay**: A notice period before voting starts. It does not move
//!    the snapshot, so delegating during it does not change this proposal's votes
//! 3. **Active Voting**: Token holders vote For/Against/Abstain based on snapshot
//! 4. **Success/Defeat**: Determined by quorum and majority at vote end
//! 5. **Queue**: Successful proposals queued with execution timestamp (ETA)
//! 6. **Execution**: After the queue delay, anyone calls `treasury.execute`, which
//!    consumes the proposal and dispatches its actions
//!
//! ## Security
//!
//! - CEI pattern (Checks-Effects-Interactions) prevents reentrancy
//! - Proposal hashing prevents tampering with queued proposals
//! - TTL management keeps a proposal live for its whole lifecycle (up to 118
//!   days): `propose` and `queue` each set the TTL for the stage that follows
//! - A proposal action cannot call `consume` (refused at `propose`, and by the
//!   Treasury inside an `authorize` tree), and its mints must fit one
//!   execution's event limit (refused at `propose`)
//! - `propose` asks the Treasury's `check_actions` to apply the structural
//!   rules of `treasury.execute`, so a proposal the Treasury would always
//!   refuse fails at `propose` with the Treasury's error, not after the vote
//! - The proposer cannot cancel once any vote is cast, and a description
//!   ending `#proposer=<address>` can be proposed only by that address
//!   (`ProposerMismatch`), so a copy made first cannot be cancelled late
//! - An optional vetoer (`set_vetoer`, two-step with `accept_vetoer`) may
//!   cancel any proposal that has not run (`veto`) until its sunset
//!   (`vetoer_until`). Removing the vetoer is itself a proposal it can veto,
//!   so the sunset is what bounds the role
//! - The Treasury can neither propose nor vote; the quorum is at most
//!   `common::MAX_QUORUM_BPS` (50%)
//! - While the stored layout differs from the code's, only a recovery
//!   proposal (only `upgrade` and `migrate` calls on this Governor or its
//!   Treasury) can be made, voted on, queued and executed; everything else
//!   that changes state fails `StorageVersionMismatch`. Anyone can call
//!   `migrate` to complete a pending migration

#![no_std]

mod contract;
mod error;
mod events;
mod storage;

pub use contract::*;
pub use error::CustomGovernorError;
pub use storage::{
    PendingVetoer, ProposalFastTrack, ProposalInfo, HAS_VOTED_TTL, MAX_PROPOSAL_ACTIONS,
    MAX_PROPOSAL_IDS_PAGE, MAX_PROPOSAL_LIFETIME, MAX_QUEUED_LIFETIME, MAX_QUEUE_DELAY,
    MAX_UNQUEUED_LIFETIME, MAX_VETOER_TERM, MAX_VOTING_DELAY, MAX_VOTING_PERIOD,
    PROPOSAL_TTL_EXTEND_TO, PROPOSER_SUFFIX_LEN, PROPOSER_SUFFIX_MARKER, STORAGE_VERSION,
};

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_fast_track;

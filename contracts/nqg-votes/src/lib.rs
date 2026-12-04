//! # NQG vote adapter (`NqgVotes`)
//!
//! A Governor vote source whose weights are Neural Quorum Governance scores
//! (docs/designs/nqg-compatibility.md §4). It implements the reads of
//! `common::clients::VoteSourceApi` with OpenZeppelin `Votes` semantics, so a
//! Tribe Builder Governor can take its votes from an SCF-style NQG
//! governance contract.
//!
//! NQG keeps only the current round, with no ledger history and no events,
//! so the adapter keeps its own history. An **epoch** is a frozen copy of one
//! NQG round:
//!
//! 1. `open_epoch` records NQG's round and a hash of its voting-power map.
//! 2. `stage` walks the map in map order, in batches. Each score is clamped
//!    at 0, scaled from 18 decimals to `decimals`, and kept only for holders
//!    of the membership token. The epoch's total is summed as it goes.
//! 3. During the activation delay, `prune` removes accounts that no longer
//!    hold the membership token (membership is checked per batch, so a
//!    token moved between batches could have counted twice).
//! 4. `activate`, at least `activation_delay` seconds after staging ended,
//!    appends a `(ledger, epoch, total)` checkpoint. Reads at that ledger and
//!    later see the epoch, so a proposal snapshotted before it keeps the
//!    previous epoch.
//!
//! Every step re-checks NQG's round and map hash (`SourceChanged`), so a
//! recalculation mid-copy can never produce a mixed epoch. The sync steps
//! are permissionless: anyone may run the keeper. The admin is the DAO's
//! Treasury, so configuration changes go through a proposal. Vote reads
//! give 0 to an account that holds no membership token now.
//!
//! Storage keys are namespaced (`common::ns`). Checkpoints are one
//! persistent entry each, counted in the instance, so history grows without
//! one entry growing with it.
//!
//! The adapter only reads `get_current_round` and `get_voting_powers` from
//! NQG, which both the old and current SCF interfaces provide.

#![no_std]

mod contract;
mod error;
mod events;

pub use contract::*;
pub use error::NqgVotesError;
pub use events::*;

#[cfg(any(test, feature = "testutils"))]
pub mod testutils;

#[cfg(test)]
mod test;

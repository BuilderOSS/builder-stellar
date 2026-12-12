//! The Governor's supermajority fast track (docs/designs/supermajority-fast-track.md).
//!
//! Shared by the Manager, which can create a tribe with it (`GovernanceConfig`),
//! and the Governor, which stores and applies it, so the two check the same
//! bounds.

use soroban_sdk::contracttype;

use crate::{BPS_DENOMINATOR, MAX_GOVERNANCE_DELAY, MIN_GOVERNANCE_DELAY};

/// Lowest fast-track threshold, in basis points of the voting supply. Above
/// half the supply, no votes still to come can reverse a result, so deciding
/// early changes only when a proposal passes, never whether it does.
pub const FAST_TRACK_MIN_BPS: u32 = 5_001;

/// Shortest fast-track queue delay (one hour, seconds): the time members have to
/// see a proposal that reached the threshold before it can run. The delay used
/// is never longer than the tribe's normal queue delay, so a tribe whose normal
/// queue delay is shorter gets the shorter one.
pub const FAST_QUEUE_DELAY_MIN: u32 = 3_600;

/// A tribe's fast track. Absent (`None`) means off: no urgent proposals and no
/// early decision.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FastTrack {
    /// For votes needed, in basis points of the voting supply at the proposal's
    /// snapshot (`FAST_TRACK_MIN_BPS..=10_000`).
    pub threshold_bps: u32,
    /// Notice before an urgent proposal's vote opens, in seconds.
    pub voting_delay: u32,
    /// Length of an urgent proposal's vote, in seconds.
    pub voting_period: u32,
    /// Queue delay for a proposal that reached the threshold, in seconds
    /// (at least `FAST_QUEUE_DELAY_MIN`).
    pub queue_delay: u32,
    /// Whether a normal proposal that reaches the threshold also passes at
    /// once. Off by default in the app: it closes voting early.
    pub early_decision: bool,
}

/// Which field of a [`FastTrack`] is out of bounds.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FastTrackFault {
    /// `threshold_bps` outside `FAST_TRACK_MIN_BPS..=10_000`.
    Threshold,
    /// A timing outside its bounds.
    Timing,
}

/// Checks a fast track's bounds: the threshold within
/// `FAST_TRACK_MIN_BPS..=10_000`, the voting delay and period within the
/// governance timing bounds, and the queue delay within
/// `FAST_QUEUE_DELAY_MIN..=MAX_GOVERNANCE_DELAY`.
pub fn check(fast_track: &FastTrack) -> Result<(), FastTrackFault> {
    if fast_track.threshold_bps < FAST_TRACK_MIN_BPS || fast_track.threshold_bps > BPS_DENOMINATOR {
        return Err(FastTrackFault::Threshold);
    }
    let timing = MIN_GOVERNANCE_DELAY..=MAX_GOVERNANCE_DELAY;
    if !timing.contains(&fast_track.voting_delay)
        || !timing.contains(&fast_track.voting_period)
        || !(FAST_QUEUE_DELAY_MIN..=MAX_GOVERNANCE_DELAY).contains(&fast_track.queue_delay)
    {
        return Err(FastTrackFault::Timing);
    }
    Ok(())
}

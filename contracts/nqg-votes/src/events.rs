//! Events published by the NQG adapter, so a keeper and the indexer can
//! follow each epoch without polling.

use soroban_sdk::{contractevent, Address};

/// `open_epoch`: copying NQG round `nqg_round` started.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EpochOpened {
    #[topic]
    pub epoch: u32,
    pub nqg_round: u32,
    /// Entries in NQG's voting-power map.
    pub entries: u32,
}

/// `stage` copied the last entry: the epoch may activate after the delay.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EpochStaged {
    #[topic]
    pub epoch: u32,
    pub total: u128,
    /// Accounts with voting power in the epoch.
    pub members: u32,
    /// Earliest `activate` time (seconds).
    pub activates_at: u64,
}

/// `activate`: reads at `ledger` and later use the epoch.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EpochActivated {
    #[topic]
    pub epoch: u32,
    pub nqg_round: u32,
    pub total: u128,
    pub ledger: u32,
}

/// `reinstate_epoch`: reads at `ledger` and later use an earlier epoch again.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EpochReinstated {
    #[topic]
    pub epoch: u32,
    pub total: u128,
    pub ledger: u32,
}

/// `abandon_epoch`, or `open_epoch(restage)` over a pending epoch: the epoch
/// will never activate.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EpochAbandoned {
    #[topic]
    pub epoch: u32,
    /// False when anyone abandoned it because NQG changed under it.
    pub by_admin: bool,
}

/// `set_source`: later epochs copy from `source`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SourceSet {
    pub source: Address,
}

/// `set_activation_delay`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ActivationDelaySet {
    pub activation_delay: u64,
}

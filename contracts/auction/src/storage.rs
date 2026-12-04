//! Storage keys, data structures, and constants for the Auction contract.
//!
//! This module defines the auction state machine, configuration parameters,
//! and TTL management for the continuous auction system.

use common::gate::SaleGate;
use soroban_sdk::{contracttype, panic_with_error, Address, Env};

use crate::error::AuctionError;

/// Storage-layout version of this code (see `common::upgrade`).
pub const STORAGE_VERSION: u32 = 1;

// Validation constants

/// Minimum reserve price (smallest units of the payment asset). Prevents
/// dust auctions.
pub const MIN_RESERVE_PRICE: i128 = common::MIN_RESERVE_PRICE;

/// Maximum bid increment percentage (100 = 100%).
///
/// Prevents unreasonable increment requirements that would make bidding
/// impossible. A 100% increment (doubling the bid) is the maximum allowed.
pub const MAX_BID_INCREMENT_PERCENT: u32 = 100;
/// Lower bound for the time buffer (one minute, in seconds), in the
/// constructor and `set_time_buffer`. A shorter buffer is close to the
/// ledger close time (about 5 seconds), so a late bid would extend the
/// auction only by chance.
pub const MIN_TIME_BUFFER: u64 = common::MIN_AUCTION_TIME_BUFFER;
/// Upper bound for the time buffer (one day, in seconds), in the
/// constructor and `set_time_buffer`.
pub const MAX_TIME_BUFFER: u64 = common::MAX_AUCTION_TIME_BUFFER;

/// Denominator for percentage calculations.
///
/// Used to convert bid increment percentages to actual amounts:
/// `increment_amount = current_bid * min_bid_increment_percent / PERCENT_DENOMINATOR`
pub const PERCENT_DENOMINATOR: i128 = 100;

/// Minimum auction duration (5 minutes in seconds).
pub const MIN_AUCTION_DURATION: u64 = common::MIN_AUCTION_DURATION;

/// Maximum auction duration (30 days in seconds).
pub const MAX_AUCTION_DURATION: u64 = common::MAX_AUCTION_DURATION;

/// Storage keys for auction instance data.
#[derive(Clone, Debug)]
#[contracttype]
pub enum DataKey {
    /// Auction configuration parameters (duration, reserve price, etc.)
    Config,
    /// Current auction state (token ID, bids, timing, etc.). Absent until the
    /// first auction is created, which is how `has_auction` is derived.
    Auction,
    /// The Manager that approves upgrades and performs the launch.
    Manager,
    /// Set by the first bid; the payment token can no longer change.
    PaymentTokenLocked,
    /// Persistent: refund owed to a bidder whose push refund failed (i128).
    PendingRefund(Address),
    /// Instance: who may bid (`common::gate::SaleGate`); absent = Open
    /// (docs/designs/private-sales.md).
    Gate,
}

/// Auction configuration parameters.
///
/// These settings control the behavior of all auctions. The admin can modify
/// them only while the contract is paused, and a change reaches the running
/// auction too: the reserve price applies from its next first bid (so only
/// while nobody has bid), the increment and the time buffer from its next
/// bid, the duration from the next auction, and the payment token only
/// before any bid was ever placed. A pause that spans the end time gives the
/// admin the same reach, so the terms are not snapshotted per auction.
#[derive(Clone, Debug)]
#[contracttype]
pub struct AuctionConfig {
    /// The governance token contract to mint NFTs from.
    ///
    /// Must have granted mint authority to this auction contract.
    pub token_contract: Address,
    /// The treasury address to receive auction proceeds.
    ///
    /// All winning bids are transferred to this address upon settlement.
    pub treasury: Address,
    /// Duration of each auction in seconds.
    ///
    /// Standard auction window before time extensions. For example, 86400 = 24 hours.
    pub duration: u64,
    /// Minimum first bid amount: the first bid must be at least this.
    ///
    /// Must be >= [`MIN_RESERVE_PRICE`] (`InvalidBid` otherwise). Protects
    /// against dust auctions.
    pub reserve_price: i128,
    /// Minimum bid increment as percentage (e.g., 10 = 10%).
    ///
    /// Each new bid must be at least `current_bid + (current_bid * increment / 100)`.
    /// Must be <= [`MAX_BID_INCREMENT_PERCENT`].
    pub min_bid_increment_percent: u32,
    /// Time buffer in seconds, [`MIN_TIME_BUFFER`] to [`MAX_TIME_BUFFER`].
    ///
    /// If a bid arrives with less than this left before the auction end, the
    /// end time moves to the time of the bid plus the buffer, as many times as
    /// late bids keep coming.
    pub time_buffer: u64,
    /// The Stellar Asset Contract bids are paid in (for XLM, its native
    /// asset contract). Any other contract is refused (`NotStellarAsset`).
    pub payment_token: Address,
}

/// Current state of an active auction.
///
/// Tracks all dynamic auction data: the lot, the leader, and the timing.
/// Updated on every bid; settlement or cancellation marks it `settled`, and
/// the next auction replaces it.
#[derive(Clone, Debug)]
#[contracttype]
pub struct AuctionState {
    /// The token ID being auctioned.
    ///
    /// The token is minted to the auction contract when the auction is created
    /// and transferred to the winner (or the Treasury, if nobody bid) on
    /// settlement. Ids follow the token's sequence, so they need not be
    /// consecutive across auctions.
    pub token_id: u128,
    /// Current highest bid amount.
    ///
    /// Initialized to 0 (no bids). The first bid must be at least the reserve
    /// price.
    pub highest_bid: i128,
    /// Current highest bidder address.
    ///
    /// `None` if no bids yet. The winner receives the minted token upon settlement.
    pub highest_bidder: Option<Address>,
    /// Unix timestamp when auction started.
    ///
    /// Set when auction is created (launch or post-settlement).
    pub start_time: u64,
    /// Unix timestamp when auction ends.
    ///
    /// Moves to `now + time_buffer` whenever a bid arrives with less than the
    /// time buffer left. A pause does not move it.
    pub end_time: u64,
    /// Whether auction has been settled.
    ///
    /// `true` after `settle_auction()` or `settle_and_create_new()` completes.
    /// Prevents double-settlement.
    pub settled: bool,
    /// Number of times a late bid extended this auction (informational).
    ///
    /// Increments (saturating) each time a bid extends the end time. There is
    /// no cap: every bid with less than the time buffer left extends the
    /// auction, so a last-moment bid can always be answered.
    pub extension_count: u32,
}

// Storage helpers. Instance TTL follows `common::ttl` and is extended on
// every state-changing entry point.
/// The stored configuration. Panics `NotInitialized` before the constructor
/// has run.
pub fn get_config(e: &Env) -> AuctionConfig {
    e.storage()
        .instance()
        .get(&common::ns(e, DataKey::Config))
        .unwrap_or_else(|| panic_with_error!(e, AuctionError::NotInitialized))
}

/// Whether the first bid has locked the payment token, so
/// `set_payment_token` refuses to change it.
pub fn is_payment_token_locked(e: &Env) -> bool {
    e.storage()
        .instance()
        .get(&common::ns(e, DataKey::PaymentTokenLocked))
        .unwrap_or(false)
}

/// Locks the payment token, at the first bid. It never unlocks.
pub fn set_payment_token_locked(e: &Env) {
    e.storage()
        .instance()
        .set(&common::ns(e, DataKey::PaymentTokenLocked), &true);
}

/// Who may bid; `Open` when no gate was ever set.
pub fn get_gate(e: &Env) -> SaleGate {
    e.storage()
        .instance()
        .get(&common::ns(e, DataKey::Gate))
        .unwrap_or(SaleGate::Open)
}

/// Writes the gate (`set_gate`). An Open gate removes the key.
pub fn set_gate(e: &Env, gate: &SaleGate) {
    let key = common::ns(e, DataKey::Gate);
    if gate.is_open() {
        e.storage().instance().remove(&key);
    } else {
        e.storage().instance().set(&key, gate);
    }
}

/// Writes the configuration (constructor and the paused setters).
pub fn set_config(e: &Env, config: &AuctionConfig) {
    e.storage()
        .instance()
        .set(&common::ns(e, DataKey::Config), config);
}

/// The current auction. Panics `NotLaunched` before the first auction exists.
pub fn get_auction(e: &Env) -> AuctionState {
    e.storage()
        .instance()
        .get(&common::ns(e, DataKey::Auction))
        .unwrap_or_else(|| panic_with_error!(e, AuctionError::NotLaunched))
}

/// Writes the current auction's state.
pub fn set_auction(e: &Env, auction: &AuctionState) {
    e.storage()
        .instance()
        .set(&common::ns(e, DataKey::Auction), auction);
}

/// Whether the first auction has been created.
pub fn has_auction(e: &Env) -> bool {
    e.storage().instance().has(&common::ns(e, DataKey::Auction))
}

// `PendingRefund` entries use the shared long-lived persistent policy.

/// The bidder's deferred refund, 0 when there is none; renews the entry's
/// TTL when it exists.
pub fn get_pending_refund(e: &Env, bidder: &Address) -> i128 {
    let key = common::ns(e, DataKey::PendingRefund(bidder.clone()));
    let v: Option<i128> = e.storage().persistent().get(&key);
    if v.is_some() {
        common::ttl::extend_persistent(e, &key);
    }
    v.unwrap_or(0)
}

/// Add `amount` to the bidder's pending refund and return the new total.
pub fn add_pending_refund(e: &Env, bidder: &Address, amount: i128) -> i128 {
    let key = common::ns(e, DataKey::PendingRefund(bidder.clone()));
    let total = get_pending_refund(e, bidder)
        .checked_add(amount)
        .unwrap_or_else(|| panic_with_error!(e, AuctionError::ArithmeticOverflow));
    e.storage().persistent().set(&key, &total);
    common::ttl::extend_persistent(e, &key);
    total
}

/// Deletes the bidder's deferred refund, once `withdraw_refund` has paid it.
pub fn clear_pending_refund(e: &Env, bidder: &Address) {
    e.storage()
        .persistent()
        .remove(&common::ns(e, DataKey::PendingRefund(bidder.clone())));
}

/// Every `DataKey` variant with sample arguments, for the key guard test.
/// `index` fails to compile when a variant is added: give it the next index,
/// raise `VARIANTS` and add a sample to `all`, or the guard test fails.
#[cfg(test)]
pub(crate) mod key_samples {
    extern crate std;
    use super::*;
    #[allow(unused_imports)]
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::{Env, IntoVal, Val};

    pub const VARIANTS: usize = 6;

    pub fn index(key: &DataKey) -> usize {
        match key {
            DataKey::Config => 0,
            DataKey::Auction => 1,
            DataKey::Manager => 2,
            DataKey::PaymentTokenLocked => 3,
            DataKey::PendingRefund(_) => 4,
            DataKey::Gate => 5,
        }
    }

    #[allow(unused_variables)]
    pub fn all(e: &Env) -> std::vec::Vec<Val> {
        let a = soroban_sdk::Address::generate(e);
        let id = soroban_sdk::BytesN::<32>::from_array(e, &[0; 32]);
        let text = soroban_sdk::String::from_str(e, "x");
        let keys = std::vec![
            DataKey::Config,
            DataKey::Auction,
            DataKey::Manager,
            DataKey::PaymentTokenLocked,
            DataKey::PendingRefund(a.clone()),
            DataKey::Gate,
        ];
        common::testutils::assert_every_variant_sampled(
            "DataKey",
            &keys.iter().map(index).collect::<std::vec::Vec<_>>(),
            VARIANTS,
        );
        keys.into_iter().map(|k| k.into_val(e)).collect()
    }
}

//! Storage for the ClaimMinter module (docs/designs/membership-models.md §3).
//!
//! One ClaimMinter per DAO. Its instance holds the wiring (`Config`, and the
//! Manager again under its own key), the list counter, the assurance list id
//! and deadline, the expiries of the lists still open (for the renewal
//! sweep), and the common admin, lifecycle and upgrade keys. Each list is one persistent entry, `List(id)`, DAO-owned and
//! listed by `renewal_keys`. Each claimer's progress on a list is one
//! persistent entry, `Claim(id, claimer)`: it belongs to the claimer (holder
//! class), so the DAO's renewal sweep leaves it out and the claimer's next
//! claim or refund restores it if it archived. Both use the shared long-lived
//! persistent TTL policy (`common::ttl`) and are renewed on every touch.

use soroban_sdk::{contracttype, Address, BytesN, Env, Map, String};

/// Layout version of the ClaimMinter's storage (`common::upgrade`).
pub const STORAGE_VERSION: u32 = 1;

/// Maximum merkle proof depth (supports 2^32 leaves).
pub const MAX_PROOF_LEN: u32 = common::merkle::MAX_PROOF_LEN;

/// Wiring fixed at construction; no function changes it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ClaimsConfig {
    /// The DAO's Token: mints every claim and says whether the DAO is Live.
    pub token: Address,
    /// Receives every payment once the DAO is Live, and the assurance escrow
    /// at launch. Fixed here, so nobody can redirect the escrow.
    pub treasury: Address,
    /// The Manager: the only caller of `launch`, `handoff` and
    /// `recovery_upgrade`, and the authorizer of a list opened in Setup with
    /// a price or assurance terms. The registry for `version()` and upgrade
    /// approvals is read from the `Manager` key (the same address, written
    /// at construction), falling back to this field for a ClaimMinter built
    /// before that key existed.
    pub manager: Address,
    /// The asset every list opened in Setup is priced in (`ClaimsConfig` at
    /// `create_dao` / `create_module`). Lists opened after launch may use any
    /// asset.
    pub payment_asset: Address,
}

pub use common::modules::{AssuranceState, AssuranceTerms};

/// One claim list: a merkle root of `(claimer, amount)` leaves, its terms and
/// its running totals. The terms are fixed at `open_list`; only `close_list`
/// moves `expires_at` earlier.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ClaimList {
    /// Root of the `(claimer, amount)` tree (see the hashing notes in
    /// `contract.rs`).
    pub root: BytesN<32>,
    /// `ipfs://<cid>` of the full tree (`builder-stellar-merkle-v1`). A hint:
    /// consumers recompute the root from it before offering a claim.
    pub tree_uri: String,
    /// The asset claims pay in (the configured payment asset for Setup lists).
    pub asset: Address,
    /// Price per token in `asset`, 0 for a free list.
    pub price: i128,
    /// Claims stop at this ledger timestamp.
    pub expires_at: u64,
    /// Most tokens this list mints across all claimers.
    pub total: u32,
    /// Tokens minted from this list so far, at most `total`.
    pub minted: u32,
    /// Distinct addresses that claimed at least once.
    pub claimers: u32,
    /// Assurance terms, flattened: a threshold of 0 means none (see
    /// [`ClaimList::assurance`]).
    pub threshold_claimers: u32,
    /// The assurance deadline (ledger timestamp), or 0 for no assurance.
    pub deadline: u64,
    /// Payments held until launch (assurance list in Setup only). Before
    /// `release`, the sum of its claimers' `ClaimRecord::escrowed`;
    /// `release` sets it to zero and leaves the records. Only this amount is
    /// released or refunded.
    pub escrow: i128,
}

impl ClaimList {
    /// The list's assurance terms, if it is the assurance list.
    pub fn assurance(&self) -> Option<AssuranceTerms> {
        (self.threshold_claimers > 0).then_some(AssuranceTerms {
            threshold_claimers: self.threshold_claimers,
            deadline: self.deadline,
        })
    }
}

/// A claimer's progress on one list (zero before their first claim).
#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct ClaimRecord {
    /// Tokens claimed so far, at most the leaf amount.
    pub claimed: u32,
    /// Payments in escrow for this claimer (refundable while `Failed`).
    pub escrowed: i128,
}

/// Storage keys of the ClaimMinter, namespaced with `common::ns`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ClaimsKey {
    /// Instance: [`ClaimsConfig`].
    Config,
    /// Instance: u32, the id the next list receives.
    NextListId,
    /// Instance: u32, the one assurance list, once opened.
    AssuranceList,
    /// Persistent: list id -> [`ClaimList`] (DAO-owned).
    List(u32),
    /// Persistent: (list id, claimer) -> [`ClaimRecord`] (holder class).
    Claim(u32, Address),
    /// Instance: Address, the Manager, written at construction. Upgrades and
    /// `version` read it rather than decoding the whole [`ClaimsConfig`], so
    /// a later release that changes the config layout can still upgrade.
    /// Absent on a ClaimMinter built before it existed (falls back to the
    /// config).
    Manager,
    /// Instance: u64, the assurance list's deadline, written by `open_list`
    /// with the list. `recovery_upgrade` reads it without decoding the list
    /// record, so code with a broken list decoder cannot block a recovery.
    /// Absent for a drive opened before it existed (falls back to the list).
    AssuranceDeadline,
    /// Instance: u32, the first list id whose expiry `OpenListExpiries`
    /// tracks (the id of the first list opened by code that tracks them).
    /// Lists below it, opened by older code, are always swept.
    ExpiryTrackedFrom,
    /// Instance: list id -> `expires_at` for tracked lists that may still be
    /// open. `open_list` drops the lists that have expired and `close_list`
    /// drops the one it closes, so it holds only open lists, at most
    /// [`MAX_TRACKED_OPEN_LISTS`].
    OpenListExpiries,
    /// Instance: u32, the first list id opened while `OpenListExpiries` was
    /// full. Expiries are tracked only for ids from `ExpiryTrackedFrom` up to
    /// it; this list and every later one are always swept. Absent until the
    /// map first fills.
    UntrackedFrom,
}

/// The most open lists whose expiry `OpenListExpiries` tracks, which keeps
/// the instance bounded. A list opened while that many are open is not
/// tracked: it sets `UntrackedFrom`, and the renewal sweep lists it and every
/// later list, so an open list is never left out.
pub const MAX_TRACKED_OPEN_LISTS: u32 = 32;

fn get<V: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, key: &ClaimsKey) -> Option<V> {
    let key = common::ns(env, key.clone());
    let value = env.storage().persistent().get(&key);
    if value.is_some() {
        common::ttl::extend_persistent(env, &key);
    }
    value
}

fn set<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &ClaimsKey, value: &V) {
    let key = common::ns(env, key.clone());
    env.storage().persistent().set(&key, value);
    common::ttl::extend_persistent(env, &key);
}

/// The wiring set by the constructor. A ClaimMinter always has it; a call
/// on a contract without it fails with `CommonError::ManagerNotSet` (7003),
/// since the config is where the Manager was recorded.
pub fn get_config(env: &Env) -> ClaimsConfig {
    env.storage()
        .instance()
        .get(&common::ns(env, ClaimsKey::Config))
        .unwrap_or_else(|| soroban_sdk::panic_with_error!(env, common::CommonError::ManagerNotSet))
}

/// Store the wiring (constructor only).
pub fn set_config(env: &Env, config: &ClaimsConfig) {
    env.storage()
        .instance()
        .set(&common::ns(env, ClaimsKey::Config), config);
}

/// Record the Manager under its own key (constructor only).
pub fn set_manager(env: &Env, manager: &Address) {
    env.storage()
        .instance()
        .set(&common::ns(env, ClaimsKey::Manager), manager);
}

/// The Manager: the `Manager` key, or the config's field on a ClaimMinter
/// built before that key existed.
pub fn manager(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&common::ns(env, ClaimsKey::Manager))
        .unwrap_or_else(|| get_config(env).manager)
}

/// The assurance list's deadline, if this ClaimMinter has an assurance list:
/// the `AssuranceDeadline` key, or the list record for a drive opened before
/// that key existed.
pub fn assurance_deadline(env: &Env) -> Option<u64> {
    let list_id = assurance_list(env)?;
    env.storage()
        .instance()
        .get(&common::ns(env, ClaimsKey::AssuranceDeadline))
        .or_else(|| get_list(env, list_id).map(|list| list.deadline))
}

/// Record the assurance list's deadline (`open_list`, with the list).
pub fn set_assurance_deadline(env: &Env, deadline: u64) {
    env.storage()
        .instance()
        .set(&common::ns(env, ClaimsKey::AssuranceDeadline), &deadline);
}

/// The first list id whose expiry is tracked, once a list has been opened
/// by code that tracks expiries.
pub fn expiry_tracked_from(env: &Env) -> Option<u32> {
    env.storage()
        .instance()
        .get(&common::ns(env, ClaimsKey::ExpiryTrackedFrom))
}

/// Expiries of the tracked lists that may still be open (empty when none).
pub fn open_list_expiries(env: &Env) -> Map<u32, u64> {
    env.storage()
        .instance()
        .get(&common::ns(env, ClaimsKey::OpenListExpiries))
        .unwrap_or_else(|| Map::new(env))
}

/// The first list id opened while `OpenListExpiries` was full, if it has
/// ever filled: from it on, every list is swept.
pub fn untracked_from(env: &Env) -> Option<u32> {
    env.storage()
        .instance()
        .get(&common::ns(env, ClaimsKey::UntrackedFrom))
}

/// Track a new list's expiry (`open_list`): starts tracking at this id if
/// nothing is tracked yet, and drops the lists that expired by `now`, so the
/// map holds only lists that are still open. When
/// [`MAX_TRACKED_OPEN_LISTS`] lists are still open, or the map has filled
/// before, the list is not added: the first such list sets `UntrackedFrom`,
/// and the sweep then lists it and every later list.
pub fn track_list_expiry(env: &Env, list_id: u32, expires_at: u64, now: u64) {
    if expiry_tracked_from(env).is_none() {
        env.storage()
            .instance()
            .set(&common::ns(env, ClaimsKey::ExpiryTrackedFrom), &list_id);
    }
    let mut open = Map::new(env);
    for (id, expiry) in open_list_expiries(env).iter() {
        if expiry > now {
            open.set(id, expiry);
        }
    }
    if untracked_from(env).is_none() {
        if open.len() < MAX_TRACKED_OPEN_LISTS {
            open.set(list_id, expires_at);
        } else {
            env.storage()
                .instance()
                .set(&common::ns(env, ClaimsKey::UntrackedFrom), &list_id);
        }
    }
    env.storage()
        .instance()
        .set(&common::ns(env, ClaimsKey::OpenListExpiries), &open);
}

/// Stop tracking a closed list (`close_list`).
pub fn untrack_list_expiry(env: &Env, list_id: u32) {
    let mut open = open_list_expiries(env);
    if open.remove(list_id).is_some() {
        env.storage()
            .instance()
            .set(&common::ns(env, ClaimsKey::OpenListExpiries), &open);
    }
}

/// The id the next list receives (0 before the first list).
pub fn next_list_id(env: &Env) -> u32 {
    env.storage()
        .instance()
        .get(&common::ns(env, ClaimsKey::NextListId))
        .unwrap_or(0)
}

/// Returns the next list id and advances the counter (ids start at 0).
pub fn take_list_id(env: &Env) -> u32 {
    let id = next_list_id(env);
    env.storage()
        .instance()
        .set(&common::ns(env, ClaimsKey::NextListId), &(id + 1));
    id
}

/// The assurance list's id, once one is opened.
pub fn assurance_list(env: &Env) -> Option<u32> {
    env.storage()
        .instance()
        .get(&common::ns(env, ClaimsKey::AssuranceList))
}

/// Record the assurance list (`open_list`, at most once).
pub fn set_assurance_list(env: &Env, list_id: u32) {
    env.storage()
        .instance()
        .set(&common::ns(env, ClaimsKey::AssuranceList), &list_id);
}

/// A list's record, renewing its TTL when present.
pub fn get_list(env: &Env, list_id: u32) -> Option<ClaimList> {
    get(env, &ClaimsKey::List(list_id))
}

/// Store a list's record and renew its TTL.
pub fn set_list(env: &Env, list_id: u32, list: &ClaimList) {
    set(env, &ClaimsKey::List(list_id), list);
}

/// A claimer's record on a list (zero when absent), renewing its TTL when
/// present. On protocol 23 or later an archived record is restored by the
/// transaction that reads it, never read as absent, so a claim or refund
/// always sees the claimer's real progress and escrow.
pub fn get_claim(env: &Env, list_id: u32, claimer: &Address) -> ClaimRecord {
    get(env, &ClaimsKey::Claim(list_id, claimer.clone())).unwrap_or_default()
}

/// Store a claimer's record on a list and renew its TTL.
pub fn set_claim(env: &Env, list_id: u32, claimer: &Address, record: &ClaimRecord) {
    set(env, &ClaimsKey::Claim(list_id, claimer.clone()), record);
}

/// Every `ClaimsKey` variant with sample arguments, for the key guard test.
/// `index` fails to compile when a variant is added: give it the next index,
/// raise `VARIANTS` and add a sample to `all`, or the guard test fails.
#[cfg(test)]
pub(crate) mod key_samples {
    extern crate std;
    use super::*;
    #[allow(unused_imports)]
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::{Env, IntoVal, Val};

    pub const VARIANTS: usize = 10;

    pub fn index(key: &ClaimsKey) -> usize {
        match key {
            ClaimsKey::Config => 0,
            ClaimsKey::NextListId => 1,
            ClaimsKey::AssuranceList => 2,
            ClaimsKey::List(_) => 3,
            ClaimsKey::Claim(..) => 4,
            ClaimsKey::Manager => 5,
            ClaimsKey::AssuranceDeadline => 6,
            ClaimsKey::ExpiryTrackedFrom => 7,
            ClaimsKey::OpenListExpiries => 8,
            ClaimsKey::UntrackedFrom => 9,
        }
    }

    pub fn all(e: &Env) -> std::vec::Vec<Val> {
        let a = soroban_sdk::Address::generate(e);
        let keys = std::vec![
            ClaimsKey::Config,
            ClaimsKey::NextListId,
            ClaimsKey::AssuranceList,
            ClaimsKey::List(0),
            ClaimsKey::Claim(0, a.clone()),
            ClaimsKey::Manager,
            ClaimsKey::AssuranceDeadline,
            ClaimsKey::ExpiryTrackedFrom,
            ClaimsKey::OpenListExpiries,
            ClaimsKey::UntrackedFrom,
        ];
        common::testutils::assert_every_variant_sampled(
            "ClaimsKey",
            &keys.iter().map(index).collect::<std::vec::Vec<_>>(),
            VARIANTS,
        );
        keys.into_iter().map(|k| k.into_val(e)).collect()
    }
}

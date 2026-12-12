//! Storage keys and data structures for the Manager contract.

use soroban_sdk::{
    contracttype, Address, BytesN, Env, IntoVal, String, Symbol, TryFromVal, Val, Vec,
};

/// The layout version of the data this code reads and writes. A Manager
/// deployed before storage versions were recorded has none stored, and reads
/// as 1, the layout it was built with.
pub const STORAGE_VERSION: u32 = 1;

/// A registry record (`register_implementation`). Immutable once written,
/// except that `revoke_implementation` sets `revoked`, permanently.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ImplementationVersion {
    /// The slot name (`Token`, `Governor`, `ClaimMinter`, `Manager`, ...);
    /// an upgrade path joins two hashes of the same name only.
    pub name: String,
    /// Release version, which contracts running this hash report.
    pub version: String,
    pub wasm_hash: BytesN<32>,
    /// Ledger sequence of the registration.
    pub published_ledger: u64,
    pub revoked: bool,
}

/// An approved upgrade path (`approve_upgrade`). Directional and permanent;
/// a revoked target makes it unusable (`is_upgrade_approved`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UpgradeApproval {
    pub from_hash: BytesN<32>,
    pub to_hash: BytesN<32>,
    /// Ledger sequence of the approval.
    pub approved_ledger: u64,
}

/// An IPFS base URI and file extension for artwork images, passed to the
/// Metadata constructor (empty at `create_dao`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ArtworkIpfsGroup {
    pub base_uri: String,
    pub extension: String,
}

/// The Governor's settings at creation. `create_dao` checks the bounds; the
/// launch admin may change them in Setup.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GovernanceConfig {
    /// Seconds from `propose` to the start of voting
    /// (`common::MIN_GOVERNANCE_DELAY ..= common::MAX_GOVERNANCE_DELAY`).
    pub voting_delay: u32,
    /// Seconds voting stays open (same bounds).
    pub voting_period: u32,
    /// Seconds between queueing and the earliest execution (same bounds).
    pub queue_delay: u32,
    /// Votes needed to propose; at least 1.
    pub proposal_threshold: u128,
    /// Quorum in basis points of the voting supply, 1 ..=
    /// `common::MAX_QUORUM_BPS` (5,000, 50%).
    pub quorum_bps: u32,
    /// Where voting power comes from. Permanent once the DAO is created
    /// (docs/designs/governance-adapter.md).
    pub vote_source: VoteSource,
    /// The supermajority fast track: `Off` (the default) or `On` with its
    /// settings. The launch admin and, once live, a proposal can change it
    /// (docs/designs/supermajority-fast-track.md).
    pub fast_track: FastTrackSetting,
}

/// Whether a new tribe starts with the fast track on.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum FastTrackSetting {
    /// No fast track: every proposal takes the normal timings.
    Off,
    /// The fast track with these settings.
    On(FastTrackConfig),
}

impl FastTrackSetting {
    /// As the Governor constructor's `Option<FastTrack>`.
    pub fn to_common(&self) -> Option<common::fast_track::FastTrack> {
        match self {
            FastTrackSetting::Off => None,
            FastTrackSetting::On(config) => Some(config.to_common()),
        }
    }
}

/// The Manager's copy of `common::fast_track::FastTrack`, field for field
/// (keep them in sync), so the Manager's own test conversions cover it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FastTrackConfig {
    pub threshold_bps: u32,
    pub voting_delay: u32,
    pub voting_period: u32,
    pub queue_delay: u32,
    pub early_decision: bool,
}

impl FastTrackConfig {
    /// As the shared type, for `common::fast_track::check`.
    pub fn to_common(&self) -> common::fast_track::FastTrack {
        common::fast_track::FastTrack {
            threshold_bps: self.threshold_bps,
            voting_delay: self.voting_delay,
            voting_period: self.voting_period,
            queue_delay: self.queue_delay,
            early_decision: self.early_decision,
        }
    }
}

/// Where a DAO's voting power comes from.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum VoteSource {
    /// The DAO's own Token: one membership, one vote.
    Token,
    /// A vote source the Manager admin approved (`approve_vote_source`).
    /// Naming the DAO's own (predicted) Token is token-weighted voting.
    Approved(Address),
    /// Neural Quorum Governance scores: `create_dao` deploys an NQG adapter
    /// (the current `NqgVotes` implementation) wired to this DAO's Token and
    /// Treasury. Needs `token_settings.transfers_locked`
    /// (docs/designs/nqg-compatibility.md).
    Nqg(NqgVoteConfig),
}

/// What `create_dao` deploys the DAO's NQG adapter with.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NqgVoteConfig {
    /// The NQG governance contract scores are copied from. Its admin decides
    /// every score, so it is the party members trust.
    pub source: Address,
    /// Decimal places of one vote, at most `common::NQG_DECIMALS` (9 matches
    /// SCF's own token).
    pub decimals: u32,
    /// Seconds between the end of staging and the earliest activation, at
    /// most `common::MAX_NQG_ACTIVATION_DELAY` (30 days) and at least
    /// `common::MIN_NQG_ACTIVATION_DELAY` (one day) plus the Governor's
    /// voting delay, voting period and queue delay, so a proposal to
    /// abandon a bad staged epoch can pass before it takes effect.
    pub activation_delay: u64,
}

/// Auction creation config. Every payment asset must be a Stellar Asset
/// Contract (`InvalidPaymentAsset`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AuctionConfig {
    /// Seconds per auction (`common::MIN_AUCTION_DURATION ..=
    /// common::MAX_AUCTION_DURATION`).
    pub duration: u64,
    /// Lowest first bid, at least `common::MIN_RESERVE_PRICE`.
    pub reserve_price: i128,
    /// Seconds a late bid extends the auction to
    /// (`common::MIN_AUCTION_TIME_BUFFER ..= common::MAX_AUCTION_TIME_BUFFER`,
    /// one minute to one day).
    pub time_buffer: u64,
    pub payment_asset: Address,
}

/// Marketplace creation config. The payment asset must be a Stellar Asset
/// Contract.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarketplaceConfig {
    pub payment_asset: Address,
    /// The DAO's cut of secondary sales, at most `common::MAX_FEE_BPS`.
    pub secondary_fee_bps: u32,
}

/// ClaimMinter creation config: the asset Setup lists are priced in, which
/// must be a Stellar Asset Contract.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ClaimsConfig {
    pub payment_asset: Address,
}

/// A module the Manager deploys for a DAO (`create_dao` / `create_module`),
/// with its creation config. Each variant is one registry kind.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ModuleSpec {
    Auction(AuctionConfig),
    Marketplace(MarketplaceConfig),
    Claims(ClaimsConfig),
}

impl ModuleSpec {
    /// The registry kind (`common::modules::KIND_*`).
    pub fn kind_str(&self) -> &'static str {
        match self {
            ModuleSpec::Auction(_) => common::modules::KIND_AUCTION,
            ModuleSpec::Marketplace(_) => common::modules::KIND_MARKETPLACE,
            ModuleSpec::Claims(_) => common::modules::KIND_CLAIMS,
        }
    }

    /// The registry kind as a `Symbol`.
    pub fn kind(&self, env: &Env) -> Symbol {
        Symbol::new(env, self.kind_str())
    }

    /// The asset fixed in the creation config; the Manager compares the
    /// module's `payment_asset()` with it before launch.
    pub fn payment_asset(&self) -> Address {
        match self {
            ModuleSpec::Auction(c) => c.payment_asset.clone(),
            ModuleSpec::Marketplace(c) => c.payment_asset.clone(),
            ModuleSpec::Claims(c) => c.payment_asset.clone(),
        }
    }

    /// The registry name its implementations are registered under.
    pub fn implementation_name(&self) -> &'static str {
        match self {
            ModuleSpec::Auction(_) => "Auction",
            ModuleSpec::Marketplace(_) => "Marketplace",
            ModuleSpec::Claims(_) => "ClaimMinter",
        }
    }

    /// The `Current*Wasm` key `create_dao` / `create_module` deploy from.
    pub fn current_wasm_key(&self) -> ManagerKey {
        match self {
            ModuleSpec::Auction(_) => ManagerKey::CurrentAuctionWasm,
            ModuleSpec::Marketplace(_) => ManagerKey::CurrentMarketplaceWasm,
            ModuleSpec::Claims(_) => ManagerKey::CurrentClaimsWasm,
        }
    }
}

/// What `create_dao` builds: the collection, profile, slug, governance,
/// modules, and membership switches.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InitialDaoConfigValues {
    /// Collection name, 1 to 40 bytes.
    pub token_name: String,
    /// Collection symbol, 1 to 10 bytes.
    pub token_symbol: String,
    /// DAO profile JSON (description, links, image), 1 to
    /// `common::MAX_PROFILE_LENGTH` bytes. Event-only: the Metadata contract
    /// emits it and stores its hash.
    pub profile: String,
    /// Base URL of the image compositor used by the on-chain `token_uri`.
    pub renderer_base: String,
    /// Requested human-friendly DAO identifier (`[a-z0-9-]`, 4-63 chars).
    /// Claimed (unique) only at `launch_dao`; a launched DAO can move to a new
    /// slug by vote (`change_slug`).
    pub slug: String,
    pub governance: GovernanceConfig,
    /// The modules to deploy with the DAO, each kind at most once; all are
    /// optional (docs/designs/membership-models.md §2). More can be added
    /// later with `create_module`.
    pub modules: Vec<ModuleSpec>,
    /// The membership switches the Token starts with
    /// (docs/designs/locked-tokens.md); all off is an open DAO.
    pub token_settings: common::modules::TokenSettings,
    /// Kinds in `modules` whose module becomes a transfer agent at creation
    /// (visible to every member before they join); later agents need a
    /// proposal once Live.
    pub transfer_agents: Vec<Symbol>,
}

/// What launch opens. An assurance drive stores this at `open_assurance`
/// and every launch path then uses the stored copy.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LaunchConfig {
    /// Start the Auction (if the DAO has one) and grant it an allowance.
    pub launch_auction: bool,
    /// Open the Marketplace (if the DAO has one).
    pub launch_marketplace: bool,
}

/// The paid claim list a pending DAO's assurance drive opens (`open_assurance`),
/// priced in the DAO's recorded `claims_payment_asset`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssuranceListParams {
    /// Merkle root of the claim list.
    pub root: BytesN<32>,
    /// Where the full tree is published (`ipfs://...`).
    pub tree_uri: String,
    /// Price per token (0 for a free drive that still needs its threshold).
    pub price: i128,
    /// Claims stop at this ledger timestamp (after launch, too).
    pub expires_at: u64,
    /// Tokens the list may mint; also the mint allowance granted.
    pub total: u32,
    /// Distinct claimers needed before the DAO may launch.
    pub threshold_claimers: u32,
    /// Ledger timestamp after which an unlaunched drive has failed.
    pub deadline: u64,
}

/// A recorded assurance drive: the ClaimMinter list, its deadline and the
/// launch config every launch path uses.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Assurance {
    /// The DAO's ClaimMinter holding the escrow.
    pub claim_minter: Address,
    pub list_id: u32,
    /// Ledger timestamp after which an unlaunched drive has failed.
    pub deadline: u64,
    pub launch_config: LaunchConfig,
}

/// WASM hashes a DAO's contracts were deployed from (emitted in
/// `DaoCreated`); a module the DAO was created without is `None`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DaoWasmHashes {
    pub token: BytesN<32>,
    pub metadata: BytesN<32>,
    pub governor: BytesN<32>,
    pub treasury: BytesN<32>,
    pub auction: Option<BytesN<32>>,
    pub marketplace: Option<BytesN<32>>,
    pub claims: Option<BytesN<32>>,
}

/// The implementation hashes `create_dao` and `create_module` deploy from.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CurrentImplementations {
    pub token: BytesN<32>,
    pub metadata: BytesN<32>,
    pub auction: BytesN<32>,
    pub governor: BytesN<32>,
    pub treasury: BytesN<32>,
    pub marketplace: BytesN<32>,
    pub claims: BytesN<32>,
}

/// `create_dao`'s input. Both `deployer` and `launch_admin` authorise it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DaoCreationParams {
    /// Salts the addresses with `nonce`, so each deployer has its own
    /// address space (`predict_addresses`).
    pub deployer: Address,
    pub nonce: u64,
    /// Admin of every contract in Setup; consents to being named.
    pub launch_admin: Address,
    pub initial_config: InitialDaoConfigValues,
}

/// A DAO's contract addresses (returned by `create_dao`, emitted in
/// `DaoCreated` and `DaoLaunched`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DaoAddresses {
    pub token: Address,
    pub metadata: Address,
    pub governor: Address,
    pub treasury: Address,
    /// Modules deployed with the DAO (or added in Setup by `create_module`);
    /// `None` for a kind it does not have. The Token's registry is the
    /// source of truth for modules added later.
    pub auction: Option<Address>,
    pub marketplace: Option<Address>,
    pub claims: Option<Address>,
}

/// The only factory state retained until the launch administrator finalises a DAO.
///
/// Module WASM hashes are deliberately NOT stored: launch reads the code each
/// contract runs now (`executable()`) and checks it against the registry, so
/// a pre-launch admin `upgrade` is honoured and a revoked hash is rejected.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingDao {
    pub addresses: DaoAddresses,
    /// The only address that may launch, rename, open a drive or recover.
    pub launch_admin: Address,
    /// Requested slug; claimed at `launch_dao` (or reserved by
    /// `open_assurance`), changeable with `update_pending_slug` until a
    /// drive opens.
    pub slug: String,
    /// Payment assets fixed in each module's creation config; launch refuses
    /// a module whose `payment_asset()` changed (`PaymentAssetMismatch`).
    /// `None` for a kind the DAO does not have.
    pub auction_payment_asset: Option<Address>,
    pub marketplace_payment_asset: Option<Address>,
    pub claims_payment_asset: Option<Address>,
}

/// Manager storage keys (namespaced with `common::ns`). Instance unless
/// marked persistent.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ManagerKey {
    ManagerAdmin,
    FactoryPaused,
    /// Persistent: hash -> [`ImplementationVersion`].
    Implementation(BytesN<32>),
    /// Persistent: name -> `common::upgrade::LatestPointer` (D42).
    LatestImplementation(String),
    /// Persistent: (from, to) -> [`UpgradeApproval`].
    UpgradeApproval(BytesN<32>, BytesN<32>),
    CurrentTokenWasm,
    CurrentMetadataWasm,
    CurrentAuctionWasm,
    CurrentGovernorWasm,
    CurrentTreasuryWasm,
    CurrentMarketplaceWasm,
    CurrentManagerWasm,
    CurrentManagerVersion,
    /// Persistent: token -> [`PendingDao`], removed at launch.
    PendingDao(Address),
    /// Persistent: the proposed admin awaiting `accept_admin`.
    PendingAdmin,
    /// Persistent: slug -> token address, written at `launch_dao` or when `open_assurance`
    /// reserves the slug, moved by `change_slug` (the old slug is removed) and
    /// removed by `release_slug` after a failed drive. Renewed by the DAO's
    /// renewal sweep.
    SlugToDao(String),
    /// Persistent: token address -> current slug, written with `SlugToDao` (`launch_dao`,
    /// `open_assurance`, `change_slug`) and removed with it (`release_slug`).
    /// Renewed by the DAO's renewal sweep.
    DaoSlug(Address),
    /// Instance: the ClaimMinter implementation `create_dao` deploys.
    CurrentClaimsWasm,
    /// (token, kind) -> u32: modules of `kind` `create_module` deployed for
    /// the DAO, the `n` in its salt. Persistent, renewed by the DAO's sweep.
    ModuleCount(Address, Symbol),
    /// token -> [`Assurance`], written by `open_assurance` and kept for the
    /// pending DAO's life (a failed drive keeps it: the DAO never launches).
    /// Persistent, renewed by the DAO's sweep while pending.
    Assurance(Address),
    /// source -> display name: a vote source (`common::clients::VoteSourceApi`)
    /// the Manager admin approved for new DAOs. Persistent; platform state,
    /// renewed with the implementation records (`scripts/renew-code-ttl.mjs`).
    ApprovedVoteSource(Address),
    /// Instance: the `NqgVotes` implementation `create_dao` deploys for a DAO
    /// that chooses NQG (`set_current_nqg_votes`).
    CurrentNqgVotesWasm,
}

/// The Manager admin, or `None` if none was recorded.
pub fn get_admin(env: &Env) -> Option<Address> {
    env.storage()
        .instance()
        .get(&common::ns(env, ManagerKey::ManagerAdmin))
}

/// Records the Manager admin (constructor and `accept_admin`).
pub fn write_admin(env: &Env, admin: &Address) {
    env.storage()
        .instance()
        .set(&common::ns(env, ManagerKey::ManagerAdmin), admin);
}

/// Whether `pause_factory` is in force; false when never set.
pub fn is_factory_paused(env: &Env) -> bool {
    env.storage()
        .instance()
        .get(&common::ns(env, ManagerKey::FactoryPaused))
        .unwrap_or(false)
}

/// Records the factory pause (constructor, `pause_factory`,
/// `unpause_factory`).
pub fn set_factory_paused(env: &Env, paused: bool) {
    env.storage()
        .instance()
        .set(&common::ns(env, ManagerKey::FactoryPaused), &paused);
}

/// Extend the Manager instance entry. Called by every entrypoint.
///
/// The instance entry holds only bounded keys (Admin, FactoryPaused, Current*),
/// so its size never grows with registrations or DAO creations.
pub fn extend_instance_ttl(env: &Env) {
    common::ttl::extend_instance(env);
}

/// Read a persistent entry and extend its TTL when present.
pub fn get_persistent<V: TryFromVal<Env, Val>>(env: &Env, key: &ManagerKey) -> Option<V> {
    let key = common::ns(env, key.clone());
    let value = env.storage().persistent().get(&key);
    if value.is_some() {
        common::ttl::extend_persistent(env, &key);
    }
    value
}

/// Write a persistent entry and extend its TTL.
pub fn set_persistent<V: IntoVal<Env, Val>>(env: &Env, key: &ManagerKey, value: &V) {
    let key = common::ns(env, key.clone());
    env.storage().persistent().set(&key, value);
    common::ttl::extend_persistent(env, &key);
}

/// Deletes a persistent entry; nothing happens if it is absent.
pub fn remove_persistent(env: &Env, key: &ManagerKey) {
    env.storage()
        .persistent()
        .remove(&common::ns(env, key.clone()));
}

/// Whether a live persistent entry exists. Does not extend TTL.
pub fn has_persistent(env: &Env, key: &ManagerKey) -> bool {
    env.storage()
        .persistent()
        .has(&common::ns(env, key.clone()))
}

/// Every `ManagerKey` variant with sample arguments, for the key guard test.
/// `index` fails to compile when a variant is added: give it the next index,
/// raise `VARIANTS` and add a sample to `all`, or the guard test fails.
#[cfg(test)]
pub(crate) mod key_samples {
    extern crate std;
    use super::*;
    #[allow(unused_imports)]
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::{Env, IntoVal, Val};

    pub const VARIANTS: usize = 22;

    pub fn index(key: &ManagerKey) -> usize {
        match key {
            ManagerKey::ManagerAdmin => 0,
            ManagerKey::FactoryPaused => 1,
            ManagerKey::Implementation(_) => 2,
            ManagerKey::LatestImplementation(_) => 3,
            ManagerKey::UpgradeApproval(..) => 4,
            ManagerKey::CurrentTokenWasm => 5,
            ManagerKey::CurrentMetadataWasm => 6,
            ManagerKey::CurrentAuctionWasm => 7,
            ManagerKey::CurrentGovernorWasm => 8,
            ManagerKey::CurrentTreasuryWasm => 9,
            ManagerKey::CurrentMarketplaceWasm => 10,
            ManagerKey::CurrentManagerWasm => 11,
            ManagerKey::CurrentManagerVersion => 12,
            ManagerKey::PendingDao(_) => 13,
            ManagerKey::PendingAdmin => 14,
            ManagerKey::SlugToDao(_) => 15,
            ManagerKey::DaoSlug(_) => 16,
            ManagerKey::CurrentClaimsWasm => 17,
            ManagerKey::ModuleCount(..) => 18,
            ManagerKey::Assurance(_) => 19,
            ManagerKey::ApprovedVoteSource(_) => 20,
            ManagerKey::CurrentNqgVotesWasm => 21,
        }
    }

    #[allow(unused_variables)]
    pub fn all(e: &Env) -> std::vec::Vec<Val> {
        let a = soroban_sdk::Address::generate(e);
        let id = soroban_sdk::BytesN::<32>::from_array(e, &[0; 32]);
        let text = soroban_sdk::String::from_str(e, "x");
        let keys = std::vec![
            ManagerKey::ManagerAdmin,
            ManagerKey::FactoryPaused,
            ManagerKey::Implementation(id.clone()),
            ManagerKey::LatestImplementation(text.clone()),
            ManagerKey::UpgradeApproval(id.clone(), id.clone()),
            ManagerKey::CurrentTokenWasm,
            ManagerKey::CurrentMetadataWasm,
            ManagerKey::CurrentAuctionWasm,
            ManagerKey::CurrentGovernorWasm,
            ManagerKey::CurrentTreasuryWasm,
            ManagerKey::CurrentMarketplaceWasm,
            ManagerKey::CurrentManagerWasm,
            ManagerKey::CurrentManagerVersion,
            ManagerKey::PendingDao(a.clone()),
            ManagerKey::PendingAdmin,
            ManagerKey::SlugToDao(text.clone()),
            ManagerKey::DaoSlug(a.clone()),
            ManagerKey::CurrentClaimsWasm,
            ManagerKey::ModuleCount(a.clone(), soroban_sdk::Symbol::new(e, "claims")),
            ManagerKey::Assurance(a.clone()),
            ManagerKey::ApprovedVoteSource(a.clone()),
            ManagerKey::CurrentNqgVotesWasm,
        ];
        common::testutils::assert_every_variant_sampled(
            "ManagerKey",
            &keys.iter().map(index).collect::<std::vec::Vec<_>>(),
            VARIANTS,
        );
        keys.into_iter().map(|k| k.into_val(e)).collect()
    }
}

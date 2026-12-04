//! Manager events and their emission helpers. Every state change the
//! indexer or a member needs to see is an event; the emitting contract is the
//! Manager.

use common::modules::ModuleEntry;
use soroban_sdk::{contractevent, Address, BytesN, Env, String, Symbol, Vec};

use crate::storage::{CurrentImplementations, DaoAddresses, DaoWasmHashes};

/// Emitted by the constructor.
#[contractevent]
pub struct ManagerInitialized {
    #[topic]
    pub admin: Address,
    pub version: String,
    pub deployed_ledger: u64,
}

/// Emitted by `propose_admin`; the handover completes at `accept_admin`.
#[contractevent]
pub struct AdminProposed {
    #[topic]
    pub current_admin: Address,
    #[topic]
    pub proposed_admin: Address,
}

/// Emitted by `accept_admin`.
#[contractevent]
pub struct AdminChanged {
    #[topic]
    pub old_admin: Address,
    #[topic]
    pub new_admin: Address,
}

/// Emitted by `register_implementation`.
#[contractevent]
pub struct ImplementationRegistered {
    pub name: String,
    pub version: String,
    #[topic]
    pub wasm_hash: BytesN<32>,
    pub published_ledger: u64,
}

/// Emitted by `set_latest_implementation`.
#[contractevent]
pub struct LatestImplementationSet {
    #[topic]
    pub name: String,
    #[topic]
    pub wasm_hash: BytesN<32>,
    pub version: String,
}

/// Emitted by `approve_upgrade` (once per path: re-approving emits nothing).
#[contractevent]
pub struct UpgradeApproved {
    #[topic]
    pub from_hash: BytesN<32>,
    #[topic]
    pub to_hash: BytesN<32>,
    pub approved_ledger: u64,
}

/// Emitted by `revoke_upgrade`: the path is no longer approved. Approving
/// it again records a new approval ledger, so its notice starts over.
#[contractevent]
pub struct UpgradeApprovalRevoked {
    #[topic]
    pub from_hash: BytesN<32>,
    #[topic]
    pub to_hash: BytesN<32>,
    /// The ledger the approval was removed at.
    pub ledger: u64,
}

/// Emitted by `recover_claims`, before the failed drive's ClaimMinter moves
/// from `from_hash` to `to_hash` (the ClaimMinter's own `Upgraded` follows).
#[contractevent]
pub struct ClaimsRecovered {
    #[topic]
    pub token_address: Address,
    pub claim_minter: Address,
    pub from_hash: BytesN<32>,
    pub to_hash: BytesN<32>,
}

/// Emitted by `revoke_implementation`.
#[contractevent]
pub struct ImplementationRevoked {
    #[topic]
    pub wasm_hash: BytesN<32>,
    pub revoked_ledger: u64,
}
/// A vote source approved (or its approval withdrawn) for new DAOs.
#[contractevent]
pub struct VoteSourceApproved {
    #[topic]
    pub source: Address,
    pub approved: bool,
    pub name: String,
}

/// Emitted by `create_dao`: the DAO's addresses, the code it was deployed
/// from and its requested slug. Creators verify `wasm_hashes` before launch.
#[contractevent]
pub struct DaoCreated {
    #[topic]
    pub token_address: Address,
    #[topic]
    pub deployer: Address,
    #[topic]
    pub launch_admin: Address,
    pub created_ledger: u64,
    pub modules: DaoAddresses,
    /// WASM hashes the modules were deployed from.
    pub wasm_hashes: DaoWasmHashes,
    /// Requested slug. Not unique until claimed at launch (`SlugClaimed`).
    pub slug: String,
}

/// Emitted by `update_pending_slug`.
#[contractevent]
pub struct PendingSlugUpdated {
    #[topic]
    pub token_address: Address,
    pub slug: String,
}

/// Emitted when the DAO's slug becomes its unique id: at launch, or earlier
/// when `open_assurance` reserves it (it can later change by vote, see
/// `SlugChanged`, or be freed after a failed drive, see `SlugReleased`).
#[contractevent]
pub struct SlugClaimed {
    #[topic]
    pub token_address: Address,
    #[topic]
    pub slug: String,
}
/// Emitted by `cancel_pending_admin`.
#[contractevent]
pub struct AdminProposalCancelled {
    #[topic]
    pub current_admin: Address,
    #[topic]
    pub cancelled_admin: Address,
}
/// Emitted by `pause_factory`.
#[contractevent]
pub struct FactoryPaused {}

/// Emitted by `unpause_factory`.
#[contractevent]
pub struct FactoryUnpaused {}

/// Emitted by `launch_dao` and `launch_when_ready`: every contract is Live
/// with the Treasury as admin, and the Manager holds no further authority.
#[contractevent]
pub struct DaoLaunched {
    #[topic]
    pub token_address: Address,
    pub launched_ledger: u64,
    pub modules: DaoAddresses,
    pub launch_auction: bool,
    pub launch_marketplace: bool,
    /// The registered modules at launch (the Token's registry): the
    /// indexer knows the launch set without the Token's `ModuleRegistered`.
    pub registry: Vec<ModuleEntry>,
}

/// Emitted by `open_assurance`: the drive's list, its deadline and the
/// launch config every launch path will use. The slug is reserved
/// (`SlugClaimed`) in the same call.
#[contractevent]
pub struct AssuranceOpened {
    #[topic]
    pub token_address: Address,
    pub claim_minter: Address,
    pub list_id: u32,
    pub deadline: u64,
    pub launch_auction: bool,
    pub launch_marketplace: bool,
}

/// Emitted by `release_slug`: a failed drive's reserved slug is free again.
#[contractevent]
pub struct SlugReleased {
    #[topic]
    pub token_address: Address,
    #[topic]
    pub slug: String,
}

/// Emitted by `create_module`: the `n`th module of `kind` for the DAO,
/// at `predict_module_address(token, kind, n)`.
#[contractevent]
pub struct ModuleCreated {
    #[topic]
    pub token_address: Address,
    #[topic]
    pub kind: Symbol,
    pub n: u32,
    pub address: Address,
}

/// Emitted by `set_current_implementations`: the hashes new DAOs and modules
/// deploy from.
#[contractevent]
pub struct CurrentImplementationsUpdated {
    pub token: BytesN<32>,
    pub metadata: BytesN<32>,
    pub auction: BytesN<32>,
    pub governor: BytesN<32>,
    pub treasury: BytesN<32>,
    pub marketplace: BytesN<32>,
    pub claims: BytesN<32>,
}

/// Emitted by `upgrade_manager`, before the Manager's code is swapped.
#[contractevent]
pub struct ManagerUpgraded {
    #[topic]
    pub from_hash: BytesN<32>,
    #[topic]
    pub to_hash: BytesN<32>,
    pub from_version: String,
    pub to_version: String,
    pub upgraded_ledger: u64,
}

// ============================================================================
// Implementation Management Events
// ============================================================================

/// Emitted when a new implementation is registered.
pub fn emit_implementation_registered(
    env: &Env,
    name: &String,
    version: &String,
    wasm_hash: &BytesN<32>,
    published_ledger: u64,
) {
    ImplementationRegistered {
        name: name.clone(),
        version: version.clone(),
        wasm_hash: wasm_hash.clone(),
        published_ledger,
    }
    .publish(env);
}

/// Emitted when an upgrade path is approved.
pub fn emit_upgrade_approved(
    env: &Env,
    from_hash: &BytesN<32>,
    to_hash: &BytesN<32>,
    approved_ledger: u64,
) {
    UpgradeApproved {
        from_hash: from_hash.clone(),
        to_hash: to_hash.clone(),
        approved_ledger,
    }
    .publish(env);
}

/// Emitted when an implementation is revoked.
pub fn emit_implementation_revoked(env: &Env, wasm_hash: &BytesN<32>, revoked_ledger: u64) {
    ImplementationRevoked {
        wasm_hash: wasm_hash.clone(),
        revoked_ledger,
    }
    .publish(env);
}

/// `create_dao` deployed an NQG adapter as the DAO's vote source.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NqgVotesDeployed {
    #[topic]
    pub token_address: Address,
    pub adapter: Address,
    /// The NQG governance contract the adapter copies scores from.
    pub source: Address,
    pub wasm_hash: BytesN<32>,
}

/// `set_current_nqg_votes`: new NQG DAOs get adapters from `wasm_hash`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CurrentNqgVotesUpdated {
    pub wasm_hash: BytesN<32>,
}

/// Publishes `VoteSourceApproved` from `approve_vote_source`, when the admin
/// approves a vote source or withdraws its approval.
pub fn emit_vote_source_approved(env: &Env, source: &Address, approved: bool, name: &String) {
    VoteSourceApproved {
        source: source.clone(),
        approved,
        name: name.clone(),
    }
    .publish(env);
}

// ============================================================================
// Factory Events
// ============================================================================

/// Emitted when a new DAO is created.
#[allow(clippy::too_many_arguments)] // mirrors the event fields 1:1
pub fn emit_dao_created(
    env: &Env,
    token_address: &Address,
    deployer: &Address,
    launch_admin: &Address,
    created_ledger: u64,
    modules: &DaoAddresses,
    wasm_hashes: &DaoWasmHashes,
    slug: &String,
) {
    DaoCreated {
        token_address: token_address.clone(),
        deployer: deployer.clone(),
        launch_admin: launch_admin.clone(),
        created_ledger,
        modules: modules.clone(),
        wasm_hashes: wasm_hashes.clone(),
        slug: slug.clone(),
    }
    .publish(env);
}

/// Emitted when a pending DAO's requested slug changes.
pub fn emit_pending_slug_updated(env: &Env, token_address: &Address, slug: &String) {
    PendingSlugUpdated {
        token_address: token_address.clone(),
        slug: slug.clone(),
    }
    .publish(env);
}

/// Emitted by `change_slug`: a launched DAO moved to `new_slug` and released
/// `old_slug`, which any DAO may claim from the same ledger on.
#[contractevent]
pub struct SlugChanged {
    #[topic]
    pub token_address: Address,
    #[topic]
    pub new_slug: String,
    pub old_slug: String,
}

/// Emitted when a launched DAO changes its slug.
pub fn emit_slug_changed(env: &Env, token_address: &Address, old_slug: &String, new_slug: &String) {
    SlugChanged {
        token_address: token_address.clone(),
        new_slug: new_slug.clone(),
        old_slug: old_slug.clone(),
    }
    .publish(env);
}

/// Emitted when a DAO's slug is claimed, at launch or when a drive opens.
pub fn emit_slug_claimed(env: &Env, token_address: &Address, slug: &String) {
    SlugClaimed {
        token_address: token_address.clone(),
        slug: slug.clone(),
    }
    .publish(env);
}

/// Emitted when the admin selects the latest implementation for a name.
pub fn emit_latest_implementation_set(
    env: &Env,
    name: &String,
    wasm_hash: &BytesN<32>,
    version: &String,
) {
    LatestImplementationSet {
        name: name.clone(),
        wasm_hash: wasm_hash.clone(),
        version: version.clone(),
    }
    .publish(env);
}

/// Emitted when factory is paused.
pub fn emit_factory_paused(env: &Env) {
    FactoryPaused {}.publish(env);
}

/// Emitted when factory is unpaused.
pub fn emit_factory_unpaused(env: &Env) {
    FactoryUnpaused {}.publish(env);
}

/// Publishes `DaoLaunched` at the end of every launch (`launch_dao`,
/// `launch_when_ready`), with the DAO's addresses, the launch choices, and its
/// module registry at launch.
pub fn emit_dao_launched(
    env: &Env,
    token_address: &Address,
    launched_ledger: u64,
    modules: &DaoAddresses,
    launch_auction: bool,
    launch_marketplace: bool,
    registry: &Vec<ModuleEntry>,
) {
    DaoLaunched {
        token_address: token_address.clone(),
        launched_ledger,
        modules: modules.clone(),
        launch_auction,
        launch_marketplace,
        registry: registry.clone(),
    }
    .publish(env);
}

/// Publishes `ModuleCreated` from `create_module`, for the `n`th module of
/// `kind` the Manager deployed for the DAO.
pub fn emit_module_created(
    env: &Env,
    token_address: &Address,
    kind: &Symbol,
    n: u32,
    address: &Address,
) {
    ModuleCreated {
        token_address: token_address.clone(),
        kind: kind.clone(),
        n,
        address: address.clone(),
    }
    .publish(env);
}

// ============================================================================
// Admin Events
// ============================================================================

/// Emitted when current implementation WASMs are updated.
pub fn emit_current_implementations_updated(env: &Env, current: &CurrentImplementations) {
    CurrentImplementationsUpdated {
        token: current.token.clone(),
        metadata: current.metadata.clone(),
        auction: current.auction.clone(),
        governor: current.governor.clone(),
        treasury: current.treasury.clone(),
        marketplace: current.marketplace.clone(),
        claims: current.claims.clone(),
    }
    .publish(env);
}

/// Emitted when Manager is initialized.
pub fn emit_manager_initialized(
    env: &Env,
    admin: &Address,
    version: &String,
    deployed_ledger: u64,
) {
    ManagerInitialized {
        admin: admin.clone(),
        version: version.clone(),
        deployed_ledger,
    }
    .publish(env);
}

/// Emitted when Manager itself is upgraded.
pub fn emit_manager_upgraded(
    env: &Env,
    from_hash: &BytesN<32>,
    to_hash: &BytesN<32>,
    from_version: &String,
    to_version: &String,
    upgraded_ledger: u64,
) {
    ManagerUpgraded {
        from_hash: from_hash.clone(),
        to_hash: to_hash.clone(),
        from_version: from_version.clone(),
        to_version: to_version.clone(),
        upgraded_ledger,
    }
    .publish(env);
}

/// Emitted when the admin proposes a successor.
pub fn emit_admin_proposed(env: &Env, current_admin: &Address, proposed_admin: &Address) {
    AdminProposed {
        current_admin: current_admin.clone(),
        proposed_admin: proposed_admin.clone(),
    }
    .publish(env);
}

/// Emitted when the admin cancels a pending handover.
pub fn emit_admin_proposal_cancelled(env: &Env, current_admin: &Address, cancelled: &Address) {
    AdminProposalCancelled {
        current_admin: current_admin.clone(),
        cancelled_admin: cancelled.clone(),
    }
    .publish(env);
}

/// Emitted when a proposed admin accepts.
pub fn emit_admin_changed(env: &Env, old_admin: &Address, new_admin: &Address) {
    AdminChanged {
        old_admin: old_admin.clone(),
        new_admin: new_admin.clone(),
    }
    .publish(env);
}

pub fn emit_nqg_votes_deployed(
    env: &Env,
    token_address: &Address,
    adapter: &Address,
    source: &Address,
    wasm_hash: &BytesN<32>,
) {
    NqgVotesDeployed {
        token_address: token_address.clone(),
        adapter: adapter.clone(),
        source: source.clone(),
        wasm_hash: wasm_hash.clone(),
    }
    .publish(env);
}

pub fn emit_current_nqg_votes_updated(env: &Env, wasm_hash: &BytesN<32>) {
    CurrentNqgVotesUpdated {
        wasm_hash: wasm_hash.clone(),
    }
    .publish(env);
}

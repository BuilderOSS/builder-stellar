#![allow(clippy::too_many_arguments)] // constructors take every wired address/param explicitly

use soroban_sdk::{
    contract, contractimpl, panic_with_error, Address, BytesN, Env, Executable, String, Symbol, Vec,
};
use stellar_governance::votes::{
    emit_delegate_changed as emit_library_delegate_changed, get_delegate, num_checkpoints,
    transfer_voting_units, Votes, VotesStorageKey,
};
use stellar_tokens::non_fungible::{
    emit_mint, emit_transfer,
    sequential::{increment_token_id, next_token_id},
    Base, NFTStorageKey, OWNER_EXTEND_AMOUNT, OWNER_TTL_THRESHOLD,
};

use common::clients::{MetadataHookClient, TokenUriClient};
use common::modules::{self, MintGrant, ModuleEntry, TokenSettings};

use crate::error::TokenError;
use crate::events::{
    emit_launched, emit_metadata_updated, emit_mint_allowance_changed, emit_module_registered,
    emit_module_unregistered, emit_token_batch_mint, emit_token_initialized, emit_token_mint,
    AgentTransfer, DaoRecoveryChanged, DaoTransfer, MembersOnlyDelegationChanged,
    MetadataHookFailed, TransferAgentChanged, TransfersLockChanged,
};
use crate::storage::*;

/// DAO governance token: a sequential-id NFT where each token is one vote.
///
/// # Voting supply
///
/// Tokens held by the DAO's Treasury and by every registered module marked
/// `non_voting` (today the Auction and the Marketplace) carry no voting power.
/// Moving a token into one of them burns its voting unit (OpenZeppelin
/// `transfer_voting_units(Some(from), None, 1)`) and moving it out mints the
/// unit again. The votes `TotalSupply` checkpoint therefore counts only tokens
/// that can actually vote, which is what the Governor's quorum and
/// proposal-threshold checks read. Registering a non-voting module moves the
/// votes of whatever it already holds out of the supply the same way, and
/// unregistering one is refused while it holds tokens (`ModuleHoldsTokens`),
/// so balances and voting units can never drift apart
/// (docs/designs/membership-models.md §1).
///
/// The votes `TotalSupply`, and so `total_supply()`, is this voting supply,
/// not the number of tokens minted (`minted()`).
///
/// # Module custody
///
/// Only a non-voting module brings tokens into its own custody: a transfer
/// or mint to one fails `ModuleCustodyClosed` unless the module itself is
/// the minter, the spender or the transfer agent of the call. The Auction
/// mints each lot to itself, and the Marketplace pulls a listed token with
/// `transfer_from` and mints pool stock to itself, so both pass; a token
/// sent to either by anyone else is refused. One exception: the built-in
/// Auction or Marketplace (a registered non-voting module of kind `auction`
/// or `marketplace`) may `transfer` a token straight into another
/// non-voting module's custody, so an auction settles, and a listing is
/// cancelled, expires or is returned, when the winner or the seller is
/// itself a custody module registered after it won or listed. The token
/// stays in DAO custody, so no vote moves. A custom non-voting module gets
/// no such exception: it cannot push a token into another module's
/// custody. A non-voting module therefore gains tokens only through its own
/// entry points or from the Auction or Marketplace, and a proposal that
/// pauses it and empties it can unregister it. The Treasury is not a module and takes tokens from
/// anyone, but it cannot send one into a module's custody (the module pulls
/// it in).
///
/// # Minting
///
/// The admin (the launch admin in Setup, the Treasury once live) mints without
/// limit. A registered module mints against its `MintAllowance`; an allowance
/// of `u32::MAX` is unlimited and never spent. Before launch only the `claims`
/// module may use its allowance. Spending allowance on a mint emits no event
/// (no `MintAllowanceChanged`); read what is left with `mint_allowance`.
///
/// # Storage layout
///
/// Every entry point that changes state first checks that the stored data
/// layout is the one this code expects (`common::upgrade::is_current_layout`)
/// and fails `StorageVersionMismatch` otherwise: after an upgrade whose
/// `migrate` has not run, or an upgrade to code with an older layout. The
/// views (balances, votes and checkpoints the Governor reads, `token_uri`),
/// `upgrade` and `migrate` stay outside the gate, so a proposal can still be
/// voted on and can finish or undo the upgrade.
#[contract]
pub struct DaoTokenContract;

#[contractimpl]
impl DaoTokenContract {
    /// Initializes the token.
    ///
    /// * `admin` - setup-phase admin (the launch admin); becomes the Treasury at launch
    /// * `treasury` - DAO Treasury; `launch` must be called with exactly this address
    /// * `name`, `symbol` - collection name and symbol (OpenZeppelin caps them
    ///   at 40 and 10 bytes; both must be safe text, `common::is_safe_text`,
    ///   because the on-chain token JSON copies the name verbatim and wallets
    ///   show both, `InvalidName`)
    /// * `metadata` - metadata contract called on every mint to seed artwork
    /// * `manager` - Manager contract (upgrade approvals, launch)
    /// * `current_hash` - this implementation's WASM hash (the release version is
    ///   read from the Manager registry, see `version`)
    ///
    /// * `settings` - the membership switches (docs/designs/locked-tokens.md)
    ///
    /// Core wiring only: the Manager registers the DAO's modules (Auction,
    /// Marketplace, ClaimMinter) with `register_module` right after deploying
    /// them.
    pub fn __constructor(
        e: &Env,
        admin: Address,
        treasury: Address,
        name: String,
        symbol: String,
        metadata: Address,
        manager: Address,
        current_hash: BytesN<32>,
        settings: TokenSettings,
    ) {
        Self::set_name_and_symbol(e, &name, &symbol);
        common::admin::init(e, &admin);
        let instance = e.storage().instance();
        instance.set(&common::ns(e, TokenKey::MetadataContract), &metadata);
        instance.set(&common::ns(e, TokenKey::Manager), &manager);
        instance.set(&common::ns(e, TokenKey::Treasury), &treasury);
        instance.set(&common::ns(e, TokenKey::Settings), &settings);
        common::upgrade::init(e, &current_hash, STORAGE_VERSION);
        emit_token_initialized(e, &admin, &name, &symbol, &settings);
    }

    // ========================================================================
    // Membership switches (docs/designs/locked-tokens.md)
    // ========================================================================

    /// The three membership switches.
    pub fn settings(e: &Env) -> TokenSettings {
        e.storage()
            .instance()
            .get(&common::ns(e, TokenKey::Settings))
            .unwrap_or_default()
    }

    /// Tokens move only along DAO-controlled paths.
    pub fn transfers_locked(e: &Env) -> bool {
        Self::settings(e).transfers_locked
    }

    /// Holders delegate only to themselves or another voting member.
    pub fn members_only_delegation(e: &Env) -> bool {
        Self::settings(e).members_only_delegation
    }

    /// The Treasury may move any member's token by proposal.
    pub fn dao_recovery(e: &Env) -> bool {
        Self::settings(e).dao_recovery
    }

    /// Lock or unlock transfers (the admin: the launch admin in Setup, the
    /// Treasury by proposal once Live; `SettingUnchanged` if unchanged).
    /// Locking moves no token but removes every member's exit by sale, so the
    /// web flags it. Applies from the next call.
    pub fn set_transfers_locked(e: &Env, locked: bool) {
        Self::require_current_layout(e);
        let changed_by = common::admin::require_admin(e);
        common::ttl::extend_instance(e);
        let mut settings = Self::settings(e);
        if settings.transfers_locked == locked {
            panic_with_error!(e, TokenError::SettingUnchanged);
        }
        settings.transfers_locked = locked;
        Self::write_settings(e, &settings);
        TransfersLockChanged { locked, changed_by }.publish(e);
    }

    /// Turn members-only delegation on or off (same authority). Governs new
    /// `delegate` calls only: delegations already in place stay.
    pub fn set_members_only_delegation(e: &Env, enabled: bool) {
        Self::require_current_layout(e);
        let changed_by = common::admin::require_admin(e);
        common::ttl::extend_instance(e);
        let mut settings = Self::settings(e);
        if settings.members_only_delegation == enabled {
            panic_with_error!(e, TokenError::SettingUnchanged);
        }
        settings.members_only_delegation = enabled;
        Self::write_settings(e, &settings);
        MembersOnlyDelegationChanged {
            enabled,
            changed_by,
        }
        .publish(e);
    }

    /// Turn DAO recovery on or off (same authority). On, a passed proposal
    /// can move any member's token with `dao_transfer`; one proposal may turn
    /// it on and use it in the same execution.
    pub fn set_dao_recovery(e: &Env, enabled: bool) {
        Self::require_current_layout(e);
        let changed_by = common::admin::require_admin(e);
        common::ttl::extend_instance(e);
        let mut settings = Self::settings(e);
        if settings.dao_recovery == enabled {
            panic_with_error!(e, TokenError::SettingUnchanged);
        }
        settings.dao_recovery = enabled;
        Self::write_settings(e, &settings);
        DaoRecoveryChanged {
            enabled,
            changed_by,
        }
        .publish(e);
    }

    /// Move `token_id` from whoever owns it now to `to`, without the owner's
    /// signature (the admin: the Treasury, by proposal; Live only; only while
    /// `dao_recovery` is on, `RecoveryOff`). Lost-key recovery, and by the
    /// same power recall. Taking the current owner means a holder cannot
    /// dodge a recall by moving wallets during the vote. Neither the owner
    /// nor `to` may be a registered module (`ModuleCustody`): custody keeps
    /// its own records. Votes move as on any transfer.
    pub fn dao_transfer(e: &Env, token_id: u32, to: Address) {
        Self::require_current_layout(e);
        let changed_by = common::admin::require_admin(e);
        common::lifecycle::require_live(e);
        common::ttl::extend_instance(e);
        if !Self::settings(e).dao_recovery {
            panic_with_error!(e, TokenError::RecoveryOff);
        }
        let from = Base::owner_of(e, token_id);
        if Self::find_module(e, &from).is_some() || Self::find_module(e, &to).is_some() {
            panic_with_error!(e, TokenError::ModuleCustody);
        }
        Self::move_token(e, &from, &to, token_id);
        DaoTransfer {
            from,
            to,
            token_id,
            changed_by,
        }
        .publish(e);
    }

    // ========================================================================
    // Transfer agents (the plug-in point, e.g. the Circle's membership move)
    // ========================================================================

    /// The modules that may call `agent_transfer`.
    pub fn transfer_agents(e: &Env) -> Vec<Address> {
        e.storage()
            .instance()
            .get(&common::ns(e, TokenKey::TransferAgents))
            .unwrap_or_else(|| Vec::new(e))
    }

    /// Make a registered module a transfer agent, or stop it being one
    /// (`NotAModule`; `SettingUnchanged`). Same authority as
    /// `register_module`: in Setup only the Manager (at `create_dao`, for the
    /// kinds the creation config names), once Live only the admin (the
    /// Treasury, by proposal). The launch admin can never grant it, and
    /// between the handoff and launch nobody can (`Frozen`, audit 0.7.0
    /// TOK-01), as with the registry.
    pub fn set_transfer_agent(e: &Env, module: Address, enabled: bool) {
        Self::require_current_layout(e);
        let changed_by = Self::require_registry_open(e);
        common::ttl::extend_instance(e);
        if Self::find_module(e, &module).is_none() {
            panic_with_error!(e, TokenError::NotAModule);
        }
        let mut agents = Self::transfer_agents(e);
        let index = agents.first_index_of(&module);
        match (enabled, index) {
            (true, None) => agents.push_back(module.clone()),
            (false, Some(i)) => {
                agents.remove(i);
            }
            _ => panic_with_error!(e, TokenError::SettingUnchanged),
        }
        Self::write_transfer_agents(e, &agents);
        TransferAgentChanged {
            module,
            enabled,
            changed_by,
        }
        .publish(e);
    }

    /// A transfer agent moves `token_id` from `from` to `to` (Live only;
    /// `agent` and `from` both authorize; `NotTransferAgent`). Works on locked
    /// and unlocked tokens alike, and does not check the recipient's consent:
    /// an agent that needs it checks it itself. The one exception is a
    /// non-voting module, which receives a token only when it is the agent
    /// or the owner (`ModuleCustodyClosed`). Emits OpenZeppelin `Transfer`
    /// and `AgentTransfer`.
    pub fn agent_transfer(e: &Env, agent: Address, from: Address, to: Address, token_id: u32) {
        Self::require_current_layout(e);
        common::lifecycle::require_live(e);
        agent.require_auth();
        from.require_auth();
        common::ttl::extend_instance(e);
        if !Self::transfer_agents(e).contains(&agent) {
            panic_with_error!(e, TokenError::NotTransferAgent);
        }
        Self::require_custody_entry(e, &to, &[&agent, &from]);
        Self::move_token(e, &from, &to, token_id);
        AgentTransfer {
            agent,
            from,
            to,
            token_id,
        }
        .publish(e);
    }

    /// Replaces this contract's WASM with `to_hash` (admin only: the launch
    /// admin in Setup, the Treasury by proposal once live). `from_hash` must
    /// be the running hash, and the Manager must have approved the
    /// `from_hash` to `to_hash` step (`common::upgrade::apply`). Run `migrate`
    /// afterwards when the new code has a newer storage layout.
    pub fn upgrade(e: &Env, from_hash: BytesN<32>, to_hash: BytesN<32>) {
        common::admin::require_admin(e);
        common::upgrade::apply(e, &Self::manager(e), &from_hash, &to_hash);
    }

    /// Advance the storage layout after an upgrade (admin only: the launch
    /// admin in Setup, the Treasury by proposal once live). Fails
    /// `NothingToMigrate` unless the stored layout is older than this code's.
    /// Until it runs, every entry point that changes state fails
    /// `StorageVersionMismatch`; a governance upgrade runs `upgrade` and
    /// `migrate` in one proposal, so the two land together. It needs no
    /// Token state to run, and the Governor reads votes through the ungated
    /// views, so a skipped migration can always be completed by proposal.
    pub fn migrate(e: &Env) {
        common::admin::require_admin(e);
        common::upgrade::migrate(e, STORAGE_VERSION);
    }

    /// Returns the release version registered for the active token WASM.
    pub fn version(e: &Env) -> String {
        common::upgrade::version(e, &Self::manager(e))
    }

    /// Returns the active token WASM hash.
    pub fn wasm_hash(e: &Env) -> BytesN<32> {
        common::upgrade::current_hash(e)
    }

    /// Storage-layout version of the data held by this contract. While it
    /// differs from the code's `STORAGE_VERSION`, every entry point that
    /// changes state fails `StorageVersionMismatch`.
    pub fn storage_version(e: &Env) -> u32 {
        common::upgrade::storage_version(e)
    }

    /// Module admin: the launch admin during setup, the Treasury once live.
    pub fn admin(e: &Env) -> Address {
        common::admin::admin(e)
    }

    /// Updates the collection name and symbol (admin only). Emits
    /// `MetadataUpdated`. Token metadata itself is built by the Metadata
    /// contract (`token_uri`).
    pub fn set_metadata(e: &Env, name: String, symbol: String) {
        Self::require_current_layout(e);
        common::admin::require_admin(e);
        common::ttl::extend_instance(e);
        Self::set_name_and_symbol(e, &name, &symbol);
        emit_metadata_updated(e, &name, &symbol);
    }

    /// How many more tokens `module` may mint (0 for unregistered addresses).
    /// A mint spends it without an event; only the changes listed under
    /// `MintAllowanceChanged` emit one.
    pub fn mint_allowance(e: &Env, module: Address) -> u32 {
        let key = common::ns(e, TokenKey::MintAllowance(module));
        let allowance: Option<u32> = e.storage().persistent().get(&key);
        if allowance.is_some() {
            common::ttl::extend_persistent(e, &key);
        }
        allowance.unwrap_or(0)
    }

    /// Raises a registered module's allowance by `amount` (admin only;
    /// `NotAModule` otherwise). Adds rather than overwrites, so a grant for a
    /// second list never erases the first. Emits `MintAllowanceChanged`.
    ///
    /// The sum saturates at `u32::MAX`, and `u32::MAX` means unlimited: a
    /// mint never spends it. So an increase that reaches the cap, for example
    /// a second large grant on top of a first, makes the module's minting
    /// unlimited, not capped at the sum. `decrease_mint_allowance` makes it
    /// finite again (by a non-zero amount).
    pub fn increase_mint_allowance(e: &Env, module: Address, amount: u32) {
        Self::require_current_layout(e);
        let changed_by = common::admin::require_admin(e);
        common::ttl::extend_instance(e);
        if Self::find_module(e, &module).is_none() {
            panic_with_error!(e, TokenError::NotAModule);
        }
        let old = Self::mint_allowance(e, module.clone());
        Self::set_allowance(e, &module, old, old.saturating_add(amount), &changed_by);
    }

    /// Lowers `module`'s allowance by `amount`, saturating at 0 (admin only).
    /// Any address is accepted, so a proposal can zero the allowance of a
    /// module that was unregistered meanwhile. Lowering an unlimited
    /// (`u32::MAX`) allowance by any non-zero amount makes it finite. An auction in
    /// progress still settles after its allowance is cut: the Auction pauses
    /// itself instead of starting the next one. Emits `MintAllowanceChanged`
    /// when the value changes.
    pub fn decrease_mint_allowance(e: &Env, module: Address, amount: u32) {
        Self::require_current_layout(e);
        let changed_by = common::admin::require_admin(e);
        common::ttl::extend_instance(e);
        let old = Self::mint_allowance(e, module.clone());
        Self::set_allowance(e, &module, old, old.saturating_sub(amount), &changed_by);
    }

    /// A module gives back `amount` of its own allowance (module auth),
    /// saturating at 0: for example a closed pool's unstocked remainder.
    /// Emits `MintAllowanceChanged`. An unlimited allowance (`u32::MAX`) stays
    /// unlimited: it was never spent, so there is nothing to give back.
    pub fn release_mint_allowance(e: &Env, module: Address, amount: u32) {
        Self::require_current_layout(e);
        module.require_auth();
        common::ttl::extend_instance(e);
        let old = Self::mint_allowance(e, module.clone());
        if old == u32::MAX || amount == 0 {
            return;
        }
        Self::set_allowance(e, &module, old, old.saturating_sub(amount), &module);
    }

    /// Every registered module, in registration order.
    pub fn modules(e: &Env) -> Vec<ModuleEntry> {
        Self::read_modules(e)
    }

    /// The registered module of `kind`, if any.
    pub fn module(e: &Env, kind: Symbol) -> Option<Address> {
        Self::read_modules(e)
            .iter()
            .find(|m| m.kind == kind)
            .map(|m| m.address)
    }

    /// Registers `address` as a module of `kind`. In Setup only the Manager
    /// may register (during `create_dao` / `create_module`); once live only
    /// the admin (the Treasury, by proposal). While the token is frozen
    /// (Setup after the Manager's `open_assurance` handed the admin to the
    /// Treasury) nobody may (`Frozen`): the registry stays as the assurance
    /// list opened with until launch.
    ///
    /// `address` must be a deployed Wasm contract (`NotAContract`): account
    /// (`G...`) wallets, Stellar Asset Contracts, and predicted addresses are
    /// refused. The Treasury is refused too (`TreasuryIsNotAModule`): it is
    /// core DAO custody, never a module. A smart-contract wallet is a Wasm
    /// contract, so a proposal can register a member's contract wallet. As a
    /// `non_voting` module it becomes DAO custody: its tokens carry no votes
    /// (its own or its delegate's), it may move them out and approve anyone
    /// for them under the transfer lock, and `dao_transfer` cannot touch them
    /// (`ModuleCustody`). The registration interface does not ask the
    /// module to consent, so voters check the address a proposal registers.
    ///
    /// `kind` is a built-in kind or `custom_<name>` (`InvalidKind`) and
    /// unique (`KindTaken`). The built-in custody kinds, `auction` and
    /// `marketplace`, must be registered `non_voting` (`InvalidKind`
    /// otherwise; `common::modules::builtin_non_voting`). If the module is
    /// `non_voting` and already holds tokens, their votes leave the supply
    /// now. Emits `ModuleRegistered`.
    pub fn register_module(e: &Env, kind: Symbol, address: Address, non_voting: bool) {
        Self::require_current_layout(e);
        Self::require_registry_open(e);
        common::ttl::extend_instance(e);
        if !modules::is_valid_kind(e, &kind)
            || (modules::builtin_non_voting(e, &kind) && !non_voting)
        {
            panic_with_error!(e, TokenError::InvalidKind);
        }
        if !matches!(address.executable(), Some(Executable::Wasm(_))) {
            panic_with_error!(e, TokenError::NotAContract);
        }
        // The Treasury is core, never a module (it is non-voting already).
        if address == Self::treasury(e) {
            panic_with_error!(e, TokenError::TreasuryIsNotAModule);
        }
        let mut entries = Self::read_modules(e);
        if entries.len() >= modules::MAX_MODULES {
            panic_with_error!(e, TokenError::TooManyModules);
        }
        for m in entries.iter() {
            if m.address == address {
                panic_with_error!(e, TokenError::ModuleAlreadyRegistered);
            }
            if m.kind == kind {
                panic_with_error!(e, TokenError::KindTaken);
            }
        }
        if non_voting {
            // A voting holder's units equal its balance (the invariant), so all
            // of them leave the supply, debited from its delegate.
            let held = u128::from(Base::balance(e, &address));
            if held > 0 {
                transfer_voting_units(e, Some(&address), None, held);
            }
        }
        entries.push_back(ModuleEntry {
            kind: kind.clone(),
            address: address.clone(),
            non_voting,
        });
        Self::write_modules(e, &entries);
        emit_module_registered(e, &kind, &address, non_voting);
    }

    /// Removes `address` from the registry (same authority as
    /// `register_module`, and likewise refused while the token is frozen,
    /// `Frozen`; `NotAModule` if absent). Its allowance drops to 0 and it
    /// stops being a transfer agent. Emits `ModuleUnregistered`.
    ///
    /// A `non_voting` module must hold no tokens (`ModuleHoldsTokens`): settle
    /// or cancel the auction, return the Marketplace's listings, sweep its
    /// pools, and recover any token sent to either directly before the
    /// custody rule (`# Module custody`), first. A voting
    /// module's tokens already count as votes (for its delegate), and still
    /// do after it leaves, so it may be unregistered while holding them.
    pub fn unregister_module(e: &Env, address: Address) {
        Self::require_current_layout(e);
        let changed_by = Self::require_registry_open(e);
        common::ttl::extend_instance(e);
        let mut entries = Self::read_modules(e);
        let Some(index) = entries.iter().position(|m| m.address == address) else {
            panic_with_error!(e, TokenError::NotAModule);
        };
        let entry = entries.get_unchecked(index as u32);
        // A non-voting module's tokens are usually held for others (escrowed
        // listings, the auctioned token, pool stock). Once unregistered it is
        // no longer custody, so in a locked DAO `check_locked_path` would
        // refuse every move out and strand them.
        if entry.non_voting && Base::balance(e, &address) > 0 {
            panic_with_error!(e, TokenError::ModuleHoldsTokens);
        }
        let old = Self::mint_allowance(e, address.clone());
        if old > 0 {
            Self::set_allowance(e, &address, old, 0, &changed_by);
        }
        entries.remove(index as u32);
        Self::write_modules(e, &entries);
        let mut agents = Self::transfer_agents(e);
        if let Some(i) = agents.first_index_of(&address) {
            agents.remove(i);
            Self::write_transfer_agents(e, &agents);
            TransferAgentChanged {
                module: address.clone(),
                enabled: false,
                changed_by: changed_by.clone(),
            }
            .publish(e);
        }
        emit_module_unregistered(e, &entry.kind, &address);
    }

    /// Manager-only early handoff (`manager.open_assurance`): the admin moves
    /// to the Treasury and the token stays in Setup, so founder mints,
    /// settings and allowances are frozen until launch. Panics `AlreadyLive`
    /// once launched.
    pub fn handoff(e: &Env, treasury: Address) {
        Self::require_current_layout(e);
        Self::manager(e).require_auth();
        common::lifecycle::require_setup(e);
        if treasury != Self::treasury(e) {
            panic_with_error!(e, TokenError::TreasuryMismatch);
        }
        common::admin::handoff_once(e, &treasury);
        common::ttl::extend_instance(e);
    }

    /// One-shot, Manager-only launch (Setup -> Live).
    ///
    /// Hands the admin to `treasury` (unless `handoff` already did), raises
    /// each registered module's allowance by its grant (`NotAModule` for
    /// anything else; the sum saturates at `u32::MAX`, unlimited, as in
    /// `increase_mint_allowance`), marks the token live, and emits `TokenLaunched`. The
    /// Treasury needs no grant: as admin it mints without limit. A second call
    /// panics with `AlreadyLive`, so after launch the Manager has no authority
    /// over the token.
    pub fn launch(e: &Env, treasury: Address, grants: Vec<MintGrant>) {
        Self::require_current_layout(e);
        let manager = Self::manager(e);
        manager.require_auth();
        common::lifecycle::mark_live(e);
        if treasury != Self::treasury(e) {
            panic_with_error!(e, TokenError::TreasuryMismatch);
        }
        common::admin::handoff_once(e, &treasury);
        for grant in grants.iter() {
            if Self::find_module(e, &grant.module).is_none() {
                panic_with_error!(e, TokenError::NotAModule);
            }
            let old = Self::mint_allowance(e, grant.module.clone());
            Self::set_allowance(
                e,
                &grant.module,
                old,
                old.saturating_add(grant.allowance),
                &manager,
            );
        }
        common::ttl::extend_instance(e);
        emit_launched(e, &treasury, &grants);
    }

    /// Whether the token has been launched (Setup -> Live).
    pub fn is_live(e: &Env) -> bool {
        common::lifecycle::is_live(e)
    }

    /// Returns the metadata contract used for mint hooks.
    pub fn metadata(e: &Env) -> Option<Address> {
        e.storage()
            .instance()
            .get(&common::ns(e, TokenKey::MetadataContract))
    }

    /// SEP-50 collection name.
    pub fn name(e: &Env) -> String {
        Base::name(e)
    }

    /// SEP-50 collection symbol.
    pub fn symbol(e: &Env) -> String {
        Base::symbol(e)
    }

    /// SEP-50 token metadata, built on-chain by the Metadata contract (a
    /// `data:application/json;base64` document). Panics if the token does not
    /// exist or has no artwork yet.
    ///
    /// Existence is `token_id < next id` (ids are sequential and never burned),
    /// not `owner_of`: OpenZeppelin renews an ownership entry for 30 days per
    /// touch, so reading it would make an idle holder's token unrenderable
    /// once the entry archives.
    pub fn token_uri(e: &Env, token_id: u32) -> String {
        if token_id >= next_token_id(e) {
            panic_with_error!(
                e,
                stellar_tokens::non_fungible::NonFungibleTokenError::NonExistentToken
            );
        }
        let metadata = Self::metadata(e)
            .unwrap_or_else(|| panic_with_error!(e, crate::error::TokenError::MetadataNotSet));
        TokenUriClient::new(e, &metadata).token_uri(&token_id, &Base::name(e))
    }

    /// Manager that approves upgrades and performed the launch.
    pub fn manager(e: &Env) -> Address {
        common::error::require(
            e,
            e.storage()
                .instance()
                .get(&common::ns(e, TokenKey::Manager)),
            common::CommonError::ManagerNotSet,
        )
    }

    /// The DAO Treasury (admin once live; holds no voting power).
    pub fn treasury(e: &Env) -> Address {
        common::error::require(
            e,
            e.storage()
                .instance()
                .get(&common::ns(e, TokenKey::Treasury)),
            common::CommonError::TreasuryNotSet,
        )
    }

    /// The registered `auction` module (holds no voting power).
    pub fn auction(e: &Env) -> Option<Address> {
        Self::module(e, Symbol::new(e, modules::KIND_AUCTION))
    }

    /// The registered `marketplace` module (escrow; holds no voting power).
    pub fn marketplace(e: &Env) -> Option<Address> {
        Self::module(e, Symbol::new(e, modules::KIND_MARKETPLACE))
    }

    /// The voting supply, not the number of tokens minted (that is
    /// `minted`): every minted token except those held by the Treasury and
    /// non-voting modules (`# Voting supply`). It equals the votes
    /// `get_total_supply`. The Manager requires it to be positive at launch,
    /// so a DAO can never launch without a single vote.
    pub fn total_supply(e: &Env) -> i128 {
        <Self as Votes>::get_total_supply(e) as i128
    }

    /// The voting supply at the previous ledger: the ledger a proposal's
    /// votes are snapshotted at, so the Governor's quorum and the voters'
    /// weights describe the same supply (contract review H1). Reads only the
    /// latest checkpoint, or the one before it when the latest was written in
    /// this ledger (that one was read, and so renewed, by the write). Never a
    /// binary search over history that the sweep lets archive.
    pub fn voting_supply_at_previous_ledger(e: &Env) -> u128 {
        use stellar_governance::votes::{get_checkpoint, CheckpointType, VotesStorageKey};
        let n: u32 = e
            .storage()
            .instance()
            .get(&VotesStorageKey::NumTotalSupplyCheckpoints)
            .unwrap_or(0);
        if n == 0 {
            return 0;
        }
        let latest = get_checkpoint(e, &CheckpointType::TotalSupply, n - 1);
        if latest.ledger < e.ledger().sequence() {
            return latest.votes;
        }
        if n == 1 {
            return 0;
        }
        get_checkpoint(e, &CheckpointType::TotalSupply, n - 2).votes
    }

    /// Tokens minted so far (the next id). Ids are sequential and never
    /// burned, so a token exists exactly when its id is below this.
    pub fn minted(e: &Env) -> u32 {
        next_token_id(e)
    }

    /// Mints the next sequential token id to `to` (minter auth; the minter must
    /// be the admin or a registered module with allowance, see `# Minting`). A recipient without a
    /// delegate is self-delegated so it can vote immediately. A non-voting
    /// module receives a mint only from itself (`ModuleCustodyClosed`, see
    /// `# Module custody`). Emits OpenZeppelin `Mint` plus `MintWithMinter`,
    /// and `MetadataHookFailed` if the metadata hook fails. Returns the token
    /// id.
    ///
    /// A token minted into DAO custody (an auction lot, pool stock, a
    /// Treasury mint) gets the long persistent TTL on its `Owner` entry
    /// (`common::ttl::extend_persistent`), since custody may hold it for
    /// months; a voting recipient's entry is left as OpenZeppelin writes it
    /// and is renewed whenever it is read or by the storage sweep.
    pub fn mint(e: &Env, minter: &Address, to: &Address) -> u32 {
        Self::require_current_layout(e);
        minter.require_auth();
        Self::require_custody_entry(e, to, &[minter]);
        Self::spend_mint_authority(e, minter, 1);
        common::ttl::extend_instance(e);
        let holder = Self::voting_holder(e, to);
        if let Some(holder) = holder {
            Self::ensure_self_delegate(e, holder);
        }
        let token_id = Base::mint(e, to);
        if holder.is_some() {
            transfer_voting_units(e, None, holder, 1);
        } else {
            common::ttl::extend_persistent(e, &NFTStorageKey::Owner(token_id));
        }
        Self::call_metadata_hook(e, token_id);
        emit_token_mint(e, minter, to, token_id);
        token_id
    }

    /// Mints `amounts[i]` sequential tokens to each `recipients[i]` in one call
    /// (same authority rules as `mint`). The batch must fit the event budget
    /// (`common::batch_mint_fits`, `BatchTooLarge`): at most
    /// `common::MAX_BATCH_MINT` tokens to one recipient, or
    /// `common::MAX_BATCH_RECIPIENTS` recipients of one token each. Each new
    /// recipient adds delegation events on top of the per-token cost. The cap
    /// also bounds the metadata hook. A failed hook publishes
    /// `MetadataHookFailed` (about 100 bytes) instead of the hook's own
    /// `SeedsGenerated`, which the budget already counts, so the cap holds.
    ///
    /// Each new `Owner` entry is extended with OpenZeppelin's own owner TTL
    /// (`OWNER_TTL_THRESHOLD`, 29 days, to `OWNER_EXTEND_AMOUNT`, 30 days)
    /// for a voting recipient, as `owner_of` renews it, and with the long
    /// persistent policy (`common::ttl::extend_persistent`) when the
    /// recipient is DAO custody (the Treasury or a non-voting module).
    ///
    /// Delegation, balance and vote checkpoints are touched once per recipient
    /// entry rather than once per token, which keeps the footprint small.
    /// As with `mint`, a non-voting module may be a recipient only when it is
    /// the minter (`ModuleCustodyClosed`). Emits OpenZeppelin `Mint` per
    /// token and one `MintBatchWithMinter` for the whole range. Returns every
    /// new token id in order.
    pub fn batch_mint(
        e: &Env,
        minter: &Address,
        recipients: &Vec<Address>,
        amounts: &Vec<u128>,
    ) -> Vec<u32> {
        Self::require_current_layout(e);
        minter.require_auth();
        common::ttl::extend_instance(e);

        if recipients.len() != amounts.len() {
            panic_with_error!(e, TokenError::InvalidInput);
        }

        // Validate amounts and size the batch up front so the whole id range
        // is reserved with a single counter write.
        let mut total: u32 = 0;
        for amount in amounts.iter() {
            let amount: u32 = match amount.try_into() {
                Ok(v) if v > 0 => v,
                _ => panic_with_error!(e, TokenError::InvalidInput),
            };
            total = total
                .checked_add(amount)
                .unwrap_or_else(|| panic_with_error!(e, TokenError::BatchTooLarge));
        }
        if total == 0 {
            panic_with_error!(e, TokenError::InvalidInput);
        }
        if !common::batch_mint_fits(total, recipients.len()) {
            panic_with_error!(e, TokenError::BatchTooLarge);
        }
        for recipient in recipients.iter() {
            Self::require_custody_entry(e, &recipient, &[minter]);
        }
        Self::spend_mint_authority(e, minter, total);

        let first_id = increment_token_id(e, total);
        let mut next_id = first_id;
        let mut token_ids = Vec::new(e);
        let mut delegated: Vec<Address> = Vec::new(e);

        for (recipient, amount) in recipients.iter().zip(amounts.iter()) {
            let holder = Self::voting_holder(e, &recipient);
            if let Some(holder) = holder {
                if !delegated.contains(holder) {
                    Self::ensure_self_delegate(e, holder);
                    delegated.push_back(holder.clone());
                }
            }

            // Ownership is written per token; balance and vote checkpoints
            // once per recipient entry.
            for _ in 0..amount {
                let key = NFTStorageKey::Owner(next_id);
                e.storage().persistent().set(&key, &recipient);
                if holder.is_some() {
                    e.storage().persistent().extend_ttl(
                        &key,
                        OWNER_TTL_THRESHOLD,
                        OWNER_EXTEND_AMOUNT,
                    );
                } else {
                    common::ttl::extend_persistent(e, &key);
                }
                emit_mint(e, &recipient, next_id);
                token_ids.push_back(next_id);
                next_id += 1;
            }
            Base::increase_balance(e, &recipient, amount as u32);
            if holder.is_some() {
                transfer_voting_units(e, None, holder, amount);
            }
        }

        Self::call_metadata_batch_hook(e, first_id, total);
        emit_token_batch_mint(e, minter, first_id, total);
        token_ids
    }

    /// Number of tokens owned by `account`.
    pub fn balance(e: &Env, account: &Address) -> u32 {
        Base::balance(e, account)
    }

    /// Owner of `token_id`. Panics if the token does not exist.
    pub fn owner_of(e: &Env, token_id: u32) -> Address {
        Base::owner_of(e, token_id)
    }

    /// Transfers `token_id` from `from` (auth) to `to`, moving the voting unit
    /// between their delegates. A recipient without a delegate is
    /// self-delegated. On a locked token only a DAO-controlled path passes
    /// (`TransfersLocked`, see `check_locked_path`). Nobody but a non-voting
    /// module puts a token in its custody, so `to` may not be one unless it
    /// is `from` (`ModuleCustodyClosed`, see `# Module custody`). The
    /// exception is a `from` that is the built-in Auction or Marketplace (a
    /// registered non-voting module of kind `auction` or `marketplace`; not
    /// the Treasury, and not a custom module): it may hand the token to
    /// another non-voting module, so an auction settles and a listing is
    /// cancelled, expires or is returned to a winner or seller registered as a
    /// custody module after it bid or listed. The token stays in DAO custody
    /// and no vote moves. Emits OpenZeppelin `Transfer`.
    pub fn transfer(e: &Env, from: &Address, to: &Address, token_id: u32) {
        Self::require_current_layout(e);
        common::ttl::extend_instance(e);
        from.require_auth();
        if Self::settings(e).transfers_locked {
            Self::check_locked_path(e, from, to, None);
        }
        if !Self::is_builtin_custody_module(e, from) {
            Self::require_custody_entry(e, to, &[from]);
        }
        Self::move_token(e, from, to, token_id);
    }

    /// Like `transfer`, by an approved `spender` (auth; OpenZeppelin's
    /// approval check runs first, so an unapproved spender fails as before).
    /// A non-voting module receives the token only when it is the spender
    /// pulling it into its own custody, as the Marketplace does when it lists
    /// one, or `from` (`ModuleCustodyClosed`).
    pub fn transfer_from(e: &Env, spender: &Address, from: &Address, to: &Address, token_id: u32) {
        Self::require_current_layout(e);
        common::ttl::extend_instance(e);
        spender.require_auth();
        Base::check_spender_approval(e, spender, from, token_id);
        if Self::settings(e).transfers_locked {
            Self::check_locked_path(e, from, to, Some(spender));
        }
        Self::require_custody_entry(e, to, &[spender, from]);
        Self::move_token(e, from, to, token_id);
    }

    /// Approves `spender` to transfer `token_id` until `expiration_ledger`
    /// (`owner` auth: the owner or an operator). The approval is cleared when
    /// the token moves. On a locked token a holder's token can be approved
    /// only to the Treasury (`TransfersLocked`); the rule reads the token's
    /// owner, never the approver, and revoking (`expiration_ledger == 0`) is
    /// always allowed. Emits OpenZeppelin `Approve`.
    pub fn approve(
        e: &Env,
        owner: &Address,
        spender: &Address,
        token_id: u32,
        expiration_ledger: u32,
    ) {
        Self::require_current_layout(e);
        common::ttl::extend_instance(e);
        if expiration_ledger != 0 && Self::settings(e).transfers_locked {
            let token_owner = Base::owner_of(e, token_id);
            Self::check_locked_approval(e, &token_owner, spender);
        }
        Base::approve(e, owner, spender, token_id, expiration_ledger);
    }

    /// Lets `operator` transfer every token of `owner` until
    /// `live_until_ledger` (`owner` auth; 0 revokes). Operator transfers go
    /// through `transfer_from`, so votes move exactly as on a direct transfer.
    /// On a locked token a holder can name only the Treasury
    /// (`TransfersLocked`); revoking is always allowed. Emits OpenZeppelin
    /// `ApproveForAll`.
    pub fn approve_for_all(e: &Env, owner: &Address, operator: &Address, live_until_ledger: u32) {
        Self::require_current_layout(e);
        common::ttl::extend_instance(e);
        if live_until_ledger != 0 && Self::settings(e).transfers_locked {
            Self::check_locked_approval(e, owner, operator);
        }
        Base::approve_for_all(e, owner, operator, live_until_ledger);
    }

    /// The live single-token approval of `token_id`, if any. Panics if the
    /// token does not exist.
    pub fn get_approved(e: &Env, token_id: u32) -> Option<Address> {
        Base::owner_of(e, token_id);
        Base::get_approved(e, token_id)
    }

    /// Whether `operator` currently holds a live approval for all of `owner`'s
    /// tokens.
    pub fn is_approved_for_all(e: &Env, owner: &Address, operator: &Address) -> bool {
        Base::is_approved_for_all(e, owner, operator)
    }

    /// Number of vote checkpoints recorded for `account`.
    pub fn num_checkpoints(e: &Env, account: Address) -> u32 {
        num_checkpoints(e, &account)
    }
}

impl DaoTokenContract {
    /// Panics `StorageVersionMismatch` unless the stored data layout is the
    /// one this code expects, so this code never writes data in a layout it
    /// does not know. The first check of every entry point that changes
    /// state; `upgrade`, `migrate` and the views stay outside it.
    fn require_current_layout(e: &Env) {
        if !common::upgrade::is_current_layout(e, STORAGE_VERSION) {
            panic_with_error!(e, TokenError::StorageVersionMismatch);
        }
    }

    /// The name is copied verbatim into the on-chain token JSON and wallets
    /// show both, so each must be safe text (`common::is_safe_text`: valid
    /// UTF-8, no `"` or `\`, no C0, DEL or C1 control, no bidirectional
    /// override or isolate), or `InvalidName`. OpenZeppelin enforces the
    /// 40- and 10-byte caps.
    fn set_name_and_symbol(e: &Env, name: &String, symbol: &String) {
        if !Self::is_safe(name) || !Self::is_safe(symbol) {
            panic_with_error!(e, TokenError::InvalidName);
        }
        Base::set_metadata(e, String::from_str(e, ""), name.clone(), symbol.clone());
    }

    /// `common::is_safe_text` for a name or symbol. Text longer than
    /// OpenZeppelin's name cap passes here and is refused by its length check.
    fn is_safe(text: &String) -> bool {
        let len = text.len() as usize;
        let mut buf = [0u8; stellar_tokens::non_fungible::MAX_NAME_LEN];
        if len > buf.len() {
            return true;
        }
        text.copy_into_slice(&mut buf[..len]);
        common::is_safe_text(&buf[..len])
    }

    fn write_settings(e: &Env, settings: &TokenSettings) {
        e.storage()
            .instance()
            .set(&common::ns(e, TokenKey::Settings), settings);
    }

    fn write_transfer_agents(e: &Env, agents: &Vec<Address>) {
        e.storage()
            .instance()
            .set(&common::ns(e, TokenKey::TransferAgents), agents);
    }

    /// DAO custody: the Treasury or a registered non-voting module.
    fn is_custody(e: &Env, account: &Address) -> bool {
        Self::voting_holder(e, account).is_none()
    }

    /// A registered non-voting module (custody other than the Treasury).
    fn is_custody_module(e: &Env, account: &Address) -> bool {
        Self::read_modules(e)
            .iter()
            .any(|m| m.non_voting && m.address == *account)
    }

    /// The built-in Auction or Marketplace: a registered non-voting module of
    /// kind `auction` or `marketplace`. Only these may `transfer` a token
    /// straight into another module's custody (`# Module custody`).
    fn is_builtin_custody_module(e: &Env, account: &Address) -> bool {
        Self::read_modules(e).iter().any(|m| {
            m.non_voting && m.address == *account && modules::builtin_non_voting(e, &m.kind)
        })
    }

    /// Fails `ModuleCustodyClosed` when `to` is a non-voting module that is
    /// not among `by`: the call's minter, spender or agent, which authorized
    /// it, and for a transfer the owner `from`, since a token the module
    /// already holds is not entering its custody. Only the module itself
    /// brings a token into its custody (`# Module custody`). The Treasury,
    /// voting modules and members still take tokens from anyone. `transfer`
    /// skips this check when `from` is the built-in Auction or Marketplace
    /// (custody to custody); `mint`, `batch_mint`, `transfer_from` and `agent_transfer`
    /// always apply it.
    fn require_custody_entry(e: &Env, to: &Address, by: &[&Address]) {
        if by.contains(&to) {
            return;
        }
        if Self::is_custody_module(e, to) {
            panic_with_error!(e, TokenError::ModuleCustodyClosed);
        }
    }

    /// The paths a locked token may move along (docs/designs/locked-tokens.md
    /// "Switch 1"); `dao_transfer` and `agent_transfer` are their own entry
    /// points and skip this check.
    /// 1. out of DAO custody: `from` is the Treasury or a non-voting module;
    /// 2. back to the DAO: `to` is the Treasury;
    /// 3. a DAO-approved transfer: the Treasury is the spender.
    fn check_locked_path(e: &Env, from: &Address, to: &Address, spender: Option<&Address>) {
        let treasury = Self::treasury(e);
        let allowed = Self::is_custody(e, from) || *to == treasury || spender == Some(&treasury);
        if !allowed {
            panic_with_error!(e, TokenError::TransfersLocked);
        }
    }

    /// On a locked token, a holder's tokens may be approved only to the
    /// Treasury; DAO custody may approve anyone (so path 1 works through
    /// approval-based modules).
    fn check_locked_approval(e: &Env, token_owner: &Address, approved: &Address) {
        if !Self::is_custody(e, token_owner) && *approved != Self::treasury(e) {
            panic_with_error!(e, TokenError::TransfersLocked);
        }
    }

    /// `delegate`'s rule (`DelegateNotMember`). Delegating to oneself always
    /// passes. Otherwise DAO custody (the Treasury or a non-voting module)
    /// is never a delegatee, whatever the switches: votes it held would
    /// count toward quorum but could be cast only by proposal, or never.
    /// With members-only delegation on, the delegatee must also hold at
    /// least one token; tokens escrowed on the Marketplace do not count.
    fn check_delegate(e: &Env, account: &Address, delegatee: &Address) {
        if delegatee == account {
            return;
        }
        if Self::is_custody(e, delegatee)
            || (Self::settings(e).members_only_delegation && Base::balance(e, delegatee) == 0)
        {
            panic_with_error!(e, TokenError::DelegateNotMember);
        }
    }

    /// The body of every token movement, minus authorization and the lock
    /// check: self-delegate a voting recipient, move ownership (OpenZeppelin
    /// checks the owner and clears the approval), emit `Transfer`, and move
    /// the voting unit between the holders' delegates.
    fn move_token(e: &Env, from: &Address, to: &Address, token_id: u32) {
        let to_holder = Self::voting_holder(e, to);
        if let Some(holder) = to_holder {
            Self::ensure_self_delegate(e, holder);
        }
        Base::update(e, Some(from), Some(to), token_id);
        emit_transfer(e, from, to, token_id);
        Self::move_voting_unit(e, Self::voting_holder(e, from), to_holder);
    }

    /// The address whose voting units represent `account`'s tokens: `None`
    /// for the DAO's Treasury and every non-voting module, the account itself
    /// otherwise.
    fn voting_holder<'a>(e: &Env, account: &'a Address) -> Option<&'a Address> {
        if *account == Self::treasury(e) {
            return None;
        }
        if Self::read_modules(e)
            .iter()
            .any(|m| m.non_voting && m.address == *account)
        {
            return None;
        }
        Some(account)
    }

    fn read_modules(e: &Env) -> Vec<ModuleEntry> {
        e.storage()
            .instance()
            .get(&common::ns(e, TokenKey::Modules))
            .unwrap_or_else(|| Vec::new(e))
    }

    fn write_modules(e: &Env, entries: &Vec<ModuleEntry>) {
        e.storage()
            .instance()
            .set(&common::ns(e, TokenKey::Modules), entries);
    }

    fn find_module(e: &Env, address: &Address) -> Option<ModuleEntry> {
        Self::read_modules(e).iter().find(|m| m.address == *address)
    }

    /// `register_module` / `unregister_module` / `set_transfer_agent`: `require_registrar`, but
    /// refused (`Frozen`) in Setup once the admin is the Treasury, i.e. after
    /// the Manager's `open_assurance` handoff. Nothing legitimate changes the
    /// registry then: the Manager's `create_module` needs the admin's auth,
    /// now the Treasury's, which signs only executed proposals.
    fn require_registry_open(e: &Env) -> Address {
        if !common::lifecycle::is_live(e) && common::admin::admin(e) == Self::treasury(e) {
            panic_with_error!(e, TokenError::Frozen);
        }
        Self::require_registrar(e)
    }

    /// In Setup the Manager registers modules; once live the admin does.
    /// Returns the authorizer (for `changed_by`).
    fn require_registrar(e: &Env) -> Address {
        if common::lifecycle::is_live(e) {
            common::admin::require_admin(e)
        } else {
            let manager = Self::manager(e);
            manager.require_auth();
            manager
        }
    }

    fn set_allowance(e: &Env, module: &Address, old: u32, new: u32, changed_by: &Address) {
        let key = common::ns(e, TokenKey::MintAllowance(module.clone()));
        if new == 0 {
            e.storage().persistent().remove(&key);
        } else {
            e.storage().persistent().set(&key, &new);
            common::ttl::extend_persistent(e, &key);
        }
        if old != new {
            emit_mint_allowance_changed(e, module, old, new, changed_by);
        }
    }

    /// Move one voting unit; `None` on a side burns/mints it from the voting
    /// supply. Nothing moves between two non-voting holders.
    fn move_voting_unit(e: &Env, from: Option<&Address>, to: Option<&Address>) {
        if from.is_some() || to.is_some() {
            transfer_voting_units(e, from, to, 1);
        }
    }

    /// Calls the metadata `on_minted` hook. A failed call (its writes roll
    /// back, so the token has no attributes page) does not block the mint (a
    /// broken metadata contract cannot stop minting); it publishes
    /// `MetadataHookFailed` so the sweep and indexers can find the token
    /// without attributes, and `regenerate` seeds it later.
    fn call_metadata_hook(e: &Env, token_id: u32) {
        if let Some(metadata) = Self::metadata(e) {
            let result = MetadataHookClient::new(e, &metadata).try_on_minted(&token_id);
            if result.is_err() {
                MetadataHookFailed {
                    first_token_id: token_id,
                    count: 1,
                }
                .publish(e);
            }
        }
    }

    /// Batch variant of `call_metadata_hook` for a contiguous id range.
    fn call_metadata_batch_hook(e: &Env, first_token_id: u32, count: u32) {
        if let Some(metadata) = Self::metadata(e) {
            let result =
                MetadataHookClient::new(e, &metadata).try_on_minted_batch(&first_token_id, &count);
            if result.is_err() {
                MetadataHookFailed {
                    first_token_id,
                    count,
                }
                .publish(e);
            }
        }
    }

    /// Self-delegates `account` if it has no delegate yet, and renews the
    /// delegation's TTL.
    ///
    /// `stellar_governance::votes::delegate()` would require the account's
    /// auth, so the delegatee is written directly (as the library does) before
    /// the mint/transfer; the following `transfer_voting_units` then credits the
    /// new delegate's checkpoints. Emits the library's `DelegateChanged`.
    fn ensure_self_delegate(e: &Env, account: &Address) {
        let key = VotesStorageKey::Delegatee(account.clone());
        if get_delegate(e, account).is_none() {
            e.storage().persistent().set(&key, account);
            emit_library_delegate_changed(e, account, None, account);
        }
        common::ttl::extend_persistent(e, &key);
    }

    /// The admin always mints. Anyone else must be a registered module and
    /// spends `count` from its allowance (`AllowanceExceeded`; `u32::MAX` is
    /// unlimited and never spent); before launch
    /// only the `claims` module may (`MintAuthorityNotAllowed`), so the
    /// Auction's large allowance is inert until the DAO is live.
    fn spend_mint_authority(e: &Env, minter: &Address, count: u32) {
        if *minter == common::admin::admin(e) {
            return;
        }
        let Some(entry) = Self::find_module(e, minter) else {
            panic_with_error!(e, TokenError::MintAuthorityNotAllowed);
        };
        if !common::lifecycle::is_live(e) && !modules::kind_is(e, &entry.kind, modules::KIND_CLAIMS)
        {
            panic_with_error!(e, TokenError::MintAuthorityNotAllowed);
        }
        let allowance = Self::mint_allowance(e, minter.clone());
        if allowance < count {
            panic_with_error!(e, TokenError::AllowanceExceeded);
        }
        // `u32::MAX` is unlimited (the Auction): never spent.
        if allowance == u32::MAX {
            return;
        }
        let key = common::ns(e, TokenKey::MintAllowance(minter.clone()));
        let left = allowance - count;
        if left == 0 {
            e.storage().persistent().remove(&key);
        } else {
            e.storage().persistent().set(&key, &left);
        }
    }
}

/// OpenZeppelin `Votes`: `delegate`, `get_votes`, `get_votes_at_checkpoint`,
/// `get_total_supply`, `get_total_supply_at_checkpoint`, `get_delegate`. The
/// Governor reads voting power and voting supply through these.
#[contractimpl(contracttrait)]
impl Votes for DaoTokenContract {
    /// OpenZeppelin `delegate`, refused (`DelegateNotMember`) when
    /// `delegatee` is DAO custody (the Treasury or a non-voting module),
    /// whatever the switches, or, with members-only delegation on, holds no
    /// token (docs/designs/locked-tokens.md "Switch 2"). Delegating to
    /// oneself always passes. Delegations made before either rule stay.
    fn delegate(e: &Env, account: Address, delegatee: Address) {
        Self::require_current_layout(e);
        common::ttl::extend_instance(e);
        Self::check_delegate(e, &account, &delegatee);
        stellar_governance::votes::delegate(e, &account, &delegatee);
    }
}

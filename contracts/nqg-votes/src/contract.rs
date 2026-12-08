use common::clients::{NftClient, NqgSourceClient};
use common::ns;
use common::ttl::{extend_instance, extend_persistent};
use soroban_sdk::{
    contract, contractimpl, contracttype, panic_with_error, xdr::ToXdr, Address, BytesN, Env, Map,
    String, Vec, I256,
};

use crate::error::NqgVotesError;
use crate::events::{
    ActivationDelaySet, EpochAbandoned, EpochActivated, EpochOpened, EpochPruned, EpochReinstated,
    EpochStaged, SourceSet,
};

pub use common::{
    MAX_NQG_ACTIVATION_DELAY as MAX_ACTIVATION_DELAY,
    MIN_NQG_ACTIVATION_DELAY as MIN_ACTIVATION_DELAY, NQG_DECIMALS,
};

/// The largest `stage` batch. Each member costs a membership-token balance
/// read and a `Power` write, plus one write for the epoch, which keeps a full
/// batch under the network's per-transaction entry limits (about 50 writes).
/// Keepers should still simulate first.
pub const MAX_STAGE_BATCH: u32 = 40;
/// The most accounts one `extend_powers` call extends.
pub const MAX_EXTEND_BATCH: u32 = 80;
/// The most accounts one `prune` call checks. Like a `stage` batch, each
/// account may cost a membership-token balance read and a `Power` removal.
pub const MAX_PRUNE_BATCH: u32 = 40;
/// The largest total an epoch may stage (VS-04): `u128::MAX / 10_000`, so a
/// Governor's quorum or fast-track threshold over it (a share in basis points)
/// never needs a product past `u128`. Far above any real score total.
pub const MAX_EPOCH_TOTAL: u128 = u128::MAX / 10_000;

/// The adapter's configuration. `decimals` and `membership_token` are fixed
/// at deployment, so every epoch is in the same units and behind the same
/// gate; `source` and `activation_delay` change by proposal.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    /// The NQG governance contract scores are copied from.
    pub source: Address,
    /// The DAO's Token: only its holders have voting power.
    pub membership_token: Address,
    /// The DAO's Treasury.
    pub admin: Address,
    /// Decimal places of one vote (9 matches SCF's own token).
    pub decimals: u32,
    /// Seconds between the end of staging and the earliest activation,
    /// within `MIN_ACTIVATION_DELAY..=MAX_ACTIVATION_DELAY`.
    pub activation_delay: u64,
    /// Display name, for example "<tribe> NQG votes".
    pub name: String,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum EpochState {
    /// Opened; `stage` is copying entries.
    Open,
    /// Every entry copied; waiting for `activate`.
    Staged,
    /// Activated at least once: it has a checkpoint, though a later epoch
    /// may be the active one now (`active_epoch`).
    Active,
    /// Abandoned before activation.
    Abandoned,
}

/// One epoch: a frozen, gated and scaled copy of one NQG round.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Epoch {
    pub id: u32,
    pub nqg_round: u32,
    /// SHA-256 of NQG's voting-power map (XDR) at `open_epoch`.
    pub map_hash: BytesN<32>,
    /// Entries in NQG's map.
    pub entries: u32,
    /// Entries copied so far.
    pub cursor: u32,
    /// Accounts given voting power so far (less any pruned).
    pub members: u32,
    /// Sum of the voting power given so far (less any pruned).
    pub total: u128,
    pub state: EpochState,
    /// When staging ended (seconds; 0 until then).
    pub staged_at: u64,
    /// The earliest `activate` time (seconds; 0 until staged): `staged_at`
    /// plus the `activation_delay` in force when staging ended. A later
    /// `set_activation_delay` does not move it.
    pub activates_at: u64,
    /// The ledger it activated in (0 until then).
    pub activated_ledger: u32,
}

/// From `ledger` on, reads use `epoch`, whose total is `total`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Checkpoint {
    pub ledger: u32,
    pub epoch: u32,
    pub total: u128,
}

/// Storage keys, each stored namespaced as `common::ns(e, key)` (D30).
#[contracttype]
#[derive(Clone)]
pub(crate) enum Key {
    /// Instance: `Config`.
    Config,
    /// Instance: the last epoch id issued.
    LastEpoch,
    /// Instance: the open or staged epoch, if any.
    Pending,
    /// Instance: the NQG round of the last activated epoch (cleared by
    /// `set_source`).
    LastRound,
    /// Instance: the NQG round of the last epoch the admin abandoned while it
    /// still matched NQG (cleared by `set_source`). Only the admin's restage
    /// may copy that round, or an older one, again.
    RejectedRound,
    /// Instance: how many checkpoints exist.
    CheckpointCount,
    /// Persistent: checkpoint `index`, oldest first, append-only.
    Checkpoint(u32),
    /// Persistent: one epoch.
    Epoch(u32),
    /// Persistent: an account's power in an epoch (absent means 0).
    Power(u32, Address),
}

#[contract]
pub struct NqgVotes;

#[contractimpl]
impl NqgVotes {
    /// `source` is an NQG governance contract, `membership_token` the DAO's
    /// Token, and `admin` the DAO's Treasury. Before `create_dao`, both come
    /// from the Manager's `predict_addresses`.
    ///
    /// `activation_delay` must be within `MIN_ACTIVATION_DELAY` (one day)
    /// and `MAX_ACTIVATION_DELAY` (30 days). The Manager also requires, at
    /// `create_dao`, that it covers the Governor's voting delay, voting
    /// period and queue delay plus one day, so that a proposal to abandon a
    /// staged epoch can pass and run before it activates. That is checked
    /// once: a later change of the Governor's timings, or of this delay, is
    /// not checked against the other.
    pub fn __constructor(
        e: &Env,
        source: Address,
        membership_token: Address,
        admin: Address,
        decimals: u32,
        activation_delay: u64,
        name: String,
    ) {
        if decimals > NQG_DECIMALS {
            panic_with_error!(e, NqgVotesError::InvalidDecimals);
        }
        if !Self::valid_delay(activation_delay) {
            panic_with_error!(e, NqgVotesError::InvalidActivationDelay);
        }
        let config = Config {
            source,
            membership_token,
            admin,
            decimals,
            activation_delay,
            name,
        };
        e.storage().instance().set(&ns(e, Key::Config), &config);
        extend_instance(e);
    }

    // ---------------------------------------------------------------
    // Sync: open_epoch -> stage* -> (prune*) -> activate (permissionless)
    // ---------------------------------------------------------------

    /// Start the next epoch from NQG's current round and return its id.
    ///
    /// NQG's round must be newer than the last activated epoch's. With
    /// `restage`, the same round may be copied again, for example after the
    /// DAO admitted or removed members, and any open or staged epoch is
    /// abandoned first, so a keeper opening a newer round can't make the
    /// DAO's restage proposal fail. A restage needs the admin once the
    /// membership token is live, or whenever it would abandon a pending
    /// epoch. Before launch, with nothing pending, anyone may restage, so a
    /// founder can pick up members minted after the last copy.
    ///
    /// # Errors
    ///
    /// * `EpochPending` - an epoch is already open or staged (without `restage`)
    /// * `SourceUnavailable` - NQG has no voting powers for its round
    /// * `EmptyRound` - NQG's map is empty
    /// * `RoundNotNewer` - the round is not newer (or, with `restage`, older),
    ///   or, without `restage`, not newer than the last round the admin
    ///   rejected with `abandon_epoch`
    pub fn open_epoch(e: &Env, restage: bool) -> Result<u32, NqgVotesError> {
        extend_instance(e);
        let config = Self::config(e);
        let pending = Self::pending_epoch(e);
        if restage && (pending.is_some() || NftClient::new(e, &config.membership_token).is_live()) {
            config.admin.require_auth();
        }
        if let Some(pending) = pending {
            if !restage {
                return Err(NqgVotesError::EpochPending);
            }
            Self::drop_pending(e, pending, true);
        }
        let (round, map, map_hash) = Self::read_source(e, &config.source)?;
        if map.is_empty() {
            return Err(NqgVotesError::EmptyRound);
        }
        if let Some(last) = e.storage().instance().get::<_, u32>(&ns(e, Key::LastRound)) {
            let allowed = if restage { round >= last } else { round > last };
            if !allowed {
                return Err(NqgVotesError::RoundNotNewer);
            }
        }
        // A round the DAO rejected (`abandon_epoch` by the admin) is not
        // copied again without the admin, so the rejection holds until NQG
        // publishes a newer round.
        if !restage {
            if let Some(rejected) = e
                .storage()
                .instance()
                .get::<_, u32>(&ns(e, Key::RejectedRound))
            {
                if round <= rejected {
                    return Err(NqgVotesError::RoundNotNewer);
                }
            }
        }

        let id = e
            .storage()
            .instance()
            .get::<_, u32>(&ns(e, Key::LastEpoch))
            .unwrap_or(0)
            + 1;
        let epoch = Epoch {
            id,
            nqg_round: round,
            map_hash,
            entries: map.len(),
            cursor: 0,
            members: 0,
            total: 0,
            state: EpochState::Open,
            staged_at: 0,
            activates_at: 0,
            activated_ledger: 0,
        };
        Self::write_epoch(e, &epoch);
        e.storage().instance().set(&ns(e, Key::LastEpoch), &id);
        e.storage().instance().set(&ns(e, Key::Pending), &id);
        EpochOpened {
            epoch: id,
            nqg_round: round,
            entries: epoch.entries,
        }
        .publish(e);
        Ok(id)
    }

    /// Copy the next `max` entries of NQG's map into `epoch` and return how
    /// many remain. Entries are taken in map order, so nobody chooses which
    /// accounts are included, and anyone may finish a sync.
    ///
    /// Membership is checked per batch. A transfer agent can move a token
    /// under the lock between batches, so one token may give power to two
    /// scored accounts; `prune` removes the account that no longer holds one
    /// before the epoch activates.
    ///
    /// # Errors
    ///
    /// * `EpochNotPending` / `WrongEpochState` - not the open epoch
    /// * `InvalidBatch` - `max` is 0 or above `MAX_STAGE_BATCH`
    /// * `MembershipUnlocked` - the membership token's transfers are unlocked
    /// * `SourceChanged` - NQG changed since `open_epoch`
    /// * `Overflow` - a score or the total does not fit
    pub fn stage(e: &Env, epoch: u32, max: u32) -> Result<u32, NqgVotesError> {
        extend_instance(e);
        let mut ep = Self::pending(e, epoch)?;
        if ep.state != EpochState::Open {
            return Err(NqgVotesError::WrongEpochState);
        }
        if max == 0 || max > MAX_STAGE_BATCH {
            return Err(NqgVotesError::InvalidBatch);
        }
        let config = Self::config(e);
        let token = NftClient::new(e, &config.membership_token);
        if !token.transfers_locked() {
            return Err(NqgVotesError::MembershipUnlocked);
        }
        let map = Self::read_unchanged(e, &config.source, &ep)?;

        let keys = map.keys();
        let values = map.values();
        let end = ep.entries.min(ep.cursor.saturating_add(max));
        for i in ep.cursor..end {
            let account = keys.get_unchecked(i);
            let power = Self::scale(e, &values.get_unchecked(i), config.decimals)?;
            if power == 0 || token.balance(&account) == 0 {
                continue;
            }
            let key = ns(e, Key::Power(ep.id, account));
            e.storage().persistent().set(&key, &power);
            extend_persistent(e, &key);
            ep.total = ep
                .total
                .checked_add(power)
                .filter(|total| *total <= MAX_EPOCH_TOTAL)
                .ok_or(NqgVotesError::Overflow)?;
            ep.members += 1;
        }
        ep.cursor = end;
        if ep.cursor == ep.entries {
            ep.state = EpochState::Staged;
            ep.staged_at = e.ledger().timestamp();
            ep.activates_at = ep.staged_at.saturating_add(config.activation_delay);
            EpochStaged {
                epoch: ep.id,
                total: ep.total,
                members: ep.members,
                activates_at: ep.activates_at,
            }
            .publish(e);
        }
        Self::write_epoch(e, &ep);
        Ok(ep.entries - ep.cursor)
    }

    /// Remove from the staged `epoch` the power of each of `accounts` that
    /// no longer holds the membership token, and return how many were
    /// removed. The epoch's `members` and `total` drop with them. Accounts
    /// without power in the epoch are skipped, and so are members.
    ///
    /// Membership is checked per `stage` batch, so a token moved between
    /// batches (a transfer agent works under the lock) may have given power
    /// to two accounts, and a member removed during the sync keeps power in
    /// the copy. Keepers prune during the activation delay, after which the
    /// epoch's total, and so every proposal's quorum, counts only members.
    /// Vote reads already give 0 to an account without a membership.
    ///
    /// # Errors
    ///
    /// * `EpochNotPending` / `WrongEpochState` - not the staged epoch
    /// * `InvalidBatch` - more than `MAX_PRUNE_BATCH` accounts
    pub fn prune(e: &Env, epoch: u32, accounts: Vec<Address>) -> Result<u32, NqgVotesError> {
        extend_instance(e);
        let mut ep = Self::pending(e, epoch)?;
        if ep.state != EpochState::Staged {
            return Err(NqgVotesError::WrongEpochState);
        }
        if accounts.len() > MAX_PRUNE_BATCH {
            return Err(NqgVotesError::InvalidBatch);
        }
        let token = NftClient::new(e, &Self::config(e).membership_token);
        let mut pruned = 0;
        for account in accounts.iter() {
            let key = ns(e, Key::Power(ep.id, account.clone()));
            let Some(power) = e.storage().persistent().get::<_, u128>(&key) else {
                continue;
            };
            if token.balance(&account) > 0 {
                continue;
            }
            e.storage().persistent().remove(&key);
            ep.total -= power;
            ep.members -= 1;
            pruned += 1;
        }
        if pruned > 0 {
            Self::write_epoch(e, &ep);
            EpochPruned {
                epoch: ep.id,
                pruned,
                members: ep.members,
                total: ep.total,
            }
            .publish(e);
        }
        Ok(pruned)
    }

    /// Activate a staged epoch once its `activates_at` has passed. Reads at
    /// this ledger and later use it; the Governor snapshots at the previous
    /// ledger, so the first proposal to see it is one created in a later
    /// ledger. Proposals already open keep the epoch they snapshotted.
    ///
    /// # Errors
    ///
    /// * `EpochNotPending` / `WrongEpochState` - not the staged epoch
    /// * `ActivationTooEarly` - `activates_at` has not passed
    /// * `MembershipUnlocked` - the membership token's transfers are unlocked
    /// * `SourceChanged` - NQG changed since `open_epoch`
    /// * `EmptyEpoch` - no member has voting power
    /// * `ActivatedThisLedger` - an epoch already activated in this ledger
    pub fn activate(e: &Env, epoch: u32) -> Result<(), NqgVotesError> {
        extend_instance(e);
        let mut ep = Self::pending(e, epoch)?;
        if ep.state != EpochState::Staged {
            return Err(NqgVotesError::WrongEpochState);
        }
        if e.ledger().timestamp() < ep.activates_at {
            return Err(NqgVotesError::ActivationTooEarly);
        }
        let config = Self::config(e);
        if !NftClient::new(e, &config.membership_token).transfers_locked() {
            return Err(NqgVotesError::MembershipUnlocked);
        }
        Self::read_unchanged(e, &config.source, &ep)?;
        if ep.total == 0 {
            return Err(NqgVotesError::EmptyEpoch);
        }

        let ledger = Self::push_checkpoint(e, ep.id, ep.total)?;
        ep.state = EpochState::Active;
        ep.activated_ledger = ledger;
        Self::write_epoch(e, &ep);
        e.storage().instance().remove(&ns(e, Key::Pending));
        e.storage()
            .instance()
            .set(&ns(e, Key::LastRound), &ep.nqg_round);
        EpochActivated {
            epoch: ep.id,
            nqg_round: ep.nqg_round,
            total: ep.total,
            ledger,
        }
        .publish(e);
        Ok(())
    }

    /// Drop the open or staged epoch so a new one can be opened. Anyone may
    /// do this once it can never activate: NQG's round or map no longer
    /// match it, or it was staged with no member's power (`EmptyEpoch`, for
    /// example a sync run before any membership was minted, which the admin
    /// may be unable to drop before the DAO launches). Otherwise only the
    /// admin may, for example to stop a staged epoch the DAO rejects. The
    /// admin's abandon also rejects the epoch's round: `open_epoch` without
    /// `restage` refuses that round until NQG publishes a newer one, so a
    /// keeper can't copy it again straight away. The admin may still restage
    /// it deliberately.
    ///
    /// # Errors
    ///
    /// * `EpochNotPending` - not the open or staged epoch
    pub fn abandon_epoch(e: &Env, epoch: u32) -> Result<(), NqgVotesError> {
        extend_instance(e);
        let ep = Self::pending(e, epoch)?;
        let config = Self::config(e);
        let empty = ep.state == EpochState::Staged && ep.total == 0;
        let by_admin = !empty && Self::read_unchanged(e, &config.source, &ep).is_ok();
        if by_admin {
            config.admin.require_auth();
            Self::reject_round(e, ep.nqg_round);
        }
        Self::drop_pending(e, epoch, by_admin);
        Ok(())
    }

    /// Make an earlier activated epoch the active one again, from this
    /// ledger on. This is how the DAO undoes a bad epoch that activated
    /// before its proposal could run: a proposal counts votes at the ledger
    /// before it was created, so one created while the bad epoch was still
    /// staged is decided on the previous epoch, and can reinstate it after
    /// activation. History is append-only: reads at earlier ledgers keep the
    /// epoch they had. Admin only.
    ///
    /// A reinstate does not neutralise proposals created while the bad
    /// epoch was active: each keeps its snapshot, and so the bad epoch's
    /// weights, until it closes. Only the proposer can cancel one, so the
    /// defence is to reject a bad epoch before it activates.
    ///
    /// # Errors
    ///
    /// * `EpochNotReinstatable` - the epoch never activated, or is active now
    /// * `MembershipUnlocked` - the membership token's transfers are unlocked
    /// * `ActivatedThisLedger` - an epoch already activated in this ledger
    pub fn reinstate_epoch(e: &Env, epoch: u32) -> Result<(), NqgVotesError> {
        let config = Self::config(e);
        config.admin.require_auth();
        extend_instance(e);
        let ep = Self::epoch(e, epoch).ok_or(NqgVotesError::EpochNotReinstatable)?;
        if ep.state != EpochState::Active || Self::active_epoch(e) == Some(epoch) {
            return Err(NqgVotesError::EpochNotReinstatable);
        }
        if !NftClient::new(e, &config.membership_token).transfers_locked() {
            return Err(NqgVotesError::MembershipUnlocked);
        }
        let ledger = Self::push_checkpoint(e, ep.id, ep.total)?;
        Self::write_epoch(e, &ep);
        EpochReinstated {
            epoch,
            total: ep.total,
            ledger,
        }
        .publish(e);
        Ok(())
    }

    // ---------------------------------------------------------------
    // Storage renewal (permissionless)
    // ---------------------------------------------------------------

    /// Extend the instance (which holds the checkpoint count), the two
    /// latest checkpoints, and the records of their epochs (the active and
    /// previous ones). The vote reads extend what they touch; a keeper calls
    /// this and `extend_powers` so a quiet tribe's storage never archives
    /// between rounds.
    pub fn extend_storage(e: &Env) {
        extend_instance(e);
        let count = Self::checkpoint_count(e);
        for i in count.saturating_sub(2)..count {
            let key = ns(e, Key::Checkpoint(i));
            let Some(point) = e.storage().persistent().get::<_, Checkpoint>(&key) else {
                continue;
            };
            extend_persistent(e, &key);
            let key = ns(e, Key::Epoch(point.epoch));
            if e.storage().persistent().has(&key) {
                extend_persistent(e, &key);
            }
        }
    }

    /// Extend the stored power of each of `accounts` in `epoch` (accounts
    /// without power are skipped) and return how many were extended. Keep
    /// the active and previous epochs alive: a proposal snapshotted before
    /// an activation reads the previous one until it closes.
    ///
    /// # Errors
    ///
    /// * `InvalidBatch` - more than `MAX_EXTEND_BATCH` accounts
    pub fn extend_powers(
        e: &Env,
        epoch: u32,
        accounts: Vec<Address>,
    ) -> Result<u32, NqgVotesError> {
        if accounts.len() > MAX_EXTEND_BATCH {
            return Err(NqgVotesError::InvalidBatch);
        }
        extend_instance(e);
        let mut extended = 0;
        for account in accounts.iter() {
            let key = ns(e, Key::Power(epoch, account));
            if e.storage().persistent().has(&key) {
                extend_persistent(e, &key);
                extended += 1;
            }
        }
        Ok(extended)
    }

    // ---------------------------------------------------------------
    // Admin (the DAO's Treasury, by proposal)
    // ---------------------------------------------------------------

    /// Copy later epochs from another NQG contract. Active epochs are
    /// unaffected, because reads never touch NQG.
    ///
    /// Any open or staged epoch is abandoned (`EpochAbandoned` with
    /// `by_admin`), so nobody can block the switch by opening an epoch from
    /// the old source first. The last activated round is forgotten, so the
    /// first epoch from the new source may have any round number. Pointing
    /// back at an earlier source therefore lets its current round be copied
    /// again.
    pub fn set_source(e: &Env, source: Address) {
        let mut config = Self::config(e);
        config.admin.require_auth();
        extend_instance(e);
        if let Some(pending) = Self::pending_epoch(e) {
            Self::drop_pending(e, pending, true);
        }
        e.storage().instance().remove(&ns(e, Key::LastRound));
        e.storage().instance().remove(&ns(e, Key::RejectedRound));
        config.source = source.clone();
        e.storage().instance().set(&ns(e, Key::Config), &config);
        SourceSet { source }.publish(e);
    }

    /// Set the delay between the end of staging and the earliest
    /// activation, for epochs staged from now on (a staged epoch keeps its
    /// `activates_at`). It is not checked against the Governor's timings:
    /// keep it longer than voting delay, voting period and queue delay
    /// together, so a proposal to abandon a bad epoch can run in time.
    ///
    /// # Errors
    ///
    /// * `InvalidActivationDelay` - outside `MIN_ACTIVATION_DELAY..=MAX_ACTIVATION_DELAY`
    pub fn set_activation_delay(e: &Env, activation_delay: u64) -> Result<(), NqgVotesError> {
        let mut config = Self::config(e);
        config.admin.require_auth();
        if !Self::valid_delay(activation_delay) {
            return Err(NqgVotesError::InvalidActivationDelay);
        }
        config.activation_delay = activation_delay;
        e.storage().instance().set(&ns(e, Key::Config), &config);
        extend_instance(e);
        ActivationDelaySet { activation_delay }.publish(e);
        Ok(())
    }

    // ---------------------------------------------------------------
    // Vote source reads (common::clients::VoteSourceApi, OZ `Votes`)
    // ---------------------------------------------------------------

    /// Voting power of `account` in the active epoch: 0 if it holds no
    /// membership token now.
    pub fn get_votes(e: &Env, account: Address) -> u128 {
        let count = Self::read_count(e);
        match count.checked_sub(1).and_then(|i| Self::read_point(e, i)) {
            Some(point) => Self::power(e, point.epoch, account),
            None => 0,
        }
    }

    /// Voting power of `account` at a past `ledger`: its power in the epoch
    /// active then, or 0 if it holds no membership token now. A member
    /// removed after a proposal's snapshot therefore cannot vote on it.
    pub fn get_votes_at_checkpoint(e: &Env, account: Address, ledger: u32) -> u128 {
        Self::require_past(e, ledger);
        match Self::lookup(e, ledger) {
            Some(point) => Self::power(e, point.epoch, account),
            None => 0,
        }
    }

    /// Total voting power of the active epoch.
    pub fn get_total_supply(e: &Env) -> u128 {
        let count = Self::read_count(e);
        count
            .checked_sub(1)
            .and_then(|i| Self::read_point(e, i))
            .map(|p| p.total)
            .unwrap_or(0)
    }

    /// Total voting power at a past `ledger`.
    pub fn get_total_supply_at_checkpoint(e: &Env, ledger: u32) -> u128 {
        Self::require_past(e, ledger);
        Self::lookup(e, ledger).map(|p| p.total).unwrap_or(0)
    }

    /// Equals `get_total_supply_at_checkpoint(current - 1)`. Reads at most
    /// the two latest checkpoints (one activation per ledger).
    pub fn voting_supply_at_previous_ledger(e: &Env) -> u128 {
        match e.ledger().sequence().checked_sub(1) {
            Some(previous) => Self::lookup(e, previous).map(|p| p.total).unwrap_or(0),
            None => 0,
        }
    }

    /// Every account votes its own score.
    pub fn get_delegate(_e: &Env, account: Address) -> Option<Address> {
        Some(account)
    }

    /// Not supported: NQG's quorum delegation is resolved off-chain per vote
    /// and has no on-chain equivalent here (nqg-compatibility.md §3.2).
    pub fn delegate(e: &Env, _account: Address, _delegatee: Address) {
        panic_with_error!(e, NqgVotesError::ActionNotSupported);
    }

    pub fn decimals(e: &Env) -> u32 {
        Self::config(e).decimals
    }

    // ---------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------

    /// The Token whose holders may have voting power
    /// (`common::clients::GatedVoteSourceApi`, probed by the Manager).
    pub fn membership_token(e: &Env) -> Address {
        Self::config(e).membership_token
    }

    pub fn name(e: &Env) -> String {
        Self::config(e).name
    }

    /// The adapter's admin, the DAO's Treasury (`common::clients::NqgAdapterApi`,
    /// checked by the Manager at launch).
    pub fn admin(e: &Env) -> Address {
        Self::config(e).admin
    }

    pub fn config(e: &Env) -> Config {
        e.storage().instance().get(&ns(e, Key::Config)).unwrap()
    }

    pub fn epoch(e: &Env, id: u32) -> Option<Epoch> {
        e.storage().persistent().get(&ns(e, Key::Epoch(id)))
    }

    /// The epoch reads use now, if any has activated.
    pub fn active_epoch(e: &Env) -> Option<u32> {
        Self::checkpoint_count(e)
            .checked_sub(1)
            .and_then(|i| Self::checkpoint(e, i))
            .map(|p| p.epoch)
    }

    /// The open or staged epoch, if any.
    pub fn pending_epoch(e: &Env) -> Option<u32> {
        e.storage().instance().get(&ns(e, Key::Pending))
    }

    /// How many checkpoints exist (one per activation or reinstate).
    pub fn checkpoint_count(e: &Env) -> u32 {
        e.storage()
            .instance()
            .get(&ns(e, Key::CheckpointCount))
            .unwrap_or(0)
    }

    /// Checkpoint `index` (0 is the oldest), if it exists. Old checkpoints
    /// may archive; reading one then needs a restore.
    pub fn checkpoint(e: &Env, index: u32) -> Option<Checkpoint> {
        e.storage().persistent().get(&ns(e, Key::Checkpoint(index)))
    }
}

impl NqgVotes {
    fn valid_delay(delay: u64) -> bool {
        (MIN_ACTIVATION_DELAY..=MAX_ACTIVATION_DELAY).contains(&delay)
    }

    fn require_past(e: &Env, ledger: u32) {
        if ledger >= e.ledger().sequence() {
            panic_with_error!(e, NqgVotesError::FutureLookup);
        }
    }

    /// An account's power in `epoch`, extending the entry's TTL when it
    /// exists (a vote read keeps the voter's entry alive). An account that
    /// no longer holds the membership token reads 0: one balance read on
    /// the Token, made only when the account has power.
    fn power(e: &Env, epoch: u32, account: Address) -> u128 {
        let key = ns(e, Key::Power(epoch, account.clone()));
        let Some(power) = e.storage().persistent().get::<_, u128>(&key) else {
            return 0;
        };
        extend_persistent(e, &key);
        if NftClient::new(e, &Self::config(e).membership_token).balance(&account) == 0 {
            return 0;
        }
        power
    }

    /// The checkpoint count, for a vote read: extends the instance, so a
    /// tribe that keeps voting keeps its adapter alive even when NQG
    /// publishes no new round.
    fn read_count(e: &Env) -> u32 {
        extend_instance(e);
        Self::checkpoint_count(e)
    }

    /// Checkpoint `index`, for a vote read: extends it.
    fn read_point(e: &Env, index: u32) -> Option<Checkpoint> {
        let key = ns(e, Key::Checkpoint(index));
        let point = e.storage().persistent().get::<_, Checkpoint>(&key)?;
        extend_persistent(e, &key);
        Some(point)
    }

    /// Append a checkpoint for `epoch` at this ledger and return the ledger.
    /// One activation per ledger, so no checkpoint is ever overwritten.
    fn push_checkpoint(e: &Env, epoch: u32, total: u128) -> Result<u32, NqgVotesError> {
        let ledger = e.ledger().sequence();
        let count = Self::checkpoint_count(e);
        if let Some(last) = count.checked_sub(1).and_then(|i| Self::checkpoint(e, i)) {
            if last.ledger == ledger {
                return Err(NqgVotesError::ActivatedThisLedger);
            }
        }
        let key = ns(e, Key::Checkpoint(count));
        e.storage().persistent().set(
            &key,
            &Checkpoint {
                ledger,
                epoch,
                total,
            },
        );
        extend_persistent(e, &key);
        e.storage()
            .instance()
            .set(&ns(e, Key::CheckpointCount), &(count + 1));
        Ok(ledger)
    }

    /// Record `round` as rejected, keeping the newest rejected round.
    fn reject_round(e: &Env, round: u32) {
        let key = ns(e, Key::RejectedRound);
        let rejected: Option<u32> = e.storage().instance().get(&key);
        if rejected.is_none_or(|r| round > r) {
            e.storage().instance().set(&key, &round);
        }
    }

    /// Mark the pending epoch abandoned and clear it.
    fn drop_pending(e: &Env, epoch: u32, by_admin: bool) {
        if let Some(mut ep) = Self::epoch(e, epoch) {
            ep.state = EpochState::Abandoned;
            Self::write_epoch(e, &ep);
        }
        e.storage().instance().remove(&ns(e, Key::Pending));
        EpochAbandoned { epoch, by_admin }.publish(e);
    }

    fn pending(e: &Env, epoch: u32) -> Result<Epoch, NqgVotesError> {
        if Self::pending_epoch(e) != Some(epoch) {
            return Err(NqgVotesError::EpochNotPending);
        }
        Self::epoch(e, epoch).ok_or(NqgVotesError::EpochNotPending)
    }

    fn write_epoch(e: &Env, epoch: &Epoch) {
        let key = ns(e, Key::Epoch(epoch.id));
        e.storage().persistent().set(&key, epoch);
        extend_persistent(e, &key);
    }

    /// NQG's round, its voting-power map and the map's hash.
    fn read_source(
        e: &Env,
        source: &Address,
    ) -> Result<(u32, Map<Address, I256>, BytesN<32>), NqgVotesError> {
        let client = NqgSourceClient::new(e, source);
        let round = match client.try_get_current_round() {
            Ok(Ok(round)) => round,
            _ => return Err(NqgVotesError::SourceUnavailable),
        };
        let map = match client.try_get_voting_powers() {
            Ok(Ok(map)) => map,
            _ => return Err(NqgVotesError::SourceUnavailable),
        };
        let hash = e.crypto().sha256(&map.clone().to_xdr(e)).to_bytes();
        Ok((round, map, hash))
    }

    /// NQG's map, provided its round and hash still match `epoch`.
    fn read_unchanged(
        e: &Env,
        source: &Address,
        epoch: &Epoch,
    ) -> Result<Map<Address, I256>, NqgVotesError> {
        let (round, map, hash) =
            Self::read_source(e, source).map_err(|_| NqgVotesError::SourceChanged)?;
        if round != epoch.nqg_round || hash != epoch.map_hash {
            return Err(NqgVotesError::SourceChanged);
        }
        Ok(map)
    }

    /// Clamp at 0 and scale from 18 decimals to `decimals` (floor).
    fn scale(e: &Env, score: &I256, decimals: u32) -> Result<u128, NqgVotesError> {
        let zero = I256::from_i32(e, 0);
        if *score <= zero {
            return Ok(0);
        }
        let divisor = I256::from_i32(e, 10).pow(NQG_DECIMALS - decimals);
        let scaled = score.div(&divisor);
        let value = scaled.to_i128().ok_or(NqgVotesError::Overflow)?;
        u128::try_from(value).map_err(|_| NqgVotesError::Overflow)
    }

    /// The last checkpoint at or before `ledger`, for a vote read (extends
    /// the instance and the checkpoint found). The newest is checked first,
    /// then the one before it (enough for any read at the previous ledger,
    /// since there is one checkpoint per ledger at most), then a binary
    /// search over the rest.
    fn lookup(e: &Env, ledger: u32) -> Option<Checkpoint> {
        let count = Self::read_count(e);
        let newest = count.checked_sub(1)?;
        let last = Self::checkpoint(e, newest)?;
        if last.ledger <= ledger {
            Self::read_point(e, newest);
            return Some(last);
        }
        let before = newest.checked_sub(1)?;
        let point = Self::checkpoint(e, before)?;
        if point.ledger <= ledger {
            Self::read_point(e, before);
            return Some(point);
        }
        // Search indexes 0..before for the last checkpoint at or before `ledger`.
        let (mut low, mut high) = (0u32, before);
        while low < high {
            let mid = low + (high - low) / 2;
            if Self::checkpoint(e, mid)?.ledger <= ledger {
                low = mid + 1;
            } else {
                high = mid;
            }
        }
        let found = low.checked_sub(1)?;
        Self::read_point(e, found)
    }
}

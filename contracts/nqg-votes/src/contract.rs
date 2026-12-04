use common::clients::NftClient;
use common::ttl::{extend_instance, extend_persistent};
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, panic_with_error, xdr::ToXdr, Address,
    BytesN, Env, Map, String, Vec, I256,
};

use crate::error::NqgVotesError;
use crate::events::{
    ActivationDelaySet, EpochAbandoned, EpochActivated, EpochOpened, EpochReinstated, EpochStaged,
    SourceSet,
};

/// NQG scores are fixed point with 18 decimals (`DECIMALS` in SCF's
/// governance contract).
pub const NQG_DECIMALS: u32 = 18;
/// The largest `stage` batch. Each member costs a membership-token balance
/// read and a `Power` write, plus one write for the epoch, which keeps a full
/// batch under the network's per-transaction entry limits (about 50 writes).
/// Keepers should still simulate first.
pub const MAX_STAGE_BATCH: u32 = 40;
/// The most accounts one `extend_powers` call extends.
pub const MAX_EXTEND_BATCH: u32 = 80;
/// The longest `activation_delay` (30 days, seconds): long enough for a
/// proposal to abandon a bad epoch, short enough that rounds still land.
pub const MAX_ACTIVATION_DELAY: u64 = 30 * 24 * 60 * 60;

/// The two NQG reads the adapter depends on. Both SCF interfaces (the
/// mainnet round-28 contract and `main` at `c9db8e8`) provide them.
/// `get_voting_powers` errors (`VotingPowersNotSet`) while the current round
/// has none, so it is always called with `try_`.
#[contractclient(name = "NqgSourceClient")]
pub trait NqgSourceApi {
    fn get_current_round(e: &Env) -> u32;
    fn get_voting_powers(e: &Env) -> Map<Address, I256>;
}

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
    /// Seconds between the end of staging and the earliest activation.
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
    /// Accounts given voting power so far.
    pub members: u32,
    /// Sum of the voting power given so far.
    pub total: u128,
    pub state: EpochState,
    /// When staging ended (seconds; 0 until then).
    pub staged_at: u64,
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

#[contracttype]
#[derive(Clone)]
pub(crate) enum Key {
    /// Instance: `Config`.
    Config,
    /// Instance: the last epoch id issued.
    LastEpoch,
    /// Instance: the open or staged epoch, if any.
    Pending,
    /// Instance: the NQG round of the last activated epoch.
    LastRound,
    /// Persistent: every activation, append-only.
    Checkpoints,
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
        if activation_delay > MAX_ACTIVATION_DELAY {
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
        e.storage().instance().set(&Key::Config, &config);
        extend_instance(e);
    }

    // ---------------------------------------------------------------
    // Sync: open_epoch -> stage* -> activate (permissionless)
    // ---------------------------------------------------------------

    /// Start the next epoch from NQG's current round and return its id.
    ///
    /// NQG's round must be newer than the last activated epoch's. With
    /// `restage`, the same round may be copied again, for example after the
    /// DAO admitted or removed members; that needs the admin, and abandons
    /// any open or staged epoch first, so a keeper opening a newer round
    /// can't make the DAO's restage proposal fail.
    ///
    /// # Errors
    ///
    /// * `EpochPending` - an epoch is already open or staged (without `restage`)
    /// * `SourceUnavailable` - NQG has no voting powers for its round
    /// * `EmptyRound` - NQG's map is empty
    /// * `RoundNotNewer` - the round is not newer (or, with `restage`, older)
    pub fn open_epoch(e: &Env, restage: bool) -> Result<u32, NqgVotesError> {
        extend_instance(e);
        let config = Self::config(e);
        if restage {
            config.admin.require_auth();
        }
        if let Some(pending) = Self::pending_epoch(e) {
            if !restage {
                return Err(NqgVotesError::EpochPending);
            }
            Self::drop_pending(e, pending, true);
        }
        let (round, map, map_hash) = Self::read_source(e, &config.source)?;
        if map.is_empty() {
            return Err(NqgVotesError::EmptyRound);
        }
        if let Some(last) = e.storage().instance().get::<_, u32>(&Key::LastRound) {
            let allowed = if restage { round >= last } else { round > last };
            if !allowed {
                return Err(NqgVotesError::RoundNotNewer);
            }
        }

        let id = e
            .storage()
            .instance()
            .get::<_, u32>(&Key::LastEpoch)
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
            activated_ledger: 0,
        };
        Self::write_epoch(e, &epoch);
        e.storage().instance().set(&Key::LastEpoch, &id);
        e.storage().instance().set(&Key::Pending, &id);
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
            let key = Key::Power(ep.id, account);
            e.storage().persistent().set(&key, &power);
            extend_persistent(e, &key);
            ep.total = ep.total.checked_add(power).ok_or(NqgVotesError::Overflow)?;
            ep.members += 1;
        }
        ep.cursor = end;
        if ep.cursor == ep.entries {
            ep.state = EpochState::Staged;
            ep.staged_at = e.ledger().timestamp();
            EpochStaged {
                epoch: ep.id,
                total: ep.total,
                members: ep.members,
                activates_at: ep.staged_at.saturating_add(config.activation_delay),
            }
            .publish(e);
        }
        Self::write_epoch(e, &ep);
        Ok(ep.entries - ep.cursor)
    }

    /// Activate a staged epoch once `activation_delay` has passed. Reads at
    /// this ledger and later use it; the Governor snapshots at the previous
    /// ledger, so the first proposal to see it is one created in a later
    /// ledger. Proposals already open keep the epoch they snapshotted.
    ///
    /// # Errors
    ///
    /// * `EpochNotPending` / `WrongEpochState` - not the staged epoch
    /// * `ActivationTooEarly` - the delay has not passed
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
        let config = Self::config(e);
        if e.ledger().timestamp() < ep.staged_at.saturating_add(config.activation_delay) {
            return Err(NqgVotesError::ActivationTooEarly);
        }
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
        e.storage().instance().remove(&Key::Pending);
        e.storage().instance().set(&Key::LastRound, &ep.nqg_round);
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
    /// admin may, for example to stop a staged epoch the DAO rejects.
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
    /// # Errors
    ///
    /// * `EpochNotReinstatable` - the epoch never activated, or is active now
    /// * `ActivatedThisLedger` - an epoch already activated in this ledger
    pub fn reinstate_epoch(e: &Env, epoch: u32) -> Result<(), NqgVotesError> {
        let config = Self::config(e);
        config.admin.require_auth();
        extend_instance(e);
        let ep = Self::epoch(e, epoch).ok_or(NqgVotesError::EpochNotReinstatable)?;
        if ep.state != EpochState::Active || Self::active_epoch(e) == Some(epoch) {
            return Err(NqgVotesError::EpochNotReinstatable);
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

    /// Extend the instance, the checkpoints, and the records of the active
    /// and previous epochs. The vote reads extend what they touch; a keeper
    /// calls this and `extend_powers` so a quiet tribe's storage never
    /// archives between rounds.
    pub fn extend_storage(e: &Env) {
        extend_instance(e);
        let points = Self::checkpoints(e);
        if points.is_empty() {
            return;
        }
        extend_persistent(e, &Key::Checkpoints);
        let n = points.len();
        for i in n.saturating_sub(2)..n {
            let key = Key::Epoch(points.get_unchecked(i).epoch);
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
        let mut extended = 0;
        for account in accounts.iter() {
            let key = Key::Power(epoch, account);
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
    /// # Errors
    ///
    /// * `EpochPending` - an epoch is open or staged: abandon it first
    pub fn set_source(e: &Env, source: Address) -> Result<(), NqgVotesError> {
        let mut config = Self::config(e);
        config.admin.require_auth();
        if Self::pending_epoch(e).is_some() {
            return Err(NqgVotesError::EpochPending);
        }
        config.source = source.clone();
        e.storage().instance().set(&Key::Config, &config);
        extend_instance(e);
        SourceSet { source }.publish(e);
        Ok(())
    }

    /// # Errors
    ///
    /// * `InvalidActivationDelay` - above `MAX_ACTIVATION_DELAY`
    pub fn set_activation_delay(e: &Env, activation_delay: u64) -> Result<(), NqgVotesError> {
        let mut config = Self::config(e);
        config.admin.require_auth();
        if activation_delay > MAX_ACTIVATION_DELAY {
            return Err(NqgVotesError::InvalidActivationDelay);
        }
        config.activation_delay = activation_delay;
        e.storage().instance().set(&Key::Config, &config);
        extend_instance(e);
        ActivationDelaySet { activation_delay }.publish(e);
        Ok(())
    }

    // ---------------------------------------------------------------
    // Vote source reads (common::clients::VoteSourceApi, OZ `Votes`)
    // ---------------------------------------------------------------

    /// Voting power of `account` in the active epoch.
    pub fn get_votes(e: &Env, account: Address) -> u128 {
        match Self::read_checkpoints(e).last() {
            Some(point) => Self::power(e, point.epoch, account),
            None => 0,
        }
    }

    /// Voting power of `account` at a past `ledger`.
    pub fn get_votes_at_checkpoint(e: &Env, account: Address, ledger: u32) -> u128 {
        Self::require_past(e, ledger);
        match Self::lookup(&Self::read_checkpoints(e), ledger) {
            Some(point) => Self::power(e, point.epoch, account),
            None => 0,
        }
    }

    /// Total voting power of the active epoch.
    pub fn get_total_supply(e: &Env) -> u128 {
        Self::read_checkpoints(e)
            .last()
            .map(|p| p.total)
            .unwrap_or(0)
    }

    /// Total voting power at a past `ledger`.
    pub fn get_total_supply_at_checkpoint(e: &Env, ledger: u32) -> u128 {
        Self::require_past(e, ledger);
        Self::lookup(&Self::read_checkpoints(e), ledger)
            .map(|p| p.total)
            .unwrap_or(0)
    }

    /// Equals `get_total_supply_at_checkpoint(current - 1)`.
    pub fn voting_supply_at_previous_ledger(e: &Env) -> u128 {
        match e.ledger().sequence().checked_sub(1) {
            Some(previous) => Self::lookup(&Self::read_checkpoints(e), previous)
                .map(|p| p.total)
                .unwrap_or(0),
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

    pub fn config(e: &Env) -> Config {
        e.storage().instance().get(&Key::Config).unwrap()
    }

    pub fn epoch(e: &Env, id: u32) -> Option<Epoch> {
        e.storage().persistent().get(&Key::Epoch(id))
    }

    /// The epoch reads use now, if any has activated.
    pub fn active_epoch(e: &Env) -> Option<u32> {
        Self::checkpoints(e).last().map(|p| p.epoch)
    }

    /// The open or staged epoch, if any.
    pub fn pending_epoch(e: &Env) -> Option<u32> {
        e.storage().instance().get(&Key::Pending)
    }

    /// Every activation, oldest first.
    pub fn checkpoints(e: &Env) -> Vec<Checkpoint> {
        e.storage()
            .persistent()
            .get(&Key::Checkpoints)
            .unwrap_or_else(|| Vec::new(e))
    }
}

impl NqgVotes {
    fn require_past(e: &Env, ledger: u32) {
        if ledger >= e.ledger().sequence() {
            panic_with_error!(e, NqgVotesError::FutureLookup);
        }
    }

    /// An account's power in `epoch`, extending the entry's TTL when it
    /// exists (a vote read keeps the voter's entry alive).
    fn power(e: &Env, epoch: u32, account: Address) -> u128 {
        let key = Key::Power(epoch, account);
        match e.storage().persistent().get::<_, u128>(&key) {
            Some(power) => {
                extend_persistent(e, &key);
                power
            }
            None => 0,
        }
    }

    /// The checkpoints, for a vote read: extends the instance and, when
    /// they exist, the checkpoints, so a tribe that keeps voting keeps its
    /// adapter alive even when NQG publishes no new round.
    fn read_checkpoints(e: &Env) -> Vec<Checkpoint> {
        extend_instance(e);
        let points = Self::checkpoints(e);
        if !points.is_empty() {
            extend_persistent(e, &Key::Checkpoints);
        }
        points
    }

    /// Append a checkpoint for `epoch` at this ledger and return the ledger.
    /// One activation per ledger, so no checkpoint is ever overwritten.
    fn push_checkpoint(e: &Env, epoch: u32, total: u128) -> Result<u32, NqgVotesError> {
        let ledger = e.ledger().sequence();
        let mut points = Self::checkpoints(e);
        if points.last().is_some_and(|last| last.ledger == ledger) {
            return Err(NqgVotesError::ActivatedThisLedger);
        }
        points.push_back(Checkpoint {
            ledger,
            epoch,
            total,
        });
        e.storage().persistent().set(&Key::Checkpoints, &points);
        extend_persistent(e, &Key::Checkpoints);
        Ok(ledger)
    }

    /// Mark the pending epoch abandoned and clear it.
    fn drop_pending(e: &Env, epoch: u32, by_admin: bool) {
        if let Some(mut ep) = Self::epoch(e, epoch) {
            ep.state = EpochState::Abandoned;
            Self::write_epoch(e, &ep);
        }
        e.storage().instance().remove(&Key::Pending);
        EpochAbandoned { epoch, by_admin }.publish(e);
    }

    fn pending(e: &Env, epoch: u32) -> Result<Epoch, NqgVotesError> {
        if Self::pending_epoch(e) != Some(epoch) {
            return Err(NqgVotesError::EpochNotPending);
        }
        Self::epoch(e, epoch).ok_or(NqgVotesError::EpochNotPending)
    }

    fn write_epoch(e: &Env, epoch: &Epoch) {
        let key = Key::Epoch(epoch.id);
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

    /// The last checkpoint at or before `ledger`. The newest is checked
    /// first: almost every read is for a recent ledger.
    fn lookup(points: &Vec<Checkpoint>, ledger: u32) -> Option<Checkpoint> {
        let last = points.last()?;
        if last.ledger <= ledger {
            return Some(last);
        }
        let (mut low, mut high) = (0u32, points.len());
        while low < high {
            let mid = (low + high) / 2;
            if points.get_unchecked(mid).ledger <= ledger {
                low = mid + 1;
            } else {
                high = mid;
            }
        }
        if low == 0 {
            None
        } else {
            Some(points.get_unchecked(low - 1))
        }
    }
}

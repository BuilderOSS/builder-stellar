extern crate std;

use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    Address, Env, Map, String, I256,
};

use crate::testutils::{
    MembershipTokenMock, MembershipTokenMockClient, NqgSourceMock, NqgSourceMockClient,
};
use crate::{EpochState, NqgVotes, NqgVotesClient, NqgVotesError as E, MAX_STAGE_BATCH};

const DELAY: u64 = 3_600;
/// 10^18: a score of 1.0 in NQG units.
const ONE: i128 = 1_000_000_000_000_000_000;
/// 10^9: a score of 1.0 in adapter units (decimals 9).
const VOTE: u128 = 1_000_000_000;

struct Fx {
    e: Env,
    adapter: NqgVotesClient<'static>,
    nqg: NqgSourceMockClient<'static>,
    token: MembershipTokenMockClient<'static>,
    admin: Address,
}

fn setup_with(decimals: u32) -> Fx {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_sequence_number(100);
    e.ledger().set_timestamp(10_000);
    let nqg_id = e.register(NqgSourceMock, (Address::generate(&e), 1u32));
    let token_id = e.register(MembershipTokenMock, (true,));
    let admin = Address::generate(&e);
    let adapter_id = e.register(
        NqgVotes,
        (
            &nqg_id,
            &token_id,
            &admin,
            decimals,
            DELAY,
            String::from_str(&e, "Test NQG votes"),
        ),
    );
    Fx {
        adapter: NqgVotesClient::new(&e, &adapter_id),
        nqg: NqgSourceMockClient::new(&e, &nqg_id),
        token: MembershipTokenMockClient::new(&e, &token_id),
        admin,
        e,
    }
}

fn setup() -> Fx {
    setup_with(9)
}

impl Fx {
    fn member(&self) -> Address {
        let a = Address::generate(&self.e);
        self.token.set_balance(&a, &1);
        a
    }

    fn powers(&self, entries: &[(&Address, i128)]) -> Map<Address, I256> {
        let mut map = Map::new(&self.e);
        for (a, p) in entries {
            map.set((*a).clone(), I256::from_i128(&self.e, *p));
        }
        map
    }

    fn publish(&self, round: u32, entries: &[(&Address, i128)]) {
        self.nqg.set_current_round(&round);
        self.nqg.set_voting_powers(&self.powers(entries));
    }

    fn advance_ledgers(&self, n: u32) {
        self.e
            .ledger()
            .set_sequence_number(self.e.ledger().sequence() + n);
    }

    fn advance_time(&self, secs: u64) {
        self.e
            .ledger()
            .set_timestamp(self.e.ledger().timestamp() + secs);
    }

    /// Open, stage in one batch, wait out the delay and activate; returns
    /// the epoch id and its activation ledger.
    fn sync(&self) -> (u32, u32) {
        let id = self.adapter.open_epoch(&false);
        while self.adapter.stage(&id, &MAX_STAGE_BATCH) > 0 {}
        self.advance_time(DELAY);
        self.adapter.activate(&id);
        (id, self.e.ledger().sequence())
    }
}

#[test]
fn inert_before_the_first_epoch() {
    let f = setup();
    let a = f.member();
    f.advance_ledgers(1);
    assert_eq!(f.adapter.get_votes(&a), 0);
    assert_eq!(f.adapter.get_votes_at_checkpoint(&a, &100), 0);
    assert_eq!(f.adapter.get_total_supply(), 0);
    assert_eq!(f.adapter.get_total_supply_at_checkpoint(&100), 0);
    assert_eq!(f.adapter.voting_supply_at_previous_ledger(), 0);
    assert_eq!(f.adapter.active_epoch(), None);
    assert_eq!(f.adapter.decimals(), 9);
    assert_eq!(f.adapter.membership_token(), f.token.address);
}

#[test]
fn sync_clamps_scales_and_gates() {
    let f = setup();
    let alice = f.member();
    let bob = f.member();
    let carol = f.member();
    let outsider = Address::generate(&f.e); // scored by NQG, not a member
    let dust = f.member();
    f.publish(
        2,
        &[
            (&alice, 12 * ONE + ONE / 2), // 12.5
            (&bob, 3 * ONE),
            (&carol, -4 * ONE), // negative: clamped to 0
            (&outsider, 50 * ONE),
            (&dust, 999_999_999), // below one adapter unit: floors to 0
        ],
    );
    let (id, _) = f.sync();
    f.advance_ledgers(1);

    assert_eq!(f.adapter.get_votes(&alice), 12 * VOTE + VOTE / 2);
    assert_eq!(f.adapter.get_votes(&bob), 3 * VOTE);
    assert_eq!(f.adapter.get_votes(&carol), 0);
    assert_eq!(f.adapter.get_votes(&outsider), 0);
    assert_eq!(f.adapter.get_votes(&dust), 0);
    assert_eq!(f.adapter.get_total_supply(), 15 * VOTE + VOTE / 2);

    let ep = f.adapter.epoch(&id).unwrap();
    assert_eq!(ep.state, EpochState::Active);
    assert_eq!(ep.nqg_round, 2);
    assert_eq!(ep.entries, 5);
    assert_eq!(ep.members, 2);
    assert_eq!(f.adapter.active_epoch(), Some(id));
    assert_eq!(f.adapter.pending_epoch(), None);
}

#[test]
fn stage_walks_the_map_in_batches() {
    let f = setup();
    let members: std::vec::Vec<Address> = (0..7).map(|_| f.member()).collect();
    let entries: std::vec::Vec<(&Address, i128)> = members.iter().map(|a| (a, ONE)).collect();
    f.publish(1, &entries);
    let id = f.adapter.open_epoch(&false);
    assert_eq!(f.adapter.stage(&id, &3), 4);
    assert_eq!(f.adapter.epoch(&id).unwrap().state, EpochState::Open);
    // A staged-but-incomplete epoch cannot activate.
    assert_eq!(f.adapter.try_activate(&id), Err(Ok(E::WrongEpochState)));
    assert_eq!(f.adapter.stage(&id, &3), 1);
    assert_eq!(f.adapter.stage(&id, &3), 0);
    assert_eq!(f.adapter.epoch(&id).unwrap().state, EpochState::Staged);
    assert_eq!(f.adapter.try_stage(&id, &1), Err(Ok(E::WrongEpochState)));
    f.advance_time(DELAY);
    f.adapter.activate(&id);
    assert_eq!(f.adapter.get_total_supply(), 7 * VOTE);
}

/// nqg-compatibility.md §4.5: activation in ledger S is visible to reads at
/// S and later, so a proposal created in S + 1 (snapshot S) is the first to
/// see it, and the previous-ledger supply always matches the checkpoint read.
#[test]
fn activation_boundary_and_snapshot_isolation() {
    let f = setup();
    let alice = f.member();
    let bob = f.member();
    f.publish(1, &[(&alice, 4 * ONE)]);
    let (_, s1) = f.sync();
    f.advance_ledgers(5);
    let before_second = f.e.ledger().sequence() - 1; // a proposal's snapshot

    f.publish(2, &[(&alice, ONE), (&bob, 9 * ONE)]);
    let id2 = f.adapter.open_epoch(&false);
    f.adapter.stage(&id2, &MAX_STAGE_BATCH);
    f.advance_time(DELAY);
    f.advance_ledgers(1);
    f.adapter.activate(&id2);
    let s2 = f.e.ledger().sequence();

    // In the activation ledger itself, the previous ledger still reads epoch 1.
    assert_eq!(f.adapter.voting_supply_at_previous_ledger(), 4 * VOTE);
    assert_eq!(
        f.adapter.try_get_total_supply_at_checkpoint(&s2),
        Err(Ok(E::FutureLookup.into()))
    );
    f.advance_ledgers(1);
    // From S2 + 1, snapshot S2 sees epoch 2; S2 - 1 still sees epoch 1.
    assert_eq!(f.adapter.voting_supply_at_previous_ledger(), 10 * VOTE);
    assert_eq!(f.adapter.get_total_supply_at_checkpoint(&s2), 10 * VOTE);
    assert_eq!(
        f.adapter.get_total_supply_at_checkpoint(&(s2 - 1)),
        4 * VOTE
    );
    assert_eq!(f.adapter.get_votes_at_checkpoint(&bob, &(s2 - 1)), 0);
    assert_eq!(f.adapter.get_votes_at_checkpoint(&bob, &s2), 9 * VOTE);

    // A proposal snapshotted before the second activation keeps epoch 1.
    assert_eq!(
        f.adapter.get_votes_at_checkpoint(&alice, &before_second),
        4 * VOTE
    );
    assert_eq!(
        f.adapter.get_total_supply_at_checkpoint(&before_second),
        4 * VOTE
    );
    // Before the first activation, nothing.
    assert_eq!(f.adapter.get_votes_at_checkpoint(&alice, &(s1 - 1)), 0);
    assert_eq!(f.adapter.get_total_supply_at_checkpoint(&(s1 - 1)), 0);
    assert_eq!(f.adapter.checkpoints().len(), 2);
}

#[test]
fn recalculation_mid_sync_is_caught_and_anyone_may_abandon() {
    let f = setup();
    let a = f.member();
    let b = f.member();
    f.publish(3, &[(&a, ONE), (&b, ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.adapter.stage(&id, &1);

    // NQG recalculates the same round with different results.
    f.nqg
        .set_voting_powers(&f.powers(&[(&a, 5 * ONE), (&b, ONE)]));
    assert_eq!(f.adapter.try_stage(&id, &1), Err(Ok(E::SourceChanged)));
    assert_eq!(f.adapter.try_open_epoch(&false), Err(Ok(E::EpochPending)));

    // Anyone may abandon now: no admin auth is offered.
    f.e.set_auths(&[]);
    f.adapter.abandon_epoch(&id);
    f.e.mock_all_auths();
    assert_eq!(f.adapter.epoch(&id).unwrap().state, EpochState::Abandoned);

    let (id2, _) = f.sync();
    assert_eq!(id2, id + 1);
    f.advance_ledgers(1);
    assert_eq!(f.adapter.get_votes(&a), 5 * VOTE);
}

#[test]
fn recalculation_after_staging_blocks_activation() {
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.adapter.stage(&id, &MAX_STAGE_BATCH);
    f.publish(2, &[(&a, 2 * ONE)]); // NQG moves on during the delay
    f.advance_time(DELAY);
    assert_eq!(f.adapter.try_activate(&id), Err(Ok(E::SourceChanged)));
}

#[test]
fn abandoning_an_unchanged_epoch_needs_the_admin() {
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.e.set_auths(&[]);
    assert!(f.adapter.try_abandon_epoch(&id).is_err());
    f.e.mock_all_auths();
    f.adapter.abandon_epoch(&id);
    let auths = f.e.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, f.admin);
    assert_eq!(f.adapter.pending_epoch(), None);
    assert_eq!(
        f.adapter.try_abandon_epoch(&id),
        Err(Ok(E::EpochNotPending))
    );
}

#[test]
fn anyone_may_abandon_an_epoch_staged_with_no_members() {
    let f = setup();
    let outsider = Address::generate(&f.e);
    f.publish(1, &[(&outsider, ONE)]);
    // An open epoch with no members yet still needs the admin: staging may add some.
    let id = f.adapter.open_epoch(&false);
    f.e.set_auths(&[]);
    assert!(f.adapter.try_abandon_epoch(&id).is_err());
    f.e.mock_all_auths();
    f.adapter.stage(&id, &MAX_STAGE_BATCH);
    assert_eq!(f.adapter.epoch(&id).unwrap().total, 0);

    // Staged and empty: it can never activate, so anyone may drop it.
    f.e.set_auths(&[]);
    f.adapter.abandon_epoch(&id);
    f.e.mock_all_auths();
    assert_eq!(f.adapter.epoch(&id).unwrap().state, EpochState::Abandoned);

    // NQG is unchanged; once the scored account holds a membership, the same round copies again.
    f.token.set_balance(&outsider, &1);
    let (id2, _) = f.sync();
    assert_eq!(id2, id + 1);
    f.advance_ledgers(1);
    assert_eq!(f.adapter.get_votes(&outsider), VOTE);
}

#[test]
fn activation_waits_for_the_delay() {
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.adapter.stage(&id, &MAX_STAGE_BATCH);
    f.advance_time(DELAY - 1);
    assert_eq!(f.adapter.try_activate(&id), Err(Ok(E::ActivationTooEarly)));
    f.advance_time(1);
    f.adapter.activate(&id);
}

#[test]
fn rounds_must_move_forward_unless_the_admin_restages() {
    let f = setup();
    let a = f.member();
    f.publish(5, &[(&a, ONE)]);
    f.sync();

    // Same round: refused without restage.
    assert_eq!(f.adapter.try_open_epoch(&false), Err(Ok(E::RoundNotNewer)));

    // Same round with restage: the admin's call, after a membership change.
    let b = f.member();
    f.nqg.set_voting_powers(&f.powers(&[(&a, ONE), (&b, ONE)]));
    f.e.set_auths(&[]);
    assert!(f.adapter.try_open_epoch(&true).is_err());
    f.e.mock_all_auths();
    let id = f.adapter.open_epoch(&true);
    f.adapter.stage(&id, &MAX_STAGE_BATCH);
    f.advance_time(DELAY);
    f.advance_ledgers(1);
    f.adapter.activate(&id);
    f.advance_ledgers(1);
    assert_eq!(f.adapter.get_total_supply(), 2 * VOTE);

    // A rollback is refused even with restage.
    f.publish(4, &[(&a, ONE)]);
    assert_eq!(f.adapter.try_open_epoch(&true), Err(Ok(E::RoundNotNewer)));
}

#[test]
fn unlocked_membership_stops_the_sync() {
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.token.set_locked(&false);
    assert_eq!(
        f.adapter.try_stage(&id, &MAX_STAGE_BATCH),
        Err(Ok(E::MembershipUnlocked))
    );
    f.token.set_locked(&true);
    f.adapter.stage(&id, &MAX_STAGE_BATCH);
    f.token.set_locked(&false);
    f.advance_time(DELAY);
    assert_eq!(f.adapter.try_activate(&id), Err(Ok(E::MembershipUnlocked)));
}

#[test]
fn source_problems_are_refused() {
    let f = setup();
    // No voting powers for the current round yet.
    assert_eq!(
        f.adapter.try_open_epoch(&false),
        Err(Ok(E::SourceUnavailable))
    );
    f.publish(1, &[]);
    assert_eq!(f.adapter.try_open_epoch(&false), Err(Ok(E::EmptyRound)));

    // Scores only for non-members: stages, but cannot activate.
    let outsider = Address::generate(&f.e);
    f.publish(2, &[(&outsider, ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.adapter.stage(&id, &MAX_STAGE_BATCH);
    f.advance_time(DELAY);
    assert_eq!(f.adapter.try_activate(&id), Err(Ok(E::EmptyEpoch)));
}

#[test]
fn batch_bounds() {
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    let id = f.adapter.open_epoch(&false);
    assert_eq!(f.adapter.try_stage(&id, &0), Err(Ok(E::InvalidBatch)));
    assert_eq!(
        f.adapter.try_stage(&id, &(MAX_STAGE_BATCH + 1)),
        Err(Ok(E::InvalidBatch))
    );
    assert_eq!(
        f.adapter.try_stage(&(id + 1), &1),
        Err(Ok(E::EpochNotPending))
    );
}

#[test]
fn oversized_scores_fail_rather_than_wrap() {
    let f = setup_with(18);
    let a = f.member();
    let mut map = Map::new(&f.e);
    let huge = I256::from_i128(&f.e, i128::MAX).mul(&I256::from_i32(&f.e, 4));
    map.set(a.clone(), huge);
    f.nqg.set_current_round(&1);
    f.nqg.set_voting_powers(&map);
    let id = f.adapter.open_epoch(&false);
    assert_eq!(
        f.adapter.try_stage(&id, &MAX_STAGE_BATCH),
        Err(Ok(E::Overflow))
    );

    // Each fits, but the total does not.
    let f = setup_with(18);
    let members: std::vec::Vec<Address> = (0..3).map(|_| f.member()).collect();
    let entries: std::vec::Vec<(&Address, i128)> = members.iter().map(|a| (a, i128::MAX)).collect();
    f.publish(1, &entries);
    let id = f.adapter.open_epoch(&false);
    assert_eq!(
        f.adapter.try_stage(&id, &MAX_STAGE_BATCH),
        Err(Ok(E::Overflow))
    );
}

#[test]
fn decimals_scale_by_floor() {
    let f = setup_with(0);
    let a = f.member();
    f.publish(1, &[(&a, 7 * ONE + ONE - 1)]); // 7.999…
    f.sync();
    f.advance_ledgers(1);
    assert_eq!(f.adapter.get_votes(&a), 7);

    let f = setup_with(18);
    let a = f.member();
    f.publish(1, &[(&a, 123)]);
    f.sync();
    f.advance_ledgers(1);
    assert_eq!(f.adapter.get_votes(&a), 123);
}

#[test]
fn future_lookup_is_refused() {
    let f = setup();
    let a = f.member();
    let now = f.e.ledger().sequence();
    assert_eq!(
        f.adapter.try_get_votes_at_checkpoint(&a, &now),
        Err(Ok(E::FutureLookup.into()))
    );
    assert_eq!(
        f.adapter.try_get_total_supply_at_checkpoint(&now),
        Err(Ok(E::FutureLookup.into()))
    );
}

#[test]
fn delegation_is_not_supported() {
    let f = setup();
    let a = f.member();
    assert_eq!(f.adapter.get_delegate(&a), Some(a.clone()));
    assert_eq!(
        f.adapter.try_delegate(&a, &Address::generate(&f.e)),
        Err(Ok(E::ActionNotSupported.into()))
    );
}

#[test]
fn admin_settings() {
    let f = setup();
    let a = f.member();
    let other = f.e.register(NqgSourceMock, (Address::generate(&f.e), 1u32));

    f.e.set_auths(&[]);
    assert!(f.adapter.try_set_source(&other).is_err());
    assert!(f.adapter.try_set_activation_delay(&0).is_err());
    f.e.mock_all_auths();

    // Not while an epoch is pending.
    f.publish(1, &[(&a, ONE)]);
    let id = f.adapter.open_epoch(&false);
    assert_eq!(f.adapter.try_set_source(&other), Err(Ok(E::EpochPending)));
    f.adapter.abandon_epoch(&id);
    f.adapter.set_source(&other);
    assert_eq!(f.adapter.config().source, other);

    assert_eq!(
        f.adapter
            .try_set_activation_delay(&(crate::MAX_ACTIVATION_DELAY + 1)),
        Err(Ok(E::InvalidActivationDelay))
    );
    f.adapter.set_activation_delay(&0);
    assert_eq!(f.adapter.config().activation_delay, 0);
}

#[test]
#[should_panic]
fn decimals_above_eighteen_are_refused() {
    setup_with(19);
}

#[test]
fn one_activation_per_ledger() {
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    f.sync();
    f.adapter.set_activation_delay(&0);
    f.publish(2, &[(&a, 2 * ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.adapter.stage(&id, &MAX_STAGE_BATCH);
    assert_eq!(f.adapter.try_activate(&id), Err(Ok(E::ActivatedThisLedger)));
    f.advance_ledgers(1);
    f.adapter.activate(&id);
    assert_eq!(f.adapter.checkpoints().len(), 2);
}

#[test]
fn restage_abandons_a_pending_epoch() {
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    f.sync();
    // A keeper opens round 2 before the DAO's restage proposal executes.
    f.publish(2, &[(&a, 3 * ONE)]);
    let keeper_epoch = f.adapter.open_epoch(&false);
    let id = f.adapter.open_epoch(&true);
    assert_eq!(
        f.adapter.epoch(&keeper_epoch).unwrap().state,
        EpochState::Abandoned
    );
    assert_eq!(f.adapter.pending_epoch(), Some(id));
    assert_eq!(f.adapter.epoch(&id).unwrap().nqg_round, 2);
}

#[test]
fn the_dao_can_reinstate_an_earlier_epoch() {
    let f = setup();
    let a = f.member();
    let b = f.member();
    f.publish(1, &[(&a, 6 * ONE), (&b, 4 * ONE)]);
    let (good, _) = f.sync();
    f.advance_ledgers(1);
    // A bad round activates: b gets a majority.
    f.publish(2, &[(&a, ONE), (&b, 90 * ONE)]);
    let (bad, bad_ledger) = f.sync();
    f.advance_ledgers(1);
    assert_eq!(f.adapter.get_total_supply(), 91 * VOTE);

    // Only the admin, and not for the active, an open, or an unknown epoch.
    f.e.set_auths(&[]);
    assert!(f.adapter.try_reinstate_epoch(&good).is_err());
    f.e.mock_all_auths();
    assert_eq!(
        f.adapter.try_reinstate_epoch(&bad),
        Err(Ok(E::EpochNotReinstatable))
    );
    assert_eq!(
        f.adapter.try_reinstate_epoch(&99),
        Err(Ok(E::EpochNotReinstatable))
    );

    f.adapter.reinstate_epoch(&good);
    let back = f.e.ledger().sequence();
    f.advance_ledgers(1);
    assert_eq!(f.adapter.active_epoch(), Some(good));
    assert_eq!(f.adapter.get_votes(&b), 4 * VOTE);
    assert_eq!(f.adapter.get_total_supply_at_checkpoint(&back), 10 * VOTE);
    // History is unchanged: the bad epoch's ledgers still read it.
    assert_eq!(
        f.adapter.get_total_supply_at_checkpoint(&bad_ledger),
        91 * VOTE
    );
    // The bad round can't be re-opened without the admin.
    assert_eq!(f.adapter.try_open_epoch(&false), Err(Ok(E::RoundNotNewer)));
    assert_eq!(f.adapter.checkpoints().len(), 3);
}

#[test]
fn reads_and_keepers_extend_storage() {
    use crate::contract::Key;
    use soroban_sdk::testutils::storage::Persistent as _;
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    let (id, _) = f.sync();
    let ttl = |key: &Key| {
        f.e.as_contract(&f.adapter.address, || {
            f.e.storage().persistent().get_ttl(key)
        })
    };
    let power = Key::Power(id, a.clone());
    let start = ttl(&power);
    assert!(start > 29 * common::ttl::DAY_IN_LEDGERS);

    // Run the clock until fewer than 30 days remain.
    f.advance_ledgers(start - 29 * common::ttl::DAY_IN_LEDGERS);
    assert!(ttl(&power) < common::ttl::PERSISTENT_TTL_THRESHOLD);
    // A vote read extends the voter's power and the checkpoints.
    f.adapter
        .get_votes_at_checkpoint(&a, &(f.e.ledger().sequence() - 1));
    assert!(ttl(&power) > common::ttl::PERSISTENT_TTL_THRESHOLD);
    assert!(ttl(&Key::Checkpoints) > common::ttl::PERSISTENT_TTL_THRESHOLD);

    // The keeper path: bounded, skips accounts without power.
    let mut accounts = soroban_sdk::Vec::new(&f.e);
    accounts.push_back(a.clone());
    accounts.push_back(Address::generate(&f.e));
    assert_eq!(f.adapter.extend_powers(&id, &accounts), 1);
    for _ in 0..crate::MAX_EXTEND_BATCH {
        accounts.push_back(Address::generate(&f.e));
    }
    assert_eq!(
        f.adapter.try_extend_powers(&id, &accounts),
        Err(Ok(E::InvalidBatch))
    );
    f.adapter.extend_storage();
    assert!(ttl(&Key::Epoch(id)) > common::ttl::PERSISTENT_TTL_THRESHOLD);
}

extern crate std;

use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    Address, Env, Map, String, I256,
};

use crate::testutils::{
    MembershipTokenMock, MembershipTokenMockClient, NqgSourceMock, NqgSourceMockClient,
};
use crate::{
    EpochState, NqgVotes, NqgVotesClient, NqgVotesError as E, MAX_EPOCH_TOTAL, MAX_STAGE_BATCH,
};

const DELAY: u64 = crate::MIN_ACTIVATION_DELAY;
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
    assert_eq!(f.adapter.checkpoint_count(), 2);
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
fn rounds_must_move_forward_unless_restaged() {
    let f = setup();
    let a = f.member();
    f.publish(5, &[(&a, ONE)]);
    f.sync();

    // Same round: refused without restage.
    assert_eq!(f.adapter.try_open_epoch(&false), Err(Ok(E::RoundNotNewer)));

    // Same round with restage, after a membership change. Before launch
    // with nothing pending, anyone may restage: no auth is offered.
    let b = f.member();
    f.nqg.set_voting_powers(&f.powers(&[(&a, ONE), (&b, ONE)]));
    f.e.set_auths(&[]);
    let early = f.adapter.open_epoch(&true);
    assert_eq!(f.adapter.pending_epoch(), Some(early));
    // Dropping that pending epoch by restaging again needs the admin.
    assert!(f.adapter.try_open_epoch(&true).is_err());
    f.e.mock_all_auths();
    f.adapter.abandon_epoch(&early);

    // Once the token is live, every restage needs the admin.
    f.token.set_live(&true);
    f.e.set_auths(&[]);
    assert!(f.adapter.try_open_epoch(&true).is_err());
    f.e.mock_all_auths();
    let id = f.adapter.open_epoch(&true);
    assert_eq!(f.e.auths()[0].0, f.admin);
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

/// Audit 0.7.0, NQG-01: a round the DAO rejected with `abandon_epoch` is not
/// copied again by anyone else (a keeper) until NQG publishes a newer round.
/// The admin may still restage it on purpose.
#[test]
fn a_round_the_admin_abandoned_is_not_reopened_without_the_admin() {
    let f = setup();
    let a = f.member();
    f.token.set_live(&true);
    f.publish(1, &[(&a, ONE)]);
    f.sync();

    // NQG publishes a round the DAO rejects while it is staged.
    f.publish(2, &[(&a, 1_000 * ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.adapter.stage(&id, &MAX_STAGE_BATCH);
    f.adapter.abandon_epoch(&id);
    assert_eq!(f.e.auths()[0].0, f.admin);
    assert_eq!(f.adapter.epoch(&id).unwrap().state, EpochState::Abandoned);

    // A stranger or the keeper cannot copy it again.
    f.e.set_auths(&[]);
    assert_eq!(f.adapter.try_open_epoch(&false), Err(Ok(E::RoundNotNewer)));
    assert!(f.adapter.try_open_epoch(&true).is_err());
    f.e.mock_all_auths();

    // The admin may restage it deliberately.
    let again = f.adapter.open_epoch(&true);
    assert_eq!(f.adapter.epoch(&again).unwrap().nqg_round, 2);
    f.adapter.abandon_epoch(&again);

    // A newer round opens for anyone again.
    f.publish(3, &[(&a, 2 * ONE)]);
    f.e.set_auths(&[]);
    let next = f.adapter.open_epoch(&false);
    f.e.mock_all_auths();
    assert_eq!(f.adapter.epoch(&next).unwrap().nqg_round, 3);
}

/// An epoch anyone may drop (NQG moved on) does not reject its round, and
/// `set_source` forgets a rejected round with the last activated one.
#[test]
fn only_the_admins_abandon_rejects_a_round() {
    let f = setup();
    let a = f.member();
    f.token.set_live(&true);
    f.publish(1, &[(&a, ONE)]);
    f.sync();
    f.publish(2, &[(&a, 2 * ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.adapter.abandon_epoch(&id);

    // Switching the source clears the rejection.
    let other = f.e.register(NqgSourceMock, (f.admin.clone(), 1u32));
    f.adapter.set_source(&other);
    f.adapter.set_source(&f.nqg.address);
    f.e.set_auths(&[]);
    let reopened = f.adapter.open_epoch(&false);
    f.e.mock_all_auths();
    assert_eq!(f.adapter.epoch(&reopened).unwrap().nqg_round, 2);

    // NQG changes under the staged epoch: anyone drops it, and its round is
    // not rejected.
    f.adapter.stage(&reopened, &MAX_STAGE_BATCH);
    f.publish(3, &[(&a, 3 * ONE)]);
    f.e.set_auths(&[]);
    f.adapter.abandon_epoch(&reopened);
    let next = f.adapter.open_epoch(&false);
    f.e.mock_all_auths();
    assert_eq!(f.adapter.epoch(&next).unwrap().nqg_round, 3);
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
fn an_epoch_total_above_the_bound_fails_to_stage() {
    let f = setup_with(18);
    let a = f.member();
    f.publish(1, &[(&a, MAX_EPOCH_TOTAL as i128)]);
    let id = f.adapter.open_epoch(&false);
    assert_eq!(f.adapter.stage(&id, &MAX_STAGE_BATCH), 0);

    let f = setup_with(18);
    let (a, b) = (f.member(), f.member());
    f.publish(1, &[(&a, MAX_EPOCH_TOTAL as i128), (&b, 1)]);
    let id = f.adapter.open_epoch(&false);
    assert_eq!(
        f.adapter.try_stage(&id, &MAX_STAGE_BATCH),
        Err(Ok(E::Overflow))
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
    assert!(f.adapter.try_set_activation_delay(&DELAY).is_err());
    f.e.mock_all_auths();

    assert_eq!(
        f.adapter
            .try_set_activation_delay(&(crate::MAX_ACTIVATION_DELAY + 1)),
        Err(Ok(E::InvalidActivationDelay))
    );
    assert_eq!(
        f.adapter
            .try_set_activation_delay(&(crate::MIN_ACTIVATION_DELAY - 1)),
        Err(Ok(E::InvalidActivationDelay))
    );
    assert_eq!(
        f.adapter.try_set_activation_delay(&0),
        Err(Ok(E::InvalidActivationDelay))
    );
    f.adapter.set_activation_delay(&crate::MAX_ACTIVATION_DELAY);
    assert_eq!(
        f.adapter.config().activation_delay,
        crate::MAX_ACTIVATION_DELAY
    );
    f.adapter.set_activation_delay(&crate::MIN_ACTIVATION_DELAY);
    assert_eq!(
        f.adapter.config().activation_delay,
        crate::MIN_ACTIVATION_DELAY
    );

    // set_source with nothing pending.
    f.publish(1, &[(&a, ONE)]);
    f.adapter.set_source(&other);
    assert_eq!(f.adapter.config().source, other);
}

/// MED-4: a pending epoch can't block the DAO's switch of source, and the
/// new source's rounds may start lower than the old one's.
#[test]
fn set_source_drops_a_pending_epoch_and_forgets_the_round() {
    let f = setup();
    let a = f.member();
    f.publish(9, &[(&a, ONE)]);
    f.sync();
    f.publish(10, &[(&a, 50 * ONE)]);
    // Someone opens and stages an epoch from the old source first.
    let blocking = f.adapter.open_epoch(&false);
    f.adapter.stage(&blocking, &MAX_STAGE_BATCH);

    let other = NqgSourceMockClient::new(
        &f.e,
        &f.e.register(NqgSourceMock, (Address::generate(&f.e), 1u32)),
    );
    other.set_voting_powers(&f.powers(&[(&a, 2 * ONE)]));
    f.adapter.set_source(&other.address);
    let auths = f.e.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, f.admin);
    assert_eq!(f.adapter.pending_epoch(), None);
    assert_eq!(
        f.adapter.epoch(&blocking).unwrap().state,
        EpochState::Abandoned
    );
    assert_eq!(
        f.adapter.try_activate(&blocking),
        Err(Ok(E::EpochNotPending))
    );

    // Round 1 of the new source is below the old round 9, and still opens.
    f.advance_ledgers(1);
    let (id, _) = f.sync();
    assert_eq!(f.adapter.epoch(&id).unwrap().nqg_round, 1);
    f.advance_ledgers(1);
    assert_eq!(f.adapter.get_votes(&a), 2 * VOTE);
}

#[test]
#[should_panic]
fn activation_delay_below_one_day_is_refused() {
    let e = Env::default();
    let nqg_id = e.register(NqgSourceMock, (Address::generate(&e), 1u32));
    let token_id = e.register(MembershipTokenMock, (true,));
    e.register(
        NqgVotes,
        (
            &nqg_id,
            &token_id,
            &Address::generate(&e),
            9u32,
            crate::MIN_ACTIVATION_DELAY - 1,
            String::from_str(&e, "Too short"),
        ),
    );
}

#[test]
#[should_panic]
fn activation_delay_above_thirty_days_is_refused() {
    let e = Env::default();
    let nqg_id = e.register(NqgSourceMock, (Address::generate(&e), 1u32));
    let token_id = e.register(MembershipTokenMock, (true,));
    e.register(
        NqgVotes,
        (
            &nqg_id,
            &token_id,
            &Address::generate(&e),
            9u32,
            crate::MAX_ACTIVATION_DELAY + 1,
            String::from_str(&e, "Too long"),
        ),
    );
}

/// A staged epoch keeps the `activates_at` recorded when staging ended.
#[test]
fn a_staged_epoch_keeps_its_activation_time() {
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.adapter.stage(&id, &MAX_STAGE_BATCH);
    let ep = f.adapter.epoch(&id).unwrap();
    assert_eq!(ep.activates_at, ep.staged_at + DELAY);
    f.adapter.set_activation_delay(&(2 * DELAY));
    assert_eq!(f.adapter.epoch(&id).unwrap().activates_at, ep.activates_at);
    f.advance_time(DELAY);
    f.adapter.activate(&id);

    // Epochs staged after the change wait the new delay.
    f.publish(2, &[(&a, ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.adapter.stage(&id, &MAX_STAGE_BATCH);
    f.advance_ledgers(1);
    f.advance_time(DELAY);
    assert_eq!(f.adapter.try_activate(&id), Err(Ok(E::ActivationTooEarly)));
    f.advance_time(DELAY);
    f.adapter.activate(&id);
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
    // Epoch 2 is ready in the same ledger epoch 1 activated in.
    f.publish(2, &[(&a, 2 * ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.adapter.stage(&id, &MAX_STAGE_BATCH);
    f.advance_time(DELAY);
    assert_eq!(f.adapter.try_activate(&id), Err(Ok(E::ActivatedThisLedger)));
    f.advance_ledgers(1);
    f.adapter.activate(&id);
    assert_eq!(f.adapter.checkpoint_count(), 2);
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
    assert_eq!(f.adapter.checkpoint_count(), 3);
}

#[test]
fn reads_and_keepers_extend_storage() {
    use crate::contract::Key;
    use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    let (id, _) = f.sync();
    let ttl = |key: Key| {
        f.e.as_contract(&f.adapter.address, || {
            f.e.storage().persistent().get_ttl(&common::ns(&f.e, key))
        })
    };
    let instance_ttl = || {
        f.e.as_contract(&f.adapter.address, || f.e.storage().instance().get_ttl())
    };
    let power = || Key::Power(id, a.clone());
    let start = ttl(power());
    assert!(start > 29 * common::ttl::DAY_IN_LEDGERS);

    // Run the clock until fewer than 30 days remain.
    f.advance_ledgers(start - 29 * common::ttl::DAY_IN_LEDGERS);
    assert!(ttl(power()) < common::ttl::PERSISTENT_TTL_THRESHOLD);
    assert!(ttl(Key::Checkpoint(0)) < common::ttl::PERSISTENT_TTL_THRESHOLD);
    // A vote read extends the voter's power and the checkpoint it used.
    f.adapter
        .get_votes_at_checkpoint(&a, &(f.e.ledger().sequence() - 1));
    assert!(ttl(power()) > common::ttl::PERSISTENT_TTL_THRESHOLD);
    assert!(ttl(Key::Checkpoint(0)) > common::ttl::PERSISTENT_TTL_THRESHOLD);

    // The keeper path: bounded, skips accounts without power, and renews
    // the instance (which holds the checkpoint count).
    f.advance_ledgers(instance_ttl() - common::ttl::INSTANCE_TTL_THRESHOLD + 1);
    assert!(instance_ttl() < common::ttl::INSTANCE_TTL_THRESHOLD);
    let mut accounts = soroban_sdk::Vec::new(&f.e);
    accounts.push_back(a.clone());
    accounts.push_back(Address::generate(&f.e));
    assert_eq!(f.adapter.extend_powers(&id, &accounts), 1);
    assert!(instance_ttl() > common::ttl::INSTANCE_TTL_THRESHOLD);
    for _ in 0..crate::MAX_EXTEND_BATCH {
        accounts.push_back(Address::generate(&f.e));
    }
    assert_eq!(
        f.adapter.try_extend_powers(&id, &accounts),
        Err(Ok(E::InvalidBatch))
    );
    f.adapter.extend_storage();
    assert!(ttl(Key::Epoch(id)) > common::ttl::PERSISTENT_TTL_THRESHOLD);
    assert!(ttl(Key::Checkpoint(0)) > common::ttl::PERSISTENT_TTL_THRESHOLD);
}

/// Every key is stored under the protocol namespace (D30).
#[test]
fn keys_are_namespaced() {
    use crate::contract::Key;
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    let (id, _) = f.sync();
    f.e.as_contract(&f.adapter.address, || {
        let persistent = f.e.storage().persistent();
        assert!(persistent.has(&common::ns(&f.e, Key::Checkpoint(0))));
        assert!(persistent.has(&common::ns(&f.e, Key::Epoch(id))));
        assert!(persistent.has(&common::ns(&f.e, Key::Power(id, a.clone()))));
        assert!(!persistent.has(&Key::Checkpoint(0)));
        assert!(!persistent.has(&Key::Epoch(id)));
        assert!(!persistent.has(&Key::Power(id, a.clone())));
        let instance = f.e.storage().instance();
        assert!(instance.has(&common::ns(&f.e, Key::Config)));
        assert!(instance.has(&common::ns(&f.e, Key::CheckpointCount)));
        assert!(instance.has(&common::ns(&f.e, Key::LastRound)));
        assert!(!instance.has(&Key::Config));
    });
}

/// S-01: checkpoints are one entry each; reads find the right one at every
/// ledger, newest first and by binary search further back.
#[test]
fn many_checkpoints_are_searched() {
    let f = setup();
    let a = f.member();
    let mut ledgers = std::vec::Vec::new();
    for round in 1..=9u32 {
        f.publish(round, &[(&a, (round as i128) * ONE)]);
        let (_, ledger) = f.sync();
        ledgers.push(ledger);
        f.advance_ledgers(3);
    }
    assert_eq!(f.adapter.checkpoint_count(), 9);
    assert_eq!(f.adapter.checkpoint(&9), None);
    for (i, ledger) in ledgers.iter().enumerate() {
        let point = f.adapter.checkpoint(&(i as u32)).unwrap();
        assert_eq!(point.ledger, *ledger);
        let want = (i as u128 + 1) * VOTE;
        // At the activation ledger and in the ledgers after it.
        for at in *ledger..*ledger + 3 {
            assert_eq!(f.adapter.get_total_supply_at_checkpoint(&at), want);
            assert_eq!(f.adapter.get_votes_at_checkpoint(&a, &at), want);
        }
    }
    assert_eq!(
        f.adapter.get_total_supply_at_checkpoint(&(ledgers[0] - 1)),
        0
    );
    assert_eq!(f.adapter.get_total_supply(), 9 * VOTE);
    assert_eq!(f.adapter.voting_supply_at_previous_ledger(), 9 * VOTE);
}

/// NQG-4: an account that no longer holds a membership reads 0, at any
/// ledger; the totals are unchanged.
#[test]
fn a_former_member_has_no_votes() {
    let f = setup();
    let a = f.member();
    let b = f.member();
    f.publish(1, &[(&a, 3 * ONE), (&b, ONE)]);
    f.sync();
    f.advance_ledgers(1);
    let snapshot = f.e.ledger().sequence() - 1;
    assert_eq!(f.adapter.get_votes(&a), 3 * VOTE);

    f.token.set_balance(&a, &0); // recalled by the DAO
    f.advance_ledgers(1);
    assert_eq!(f.adapter.get_votes(&a), 0);
    assert_eq!(f.adapter.get_votes_at_checkpoint(&a, &snapshot), 0);
    assert_eq!(f.adapter.get_votes(&b), VOTE);
    assert_eq!(f.adapter.get_total_supply(), 4 * VOTE);
    assert_eq!(
        f.adapter.get_total_supply_at_checkpoint(&snapshot),
        4 * VOTE
    );

    // Holding a membership again restores the epoch's score.
    f.token.set_balance(&a, &1);
    assert_eq!(f.adapter.get_votes(&a), 3 * VOTE);
}

/// NQG-3: a token moved between `stage` batches counted for two accounts;
/// `prune` removes the one that no longer holds it before activation.
#[test]
fn prune_removes_a_token_counted_twice() {
    let f = setup();
    let x = Address::generate(&f.e);
    let y = Address::generate(&f.e);
    let member = f.member();
    f.publish(1, &[(&x, 2 * ONE), (&y, 5 * ONE), (&member, ONE)]);
    // Map order decides which of x and y is copied first.
    let order = f.nqg.get_voting_powers().keys();
    let (first, second) = if order.first_index_of(&x) < order.first_index_of(&y) {
        (x.clone(), y.clone())
    } else {
        (y.clone(), x.clone())
    };
    let first_index = order.first_index_of(&first).unwrap();
    let second_index = order.first_index_of(&second).unwrap();

    f.token.set_balance(&first, &1);
    let id = f.adapter.open_epoch(&false);
    f.adapter.stage(&id, &(first_index + 1));
    // A transfer agent moves the one token to `second` before its batch.
    f.token.set_balance(&first, &0);
    f.token.set_balance(&second, &1);
    while f.adapter.stage(&id, &MAX_STAGE_BATCH) > 0 {}
    assert!(second_index > first_index);
    let ep = f.adapter.epoch(&id).unwrap();
    assert_eq!(ep.members, 3);
    assert_eq!(ep.total, 8 * VOTE);

    // Only while staged and pending, and in bounded batches.
    let mut accounts = soroban_sdk::Vec::new(&f.e);
    accounts.push_back(first.clone());
    accounts.push_back(second.clone());
    accounts.push_back(member.clone());
    accounts.push_back(first.clone()); // a repeat is skipped
    accounts.push_back(Address::generate(&f.e)); // no power: skipped
    assert_eq!(
        f.adapter.try_prune(&(id + 1), &accounts),
        Err(Ok(E::EpochNotPending))
    );
    let mut too_many = soroban_sdk::Vec::new(&f.e);
    for _ in 0..=crate::MAX_PRUNE_BATCH {
        too_many.push_back(Address::generate(&f.e));
    }
    assert_eq!(
        f.adapter.try_prune(&id, &too_many),
        Err(Ok(E::InvalidBatch))
    );

    // Permissionless.
    f.e.set_auths(&[]);
    assert_eq!(f.adapter.prune(&id, &accounts), 1);
    f.e.mock_all_auths();
    let ep = f.adapter.epoch(&id).unwrap();
    assert_eq!(ep.members, 2);
    let first_power = if first == x { 2 * VOTE } else { 5 * VOTE };
    assert_eq!(ep.total, 8 * VOTE - first_power);
    assert_eq!(f.adapter.prune(&id, &accounts), 0);

    f.advance_time(DELAY);
    f.adapter.activate(&id);
    f.advance_ledgers(1);
    assert_eq!(f.adapter.get_total_supply(), 8 * VOTE - first_power);
    assert_eq!(f.adapter.get_votes(&first), 0);
    // Not once the epoch is active.
    assert_eq!(
        f.adapter.try_prune(&id, &accounts),
        Err(Ok(E::EpochNotPending))
    );
}

#[test]
fn prune_needs_a_staged_epoch() {
    let f = setup();
    let a = f.member();
    let b = f.member();
    f.publish(1, &[(&a, ONE), (&b, ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.adapter.stage(&id, &1);
    let mut accounts = soroban_sdk::Vec::new(&f.e);
    accounts.push_back(a.clone());
    assert_eq!(
        f.adapter.try_prune(&id, &accounts),
        Err(Ok(E::WrongEpochState))
    );

    // Pruning every member leaves an empty epoch, which anyone may drop.
    f.adapter.stage(&id, &MAX_STAGE_BATCH);
    f.token.set_balance(&a, &0);
    f.token.set_balance(&b, &0);
    accounts.push_back(b.clone());
    assert_eq!(f.adapter.prune(&id, &accounts), 2);
    f.advance_time(DELAY);
    assert_eq!(f.adapter.try_activate(&id), Err(Ok(E::EmptyEpoch)));
    f.e.set_auths(&[]);
    f.adapter.abandon_epoch(&id);
}

#[test]
fn reinstate_refuses_while_memberships_are_unlocked() {
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    let (good, _) = f.sync();
    f.advance_ledgers(1);
    f.publish(2, &[(&a, 2 * ONE)]);
    f.sync();
    f.advance_ledgers(1);
    f.token.set_locked(&false);
    assert_eq!(
        f.adapter.try_reinstate_epoch(&good),
        Err(Ok(E::MembershipUnlocked))
    );
    f.token.set_locked(&true);
    f.adapter.reinstate_epoch(&good);
    assert_eq!(f.adapter.active_epoch(), Some(good));
}

// ---- Epoch state machine: a pending epoch meets an admin action ----

/// Staged × admin abandon: an unchanged, non-empty staged epoch needs the
/// admin, ends Abandoned, and clears the pending slot; the votes in force do
/// not change.
#[test]
fn admin_abandons_a_staged_epoch_with_members() {
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    f.sync();
    f.publish(2, &[(&a, 4 * ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.adapter.stage(&id, &MAX_STAGE_BATCH);
    assert_eq!(f.adapter.epoch(&id).unwrap().state, EpochState::Staged);
    assert!(f.adapter.epoch(&id).unwrap().total > 0);

    // NQG is unchanged and the epoch has members: only the admin may drop it.
    f.e.set_auths(&[]);
    assert!(f.adapter.try_abandon_epoch(&id).is_err());
    f.e.mock_all_auths();
    f.adapter.abandon_epoch(&id);
    let auths = f.e.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, f.admin);
    assert_eq!(f.adapter.epoch(&id).unwrap().state, EpochState::Abandoned);
    assert_eq!(f.adapter.pending_epoch(), None);
    f.advance_time(DELAY);
    assert_eq!(f.adapter.try_activate(&id), Err(Ok(E::EpochNotPending)));
    f.advance_ledgers(1);
    assert_eq!(f.adapter.get_votes(&a), VOTE);
}

/// Open × set_source: the open epoch is Abandoned, the pending slot is
/// cleared, and the last copied round is forgotten, so the new source's
/// round opens even though it is not newer.
#[test]
fn set_source_abandons_an_open_epoch_and_forgets_the_round() {
    let f = setup();
    let a = f.member();
    f.publish(5, &[(&a, ONE)]);
    f.sync();
    f.publish(6, &[(&a, 3 * ONE)]);
    let open = f.adapter.open_epoch(&false);
    assert_eq!(f.adapter.epoch(&open).unwrap().state, EpochState::Open);

    let other = NqgSourceMockClient::new(
        &f.e,
        &f.e.register(NqgSourceMock, (Address::generate(&f.e), 5u32)),
    );
    other.set_voting_powers(&f.powers(&[(&a, 2 * ONE)]));
    f.adapter.set_source(&other.address);
    assert_eq!(f.adapter.epoch(&open).unwrap().state, EpochState::Abandoned);
    assert_eq!(f.adapter.pending_epoch(), None);
    assert_eq!(f.adapter.try_stage(&open, &1), Err(Ok(E::EpochNotPending)));

    // Round 5 of the new source equals the last round copied from the old one:
    // with LastRound cleared it opens without a restage.
    f.advance_ledgers(1);
    let (id, _) = f.sync();
    assert_eq!(id, open + 1);
    assert_eq!(f.adapter.epoch(&id).unwrap().nqg_round, 5);
    f.advance_ledgers(1);
    assert_eq!(f.adapter.get_votes(&a), 2 * VOTE);
}

/// Staged × admin restage: the staged epoch is Abandoned and a new Open
/// epoch of NQG's current round is pending in its place.
#[test]
fn restage_abandons_a_staged_epoch() {
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    f.sync();
    f.publish(2, &[(&a, 3 * ONE)]);
    let staged = f.adapter.open_epoch(&false);
    f.adapter.stage(&staged, &MAX_STAGE_BATCH);
    assert_eq!(f.adapter.epoch(&staged).unwrap().state, EpochState::Staged);

    f.e.set_auths(&[]);
    assert!(f.adapter.try_open_epoch(&true).is_err());
    f.e.mock_all_auths();
    let id = f.adapter.open_epoch(&true);
    let auths = f.e.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, f.admin);
    assert_eq!(
        f.adapter.epoch(&staged).unwrap().state,
        EpochState::Abandoned
    );
    assert_eq!(id, staged + 1);
    assert_eq!(f.adapter.pending_epoch(), Some(id));
    let fresh = f.adapter.epoch(&id).unwrap();
    assert_eq!(fresh.state, EpochState::Open);
    assert_eq!(fresh.nqg_round, 2);
    f.advance_time(DELAY);
    assert_eq!(f.adapter.try_activate(&staged), Err(Ok(E::EpochNotPending)));
}

// ---------------------------------------------------------------------------
// The contract-test pass of 2026-12: tests that kill the mutants the suite
// above let survive (docs/qa/contract-test-pass-2026-12.md).
// ---------------------------------------------------------------------------

/// The rejected round only moves up: rejecting round 3 after round 2 keeps
/// round 3 refused for anyone, and the admin restaging and rejecting round 2
/// again does not lower it.
#[test]
fn the_rejected_round_keeps_the_newest() {
    let f = setup();
    let a = f.member();
    f.token.set_live(&true);
    f.publish(1, &[(&a, ONE)]);
    f.sync();
    for round in [2, 3] {
        f.publish(round, &[(&a, round as i128 * ONE)]);
        let id = f.adapter.open_epoch(&false);
        f.adapter.abandon_epoch(&id);
    }
    f.e.set_auths(&[]);
    assert_eq!(f.adapter.try_open_epoch(&false), Err(Ok(E::RoundNotNewer)));
    f.e.mock_all_auths();
    // The admin restages round 2 and rejects it again.
    f.publish(2, &[(&a, 2 * ONE)]);
    let again = f.adapter.open_epoch(&true);
    assert_eq!(f.adapter.epoch(&again).unwrap().nqg_round, 2);
    f.adapter.abandon_epoch(&again);
    f.publish(3, &[(&a, 3 * ONE)]);
    f.e.set_auths(&[]);
    assert_eq!(f.adapter.try_open_epoch(&false), Err(Ok(E::RoundNotNewer)));
    f.e.mock_all_auths();
    f.publish(4, &[(&a, 4 * ONE)]);
    f.e.set_auths(&[]);
    let next = f.adapter.open_epoch(&false);
    f.e.mock_all_auths();
    assert_eq!(f.adapter.epoch(&next).unwrap().nqg_round, 4);
}

/// `prune` takes up to `MAX_PRUNE_BATCH` accounts and `extend_powers` up to
/// `MAX_EXTEND_BATCH`, inclusive; a prune that removes nothing writes and
/// emits nothing.
#[test]
fn prune_and_extend_batches_are_inclusive_and_an_empty_prune_is_silent() {
    use soroban_sdk::{testutils::Events as _, Event as _, Vec};
    let f = setup();
    let a = f.member();
    f.publish(1, &[(&a, ONE)]);
    let id = f.adapter.open_epoch(&false);
    f.adapter.stage(&id, &MAX_STAGE_BATCH);
    let many = |n: u32| {
        let mut v = Vec::new(&f.e);
        for _ in 0..n {
            v.push_back(Address::generate(&f.e));
        }
        v
    };
    assert_eq!(f.adapter.prune(&id, &many(crate::MAX_PRUNE_BATCH)), 0);
    assert_eq!(
        f.adapter.try_prune(&id, &many(crate::MAX_PRUNE_BATCH + 1)),
        Err(Ok(E::InvalidBatch))
    );
    // The member still holds a token: nothing removed, no event.
    let mut member = Vec::new(&f.e);
    member.push_back(a.clone());
    let epoch = f.adapter.epoch(&id).unwrap();
    assert_eq!(f.adapter.prune(&id, &member), 0);
    // Read before any other call: `events()` holds the last invocation's.
    let silent = crate::EpochPruned {
        epoch: id,
        pruned: 0,
        members: epoch.members,
        total: epoch.total,
    }
    .to_xdr(&f.e, &f.adapter.address);
    assert!(!f.e.events().all().events().contains(&silent));
    assert!(f
        .e
        .events()
        .all()
        .filter_by_contract(&f.adapter.address)
        .events()
        .is_empty());

    assert_eq!(
        f.adapter.extend_powers(&id, &many(crate::MAX_EXTEND_BATCH)),
        0
    );
    assert_eq!(
        f.adapter
            .try_extend_powers(&id, &many(crate::MAX_EXTEND_BATCH + 1)),
        Err(Ok(E::InvalidBatch))
    );
    assert_eq!(f.adapter.extend_powers(&id, &member), 1);
}

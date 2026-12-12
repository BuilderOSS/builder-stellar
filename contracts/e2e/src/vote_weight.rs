//! Vote weight on real vote sources (docs/qa/contract-test-pass-2026-12.md):
//!
//! - VS-01: a vote counts the lesser of the voter's votes at the snapshot and
//!   at the ledger before the vote. Power borrowed for one ledger at `propose`
//!   counts for nothing; a holder who gives votes away after `propose` keeps
//!   only what is left; and power borrowed again for the ledger before the
//!   vote still counts (the documented residual, design §8.9).
//! - VS-04: a supply near `u128::MAX` no longer blocks `propose`, and NQG
//!   refuses to stage an epoch whose total is above `MAX_EPOCH_TOTAL`.
//! - NQG: a tribe on epoch power runs a normal proposal, an urgent proposal,
//!   and a veto across an epoch rollover; a member removed mid-vote cannot
//!   vote (VS-02, the documented rule); and a double stage survives a prune
//!   sweep split over transactions (VS-03, open, documented).

use super::scenario::{fast, gov_err, Tribe};
use super::*;
use governor::CustomGovernorError;
use nqg_votes::testutils::{NqgSourceMock, NqgSourceMockClient};
use nqg_votes::{NqgVotesClient, NqgVotesError, MAX_EPOCH_TOTAL};
use soroban_sdk::{Map, I256};

const ONE: i128 = 1_000_000_000_000_000_000;
const VOTE: u128 = 1_000_000_000;
/// The shortest activation delay the Manager accepts: a day plus the Governor's
/// voting delay, voting period and queue delay (300 s each).
const DELAY: u64 = 3 * 300 + common::MIN_NQG_ACTIVATION_DELAY;

/// Moves `ids` from `from` to `to`, one `transfer` each.
fn hand_over(t: &Tribe, from: &[usize], to: &Address) {
    for &i in from {
        t.token.transfer(t.m(i), to, &t.ids[i]);
    }
}

/// VS-01: eight members lend their tokens to an outsider at one ledger; the
/// outsider makes an urgent proposal in the next and returns every token in
/// the same ledger. When voting opens the outsider's weight is the lesser of
/// eight and zero, so the vote is refused; the lenders had nothing at the
/// snapshot, so theirs are refused too; and the proposal is Defeated.
#[test]
fn votes_borrowed_for_one_ledger_at_propose_count_for_nothing() {
    let t = Tribe::with_fast(10, fast(6_000, false));
    let attacker = Address::generate(&t.e);
    let lenders: std::vec::Vec<usize> = (1..9).collect();
    hand_over(&t, &lenders, &attacker);
    t.next_ledger(1);
    let a = t.set_value(66, &attacker);
    let id = t.propose_urgent(&a, &attacker);
    assert_eq!(t.governor.proposal_fast_track(&id).unwrap().fast_votes, 6);
    for &i in &lenders {
        t.token.transfer(&attacker, t.m(i), &t.ids[i]);
    }
    t.open(&id);
    assert_eq!(
        t.try_vote(&id, 1, &attacker).err().unwrap(),
        gov_err(CustomGovernorError::ZeroVotingWeight)
    );
    for &i in &lenders {
        assert_eq!(
            t.try_vote(&id, 1, t.m(i)).err().unwrap(),
            gov_err(CustomGovernorError::ZeroVotingWeight)
        );
    }
    t.vote(&id, 1, &[0, 9]);
    assert_eq!(t.counts(&id).for_votes, 2);
    t.close(&id);
    assert_eq!(t.state(&id), ProposalState::Defeated);
}

/// VS-01: a holder who delegates or sells after `propose` keeps only the lower
/// weight on proposals they have not voted on yet; the receiver gets nothing
/// for that proposal (it had none at the snapshot).
#[test]
fn a_holder_who_gives_votes_away_after_propose_keeps_the_lower_weight() {
    let t = Tribe::new(3);
    let alice = t.m(0).clone();
    let bob = t.m(1).clone();
    // Alice holds three tokens.
    let extra: std::vec::Vec<u32> = (0..2).map(|_| t.token.mint(&t.minter, &alice)).collect();
    t.next_ledger(1);
    let a = t.set_value(1, &alice);
    let a_id = t.propose(&a, &alice);
    let b = t.set_value(2, &alice);
    let b_id = t.propose(&b, &alice);
    // After propose: one token sold to Bob.
    t.token.transfer(&alice, &bob, &extra[0]);
    t.open(&a_id);
    assert_eq!(t.try_vote(&a_id, 1, &alice), Ok(2));
    // Bob had one vote at the snapshot and has two now: one counts.
    assert_eq!(t.try_vote(&a_id, 1, &bob), Ok(1));
    // Then Alice delegates everything to the third member.
    t.token.delegate(&alice, t.m(2));
    t.next_ledger(1);
    assert_eq!(
        t.try_vote(&b_id, 1, &alice).err().unwrap(),
        gov_err(CustomGovernorError::ZeroVotingWeight)
    );
    // The delegate had one vote at the snapshot, so it casts one.
    assert_eq!(t.try_vote(&b_id, 1, t.m(2)), Ok(1));
    let total = t.counts(&a_id);
    assert_eq!(total.for_votes, 3);
}

/// VS-01, the documented residual (design §8.9): the rule reads two ledgers,
/// not every ledger between them, so votes borrowed at the snapshot, handed
/// back, and borrowed again for the ledger before the vote count in full. The
/// attack needs a second borrowing, visible during the voting delay.
#[test]
fn votes_borrowed_again_for_the_ledger_before_the_vote_still_count() {
    let t = Tribe::with_fast(10, fast(6_000, false));
    let attacker = Address::generate(&t.e);
    let lenders: std::vec::Vec<usize> = (1..9).collect();
    hand_over(&t, &lenders, &attacker);
    t.next_ledger(1);
    let a = t.set_value(66, &attacker);
    let id = t.propose_urgent(&a, &attacker);
    for &i in &lenders {
        t.token.transfer(&attacker, t.m(i), &t.ids[i]);
    }
    // Borrowed again in the ledger before the vote.
    t.open(&id);
    hand_over(&t, &lenders, &attacker);
    t.next_ledger(0);
    assert_eq!(t.try_vote(&id, 1, &attacker), Ok(8));
    assert_eq!(t.state(&id), ProposalState::Succeeded);
}

/// VS-04: a vote source whose supply is `u128::MAX` still proposes, with the
/// exact rounded-up quorum and threshold, and the votes still decide.
#[test]
fn a_supply_near_u128_max_no_longer_blocks_propose() {
    use vote_adapter_mock::{VoteAdapterMock, VoteAdapterMockClient};
    let e = Env::default();
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().set_sequence_number(100);
    e.ledger().set_timestamp(1_000);
    let source = VoteAdapterMockClient::new(
        &e,
        &e.register(VoteAdapterMock, (Address::generate(&e), 0u32)),
    );
    let whale = Address::generate(&e);
    let minnow = Address::generate(&e);
    source.set_votes(&whale, &(u128::MAX - 1));
    source.set_votes(&minnow, &1);
    let owner = Address::generate(&e);
    let treasury_id = Address::generate(&e);
    let governor_id = Address::generate(&e);
    let zero = BytesN::from_array(&e, &[0u8; 32]);
    let manager = Address::generate(&e);
    e.register_at(
        &treasury_id,
        DaoTreasuryContract,
        (
            owner.clone(),
            governor_id.clone(),
            manager.clone(),
            zero.clone(),
        ),
    );
    e.register_at(
        &governor_id,
        DaoGovernorContract,
        (
            owner,
            source.address.clone(),
            treasury_id.clone(),
            300_u32,
            300_u32,
            300_u32,
            1_u128,
            5_000_u32,
            manager,
            zero,
            Some(fast(10_000, false)),
        ),
    );
    let governor = DaoGovernorContractClient::new(&e, &governor_id);
    let treasury = DaoTreasuryContractClient::new(&e, &treasury_id);
    governor.launch(&treasury_id);
    treasury.launch(&treasury_id);
    e.ledger().set_sequence_number(101);
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
    let targets = vec![&e, target.address.clone()];
    let functions = vec![&e, symbol_short!("set_value")];
    let args = vec![&e, vec![&e, 9_u32.into_val(&e)]];
    let description = super::scenario::with_suffix(&e, "Huge", &whale);
    let id = governor.propose_urgent(&targets, &functions, &args, &description, &whale);
    // ceil(u128::MAX / 2) and, at 100%, the whole supply.
    assert_eq!(governor.proposal(&id).quorum, u128::MAX / 2 + 1);
    assert_eq!(
        governor.proposal_fast_track(&id).unwrap().fast_votes,
        u128::MAX
    );
    assert_eq!(governor.quorum(&100), u128::MAX / 2 + 1);
    e.ledger().set_sequence_number(102);
    e.ledger().set_timestamp(1_300);
    governor.cast_vote(&id, &1, &String::from_str(&e, ""), &whale);
    assert_eq!(governor.proposal_state(&id), ProposalState::Active);
    governor.cast_vote(&id, &1, &String::from_str(&e, ""), &minnow);
    assert_eq!(governor.proposal_state(&id), ProposalState::Succeeded);
}

/// An NQG tribe the real Manager creates, with its adapter synced to `scores`
/// (whole votes) and launched. Members are minted one token each.
struct NqgTribe {
    t: Tribe,
    adapter: NqgVotesClient<'static>,
    nqg: NqgSourceMockClient<'static>,
}

fn scores(e: &Env, entries: &[(&Address, i128)]) -> Map<Address, I256> {
    let mut map = Map::new(e);
    for (account, score) in entries {
        map.set((*account).clone(), I256::from_i128(e, *score * ONE));
    }
    map
}

fn nqg_tribe(members: usize, powers: &[i128], fast_track: Option<FastTrackLike>) -> NqgTribe {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_sequence_number(100);
    e.ledger().set_timestamp(1_000);
    e.cost_estimate().budget().reset_unlimited();
    let manager = ManagerContractClient::new(
        &e,
        &e.register(
            ManagerContract,
            (
                Address::generate(&e),
                BytesN::from_array(&e, &[0; 32]),
                String::from_str(&e, "0.1.0"),
                TEST_UPGRADE_DELAY,
            ),
        ),
    );
    register_factory(&e, &manager);
    let nqg_hash = upload_module_wasm(&e, "nqg_votes");
    manager.register_implementation(
        &String::from_str(&e, "NqgVotes"),
        &String::from_str(&e, "0.1.0"),
        &nqg_hash,
    );
    manager.set_current_nqg_votes(&nqg_hash);
    let deployer = Address::generate(&e);
    let nqg = NqgSourceMockClient::new(
        &e,
        &e.register(NqgSourceMock, (Address::generate(&e), 1u32)),
    );
    let mut params = slug_params_with(&e, &deployer, 1, "nqg-pass", Vec::new(&e));
    params.initial_config.governance.vote_source =
        manager::VoteSource::Nqg(manager::NqgVoteConfig {
            source: nqg.address.clone(),
            decimals: 9,
            activation_delay: DELAY,
        });
    params.initial_config.governance.proposal_threshold = VOTE;
    params.initial_config.token_settings.transfers_locked = true;
    params.initial_config.token_settings.dao_recovery = true;
    if let Some(ft) = fast_track {
        params.initial_config.governance.fast_track =
            manager::FastTrackSetting::On(manager::FastTrackConfig {
                threshold_bps: ft.0,
                voting_delay: 300,
                voting_period: 300,
                queue_delay: common::fast_track::FAST_QUEUE_DELAY_MIN,
                early_decision: ft.1,
            });
    }
    let adapter = NqgVotesClient::new(&e, &manager.predict_vote_adapter(&deployer, &1));
    let dao = manager.create_dao(&params);
    let token = DaoTokenContractClient::new(&e, &dao.token);
    let (members, ids): (std::vec::Vec<Address>, std::vec::Vec<u32>) = (0..members)
        .map(|_| {
            let m = Address::generate(&e);
            let id = token.mint(&deployer, &m);
            (m, id)
        })
        .unzip();
    let entries: std::vec::Vec<(&Address, i128)> =
        members.iter().zip(powers.iter().copied()).collect();
    nqg.set_voting_powers(&scores(&e, &entries));
    let epoch = adapter.open_epoch(&false);
    while adapter.stage(&epoch, &40) > 0 {}
    e.ledger().set_timestamp(e.ledger().timestamp() + DELAY);
    adapter.activate(&epoch);
    manager.launch_dao(
        &dao.token,
        &manager::LaunchConfig {
            launch_auction: false,
            launch_marketplace: false,
        },
    );
    let treasury = DaoTreasuryContractClient::new(&e, &dao.treasury);
    let governor = DaoGovernorContractClient::new(&e, &dao.governor);
    let t = Tribe::from_parts(e, token, treasury, governor, deployer, members, ids);
    t.next_ledger(1);
    NqgTribe { t, adapter, nqg }
}

/// `(threshold_bps, early_decision)`.
type FastTrackLike = (u32, bool);

/// Opens, stages, and (after the activation delay) activates a new round with
/// `powers` for the tribe's members, in the ledger after the call.
fn roll_epoch(n: &NqgTribe, round: u32, powers: &[i128]) -> u32 {
    let t = &n.t;
    n.nqg.set_current_round(&round);
    let entries: std::vec::Vec<(&Address, i128)> =
        t.members.iter().zip(powers.iter().copied()).collect();
    n.nqg.set_voting_powers(&scores(&t.e, &entries));
    let epoch = n.adapter.open_epoch(&false);
    while n.adapter.stage(&epoch, &40) > 0 {}
    epoch
}

fn activate(n: &NqgTribe, epoch: u32) {
    let at = n.adapter.epoch(&epoch).unwrap().activates_at;
    n.t.at(at.max(n.t.e.ledger().timestamp()));
    n.adapter.activate(&epoch);
    n.t.next_ledger(0);
}

/// An NQG tribe on epoch power, fast track at 60% with early decision off.
/// Epoch 1: Alice 6, Bob 3, Carol 1. A normal proposal, an urgent proposal,
/// and an urgent veto of the normal one are made in epoch 1; epoch 2 (Alice 2,
/// Bob 8, Carol 0) activates mid-vote. Votes cast after the rollover weigh the
/// lesser of the two epochs (VS-01 for every source): Alice's urgent vote
/// cast before the rollover decides it; the veto, voted after it, falls short
/// and is Defeated; a new urgent veto made in epoch 2 (Bob alone at 8 of 10)
/// cancels the queued proposal.
#[test]
fn an_nqg_tribe_runs_proposals_and_a_veto_across_an_epoch_rollover() {
    let n = nqg_tribe(3, &[6, 3, 1], Some((6_000, false)));
    let t = &n.t;
    let (alice, bob, carol) = (t.m(0).clone(), t.m(1).clone(), t.m(2).clone());
    // Epoch 2 is staged first and activates a day later; the proposals are
    // made 300 s before that, so it activates as their votes open.
    let epoch2 = roll_epoch(&n, 2, &[2, 8, 0]);
    let activates_at = n.adapter.epoch(&epoch2).unwrap().activates_at;
    t.at(activates_at - 300);
    let normal = t.set_value(1, &alice);
    let normal_id = t.propose(&normal, &alice);
    let urgent = t.set_value(2, &alice);
    let urgent_id = t.propose_urgent(&urgent, &alice);
    let veto = t.veto_of(&normal_id, &alice);
    let veto_id = t.propose_urgent(&veto, &alice);
    assert_eq!(t.governor.proposal(&normal_id).quorum, VOTE);
    assert_eq!(
        t.governor
            .proposal_fast_track(&urgent_id)
            .unwrap()
            .fast_votes,
        6 * VOTE
    );

    t.open(&urgent_id);
    // Before the rollover: Alice decides the urgent proposal alone.
    assert_eq!(t.try_vote(&urgent_id, 1, &alice), Ok(6 * VOTE));
    assert_eq!(t.state(&urgent_id), ProposalState::Succeeded);
    t.vote(&normal_id, 1, &[2]);
    activate(&n, epoch2);
    assert_eq!(n.adapter.get_total_supply(), 10 * VOTE);
    // After it: the lesser of the snapshot epoch and the new one.
    assert_eq!(t.try_vote(&normal_id, 1, &alice), Ok(2 * VOTE));
    assert_eq!(t.try_vote(&normal_id, 0, &bob), Ok(3 * VOTE));
    assert_eq!(
        t.try_vote(&veto_id, 1, &carol).err().unwrap(),
        gov_err(CustomGovernorError::ZeroVotingWeight)
    );
    t.vote(&veto_id, 1, &[0, 1]);
    assert_eq!(t.counts(&veto_id).for_votes, 5 * VOTE);
    t.close(&veto_id);
    assert_eq!(t.state(&veto_id), ProposalState::Defeated);
    // The normal proposal: 3 For (Carol 1, Alice 2) against Bob's 3 Against.
    t.close(&normal_id);
    assert_eq!(t.state(&normal_id), ProposalState::Defeated);

    // Run the urgent one; then a second normal proposal, passed, and an urgent
    // veto made in epoch 2, which Bob decides alone.
    t.queue(&urgent);
    t.ready(&urgent_id);
    assert_eq!(t.execute(&urgent), Ok(urgent_id));
    let spend = t.set_value(3, &bob);
    let spend_id = t.propose(&spend, &bob);
    let veto2 = t.veto_of(&spend_id, &bob);
    let veto2_id = t.propose_urgent(&veto2, &bob);
    assert_eq!(
        t.governor
            .proposal_fast_track(&veto2_id)
            .unwrap()
            .fast_votes,
        6 * VOTE
    );
    t.open(&spend_id);
    t.vote(&spend_id, 1, &[0, 1]);
    assert_eq!(t.try_vote(&veto2_id, 1, &bob), Ok(8 * VOTE));
    assert_eq!(t.state(&veto2_id), ProposalState::Succeeded);
    t.close(&spend_id);
    t.queue(&spend);
    t.queue(&veto2);
    t.ready(&veto2_id);
    assert_eq!(t.execute(&veto2), Ok(veto2_id));
    assert_eq!(t.state(&spend_id), ProposalState::Canceled);
    assert_eq!(t.target.get_value(), 2);
}

/// VS-02 (the documented rule, governance-adapter.md §1 rule 6): membership is
/// read when the vote is read. A member whose token is recalled mid-vote
/// cannot vote on proposals already open; a vote cast before the recall stays
/// counted; the proposal's quorum, fixed at `propose`, does not move.
#[test]
fn an_nqg_member_removed_mid_vote_cannot_vote() {
    let n = nqg_tribe(3, &[5, 3, 2], None);
    let t = &n.t;
    let (alice, bob, carol) = (t.m(0).clone(), t.m(1).clone(), t.m(2).clone());
    let a = t.set_value(1, &alice);
    let id = t.propose(&a, &alice);
    let quorum = t.governor.proposal(&id).quorum;
    t.open(&id);
    assert_eq!(t.try_vote(&id, 0, &carol), Ok(2 * VOTE));
    // Recall Bob's and Carol's tokens (DAO recovery, under the lock).
    t.token.dao_transfer(&t.ids[1], &t.treasury.address);
    t.token.dao_transfer(&t.ids[2], &t.treasury.address);
    t.next_ledger(0);
    assert_eq!(
        t.try_vote(&id, 0, &bob).err().unwrap(),
        gov_err(CustomGovernorError::ZeroVotingWeight)
    );
    assert_eq!(
        n.adapter
            .get_votes_at_checkpoint(&bob, &t.governor.proposal_snapshot(&id)),
        0
    );
    assert_eq!(t.counts(&id).against_votes, 2 * VOTE);
    assert_eq!(t.try_vote(&id, 1, &alice), Ok(5 * VOTE));
    assert_eq!(t.governor.proposal(&id).quorum, quorum);
    t.close(&id);
    assert_eq!(t.state(&id), ProposalState::Succeeded);
}

/// VS-03 (open, documented in SECURITY_MODEL.md): membership is checked per
/// `stage` batch and per `prune` call, so one token moved between checks lets
/// two accounts keep staged power through a prune sweep split over two
/// transactions. The epoch total then counts both, which makes the quorum
/// harder to reach, not easier; each account still votes only while it holds
/// the token, and the votes cast never exceed the total.
#[test]
fn a_double_stage_survives_a_prune_sweep_split_over_transactions() {
    let n = nqg_tribe(3, &[4, 4, 2], None);
    let t = &n.t;
    let (x, y) = (t.m(0).clone(), t.m(1).clone());
    // Round 2 scores X and Y; Y's own token is recalled first, so only X's
    // token stands behind both.
    t.token.dao_transfer(&t.ids[1], &t.treasury.address);
    n.nqg.set_current_round(&2);
    n.nqg
        .set_voting_powers(&scores(&t.e, &[(&x, 5), (&y, 5), (t.m(2), 2)]));
    let epoch = n.adapter.open_epoch(&false);
    // Map order decides who is staged first; move the token to match.
    let first_is_x = n.nqg.get_voting_powers().keys().get(0).unwrap() == x;
    let (first, second) = if first_is_x { (&x, &y) } else { (&y, &x) };
    if !first_is_x {
        t.token.dao_transfer(&t.ids[0], &y);
    }
    n.adapter.stage(&epoch, &1);
    t.token.dao_transfer(&t.ids[0], second);
    while n.adapter.stage(&epoch, &1) > 0 {}
    assert_eq!(n.adapter.epoch(&epoch).unwrap().total, 12 * VOTE);
    // The sweep, split in two: each call sees a holder.
    assert_eq!(n.adapter.prune(&epoch, &vec![&t.e, second.clone()]), 0);
    t.token.dao_transfer(&t.ids[0], first);
    assert_eq!(n.adapter.prune(&epoch, &vec![&t.e, first.clone()]), 0);
    activate(&n, epoch);
    assert_eq!(n.adapter.get_total_supply(), 12 * VOTE);

    // Only the current holder has votes; the total still counts both.
    let a = t.set_value(1, first);
    let id = t.propose(&a, first);
    assert_eq!(t.governor.proposal(&id).quorum, ceil_tenth(12 * VOTE));
    t.open(&id);
    assert_eq!(t.try_vote(&id, 1, first), Ok(5 * VOTE));
    assert_eq!(
        t.try_vote(&id, 1, second).err().unwrap(),
        gov_err(CustomGovernorError::ZeroVotingWeight)
    );
}

fn ceil_tenth(v: u128) -> u128 {
    v.div_ceil(10)
}

/// VS-04 on NQG: an epoch whose staged total would pass `MAX_EPOCH_TOTAL` is
/// refused (`Overflow`); one exactly at it stages, activates, and its tribe
/// proposes with the exact quorum.
#[test]
fn nqg_refuses_an_epoch_total_above_the_bound() {
    let n = nqg_tribe(2, &[1, 1], None);
    let t = &n.t;
    let scale = I256::from_i128(&t.e, 1_000_000_000);
    let big = |units: u128| I256::from_i128(&t.e, units as i128).mul(&scale);
    let half = MAX_EPOCH_TOTAL / 2;
    let set = |a: u128, b: u128| {
        let mut map = Map::new(&t.e);
        map.set(t.m(0).clone(), big(a));
        map.set(t.m(1).clone(), big(b));
        n.nqg.set_voting_powers(&map);
    };
    n.nqg.set_current_round(&2);
    set(half + 1, MAX_EPOCH_TOTAL - half);
    let over = n.adapter.open_epoch(&false);
    assert_eq!(
        n.adapter.try_stage(&over, &40).err().unwrap(),
        Ok(NqgVotesError::Overflow)
    );
    n.adapter.abandon_epoch(&over);
    n.nqg.set_current_round(&3);
    set(half, MAX_EPOCH_TOTAL - half);
    let at = n.adapter.open_epoch(&false);
    assert_eq!(n.adapter.stage(&at, &40), 0);
    activate(&n, at);
    assert_eq!(n.adapter.get_total_supply(), MAX_EPOCH_TOTAL);
    let a = t.set_value(1, t.m(0));
    let id = t.propose(&a, t.m(0));
    assert_eq!(
        t.governor.proposal(&id).quorum,
        MAX_EPOCH_TOTAL.div_ceil(10)
    );
}

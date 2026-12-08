//! Veto with the fast track off, on real cross-contract Governor and
//! Treasury contracts: the members' veto (a simple-majority proposal that
//! calls `Governor.veto`), a vetoer named by proposal with its two-step
//! handover, sunset, and renunciation, and the refusal to veto a proposal
//! that has already run.

use super::*;
use governor::CustomGovernorError;
use soroban_sdk::{testutils::Events as _, TryFromVal};
use stellar_governance::governor::GovernorError;

/// One proposal's actions and description.
struct Actions {
    targets: Vec<Address>,
    functions: Vec<Symbol>,
    args: Vec<Vec<Val>>,
    description: String,
}

impl Actions {
    fn new(e: &Env, target: &Address, function: &str, args: Vec<Val>, description: &str) -> Self {
        Actions {
            targets: vec![e, target.clone()],
            functions: vec![e, Symbol::new(e, function)],
            args: vec![e, args],
            description: String::from_str(e, description),
        }
    }

    fn hash(&self, e: &Env) -> BytesN<32> {
        description_hash(e, &self.description)
    }
}

/// `target.set_value(value)`.
fn set_value(e: &Env, target: &TargetContractClient, value: u32, description: &str) -> Actions {
    Actions::new(
        e,
        &target.address,
        "set_value",
        vec![e, value.into_val(e)],
        description,
    )
}

/// `governor.veto(proposal_id, treasury)`: the members' veto.
fn veto_by_tribe(
    e: &Env,
    governor: &DaoGovernorContractClient,
    treasury: &DaoTreasuryContractClient,
    proposal_id: &BytesN<32>,
    description: &str,
) -> Actions {
    Actions::new(
        e,
        &governor.address,
        "veto",
        vec![
            e,
            proposal_id.into_val(e),
            treasury.address.clone().into_val(e),
        ],
        description,
    )
}

/// `governor.set_vetoer(Some(vetoer), Some(until))`.
fn name_vetoer(
    e: &Env,
    governor: &DaoGovernorContractClient,
    vetoer: &Address,
    until: u64,
    description: &str,
) -> Actions {
    Actions::new(
        e,
        &governor.address,
        "set_vetoer",
        vec![e, Some(vetoer.clone()).into_val(e), Some(until).into_val(e)],
        description,
    )
}

/// Moves to the next ledger, `seconds` later.
fn advance(e: &Env, seconds: u64) {
    e.ledger().set_sequence_number(e.ledger().sequence() + 1);
    e.ledger().set_timestamp(e.ledger().timestamp() + seconds);
}

/// A voter holding one of the DAO's tokens from the next ledger on.
fn voter(e: &Env, token: &DaoTokenContractClient, minter: &Address) -> Address {
    let voter = Address::generate(e);
    token.mint(minter, &voter);
    advance(e, 1);
    voter
}

fn propose(governor: &DaoGovernorContractClient, voter: &Address, a: &Actions) -> BytesN<32> {
    governor.propose(&a.targets, &a.functions, &a.args, &a.description, voter)
}

/// Votes for each proposal once voting opens, then queues each once it
/// passes; returns with every ETA reached. The fixture's delays are 300s.
fn vote_and_queue(
    e: &Env,
    governor: &DaoGovernorContractClient,
    voter: &Address,
    proposals: &[(&BytesN<32>, &Actions)],
) {
    advance(e, 301);
    for (id, _) in proposals {
        governor.cast_vote(id, &1, &String::from_str(e, "yes"), voter);
    }
    advance(e, 300);
    for (id, a) in proposals {
        assert_eq!(governor.proposal_state(id), ProposalState::Succeeded);
        governor.queue(&a.targets, &a.functions, &a.args, &a.hash(e), &0, voter);
    }
    advance(e, 300);
}

/// Runs a queued proposal with no mocked auth, so only the Treasury's own
/// authority (as the direct invoker) reaches its targets.
fn execute(
    e: &Env,
    treasury: &DaoTreasuryContractClient,
    a: &Actions,
) -> Result<BytesN<32>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>> {
    e.set_auths(&[]);
    let r = treasury
        .try_execute(&a.targets, &a.functions, &a.args, &a.hash(e))
        .map(|ok| ok.unwrap());
    e.mock_all_auths();
    r
}

/// Proposes, passes, and runs `a` in one go.
fn pass(
    e: &Env,
    governor: &DaoGovernorContractClient,
    treasury: &DaoTreasuryContractClient,
    voter: &Address,
    a: &Actions,
) -> BytesN<32> {
    let id = propose(governor, voter, a);
    vote_and_queue(e, governor, voter, &[(&id, a)]);
    execute(e, treasury, a).unwrap();
    assert_eq!(governor.proposal_state(&id), ProposalState::Executed);
    id
}

/// Whether the last invocation's events include the Governor's
/// `ProposalVetoed { proposal_id, vetoed_by, by_tribe }`. Matched by topics
/// and data, since the Governor's `events` module is private.
fn vetoed(e: &Env, governor: &Address, id: &BytesN<32>, by: &Address, by_tribe: bool) -> bool {
    use soroban_sdk::xdr::{ContractEventBody, ScVal};
    let topics = [
        ScVal::try_from_val(e, &Symbol::new(e, "proposal_vetoed").to_val()).unwrap(),
        ScVal::from(id),
    ];
    let data: soroban_sdk::Map<Symbol, Val> = soroban_sdk::map![
        e,
        (Symbol::new(e, "by_tribe"), by_tribe.into_val(e)),
        (Symbol::new(e, "vetoed_by"), by.into_val(e)),
    ];
    let data = ScVal::try_from_val(e, &data.to_val()).unwrap();
    e.events()
        .all()
        .filter_by_contract(governor)
        .events()
        .iter()
        .any(|ev| {
            let ContractEventBody::V0(body) = &ev.body;
            body.topics.as_slice() == topics && body.data == data
        })
}

fn governor_error(
    code: CustomGovernorError,
) -> Result<soroban_sdk::Error, soroban_sdk::InvokeError> {
    Ok(code.into())
}

/// Members cancel a passed, queued proposal with a simple-majority proposal
/// whose one action is `Governor.veto(id, treasury)`. No vetoer is set.
#[test]
fn members_veto_a_queued_proposal_by_simple_majority() {
    let (e, token, treasury, governor, target, minter) = setup();
    let alice = voter(&e, &token, &minter);
    assert_eq!(governor.vetoer(), None);

    let spend = set_value(&e, &target, 42, "Set the value");
    let spend_id = propose(&governor, &alice, &spend);
    let veto = veto_by_tribe(&e, &governor, &treasury, &spend_id, "Veto the set");
    let veto_id = propose(&governor, &alice, &veto);
    vote_and_queue(
        &e,
        &governor,
        &alice,
        &[(&spend_id, &spend), (&veto_id, &veto)],
    );
    assert_eq!(governor.proposal_state(&spend_id), ProposalState::Queued);

    assert_eq!(execute(&e, &treasury, &veto), Ok(veto_id.clone()));
    assert!(vetoed(
        &e,
        &governor.address,
        &spend_id,
        &treasury.address,
        true
    ));
    // The matcher tells the fields apart.
    assert!(!vetoed(
        &e,
        &governor.address,
        &spend_id,
        &treasury.address,
        false
    ));
    assert_eq!(governor.proposal_state(&veto_id), ProposalState::Executed);
    assert_eq!(governor.proposal_state(&spend_id), ProposalState::Canceled);
    assert_eq!(governor.proposal(&spend_id).state, ProposalState::Canceled);

    // The vetoed proposal cannot run, and stays Canceled.
    assert_eq!(
        execute(&e, &treasury, &spend),
        Err(Ok(GovernorError::ProposalNotQueued.into()))
    );
    assert_eq!(target.get_value(), 0);
    assert_eq!(governor.proposal_state(&spend_id), ProposalState::Canceled);
}

/// A vetoer named by proposal takes the role only once it accepts, vetoes a
/// live proposal, and loses the power at its sunset. A successor named the
/// same way replaces it; the old vetoer is then refused, and the successor
/// renounces.
#[test]
fn a_vetoer_named_by_proposal_accepts_vetoes_expires_and_renounces() {
    let (e, token, treasury, governor, target, minter) = setup();
    let alice = voter(&e, &token, &minter);
    let first = Address::generate(&e);
    let second = Address::generate(&e);

    // Named by proposal: pending until it accepts.
    let first_until = e.ledger().timestamp() + 50_000;
    pass(
        &e,
        &governor,
        &treasury,
        &alice,
        &name_vetoer(&e, &governor, &first, first_until, "Name the first vetoer"),
    );
    assert_eq!(governor.vetoer(), None);
    assert_eq!(
        governor.pending_vetoer().map(|p| (p.vetoer, p.until)),
        Some((first.clone(), Some(first_until)))
    );
    governor.accept_vetoer();
    assert_eq!(e.auths()[0].0, first);
    assert_eq!(governor.vetoer(), Some(first.clone()));
    assert_eq!(governor.vetoer_until(), Some(first_until));
    assert_eq!(governor.pending_vetoer(), None);

    // The vetoer cancels a live (Pending) proposal with its own auth.
    let a = set_value(&e, &target, 1, "First vetoed set");
    let a_id = propose(&governor, &alice, &a);
    assert_eq!(governor.proposal_state(&a_id), ProposalState::Pending);
    governor.veto(&a_id, &first);
    assert_eq!(e.auths()[0].0, first);
    assert!(vetoed(&e, &governor.address, &a_id, &first, false));
    assert_eq!(governor.proposal_state(&a_id), ProposalState::Canceled);

    // At its sunset the vetoer can no longer veto, though it keeps the role.
    let b = set_value(&e, &target, 2, "Second set");
    let b_id = propose(&governor, &alice, &b);
    e.ledger().set_timestamp(first_until);
    assert_eq!(
        governor.try_veto(&b_id, &first).err().unwrap(),
        governor_error(CustomGovernorError::VetoerExpired)
    );
    assert_eq!(governor.vetoer(), Some(first.clone()));

    // A successor, named by proposal, takes over once it accepts.
    let second_until = e.ledger().timestamp() + 50_000;
    pass(
        &e,
        &governor,
        &treasury,
        &alice,
        &name_vetoer(
            &e,
            &governor,
            &second,
            second_until,
            "Name the second vetoer",
        ),
    );
    assert_eq!(governor.vetoer(), Some(first.clone()));
    governor.accept_vetoer();
    assert_eq!(e.auths()[0].0, second);
    assert_eq!(governor.vetoer(), Some(second.clone()));
    assert_eq!(governor.vetoer_until(), Some(second_until));

    // The old vetoer is refused; the new one vetoes.
    let c = set_value(&e, &target, 3, "Third set");
    let c_id = propose(&governor, &alice, &c);
    assert_eq!(
        governor.try_veto(&c_id, &first).err().unwrap(),
        governor_error(CustomGovernorError::NotVetoer)
    );
    governor.veto(&c_id, &second);
    assert_eq!(governor.proposal_state(&c_id), ProposalState::Canceled);

    // Renouncing ends the role at once.
    governor.renounce_vetoer();
    assert_eq!(e.auths()[0].0, second);
    assert_eq!(governor.vetoer(), None);
    assert_eq!(governor.vetoer_until(), None);
    let d = set_value(&e, &target, 4, "Fourth set");
    let d_id = propose(&governor, &alice, &d);
    assert_eq!(
        governor.try_veto(&d_id, &second).err().unwrap(),
        governor_error(CustomGovernorError::NoVetoer)
    );
    assert_eq!(governor.proposal_state(&d_id), ProposalState::Pending);
    assert_eq!(target.get_value(), 0);
}

/// A proposal that has run cannot be vetoed (`ProposalNotVetoable`), by the
/// members or by a vetoer. A members' veto queued beside its target fails
/// if the target runs first: the whole execution reverts and the veto stays
/// Queued.
#[test]
fn an_executed_proposal_cannot_be_vetoed() {
    let (e, token, treasury, governor, target, minter) = setup();
    let alice = voter(&e, &token, &minter);
    let vetoer = Address::generate(&e);
    let until = e.ledger().timestamp() + 50_000;
    pass(
        &e,
        &governor,
        &treasury,
        &alice,
        &name_vetoer(&e, &governor, &vetoer, until, "Name a vetoer"),
    );
    governor.accept_vetoer();

    let spend = set_value(&e, &target, 42, "Set the value");
    let spend_id = propose(&governor, &alice, &spend);
    let veto = veto_by_tribe(&e, &governor, &treasury, &spend_id, "Veto the set");
    let veto_id = propose(&governor, &alice, &veto);
    vote_and_queue(
        &e,
        &governor,
        &alice,
        &[(&spend_id, &spend), (&veto_id, &veto)],
    );

    assert_eq!(execute(&e, &treasury, &spend), Ok(spend_id.clone()));
    assert_eq!(target.get_value(), 42);

    assert_eq!(
        execute(&e, &treasury, &veto),
        Err(governor_error(CustomGovernorError::ProposalNotVetoable))
    );
    assert_eq!(governor.proposal_state(&veto_id), ProposalState::Queued);
    assert_eq!(
        governor.try_veto(&spend_id, &vetoer).err().unwrap(),
        governor_error(CustomGovernorError::ProposalNotVetoable)
    );
    assert_eq!(governor.proposal_state(&spend_id), ProposalState::Executed);
}

// ---------------------------------------------------------------------------
// The extended pass (docs/qa/contract-test-pass-2026-12.md): the vetoer's
// sunset, the two-step handover, renouncing, the members' veto with the fast
// track off and on, the `FastTrackOffLedger` gate (GOV-01), and turning the
// fast track on clearing a pending nomination (GOV-03).
// ---------------------------------------------------------------------------

use super::scenario::{fast, gov_err, oz_err, Actions as Proposal, Tribe};
use governor::MAX_VETOER_TERM;
use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};

/// A nomination needs a sunset after now and at most `MAX_VETOER_TERM` ahead,
/// checked when the nomination runs, and again when the vetoer accepts. The
/// vetoer can veto until the second before its sunset and not at it.
#[test]
fn the_vetoer_sunset_bounds_the_nomination_the_acceptance_and_the_veto() {
    let t = Tribe::new(3);
    let v = Address::generate(&t.e);
    let p = t.m(0).clone();

    // By vote: no sunset, or one that has passed by the time the proposal runs,
    // makes the whole execution fail and the proposal stays Queued.
    for until in [None, Some(t.e.ledger().timestamp() + 1)] {
        let a = t.and_set_vetoer(t.blank("Name a vetoer", &p), Some(v.clone()), until);
        let id = t.propose(&a, &p);
        t.pass_to_queue(&a, &id, &[0, 1, 2]);
        assert!(until.is_none_or(|u| t.e.ledger().timestamp() > u));
        assert_eq!(
            t.execute(&a),
            Err(gov_err(CustomGovernorError::InvalidVetoerSunset))
        );
        assert_eq!(t.state(&id), ProposalState::Queued);
        assert_eq!(governor_pending(&t), None);
    }

    // Directly by the admin (the Treasury): the bounds are exact.
    let now = t.e.ledger().timestamp();
    for bad in [now, now - 1, now + MAX_VETOER_TERM + 1] {
        assert_eq!(
            t.governor
                .try_set_vetoer(&Some(v.clone()), &Some(bad))
                .err()
                .unwrap(),
            gov_err(CustomGovernorError::InvalidVetoerSunset)
        );
    }
    t.governor
        .set_vetoer(&Some(v.clone()), &Some(now + MAX_VETOER_TERM));
    t.governor.set_vetoer(&Some(v.clone()), &Some(now + 1));
    assert_eq!(governor_pending(&t), Some((v.clone(), Some(now + 1))));

    // Accepting after the sunset fails, and the nomination stays.
    t.at(now + 1);
    assert_eq!(
        t.governor.try_accept_vetoer().err().unwrap(),
        gov_err(CustomGovernorError::InvalidVetoerSunset)
    );
    assert_eq!(t.governor.vetoer(), None);
    assert_eq!(governor_pending(&t), Some((v.clone(), Some(now + 1))));

    // A fresh nomination, accepted; the veto works up to the second before
    // the sunset.
    // Close enough that both proposals are still Pending at the sunset.
    let until = t.e.ledger().timestamp() + 200;
    t.governor.set_vetoer(&Some(v.clone()), &Some(until));
    t.governor.accept_vetoer();
    let a = t.set_value(1, &p);
    let a_id = t.propose(&a, &p);
    let b = t.set_value(2, &p);
    let b_id = t.propose(&b, &p);
    t.at(until - 1);
    t.governor.veto(&a_id, &v);
    assert_eq!(t.state(&a_id), ProposalState::Canceled);
    t.at(until);
    assert_eq!(
        t.governor.try_veto(&b_id, &v).err().unwrap(),
        gov_err(CustomGovernorError::VetoerExpired)
    );
    assert_eq!(t.state(&b_id), ProposalState::Pending);
    // The members' veto has no sunset: it still cancels `b` once queued.
    t.pass_to_queue(&b, &b_id, &[0, 1, 2]);
    let c = t.veto_of(&b_id, &p);
    let c_id = t.propose(&c, &p);
    t.pass_to_queue(&c, &c_id, &[0, 1, 2]);
    assert_eq!(t.execute(&c), Ok(c_id));
    assert_eq!(t.state(&b_id), ProposalState::Canceled);
}

fn governor_pending(t: &Tribe) -> Option<(Address, Option<u64>)> {
    t.governor.pending_vetoer().map(|p| (p.vetoer, p.until))
}

/// The handover is two steps: a nomination changes nothing until the nominee
/// accepts with its own auth; a later nomination replaces the pending one; the
/// current vetoer keeps the role (and can veto) until the successor accepts;
/// and `set_vetoer(None)` removes the vetoer and the nomination at once.
#[test]
fn the_vetoer_handover_takes_two_steps_and_removal_clears_both() {
    let t = Tribe::new(3);
    let p = t.m(0).clone();
    let (x, a, b) = (
        Address::generate(&t.e),
        Address::generate(&t.e),
        Address::generate(&t.e),
    );
    let until = t.e.ledger().timestamp() + 100_000;
    t.pass(&t.and_set_vetoer(t.blank("Name X", &p), Some(x.clone()), Some(until)));
    t.governor.accept_vetoer();
    assert_eq!(t.governor.vetoer(), Some(x.clone()));

    // Nominate A, then B in its place: A can no longer accept.
    t.pass(&t.and_set_vetoer(t.blank("Name A", &p), Some(a.clone()), Some(until)));
    t.pass(&t.and_set_vetoer(t.blank("Name B", &p), Some(b.clone()), Some(until + 1)));
    assert_eq!(governor_pending(&t), Some((b.clone(), Some(until + 1))));
    let accept_as = |who: &Address| {
        t.e.mock_auths(&[MockAuth {
            address: who,
            invoke: &MockAuthInvoke {
                contract: &t.governor.address,
                fn_name: "accept_vetoer",
                args: Vec::<Val>::new(&t.e),
                sub_invokes: &[],
            },
        }]);
        let r = t.governor.try_accept_vetoer();
        t.e.mock_all_auths();
        r
    };
    assert!(accept_as(&a).is_err());
    assert_eq!(t.governor.vetoer(), Some(x.clone()));

    // X still vetoes while B has not accepted.
    let s = t.set_value(5, &p);
    let s_id = t.propose(&s, &p);
    t.governor.veto(&s_id, &x);
    assert_eq!(t.state(&s_id), ProposalState::Canceled);

    let r = accept_as(&b);
    assert!(r.is_ok(), "{r:?}");
    assert_eq!(t.governor.vetoer(), Some(b.clone()));
    assert_eq!(t.governor.vetoer_until(), Some(until + 1));
    assert_eq!(governor_pending(&t), None);
    assert_eq!(
        t.governor
            .try_veto(&t.propose(&t.set_value(6, &p), &p), &x)
            .err()
            .unwrap(),
        gov_err(CustomGovernorError::NotVetoer)
    );

    // A proposal to remove B can itself be vetoed by B (the sunset, not
    // removal, bounds the role; SECURITY_MODEL.md).
    let remove = t.and_set_vetoer(t.blank("Remove B", &p), None, None);
    let remove_id = t.propose(&remove, &p);
    t.governor.veto(&remove_id, &b);
    assert_eq!(t.state(&remove_id), ProposalState::Canceled);

    // Removal clears the vetoer and a pending nomination together.
    t.pass(&t.and_set_vetoer(t.blank("Name A again", &p), Some(a.clone()), Some(until)));
    assert!(governor_pending(&t).is_some());
    let remove = t.and_set_vetoer(t.blank("Remove all", &p), None, None);
    let remove_id = t.propose(&remove, &p);
    t.pass_to_queue(&remove, &remove_id, &[0, 1, 2]);
    assert_eq!(t.execute(&remove), Ok(remove_id));
    assert_eq!(t.governor.vetoer(), None);
    assert_eq!(t.governor.vetoer_until(), None);
    assert_eq!(governor_pending(&t), None);
    assert_eq!(
        t.governor.try_accept_vetoer().err().unwrap(),
        gov_err(CustomGovernorError::NoPendingVetoer)
    );
    // Removing again with nothing set is a no-op that still runs.
    t.pass(&t.and_set_vetoer(t.blank("Remove nothing", &p), None, None));
}

/// Renouncing needs the vetoer's auth, ends the role at once, keeps a pending
/// nomination (which may still accept), and works while a migration is due,
/// as `veto` does; `accept_vetoer` does not.
#[test]
fn renouncing_needs_the_vetoer_keeps_the_nomination_and_works_mid_migration() {
    let t = Tribe::new(3);
    let p = t.m(0).clone();
    assert_eq!(
        t.governor.try_renounce_vetoer().err().unwrap(),
        gov_err(CustomGovernorError::NoVetoer)
    );
    let (x, y) = (Address::generate(&t.e), Address::generate(&t.e));
    let until = t.e.ledger().timestamp() + 100_000;
    t.governor.set_vetoer(&Some(x.clone()), &Some(until));
    t.governor.accept_vetoer();
    t.governor.set_vetoer(&Some(y.clone()), &Some(until));

    // Another address cannot renounce for X.
    t.e.mock_auths(&[MockAuth {
        address: &y,
        invoke: &MockAuthInvoke {
            contract: &t.governor.address,
            fn_name: "renounce_vetoer",
            args: Vec::<Val>::new(&t.e),
            sub_invokes: &[],
        },
    }]);
    assert!(t.governor.try_renounce_vetoer().is_err());
    t.e.mock_all_auths();
    assert_eq!(t.governor.vetoer(), Some(x.clone()));

    // While a migration is due: X can still veto and renounce; Y cannot accept.
    let s = t.set_value(1, &p);
    let s_id = t.propose(&s, &p);
    t.set_layout(governor::STORAGE_VERSION - 1);
    t.governor.veto(&s_id, &x);
    assert_eq!(t.governor.proposal(&s_id).state, ProposalState::Canceled);
    t.governor.renounce_vetoer();
    assert_eq!(e_auth0(&t), x);
    assert_eq!(t.governor.vetoer(), None);
    assert_eq!(t.governor.vetoer_until(), None);
    assert_eq!(
        t.governor.try_accept_vetoer().err().unwrap(),
        gov_err(CustomGovernorError::StorageVersionMismatch)
    );
    t.set_layout(governor::STORAGE_VERSION);

    // The nomination survived the renunciation.
    assert_eq!(governor_pending(&t), Some((y.clone(), Some(until))));
    t.governor.accept_vetoer();
    assert_eq!(t.governor.vetoer(), Some(y));
}

fn e_auth0(t: &Tribe) -> Address {
    t.e.auths()[0].0.clone()
}

/// With the fast track on, the members' veto needs the cancelling proposal to
/// have reached its threshold: a normal proposal has no record
/// (`VetoNotFastTrack`), a normal proposal with early decision that passed by
/// majority without reaching it is refused (`VetoBelowThreshold`), an urgent
/// one below the threshold is Defeated, and one at it cancels the target.
#[test]
fn a_veto_by_vote_with_the_fast_track_on_needs_the_threshold() {
    for early in [false, true] {
        let t = Tribe::with_fast(10, fast(6_000, early));
        let p = t.m(0).clone();
        let target = t.set_value(42, &p);
        let target_id = t.propose(&target, &p);
        // Five For: a majority of the votes cast, short of 60% of ten.
        t.open(&target_id);
        t.vote(&target_id, 1, &[0, 1, 2, 3, 4]);
        t.close(&target_id);
        t.queue(&target);
        assert_eq!(t.state(&target_id), ProposalState::Queued);

        // Normal veto passed by majority (five For, one Against).
        let normal = t.veto_of(&target_id, &p);
        let normal_id = t.propose(&normal, &p);
        assert_eq!(t.governor.proposal_fast_track(&normal_id).is_some(), early);
        t.open(&normal_id);
        t.vote(&normal_id, 1, &[0, 1, 2, 3, 4]);
        t.vote(&normal_id, 0, &[5]);
        assert_eq!(t.state(&normal_id), ProposalState::Active);
        t.close(&normal_id);
        t.queue(&normal);
        t.ready(&normal_id);
        let refusal = if early {
            CustomGovernorError::VetoBelowThreshold
        } else {
            CustomGovernorError::VetoNotFastTrack
        };
        assert_eq!(t.execute(&normal), Err(gov_err(refusal)));
        assert_eq!(t.state(&normal_id), ProposalState::Queued);

        // Urgent veto with five For: Defeated, never queued.
        let below = t.veto_of(&target_id, &p);
        let below_id = t.propose_urgent(&below, &p);
        t.open(&below_id);
        t.vote(&below_id, 1, &[0, 1, 2, 3, 4]);
        t.close(&below_id);
        assert_eq!(t.state(&below_id), ProposalState::Defeated);
        assert_eq!(
            t.try_queue(&below).err().unwrap(),
            oz_err(GovernorError::ProposalNotSuccessful)
        );

        // Urgent veto at six For: passes early, queues fast, cancels.
        let at = t.veto_of(&target_id, &p);
        let at_id = t.propose_urgent(&at, &p);
        t.open(&at_id);
        t.vote(&at_id, 1, &[0, 1, 2, 3, 4, 5]);
        assert_eq!(t.state(&at_id), ProposalState::Succeeded);
        t.queue(&at);
        t.ready(&at_id);
        assert_eq!(t.execute(&at), Ok(at_id));
        assert!(vetoed(
            &t.e,
            &t.governor.address,
            &target_id,
            &t.treasury.address,
            true
        ));
        assert_eq!(t.state(&target_id), ProposalState::Canceled);
        t.ready(&target_id);
        assert_eq!(
            t.execute(&target),
            Err(oz_err(GovernorError::ProposalNotQueued))
        );
        assert_eq!(t.target.get_value(), 0);
    }
}

/// Queues `a` normal proposal made by member 0 that every member passes,
/// returning its id; the tribe's fixture delays are 300 s.
fn queued_target(t: &Tribe, value: u32) -> (Proposal, BytesN<32>) {
    let p = t.m(0).clone();
    let a = t.set_value(value, &p);
    let id = t.propose(&a, &p);
    let all: std::vec::Vec<usize> = (0..t.members.len()).collect();
    t.pass_to_queue(&a, &id, &all);
    (a, id)
}

/// GOV-01: the gate is decided by whether the fast track was on when the
/// cancelling proposal was made, not by the live setting. One normal proposal
/// cannot turn the fast track off (or off and on again) and cancel; a
/// parallel proposal that turns it off does not open the gate for proposals
/// made before; a proposal made in the same ledger as the turn-off is still
/// gated (its snapshot is the ledger before), and one made in the next ledger
/// may cancel by simple majority. The same gate holds for naming a vetoer.
#[test]
fn the_fast_track_off_ledger_gates_vetoes_made_while_it_was_on() {
    let config = fast(6_000, false);
    let t = Tribe::with_fast(5, config.clone());
    let p = t.m(0).clone();
    let all = [0, 1, 2, 3, 4];
    let v = Address::generate(&t.e);
    let until = t.e.ledger().timestamp() + 100_000;

    // Off, veto, on: one normal proposal.
    let (target, target_id) = queued_target(&t, 1);
    let ooo = t.and_set_fast(
        t.and_veto(
            t.and_set_fast(t.blank("Off, veto, on", &p), None),
            &target_id,
        ),
        Some(config.clone()),
    );
    let ooo_id = t.propose(&ooo, &p);
    // Off then veto.
    let ov = t.and_veto(t.and_set_fast(t.blank("Off, veto", &p), None), &target_id);
    let ov_id = t.propose(&ov, &p);
    // Off then name a vetoer.
    let on_ = t.and_set_vetoer(
        t.and_set_fast(t.blank("Off, name", &p), None),
        Some(v.clone()),
        Some(until),
    );
    let on_id = t.propose(&on_, &p);
    // Parallel: off alone; then a veto and a nomination made while on.
    let off = t.and_set_fast(t.blank("Off", &p), None);
    let off_id = t.propose(&off, &p);
    let par = t.veto_of(&target_id, &p);
    let par_id = t.propose(&par, &p);
    let par_name = t.and_set_vetoer(t.blank("Name", &p), Some(v.clone()), Some(until));
    let par_name_id = t.propose(&par_name, &p);
    for (_, id) in [
        (&ooo, &ooo_id),
        (&ov, &ov_id),
        (&on_, &on_id),
        (&off, &off_id),
        (&par, &par_id),
        (&par_name, &par_name_id),
    ] {
        t.open(id);
        t.vote(id, 1, &all);
    }
    for (a, id) in [
        (&ooo, &ooo_id),
        (&ov, &ov_id),
        (&on_, &on_id),
        (&off, &off_id),
        (&par, &par_id),
        (&par_name, &par_name_id),
    ] {
        t.close(id);
        t.queue(a);
    }
    t.ready(&par_name_id);

    for a in [&ooo, &ov] {
        assert_eq!(
            t.execute(a),
            Err(gov_err(CustomGovernorError::VetoNotFastTrack))
        );
    }
    assert_eq!(
        t.execute(&on_),
        Err(gov_err(CustomGovernorError::VetoNotFastTrack))
    );
    // Each reverted whole: the fast track is still on, nothing is cancelled.
    assert_eq!(t.governor.fast_track(), Some(config.clone()));
    assert_eq!(t.state(&target_id), ProposalState::Queued);

    // The parallel turn-off runs; the proposals made while on stay gated.
    assert_eq!(t.execute(&off), Ok(off_id));
    assert_eq!(t.governor.fast_track(), None);
    let off_ledger = t.e.ledger().sequence();
    assert_eq!(
        t.execute(&par),
        Err(gov_err(CustomGovernorError::VetoNotFastTrack))
    );
    assert_eq!(
        t.execute(&par_name),
        Err(gov_err(CustomGovernorError::VetoNotFastTrack))
    );
    assert_eq!(governor_pending(&t), None);

    // Made in the turn-off's own ledger: snapshot = off_ledger - 1, gated.
    let same = t.veto_of(&target_id, &p);
    let same_id = t.propose(&same, &p);
    assert_eq!(t.governor.proposal_snapshot(&same_id), off_ledger - 1);
    // Made in the next ledger: snapshot = off_ledger, not gated.
    t.next_ledger(1);
    let next = t.veto_of(&target_id, &p);
    let next_id = t.propose(&next, &p);
    assert_eq!(t.governor.proposal_snapshot(&next_id), off_ledger);
    let name_next = t.and_set_vetoer(t.blank("Name later", &p), Some(v.clone()), Some(until));
    let name_next_id = t.propose(&name_next, &p);
    for id in [&same_id, &next_id, &name_next_id] {
        t.open(id);
        // A bare majority: three of five.
        t.vote(id, 1, &[0, 1, 2]);
    }
    for (a, id) in [
        (&same, &same_id),
        (&next, &next_id),
        (&name_next, &name_next_id),
    ] {
        t.close(id);
        t.queue(a);
    }
    t.ready(&name_next_id);
    assert_eq!(
        t.execute(&same),
        Err(gov_err(CustomGovernorError::VetoNotFastTrack))
    );
    assert_eq!(t.execute(&name_next), Ok(name_next_id));
    assert_eq!(governor_pending(&t).map(|p| p.0), Some(v));
    // The target's queue window has not lapsed: cancel it now.
    assert_eq!(t.state(&target_id), ProposalState::Queued);
    assert_eq!(t.execute(&next), Ok(next_id));
    assert_eq!(t.state(&target_id), ProposalState::Canceled);
    assert_eq!(
        t.execute(&target),
        Err(oz_err(GovernorError::ProposalNotQueued))
    );
}

/// An urgent proposal that reached its threshold may turn the fast track off
/// and cancel in one go: the threshold is the agreement the gate asks for.
/// On a tribe with the fast track off, a normal proposal that turns it on and
/// then cancels is refused (the gate applies from the moment it is on), while
/// one that cancels first and then turns it on runs, since the veto ran under
/// the simple-majority rule then in force.
#[test]
fn one_proposal_cannot_change_the_fast_track_and_veto_below_the_threshold() {
    let config = fast(6_000, false);

    // Urgent at the threshold: off then veto runs.
    let t = Tribe::with_fast(5, config.clone());
    let p = t.m(0).clone();
    let (_, target_id) = queued_target(&t, 1);
    let ov = t.and_veto(t.and_set_fast(t.blank("Off, veto", &p), None), &target_id);
    let ov_id = t.propose_urgent(&ov, &p);
    t.open(&ov_id);
    t.vote(&ov_id, 1, &[0, 1, 2]);
    assert_eq!(t.state(&ov_id), ProposalState::Succeeded);
    t.queue(&ov);
    t.ready(&ov_id);
    assert_eq!(t.execute(&ov), Ok(ov_id));
    assert_eq!(t.governor.fast_track(), None);
    assert_eq!(t.state(&target_id), ProposalState::Canceled);

    // Changing the settings while on (still on) and cancelling: refused.
    let t = Tribe::with_fast(5, config.clone());
    let p = t.m(0).clone();
    let (_, target_id) = queued_target(&t, 1);
    let cv = t.and_veto(
        t.and_set_fast(t.blank("Retune, veto", &p), Some(fast(7_000, true))),
        &target_id,
    );
    let cv_id = t.propose(&cv, &p);
    t.pass_to_queue(&cv, &cv_id, &[0, 1, 2, 3, 4]);
    assert_eq!(
        t.execute(&cv),
        Err(gov_err(CustomGovernorError::VetoNotFastTrack))
    );

    // Fast track off: on, then veto, is refused; veto, then on, runs.
    let t = Tribe::new(5);
    let p = t.m(0).clone();
    let (_, target_id) = queued_target(&t, 1);
    let on_veto = t.and_veto(
        t.and_set_fast(t.blank("On, veto", &p), Some(config.clone())),
        &target_id,
    );
    let veto_on = t.and_set_fast(t.veto_of(&target_id, &p), Some(config.clone()));
    let on_veto_id = t.propose(&on_veto, &p);
    let veto_on_id = t.propose(&veto_on, &p);
    for id in [&on_veto_id, &veto_on_id] {
        t.open(id);
        t.vote(id, 1, &[0, 1, 2]);
    }
    t.close(&veto_on_id);
    t.queue(&on_veto);
    t.queue(&veto_on);
    t.ready(&veto_on_id);
    assert_eq!(
        t.execute(&on_veto),
        Err(gov_err(CustomGovernorError::VetoNotFastTrack))
    );
    assert_eq!(t.governor.fast_track(), None);
    assert_eq!(t.state(&target_id), ProposalState::Queued);
    assert_eq!(t.execute(&veto_on), Ok(veto_on_id));
    assert_eq!(t.state(&target_id), ProposalState::Canceled);
    assert_eq!(t.governor.fast_track(), Some(config));
}

/// GOV-03: a nomination made by simple majority while the fast track was off
/// is cleared when a passed proposal turns the fast track on
/// (`VetoerNominationCleared`); an accepted vetoer keeps the role, and
/// retuning a fast track that is already on clears nothing.
#[test]
fn turning_the_fast_track_on_clears_a_pending_nomination() {
    let config = fast(6_000, false);
    let t = Tribe::new(5);
    let p = t.m(0).clone();
    let until = t.e.ledger().timestamp() + 100_000;
    let (kept, pending) = (Address::generate(&t.e), Address::generate(&t.e));
    t.pass(&t.and_set_vetoer(t.blank("Name kept", &p), Some(kept.clone()), Some(until)));
    t.governor.accept_vetoer();
    t.pass(&t.and_set_vetoer(
        t.blank("Name pending", &p),
        Some(pending.clone()),
        Some(until),
    ));
    assert_eq!(governor_pending(&t).map(|p| p.0), Some(pending.clone()));

    t.pass(&t.and_set_fast(t.blank("Turn on", &p), Some(config.clone())));
    assert!(nomination_cleared(&t, &pending));
    assert_eq!(governor_pending(&t), None);
    assert_eq!(t.governor.vetoer(), Some(kept.clone()));
    assert_eq!(
        t.governor.try_accept_vetoer().err().unwrap(),
        gov_err(CustomGovernorError::NoPendingVetoer)
    );

    // A nomination at the threshold, then a retune while on: kept.
    let name = t.and_set_vetoer(
        t.blank("Name at threshold", &p),
        Some(pending.clone()),
        Some(until),
    );
    let name_id = t.propose_urgent(&name, &p);
    t.open(&name_id);
    t.vote(&name_id, 1, &[0, 1, 2]);
    t.queue(&name);
    t.ready(&name_id);
    assert_eq!(t.execute(&name), Ok(name_id));
    let retune = t.and_set_fast(t.blank("Retune", &p), Some(fast(7_000, true)));
    let retune_id = t.propose(&retune, &p);
    t.pass_to_queue(&retune, &retune_id, &[0, 1, 2, 3, 4]);
    assert_eq!(t.execute(&retune), Ok(retune_id));
    assert_eq!(governor_pending(&t).map(|p| p.0), Some(pending));
}

/// Whether the last invocation emitted `VetoerNominationCleared { vetoer }`.
fn nomination_cleared(t: &Tribe, vetoer: &Address) -> bool {
    use soroban_sdk::xdr::{ContractEventBody, ScVal};
    let name = ScVal::try_from_val(
        &t.e,
        &Symbol::new(&t.e, "vetoer_nomination_cleared").to_val(),
    )
    .unwrap();
    let who = ScVal::try_from_val(&t.e, &vetoer.to_val()).unwrap();
    t.e.events()
        .all()
        .filter_by_contract(&t.governor.address)
        .events()
        .iter()
        .any(|ev| {
            let ContractEventBody::V0(body) = &ev.body;
            body.topics.first() == Some(&name)
                && (body.topics.contains(&who) || format_contains(&body.data, &who))
        })
}

fn format_contains(data: &soroban_sdk::xdr::ScVal, who: &soroban_sdk::xdr::ScVal) -> bool {
    use soroban_sdk::xdr::ScVal;
    match data {
        ScVal::Map(Some(map)) => map.iter().any(|entry| &entry.val == who),
        other => other == who,
    }
}

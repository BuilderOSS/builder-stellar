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

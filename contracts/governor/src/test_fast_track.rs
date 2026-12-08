//! The supermajority fast track (docs/designs/supermajority-fast-track.md).

extern crate std;

use common::fast_track::{FastTrack, FAST_QUEUE_DELAY_MIN};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events as _, Ledger},
    vec, Address, BytesN, Env, Event as _, IntoVal, String, Symbol, Val, Vec,
};
use stellar_governance::governor::{GovernorError, ProposalState};
use token::{DaoTokenContract, DaoTokenContractClient};
use treasury::{DaoTreasuryContract, DaoTreasuryContractClient};

use crate::{
    error::CustomGovernorError,
    test::{TargetContract, TargetContractClient},
    DaoGovernorContract, DaoGovernorContractClient, ProposalFastTrack,
};

/// Normal timings: one day's notice, two days' vote, one day's queue delay.
const DAY: u32 = 86_400;
const VOTING_DELAY: u32 = DAY;
const VOTING_PERIOD: u32 = 2 * DAY;
const QUEUE_DELAY: u32 = DAY;
/// Members, one vote each.
const MEMBERS: usize = 10;
/// The tests start here.
const T0: u64 = 1_000_000;

fn fast(threshold_bps: u32, early_decision: bool) -> FastTrack {
    FastTrack {
        threshold_bps,
        voting_delay: 300,
        voting_period: 3_600,
        queue_delay: FAST_QUEUE_DELAY_MIN,
        early_decision,
    }
}

struct Tribe {
    e: Env,
    token: DaoTokenContractClient<'static>,
    treasury: DaoTreasuryContractClient<'static>,
    governor: DaoGovernorContractClient<'static>,
    target: TargetContractClient<'static>,
    owner: Address,
    members: std::vec::Vec<Address>,
}

/// A tribe with `members` one-vote members, the normal timings above, and
/// `fast_track` from its constructor. `launch` decides whether it is live.
fn tribe_with(fast_track: Option<FastTrack>, members: usize, launch: bool) -> Tribe {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_sequence_number(100);
    e.ledger().set_timestamp(T0);

    let owner = Address::generate(&e);
    let token_id = e.register(
        DaoTokenContract,
        (
            owner.clone(),
            Address::generate(&e),
            String::from_str(&e, "DAO Vote NFT"),
            String::from_str(&e, "vDAO"),
            Address::generate(&e),
            Address::generate(&e),
            BytesN::from_array(&e, &[0u8; 32]),
            common::modules::TokenSettings::default(),
        ),
    );
    let token = DaoTokenContractClient::new(&e, &token_id);
    let governor_id = Address::generate(&e);
    let treasury_id = e.register(
        DaoTreasuryContract,
        (
            owner.clone(),
            governor_id.clone(),
            Address::generate(&e),
            BytesN::from_array(&e, &[0u8; 32]),
        ),
    );
    let treasury = DaoTreasuryContractClient::new(&e, &treasury_id);
    e.register_at(
        &governor_id,
        DaoGovernorContract,
        (
            owner.clone(),
            token_id.clone(),
            treasury_id.clone(),
            VOTING_DELAY,
            VOTING_PERIOD,
            QUEUE_DELAY,
            1_u128,
            1_000_u32,
            Address::generate(&e),
            BytesN::from_array(&e, &[0u8; 32]),
            fast_track,
        ),
    );
    let governor = DaoGovernorContractClient::new(&e, &governor_id);
    let target_id = e.register(TargetContract, ());
    let target = TargetContractClient::new(&e, &target_id);

    let members: std::vec::Vec<Address> = (0..members)
        .map(|_| {
            let member = Address::generate(&e);
            token.mint(&owner, &member);
            member
        })
        .collect();
    // Votes are read at the ledger before `propose`.
    e.ledger().set_sequence_number(200);

    if launch {
        governor.launch(&treasury_id);
        treasury.launch(&treasury_id);
    }
    Tribe {
        e,
        token,
        treasury,
        governor,
        target,
        owner,
        members,
    }
}

fn tribe(fast_track: Option<FastTrack>) -> Tribe {
    tribe_with(fast_track, MEMBERS, true)
}

struct Proposal {
    targets: Vec<Address>,
    functions: Vec<Symbol>,
    args: Vec<Vec<Val>>,
    desc_hash: BytesN<32>,
    id: BytesN<32>,
    proposer: Address,
}

/// `text` with the `#proposer=` suffix naming `proposer`.
fn with_suffix(e: &Env, text: &str, proposer: &Address) -> String {
    let mut strkey = [0u8; 56];
    proposer.to_string().copy_into_slice(&mut strkey);
    let full = std::format!("{text}#proposer={}", core::str::from_utf8(&strkey).unwrap());
    String::from_str(e, &full)
}

impl Tribe {
    fn set_value_actions(&self, value: u32) -> (Vec<Address>, Vec<Symbol>, Vec<Vec<Val>>) {
        let e = &self.e;
        (
            vec![e, self.target.address.clone()],
            vec![e, symbol_short!("set_value")],
            vec![e, vec![e, value.into_val(e)]],
        )
    }

    fn veto_actions(&self, id: &BytesN<32>) -> (Vec<Address>, Vec<Symbol>, Vec<Vec<Val>>) {
        let e = &self.e;
        (
            vec![e, self.governor.address.clone()],
            vec![e, Symbol::new(e, "veto")],
            vec![
                e,
                vec![
                    e,
                    id.clone().into_val(e),
                    self.treasury.address.clone().into_val(e),
                ],
            ],
        )
    }

    fn make(
        &self,
        actions: (Vec<Address>, Vec<Symbol>, Vec<Vec<Val>>),
        text: &str,
        urgent: bool,
    ) -> Proposal {
        let e = &self.e;
        let proposer = self.members[0].clone();
        let description = with_suffix(e, text, &proposer);
        let desc_hash = e.crypto().keccak256(&description.to_bytes()).to_bytes();
        let (targets, functions, args) = actions;
        let id = if urgent {
            self.governor
                .propose_urgent(&targets, &functions, &args, &description, &proposer)
        } else {
            self.governor
                .propose(&targets, &functions, &args, &description, &proposer)
        };
        Proposal {
            targets,
            functions,
            args,
            desc_hash,
            id,
            proposer,
        }
    }

    fn info(&self, p: &Proposal) -> crate::ProposalInfo {
        self.governor.proposal(&p.id)
    }

    fn open_voting(&self, p: &Proposal) {
        let start = self.info(p).vote_start;
        self.e.ledger().set_timestamp(start);
    }

    fn end_voting(&self, p: &Proposal) {
        let end = self.info(p).vote_end;
        self.e.ledger().set_timestamp(end);
    }

    /// Members `from..to` vote `support` (0 Against, 1 For, 2 Abstain).
    fn vote(&self, p: &Proposal, from: usize, to: usize, support: u32) {
        for member in &self.members[from..to] {
            self.governor
                .cast_vote(&p.id, &support, &String::from_str(&self.e, ""), member);
        }
    }

    fn queue(&self, p: &Proposal) {
        self.governor.queue(
            &p.targets,
            &p.functions,
            &p.args,
            &p.desc_hash,
            &0_u32,
            &p.proposer,
        );
    }

    fn execute(&self, p: &Proposal) {
        let eta = self.info(p).eta;
        self.e.ledger().set_timestamp(eta);
        self.treasury
            .execute(&p.targets, &p.functions, &p.args, &p.desc_hash);
    }

    /// Executes `p` at its ETA and returns the contract error code it fails
    /// with, or `None` if it runs.
    fn execute_error(&self, p: &Proposal) -> Option<u32> {
        let eta = self.info(p).eta;
        self.e.ledger().set_timestamp(eta);
        match self
            .treasury
            .try_execute(&p.targets, &p.functions, &p.args, &p.desc_hash)
        {
            Ok(_) => None,
            Err(Ok(error)) => {
                assert!(
                    error.is_type(soroban_sdk::xdr::ScErrorType::Contract),
                    "{error:?}"
                );
                Some(error.get_code())
            }
            Err(Err(error)) => panic!("{error:?}"),
        }
    }

    fn state(&self, p: &Proposal) -> ProposalState {
        self.governor.proposal_state(&p.id)
    }

    /// The events the governor emitted in the last invocation.
    fn last_events(&self) -> std::vec::Vec<soroban_sdk::xdr::ContractEvent> {
        self.e.events().all().events().to_vec()
    }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

#[test]
fn off_by_default_and_urgent_proposals_are_refused() {
    let t = tribe(None);
    assert_eq!(t.governor.fast_track(), None);
    assert_eq!(t.governor.fast_track_effective(), None);
    let proposer = t.members[0].clone();
    let (targets, functions, args) = t.set_value_actions(1);
    let description = with_suffix(&t.e, "Urgent", &proposer);
    assert_eq!(
        t.governor
            .try_propose_urgent(&targets, &functions, &args, &description, &proposer),
        Err(Ok(CustomGovernorError::FastTrackOff.into()))
    );
    // A normal proposal gets no fast-track record.
    let p = t.make(t.set_value_actions(1), "Normal", false);
    assert_eq!(t.governor.proposal_fast_track(&p.id), None);
}

#[test]
fn constructor_can_start_with_a_fast_track() {
    let t = tribe(Some(fast(7_500, false)));
    assert_eq!(t.governor.fast_track(), Some(fast(7_500, false)));
}

#[test]
#[should_panic(expected = "#7527")]
fn constructor_refuses_a_threshold_at_half() {
    tribe(Some(fast(5_000, false)));
}

#[test]
fn setter_bounds() {
    let t = tribe(None);
    let g = &t.governor;
    let bps = |v: u32| FastTrack {
        threshold_bps: v,
        ..fast(7_500, false)
    };
    for bad in [0, 5_000, 10_001] {
        assert_eq!(
            g.try_set_fast_track(&Some(bps(bad))),
            Err(Ok(CustomGovernorError::InvalidFastTrackBps.into()))
        );
    }
    for good in [5_001, 10_000] {
        g.set_fast_track(&Some(bps(good)));
    }
    let timing = [
        FastTrack {
            voting_delay: 299,
            ..fast(7_500, false)
        },
        FastTrack {
            voting_period: common::MAX_GOVERNANCE_DELAY + 1,
            ..fast(7_500, false)
        },
        FastTrack {
            queue_delay: FAST_QUEUE_DELAY_MIN - 1,
            ..fast(7_500, false)
        },
        FastTrack {
            queue_delay: common::MAX_GOVERNANCE_DELAY + 1,
            ..fast(7_500, false)
        },
    ];
    for bad in timing {
        assert_eq!(
            g.try_set_fast_track(&Some(bad)),
            Err(Ok(CustomGovernorError::InvalidFastTrackTiming.into()))
        );
    }
    g.set_fast_track(&Some(FastTrack {
        voting_delay: 300,
        voting_period: common::MAX_GOVERNANCE_DELAY,
        queue_delay: FAST_QUEUE_DELAY_MIN,
        ..fast(7_500, false)
    }));
    g.set_fast_track(&None);
    assert_eq!(g.fast_track(), None);
}

#[test]
fn setter_emits_fast_track_changed() {
    let t = tribe(None);
    t.governor.set_fast_track(&Some(fast(7_500, true)));
    let expected = crate::events::FastTrackChanged {
        changed_by: t.treasury.address.clone(),
        old: None,
        new: Some(fast(7_500, true)),
    };
    assert_eq!(
        t.last_events().last().unwrap().clone(),
        expected.to_xdr(&t.e, &t.governor.address)
    );
}

#[test]
fn launch_admin_can_set_it_before_launch() {
    let t = tribe_with(None, MEMBERS, false);
    t.governor.set_fast_track(&Some(fast(8_000, false)));
    assert_eq!(t.governor.fast_track(), Some(fast(8_000, false)));
    t.governor.set_fast_track(&None);
    assert_eq!(t.governor.fast_track(), None);
}

#[test]
fn effective_timings_are_capped_at_the_normal_ones() {
    let t = tribe(None);
    t.governor.set_fast_track(&Some(FastTrack {
        threshold_bps: 7_500,
        voting_delay: 3 * DAY,
        voting_period: 300,
        queue_delay: 5 * DAY,
        early_decision: true,
    }));
    assert_eq!(
        t.governor.fast_track_effective(),
        Some(FastTrack {
            threshold_bps: 7_500,
            voting_delay: VOTING_DELAY,
            voting_period: 300,
            queue_delay: QUEUE_DELAY,
            early_decision: true,
        })
    );
}

// ---------------------------------------------------------------------------
// Urgent proposals
// ---------------------------------------------------------------------------

#[test]
fn urgent_proposal_uses_the_fast_timings_and_records_its_threshold() {
    let t = tribe(Some(fast(7_500, false)));
    let p = t.make(t.set_value_actions(7), "Urgent", true);
    let info = t.info(&p);
    assert_eq!(info.vote_start, T0 + 300);
    assert_eq!(info.vote_end, T0 + 300 + 3_600);
    // ceil(10 * 0.75) = 8.
    assert_eq!(
        t.governor.proposal_fast_track(&p.id),
        Some(ProposalFastTrack {
            fast_votes: 8,
            urgent: true,
            fast_queue_delay: FAST_QUEUE_DELAY_MIN,
        })
    );
}

#[test]
fn urgent_proposal_emits_proposal_fast_tracked() {
    let t = tribe(Some(fast(7_500, false)));
    let p = t.make(t.set_value_actions(7), "Urgent", true);
    let expected = crate::events::ProposalFastTracked {
        proposal_id: p.id.clone(),
        fast_votes: 8,
        urgent: true,
    };
    assert_eq!(
        t.last_events().last().unwrap().clone(),
        expected.to_xdr(&t.e, &t.governor.address)
    );
}

#[test]
fn urgent_proposal_needs_the_proposer_suffix() {
    let t = tribe(Some(fast(7_500, false)));
    let proposer = t.members[0].clone();
    let (targets, functions, args) = t.set_value_actions(1);
    assert_eq!(
        t.governor.try_propose_urgent(
            &targets,
            &functions,
            &args,
            &String::from_str(&t.e, "Urgent with no suffix"),
            &proposer
        ),
        Err(Ok(CustomGovernorError::UrgentNeedsProposer.into()))
    );
}

#[test]
fn urgent_proposal_passes_early_at_the_threshold_and_runs_with_the_fast_queue_delay() {
    let t = tribe(Some(fast(7_500, false)));
    let p = t.make(t.set_value_actions(7), "Urgent", true);
    t.open_voting(&p);
    t.vote(&p, 0, 7, 1);
    assert_eq!(t.state(&p), ProposalState::Active);
    t.vote(&p, 7, 8, 1);
    assert_eq!(t.state(&p), ProposalState::Succeeded);
    // Voting has closed.
    assert_eq!(
        t.governor
            .try_cast_vote(&p.id, &0, &String::from_str(&t.e, ""), &t.members[9]),
        Err(Ok(GovernorError::ProposalNotActive.into()))
    );
    let now = t.e.ledger().timestamp();
    t.queue(&p);
    assert_eq!(t.info(&p).eta, now + FAST_QUEUE_DELAY_MIN as u64);
    t.execute(&p);
    assert_eq!(t.target.get_value(), 7);
}

#[test]
fn the_vote_that_decides_it_emits_fast_track_reached_once() {
    let t = tribe(Some(fast(7_500, false)));
    let p = t.make(t.set_value_actions(7), "Urgent", true);
    t.open_voting(&p);
    t.vote(&p, 0, 7, 1);
    let reached = |events: &std::vec::Vec<soroban_sdk::xdr::ContractEvent>| {
        events
            .iter()
            .filter(|ev| {
                **ev == crate::events::FastTrackReached {
                    proposal_id: p.id.clone(),
                    for_votes: 8,
                    at: t.e.ledger().timestamp(),
                }
                .to_xdr(&t.e, &t.governor.address)
            })
            .count()
    };
    t.vote(&p, 7, 8, 1);
    assert_eq!(reached(&t.last_events()), 1);
}

#[test]
fn urgent_proposal_below_the_threshold_is_defeated_even_with_a_majority() {
    let t = tribe(Some(fast(7_500, false)));
    let p = t.make(t.set_value_actions(7), "Urgent", true);
    t.open_voting(&p);
    t.vote(&p, 0, 7, 1);
    t.vote(&p, 7, 8, 0);
    t.end_voting(&p);
    assert_eq!(t.state(&p), ProposalState::Defeated);
}

#[test]
fn turning_it_off_does_not_strand_an_open_urgent_proposal() {
    let t = tribe(Some(fast(7_500, false)));
    let p = t.make(t.set_value_actions(7), "Urgent", true);
    t.governor.set_fast_track(&None);
    t.open_voting(&p);
    t.vote(&p, 0, 8, 1);
    assert_eq!(t.state(&p), ProposalState::Succeeded);
    // It queues with the fast queue delay it was made with.
    let now = t.e.ledger().timestamp();
    t.queue(&p);
    assert_eq!(t.info(&p).eta, now + FAST_QUEUE_DELAY_MIN as u64);

    // And another, still needing its threshold, is Defeated below it.
    t.governor.set_fast_track(&Some(fast(7_500, false)));
    t.e.ledger().set_sequence_number(300);
    let q = t.make(t.set_value_actions(8), "Urgent 2", true);
    t.governor.set_fast_track(&None);
    t.open_voting(&q);
    t.vote(&q, 0, 6, 1);
    t.end_voting(&q);
    assert_eq!(t.state(&q), ProposalState::Defeated);
}

#[test]
fn fast_queue_delay_is_capped_at_a_shorter_normal_one() {
    let t = tribe(None);
    t.governor.set_queue_delay(&300);
    t.governor.set_fast_track(&Some(fast(7_500, false)));
    let p = t.make(t.set_value_actions(7), "Urgent", true);
    assert_eq!(
        t.governor
            .proposal_fast_track(&p.id)
            .unwrap()
            .fast_queue_delay,
        300
    );
}

#[test]
fn urgent_proposal_is_refused_while_a_migration_is_due() {
    let t = tribe(Some(fast(7_500, false)));
    t.e.as_contract(&t.governor.address, || {
        t.e.storage().instance().set(
            &common::ns(&t.e, common::upgrade::UpgradeKey::StorageVersion),
            &(crate::STORAGE_VERSION + 1),
        );
    });
    let proposer = t.members[0].clone();
    let e = &t.e;
    let targets = vec![e, t.governor.address.clone()];
    let functions = vec![e, Symbol::new(e, "migrate")];
    let args: Vec<Vec<Val>> = vec![e, Vec::new(e)];
    let description = with_suffix(e, "Recovery", &proposer);
    assert_eq!(
        t.governor
            .try_propose_urgent(&targets, &functions, &args, &description, &proposer),
        Err(Ok(CustomGovernorError::StorageVersionMismatch.into()))
    );
}

// ---------------------------------------------------------------------------
// Early decision for normal proposals
// ---------------------------------------------------------------------------

#[test]
fn early_decision_off_normal_proposals_run_their_full_vote() {
    let t = tribe(Some(fast(7_500, false)));
    let p = t.make(t.set_value_actions(7), "Normal", false);
    assert_eq!(t.governor.proposal_fast_track(&p.id), None);
    t.open_voting(&p);
    t.vote(&p, 0, 10, 1);
    assert_eq!(t.state(&p), ProposalState::Active);
    t.end_voting(&p);
    let now = t.e.ledger().timestamp();
    t.queue(&p);
    assert_eq!(t.info(&p).eta, now + QUEUE_DELAY as u64);
}

#[test]
fn early_decision_on_normal_proposals_pass_early_at_the_threshold() {
    let t = tribe(Some(fast(7_500, true)));
    let p = t.make(t.set_value_actions(7), "Normal", false);
    assert_eq!(
        t.governor.proposal_fast_track(&p.id).map(|r| r.urgent),
        Some(false)
    );
    t.open_voting(&p);
    t.vote(&p, 0, 7, 1);
    assert_eq!(t.state(&p), ProposalState::Active);
    t.vote(&p, 7, 8, 1);
    assert_eq!(t.state(&p), ProposalState::Succeeded);
}

#[test]
fn early_decision_normal_proposal_below_the_threshold_still_passes_by_majority() {
    let t = tribe(Some(fast(7_500, true)));
    let p = t.make(t.set_value_actions(7), "Normal", false);
    t.open_voting(&p);
    t.vote(&p, 0, 4, 1);
    t.end_voting(&p);
    assert_eq!(t.state(&p), ProposalState::Succeeded);
    let now = t.e.ledger().timestamp();
    t.queue(&p);
    assert_eq!(t.info(&p).eta, now + QUEUE_DELAY as u64);
}

#[test]
fn an_early_decided_proposal_cannot_be_cancelled_by_its_proposer() {
    let t = tribe(Some(fast(7_500, false)));
    let p = t.make(t.set_value_actions(7), "Urgent", true);
    t.open_voting(&p);
    t.vote(&p, 0, 8, 1);
    assert_eq!(
        t.governor
            .try_cancel(&p.targets, &p.functions, &p.args, &p.desc_hash, &p.proposer),
        Err(Ok(GovernorError::ProposalNotCancellable.into()))
    );
}

// ---------------------------------------------------------------------------
// Rounding and quorum
// ---------------------------------------------------------------------------

#[test]
fn threshold_rounds_up_and_is_at_least_one_vote() {
    for (members, bps, expected) in [(1, 5_001, 1), (2, 5_001, 2), (3, 5_001, 2), (4, 7_500, 3)] {
        let t = tribe_with(Some(fast(bps, false)), members, true);
        let p = t.make(t.set_value_actions(1), "Urgent", true);
        assert_eq!(
            t.governor.proposal_fast_track(&p.id).unwrap().fast_votes,
            expected
        );
    }
}

#[test]
fn early_decision_also_needs_the_quorum() {
    // A quorum stored by an earlier release above the threshold: 9 of 10 votes.
    let t = tribe(Some(fast(5_001, false)));
    t.e.as_contract(&t.governor.address, || {
        stellar_governance::governor::set_quorum(&t.e, 9_000);
    });
    let p = t.make(t.set_value_actions(7), "Urgent", true);
    t.open_voting(&p);
    t.vote(&p, 0, 6, 1);
    assert_eq!(t.state(&p), ProposalState::Active);
    t.vote(&p, 6, 9, 2);
    assert_eq!(t.state(&p), ProposalState::Succeeded);
}

// ---------------------------------------------------------------------------
// Cancelling by vote, and naming a vetoer
// ---------------------------------------------------------------------------

/// A target proposal, queued on the normal path.
fn queued_target(t: &Tribe) -> Proposal {
    let p = t.make(t.set_value_actions(99), "Target", false);
    t.open_voting(&p);
    t.vote(&p, 0, 1, 1);
    t.end_voting(&p);
    t.queue(&p);
    p
}

#[test]
fn with_it_off_a_simple_majority_cancels_by_vote() {
    let t = tribe(None);
    let target = queued_target(&t);
    let v = t.make(t.veto_actions(&target.id), "Cancel", false);
    t.open_voting(&v);
    t.vote(&v, 0, 1, 1);
    t.end_voting(&v);
    t.queue(&v);
    t.execute(&v);
    assert_eq!(t.state(&target), ProposalState::Canceled);
}

#[test]
fn with_it_on_an_urgent_proposal_at_the_threshold_cancels_by_vote() {
    let t = tribe(Some(fast(7_500, false)));
    let target = queued_target(&t);
    t.e.ledger().set_sequence_number(300);
    let v = t.make(t.veto_actions(&target.id), "Cancel", true);
    t.open_voting(&v);
    t.vote(&v, 0, 8, 1);
    t.queue(&v);
    t.execute(&v);
    assert_eq!(t.state(&target), ProposalState::Canceled);
}

#[test]
fn with_it_on_a_proposal_without_a_record_cannot_cancel() {
    let t = tribe(Some(fast(7_500, false)));
    let target = queued_target(&t);
    let v = t.make(t.veto_actions(&target.id), "Cancel", false);
    t.open_voting(&v);
    t.vote(&v, 0, 10, 1);
    t.end_voting(&v);
    t.queue(&v);
    assert_eq!(
        t.execute_error(&v),
        Some(CustomGovernorError::VetoNotFastTrack as u32)
    );
    assert_eq!(t.state(&target), ProposalState::Queued);
    assert_eq!(t.state(&v), ProposalState::Queued);
}

#[test]
fn with_it_on_a_proposal_below_its_threshold_cannot_cancel() {
    let t = tribe(Some(fast(7_500, true)));
    let target = queued_target(&t);
    t.e.ledger().set_sequence_number(300);
    let v = t.make(t.veto_actions(&target.id), "Cancel", false);
    t.open_voting(&v);
    t.vote(&v, 0, 6, 1);
    t.end_voting(&v);
    t.queue(&v);
    assert_eq!(
        t.execute_error(&v),
        Some(CustomGovernorError::VetoBelowThreshold as u32)
    );
    assert_eq!(t.state(&target), ProposalState::Queued);
}

#[test]
fn a_running_entry_from_an_earlier_fast_proposal_cannot_be_borrowed() {
    let t = tribe(Some(fast(7_500, false)));
    let target = queued_target(&t);
    // A normal, record-less cancel proposal, queued...
    let v = t.make(t.veto_actions(&target.id), "Cancel", false);
    t.open_voting(&v);
    t.vote(&v, 0, 10, 1);
    t.end_voting(&v);
    t.queue(&v);
    // ...then an urgent proposal at the threshold runs first, in the same ledger.
    t.e.ledger().set_sequence_number(400);
    let fast_one = t.make(t.set_value_actions(5), "Urgent", true);
    t.open_voting(&fast_one);
    t.vote(&fast_one, 0, 8, 1);
    t.queue(&fast_one);
    let eta = t.info(&v).eta.max(t.info(&fast_one).eta);
    t.e.ledger().set_timestamp(eta);
    t.treasury.execute(
        &fast_one.targets,
        &fast_one.functions,
        &fast_one.args,
        &fast_one.desc_hash,
    );
    assert_eq!(
        t.execute_error(&v),
        Some(CustomGovernorError::VetoNotFastTrack as u32)
    );
    assert_eq!(t.state(&target), ProposalState::Queued);
}

#[test]
fn the_vetoer_path_is_unchanged_with_it_on() {
    let t = tribe(Some(fast(7_500, false)));
    let target = queued_target(&t);
    let vetoer = Address::generate(&t.e);
    // Named by a proposal at the threshold, the vetoer then vetoes on its own.
    let until = t.e.ledger().timestamp() + 30 * DAY as u64;
    let e = &t.e;
    let name = (
        vec![e, t.governor.address.clone()],
        vec![e, Symbol::new(e, "set_vetoer")],
        vec![
            e,
            vec![e, Some(vetoer.clone()).into_val(e), Some(until).into_val(e)],
        ],
    );
    t.e.ledger().set_sequence_number(300);
    let n = t.make(name, "Name a vetoer", true);
    t.open_voting(&n);
    t.vote(&n, 0, 8, 1);
    t.queue(&n);
    t.execute(&n);
    t.governor.accept_vetoer();
    t.governor.veto(&target.id, &vetoer);
    assert_eq!(t.state(&target), ProposalState::Canceled);
}

#[test]
fn with_it_on_naming_a_vetoer_needs_the_threshold() {
    let t = tribe(Some(fast(7_500, false)));
    let vetoer = Address::generate(&t.e);
    let until = t.e.ledger().timestamp() + 30 * DAY as u64;
    let e = &t.e;
    let name = (
        vec![e, t.governor.address.clone()],
        vec![e, Symbol::new(e, "set_vetoer")],
        vec![
            e,
            vec![e, Some(vetoer.clone()).into_val(e), Some(until).into_val(e)],
        ],
    );
    let n = t.make(name, "Name a vetoer", false);
    t.open_voting(&n);
    t.vote(&n, 0, 10, 1);
    t.end_voting(&n);
    t.queue(&n);
    assert_eq!(
        t.execute_error(&n),
        Some(CustomGovernorError::VetoNotFastTrack as u32)
    );
    assert_eq!(t.governor.pending_vetoer(), None);

    // Removing a vetoer stays a normal proposal.
    let remove = (
        vec![e, t.governor.address.clone()],
        vec![e, Symbol::new(e, "set_vetoer")],
        vec![
            e,
            vec![e, None::<Address>.into_val(e), None::<u64>.into_val(e)],
        ],
    );
    t.e.ledger().set_sequence_number(300);
    let r = t.make(remove, "Remove the vetoer", false);
    t.open_voting(&r);
    t.vote(&r, 0, 1, 1);
    t.end_voting(&r);
    t.queue(&r);
    t.execute(&r);
}

#[test]
fn veto_and_set_vetoer_by_the_treasury_outside_an_execution_are_refused_with_it_on() {
    let t = tribe(Some(fast(7_500, false)));
    let target = queued_target(&t);
    assert_eq!(
        t.governor.try_veto(&target.id, &t.treasury.address),
        Err(Ok(CustomGovernorError::VetoNotFastTrack.into()))
    );
    let _ = (&t.token, &t.owner);
}

// ---------------------------------------------------------------------------
// Who may set it
// ---------------------------------------------------------------------------

#[test]
fn set_fast_track_is_admin_only() {
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    let t = tribe(None);
    let outsider = Address::generate(&t.e);
    let config = Some(fast(7_500, false));
    t.e.mock_auths(&[MockAuth {
        address: &outsider,
        invoke: &MockAuthInvoke {
            contract: &t.governor.address,
            fn_name: "set_fast_track",
            args: (config.clone(),).into_val(&t.e),
            sub_invokes: &[],
        },
    }]);
    assert!(t.governor.try_set_fast_track(&config).is_err());
    assert_eq!(t.governor.fast_track(), None);
}

#[test]
fn set_fast_track_is_behind_the_layout_gate() {
    let t = tribe(None);
    t.e.as_contract(&t.governor.address, || {
        t.e.storage().instance().set(
            &common::ns(&t.e, common::upgrade::UpgradeKey::StorageVersion),
            &(crate::STORAGE_VERSION + 1),
        );
    });
    assert_eq!(
        t.governor.try_set_fast_track(&Some(fast(7_500, false))),
        Err(Ok(CustomGovernorError::StorageVersionMismatch.into()))
    );
}

#[test]
fn an_assurance_handoff_freezes_it_for_the_launch_admin() {
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    let t = tribe_with(None, MEMBERS, false);
    t.governor.handoff(&t.treasury.address);
    let config = Some(fast(7_500, false));
    t.e.mock_auths(&[MockAuth {
        address: &t.owner,
        invoke: &MockAuthInvoke {
            contract: &t.governor.address,
            fn_name: "set_fast_track",
            args: (config.clone(),).into_val(&t.e),
            sub_invokes: &[],
        },
    }]);
    assert!(t.governor.try_set_fast_track(&config).is_err());
    assert_eq!(t.governor.fast_track(), None);
}

// ---------------------------------------------------------------------------
// Events, storage lifetimes and guards
// ---------------------------------------------------------------------------

#[test]
fn fast_track_reached_waits_for_a_legacy_quorum() {
    let t = tribe(Some(fast(5_001, false)));
    t.e.as_contract(&t.governor.address, || {
        stellar_governance::governor::set_quorum(&t.e, 9_000);
    });
    let p = t.make(t.set_value_actions(7), "Urgent", true);
    t.open_voting(&p);
    // 6 For reach fast_votes (ceil(10 * 0.5001) = 6) but not the quorum of 9.
    t.vote(&p, 0, 6, 1);
    let reached_now = |t: &Tribe| {
        t.last_events().iter().any(|ev| {
            *ev == crate::events::FastTrackReached {
                proposal_id: p.id.clone(),
                for_votes: 6,
                at: t.e.ledger().timestamp(),
            }
            .to_xdr(&t.e, &t.governor.address)
        })
    };
    assert!(!reached_now(&t));
    assert_eq!(t.state(&p), ProposalState::Active);
    // Abstain completes the quorum: now it is decided, and the event fires.
    t.vote(&p, 6, 9, 2);
    assert!(reached_now(&t));
}

#[test]
fn queue_renews_the_tally_and_the_record_for_the_gate() {
    use soroban_sdk::testutils::storage::Persistent as _;
    let t = tribe(Some(fast(7_500, false)));
    let p = t.make(t.set_value_actions(7), "Urgent", true);
    t.open_voting(&p);
    t.vote(&p, 0, 8, 1);
    t.queue(&p);
    t.e.as_contract(&t.governor.address, || {
        let persistent = t.e.storage().persistent();
        let record = common::ns(
            &t.e,
            crate::storage::GovernorKey::ProposalFastTrack(p.id.clone()),
        );
        let tally =
            stellar_governance::governor::storage::GovernorStorageKey::ProposalVote(p.id.clone());
        assert_eq!(persistent.get_ttl(&record), crate::PROPOSAL_TTL_EXTEND_TO);
        assert_eq!(persistent.get_ttl(&tally), crate::PROPOSAL_TTL_EXTEND_TO);
    });
}

#[test]
fn running_is_written_by_every_consume() {
    let t = tribe(None);
    let p = t.make(t.set_value_actions(7), "Normal", false);
    t.open_voting(&p);
    t.vote(&p, 0, 1, 1);
    t.end_voting(&p);
    t.queue(&p);
    t.execute(&p);
    t.e.as_contract(&t.governor.address, || {
        let running: Option<BytesN<32>> =
            t.e.storage()
                .temporary()
                .get(&common::ns(&t.e, crate::storage::GovernorKey::Running));
        assert_eq!(running, Some(p.id.clone()));
    });
}

/// The gate trusts that `Running` names the proposal now executing, which holds
/// only while the Treasury can authorise a call as the direct invoker alone
/// (docs/SECURITY_MODEL.md, "Supermajority fast track"). A custom-account
/// Treasury would break that: this fails if one is added.
#[test]
fn the_treasury_has_no_custom_account_auth() {
    let source = include_str!("../../treasury/src/contract.rs");
    assert!(
        !source.contains("__check_auth"),
        "the Treasury gained __check_auth: redesign the fast-track gate (Running)"
    );
}

/// A cancellation queued while the fast track was off (as under the vetoer
/// release) fails if the tribe turns the fast track on before it runs.
#[test]
fn a_cancellation_queued_while_off_fails_once_it_is_on() {
    let t = tribe(None);
    let target = queued_target(&t);
    let v = t.make(t.veto_actions(&target.id), "Cancel", false);
    t.open_voting(&v);
    t.vote(&v, 0, 1, 1);
    t.end_voting(&v);
    t.queue(&v);
    t.governor.set_fast_track(&Some(fast(7_500, false)));
    assert_eq!(
        t.execute_error(&v),
        Some(CustomGovernorError::VetoNotFastTrack as u32)
    );
    assert_eq!(t.state(&target), ProposalState::Queued);
}

// ---------------------------------------------------------------------------
// Governance security review, 2026-12 (docs/audits/governance-security-review-2026-12.md).
// Each test asserts the behaviour the design intends and fails on this code:
// run with `cargo test -p governor -- --ignored audit_` to see the finding.
// ---------------------------------------------------------------------------

mod audit_2026_12 {
    use super::*;

    type Actions = (Vec<Address>, Vec<Symbol>, Vec<Vec<Val>>);

    /// One action: `function(args)` on the Governor.
    fn on_governor(t: &Tribe, function: &str, args: Vec<Val>) -> Actions {
        let e = &t.e;
        (
            vec![e, t.governor.address.clone()],
            vec![e, Symbol::new(e, function)],
            vec![e, args],
        )
    }

    fn set_fast_track(t: &Tribe, config: Option<FastTrack>) -> Actions {
        on_governor(t, "set_fast_track", vec![&t.e, config.into_val(&t.e)])
    }

    fn name_vetoer(t: &Tribe, vetoer: &Address) -> Actions {
        let until = t.e.ledger().timestamp() + 300 * DAY as u64;
        on_governor(
            t,
            "set_vetoer",
            vec![
                &t.e,
                Some(vetoer.clone()).into_val(&t.e),
                Some(until).into_val(&t.e),
            ],
        )
    }

    /// The actions of `parts`, in order, as one proposal.
    fn join(t: &Tribe, parts: &[Actions]) -> Actions {
        let e = &t.e;
        let (mut targets, mut functions, mut args) = (Vec::new(e), Vec::new(e), Vec::new(e));
        for (ts, fs, a) in parts {
            targets.append(ts);
            functions.append(fs);
            args.append(a);
        }
        (targets, functions, args)
    }

    /// A normal proposal passed by one member of ten: a simple majority at the
    /// tribe's 10% quorum, far below the 75% fast-track threshold.
    fn pass_by_one_vote(t: &Tribe, actions: Actions, text: &str) -> Proposal {
        let p = t.make(actions, text, false);
        t.open_voting(&p);
        t.vote(&p, 0, 1, 1);
        t.end_voting(&p);
        t.queue(&p);
        p
    }

    /// GOV-01: with the fast track on, a simple-majority proposal cancels a
    /// queued proposal by turning the fast track off, vetoing, and turning it
    /// back on, all in one execution.
    #[test]
    fn audit_gov01_one_proposal_turns_the_gate_off_to_veto() {
        let on = fast(7_500, false);
        let t = tribe(Some(on.clone()));
        let target = queued_target(&t);
        t.e.ledger().set_sequence_number(300);
        let actions = join(
            &t,
            &[
                set_fast_track(&t, None),
                t.veto_actions(&target.id),
                set_fast_track(&t, Some(on.clone())),
            ],
        );
        let v = pass_by_one_vote(&t, actions, "Cancel without the threshold");
        let result = t.execute_error(&v);
        // Afterwards the setting reads as if it never changed.
        assert_eq!(t.governor.fast_track(), Some(on));
        assert_eq!(
            result,
            Some(CustomGovernorError::VetoNotFastTrack as u32),
            "a simple-majority proposal cancelled another while the fast track was on"
        );
        assert_eq!(t.state(&target), ProposalState::Queued);
    }

    /// GOV-01: the same toggle names a vetoer by simple majority, which the
    /// owner's decision (design §11 Q11) reserves for the threshold. The vetoer
    /// can then cancel anything, with no threshold, until its sunset.
    #[test]
    fn audit_gov01_one_proposal_turns_the_gate_off_to_name_a_vetoer() {
        let on = fast(7_500, false);
        let t = tribe(Some(on.clone()));
        let puppet = Address::generate(&t.e);
        let actions = join(
            &t,
            &[
                set_fast_track(&t, None),
                name_vetoer(&t, &puppet),
                set_fast_track(&t, Some(on)),
            ],
        );
        let n = pass_by_one_vote(&t, actions, "Name a vetoer without the threshold");
        assert_eq!(
            t.execute_error(&n),
            Some(CustomGovernorError::VetoNotFastTrack as u32),
            "a simple-majority proposal named a vetoer while the fast track was on"
        );
        assert_eq!(t.governor.pending_vetoer(), None);
    }

    /// GOV-01, two-proposal form: both made while the fast track is on, in the
    /// same cycle. The first turns it off; the second then cancels by simple
    /// majority. A fix that snapshots the setting at `consume` does not stop
    /// this one; deciding from the setting when the running proposal was made
    /// does.
    #[test]
    fn audit_gov01_a_parallel_proposal_turns_the_gate_off_first() {
        let t = tribe(Some(fast(7_500, false)));
        let target = queued_target(&t);
        t.e.ledger().set_sequence_number(300);
        let off = t.make(set_fast_track(&t, None), "Turn the fast track off", false);
        let cancel = t.make(t.veto_actions(&target.id), "Cancel", false);
        for p in [&off, &cancel] {
            t.open_voting(p);
            t.vote(p, 0, 1, 1);
        }
        t.end_voting(&cancel);
        t.queue(&off);
        t.queue(&cancel);
        t.execute(&off);
        assert_eq!(t.governor.fast_track(), None);
        assert_eq!(
            t.execute_error(&cancel),
            Some(CustomGovernorError::VetoNotFastTrack as u32),
            "a proposal made while the fast track was on cancelled by simple majority"
        );
        assert_eq!(t.state(&target), ProposalState::Queued);
    }

    /// GOV-03: a vetoer nominated by simple majority while the fast track was
    /// off can still accept after the tribe turns the fast track on, for as
    /// long as the nomination's sunset allows (up to 365 days).
    #[test]
    fn audit_gov03_a_pending_vetoer_survives_turning_the_fast_track_on() {
        let t = tribe(None);
        let puppet = Address::generate(&t.e);
        let n = pass_by_one_vote(&t, name_vetoer(&t, &puppet), "Name a vetoer while off");
        t.execute(&n);
        assert!(t.governor.pending_vetoer().is_some());
        // Later the tribe turns the fast track on, so naming a vetoer needs 75%.
        t.governor.set_fast_track(&Some(fast(7_500, false)));
        assert!(
            t.governor.try_accept_vetoer().is_err(),
            "a vetoer named by simple majority took the role while the fast track was on"
        );
    }

    /// GOV-04: while a migration is due, `propose_urgent` is refused so that a
    /// recovery proposal (which can install new code, and which members cannot
    /// cancel by vote) keeps the normal timings. With early decision on, a
    /// recovery proposal made with `propose` still gets a fast-track record: it
    /// passes as soon as it reaches the threshold and queues with the fast
    /// queue delay.
    #[test]
    fn audit_gov04_a_recovery_proposal_takes_the_fast_path_with_early_decision() {
        let t = tribe(Some(fast(7_500, true)));
        t.e.as_contract(&t.governor.address, || {
            t.e.storage().instance().set(
                &common::ns(&t.e, common::upgrade::UpgradeKey::StorageVersion),
                &(crate::STORAGE_VERSION + 1),
            );
        });
        let recovery = on_governor(&t, "migrate", Vec::new(&t.e));
        let p = t.make(recovery, "Recovery", false);
        assert_eq!(
            t.governor.proposal_fast_track(&p.id),
            None,
            "a recovery proposal got a fast-track record"
        );
        t.open_voting(&p);
        t.vote(&p, 0, 8, 1);
        assert_eq!(
            t.state(&p),
            ProposalState::Active,
            "a recovery proposal was decided early"
        );
    }

    /// GOV-01's fix keeps the members' veto: a proposal made after the fast
    /// track was turned off still cancels by simple majority.
    #[test]
    fn a_proposal_made_after_the_fast_track_is_off_cancels_by_majority() {
        let t = tribe(Some(fast(7_500, false)));
        t.governor.set_fast_track(&None);
        t.e.ledger()
            .set_sequence_number(t.e.ledger().sequence() + 5);
        let target = queued_target(&t);
        let v = pass_by_one_vote(&t, t.veto_actions(&target.id), "Cancel after off");
        t.execute(&v);
        assert_eq!(t.state(&target), ProposalState::Canceled);
    }

    /// GOV-03's fix clears only a nomination made by vote: in setup, the
    /// launch admin turning the fast track on keeps its own nomination.
    #[test]
    fn turning_it_on_in_setup_keeps_the_launch_admins_nomination() {
        let t = tribe_with(None, MEMBERS, false);
        let vetoer = Address::generate(&t.e);
        let until = t.e.ledger().timestamp() + 300 * DAY as u64;
        t.governor.set_vetoer(&Some(vetoer.clone()), &Some(until));
        t.governor.set_fast_track(&Some(fast(7_500, false)));
        assert_eq!(t.governor.pending_vetoer().map(|p| p.vetoer), Some(vetoer));
    }

    /// VS-01: votes are read at the ledger before `propose`, a ledger the
    /// proposer chooses. On a tribe with transfers unlocked, an attacker who
    /// holds tokens for that one ledger (bought, borrowed, or delegated) keeps
    /// their full weight for the whole vote after handing the tokens back, while
    /// the holders who got them back cannot vote on it. With the fast track,
    /// renting the threshold for one ledger passes an urgent proposal, which may
    /// cancel another proposal or name a vetoer.
    #[test]
    fn audit_vs01_power_held_for_one_ledger_decides_an_urgent_proposal() {
        let t = tribe(Some(fast(7_500, false)));
        let e = &t.e;
        let attacker = Address::generate(e);
        let token_of = |holder: &Address| {
            (0..32_u32)
                .find(|id| {
                    t.token.try_owner_of(id).ok().and_then(Result::ok).as_ref() == Some(holder)
                })
                .expect("member's token")
        };
        let lenders: std::vec::Vec<(Address, u32)> = t.members[2..10]
            .iter()
            .map(|m| (m.clone(), token_of(m)))
            .collect();
        // Ledger 250: the attacker holds eight of the ten votes...
        e.ledger().set_sequence_number(250);
        for (lender, id) in &lenders {
            t.token.transfer(lender, &attacker, id);
        }
        // ...proposes in the next ledger, and hands every token back at once.
        e.ledger().set_sequence_number(251);
        let description = with_suffix(e, "Urgent, rented votes", &attacker);
        let (targets, functions, args) = t.set_value_actions(13);
        let id = t
            .governor
            .propose_urgent(&targets, &functions, &args, &description, &attacker);
        for (lender, id) in &lenders {
            t.token.transfer(&attacker, lender, id);
        }
        assert_eq!(t.token.balance(&attacker), 0);
        e.ledger().set_sequence_number(300);
        let start = t.governor.proposal(&id).vote_start;
        e.ledger().set_timestamp(start);
        // The attacker no longer holds the votes, so their weight is 0 and the
        // vote is refused; the lenders had none at the snapshot.
        assert_eq!(
            t.governor
                .try_cast_vote(&id, &1, &String::from_str(e, ""), &attacker)
                .err(),
            Some(Ok(soroban_sdk::Error::from_contract_error(
                CustomGovernorError::ZeroVotingWeight as u32
            )))
        );
        assert_eq!(
            t.governor.proposal_state(&id),
            ProposalState::Active,
            "votes held for one ledger, and already returned, decided an urgent proposal"
        );
    }

    /// VS-01, the known limit of the fix: the weight is read at two ledgers,
    /// the snapshot and the ledger before the vote, not at every ledger in
    /// between. An attacker who borrows the votes again for the ledger before
    /// they vote still counts in full. This records the accepted trade-off
    /// (design §8.9): two borrowings, the second visible during the voting
    /// delay, instead of one.
    #[test]
    fn vs01_votes_borrowed_again_before_the_vote_still_count() {
        let t = tribe(Some(fast(7_500, false)));
        let e = &t.e;
        let attacker = Address::generate(e);
        let token_of = |holder: &Address| {
            (0..32_u32)
                .find(|id| {
                    t.token.try_owner_of(id).ok().and_then(Result::ok).as_ref() == Some(holder)
                })
                .expect("member's token")
        };
        let lenders: std::vec::Vec<(Address, u32)> = t.members[2..10]
            .iter()
            .map(|m| (m.clone(), token_of(m)))
            .collect();
        let lend = |from_lenders: bool| {
            for (lender, id) in &lenders {
                if from_lenders {
                    t.token.transfer(lender, &attacker, id);
                } else {
                    t.token.transfer(&attacker, lender, id);
                }
            }
        };
        e.ledger().set_sequence_number(250);
        lend(true);
        e.ledger().set_sequence_number(251);
        let description = with_suffix(e, "Urgent, votes borrowed twice", &attacker);
        let (targets, functions, args) = t.set_value_actions(14);
        let id = t
            .governor
            .propose_urgent(&targets, &functions, &args, &description, &attacker);
        lend(false);
        // Borrowed again for the ledger before the vote...
        e.ledger().set_sequence_number(299);
        lend(true);
        e.ledger().set_sequence_number(300);
        let start = t.governor.proposal(&id).vote_start;
        e.ledger().set_timestamp(start);
        t.governor
            .cast_vote(&id, &1, &String::from_str(e, ""), &attacker);
        lend(false);
        // ...the eight votes count in full and decide the proposal early.
        assert_eq!(t.governor.proposal_state(&id), ProposalState::Succeeded);
    }
}

// ---------------------------------------------------------------------------
// The contract-test pass of 2026-12 (docs/qa/contract-test-pass-2026-12.md):
// exact boundaries the mutation run found untested.
// ---------------------------------------------------------------------------

/// The gate after the fast track is turned off at ledger `off` covers
/// proposals whose snapshot is before `off`: one made in the next ledger
/// (snapshot `off`) is not gated, and cancels by simple majority.
#[test]
fn a_proposal_snapshotted_at_the_turn_off_ledger_is_not_gated() {
    let t = tribe(Some(fast(7_500, false)));
    let target = queued_target(&t);
    let off = 400;
    t.e.ledger().set_sequence_number(off);
    t.governor.set_fast_track(&None);
    t.e.ledger().set_sequence_number(off + 1);
    let cancel = t.make(t.veto_actions(&target.id), "Cancel after off", false);
    assert_eq!(t.info(&cancel).vote_snapshot, off);
    t.open_voting(&cancel);
    t.vote(&cancel, 0, 1, 1);
    t.end_voting(&cancel);
    t.queue(&cancel);
    assert_eq!(t.execute_error(&cancel), None);
    assert_eq!(t.state(&target), ProposalState::Canceled);
}

/// A description that is only the `#proposer=` suffix is an urgent
/// proposal's description.
#[test]
fn a_description_of_only_the_proposer_suffix_is_accepted() {
    let t = tribe(Some(fast(7_500, false)));
    let proposer = t.members[0].clone();
    let (targets, functions, args) = t.set_value_actions(5);
    let description = with_suffix(&t.e, "", &proposer);
    let id = t
        .governor
        .propose_urgent(&targets, &functions, &args, &description, &proposer);
    assert!(t.governor.proposal_fast_track(&id).unwrap().urgent);
}

/// The normal pass rule needs both the quorum (For and Abstain) and more For
/// than Against: a tie at the quorum is Defeated, and so is a majority below
/// the quorum.
#[test]
fn a_tie_or_a_majority_below_the_quorum_is_defeated() {
    let t = tribe(None);
    // 10% of 10 members: a quorum of 1.
    let tie = t.make(t.set_value_actions(1), "Tie", false);
    t.open_voting(&tie);
    t.vote(&tie, 0, 1, 1);
    t.vote(&tie, 1, 2, 0);
    t.end_voting(&tie);
    assert_eq!(t.state(&tie), ProposalState::Defeated);

    // 50% of 10 members: a quorum of 5.
    t.governor.set_quorum_bps(&5_000);
    t.e.ledger().set_sequence_number(300);
    let few = t.make(t.set_value_actions(2), "Few", false);
    assert_eq!(t.info(&few).quorum, 5);
    t.open_voting(&few);
    t.vote(&few, 0, 3, 1);
    t.vote(&few, 3, 4, 2);
    t.end_voting(&few);
    assert_eq!(t.state(&few), ProposalState::Defeated);
}

/// Proposer suffixes at exactly their length: a description that is only a
/// suffix naming someone else is refused (`ProposerMismatch`), and one whose
/// marker is wrong does not count as a suffix for `propose_urgent`
/// (`UrgentNeedsProposer`).
#[test]
fn suffix_length_descriptions_are_checked_exactly() {
    let t = tribe(Some(fast(7_500, false)));
    let proposer = t.members[0].clone();
    let other = t.members[1].clone();
    let (targets, functions, args) = t.set_value_actions(6);
    let theirs = with_suffix(&t.e, "", &other);
    assert_eq!(
        t.governor
            .try_propose(&targets, &functions, &args, &theirs, &proposer)
            .err(),
        Some(Ok(CustomGovernorError::ProposerMismatch.into()))
    );
    let mut strkey = [0u8; 56];
    proposer.to_string().copy_into_slice(&mut strkey);
    let wrong_marker = String::from_str(
        &t.e,
        &std::format!("#PROPOSER={}", core::str::from_utf8(&strkey).unwrap()),
    );
    assert_eq!(
        t.governor
            .try_propose_urgent(&targets, &functions, &args, &wrong_marker, &proposer)
            .err(),
        Some(Ok(CustomGovernorError::UrgentNeedsProposer.into()))
    );
}

/// `proposal_snapshot` is the ledger before `propose`.
#[test]
fn the_proposal_snapshot_is_the_ledger_before_propose() {
    let t = tribe(None);
    t.e.ledger().set_sequence_number(321);
    let p = t.make(t.set_value_actions(3), "Snapshot", false);
    assert_eq!(t.governor.proposal_snapshot(&p.id), 320);
    assert_eq!(t.info(&p).vote_snapshot, 320);
}

/// Whether the last invocation published an event named `name` (its first
/// topic).
fn emitted(t: &Tribe, name: &str) -> bool {
    use soroban_sdk::xdr::{ContractEventBody, ScVal};
    t.last_events().iter().any(|event| {
        let ContractEventBody::V0(body) = &event.body;
        matches!(body.topics.first(), Some(ScVal::Symbol(s)) if s.0.as_slice() == name.as_bytes())
    })
}

/// Every settings change, `queue`, `launch`, and each vetoer step publishes
/// its event.
#[test]
fn each_governor_change_publishes_its_event() {
    let t = tribe_with(None, MEMBERS, false);
    t.governor.launch(&t.treasury.address);
    assert!(emitted(&t, "governor_launched"));
    t.treasury.launch(&t.treasury.address);
    t.governor.set_queue_delay(&(QUEUE_DELAY + 1));
    assert!(emitted(&t, "queue_delay_changed"));
    t.governor.set_voting_delay(&(VOTING_DELAY + 1));
    assert!(emitted(&t, "voting_delay_changed"));
    t.governor.set_voting_period(&(VOTING_PERIOD + 1));
    assert!(emitted(&t, "voting_period_changed"));
    t.governor.set_proposal_threshold(&2);
    assert!(emitted(&t, "proposal_threshold_changed"));
    t.governor.set_proposal_threshold(&1);
    t.governor.set_quorum_bps(&2_000);
    assert!(emitted(&t, "quorum_bps_changed"));

    let vetoer = Address::generate(&t.e);
    t.governor.set_vetoer(
        &Some(vetoer.clone()),
        &Some(t.e.ledger().timestamp() + 1_000),
    );
    assert!(emitted(&t, "vetoer_nominated"));
    t.governor.accept_vetoer();
    assert!(emitted(&t, "vetoer_changed"));

    let p = t.make(t.set_value_actions(4), "Queue", false);
    t.open_voting(&p);
    t.vote(&p, 0, 3, 1);
    t.end_voting(&p);
    t.queue(&p);
    assert!(emitted(&t, "proposal_queued"));
}

/// The packed proposal is 49 bytes: the web decoder
/// (`apps/web/src/lib/chain-reads/proposal-core.ts`) reads that layout.
#[test]
fn the_packed_proposal_is_49_bytes() {
    assert_eq!(crate::storage::PACKED_PROPOSAL_LEN, 49);
}

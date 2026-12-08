//! The supermajority fast track end to end (docs/designs/supermajority-fast-track.md):
//! a tribe the real Manager creates with the fast track on, an NQG tribe on the fast
//! track, a 0.6.1 Governor that upgrades and turns it on in one proposal, the default
//! network budget on the hot paths, and a randomised check of the safety rules.

use super::*;
use common::fast_track::{FastTrack, FAST_QUEUE_DELAY_MIN};
use nqg_votes::testutils::{NqgSourceMock, NqgSourceMockClient};
use nqg_votes::NqgVotesClient;
use soroban_sdk::{Map, I256};

const GOVERNOR_0_6_1: &[u8] = include_bytes!("../fixtures/governor-0.6.1-0772f78c.wasm");

fn no_modules() -> manager::LaunchConfig {
    manager::LaunchConfig {
        launch_auction: false,
        launch_marketplace: false,
    }
}

fn fast(threshold_bps: u32, early_decision: bool) -> FastTrack {
    FastTrack {
        threshold_bps,
        voting_delay: 300,
        voting_period: 600,
        queue_delay: FAST_QUEUE_DELAY_MIN,
        early_decision,
    }
}

fn manager_fast(threshold_bps: u32) -> manager::FastTrackSetting {
    manager::FastTrackSetting::On(manager::FastTrackConfig {
        threshold_bps,
        voting_delay: 300,
        voting_period: 600,
        queue_delay: FAST_QUEUE_DELAY_MIN,
        early_decision: false,
    })
}

/// `text` with the `#proposer=` suffix naming `proposer`, which urgent
/// proposals need.
fn with_suffix(e: &Env, text: &str, proposer: &Address) -> String {
    let mut strkey = [0u8; 56];
    proposer.to_string().copy_into_slice(&mut strkey);
    String::from_str(
        e,
        &std::format!("{text}#proposer={}", core::str::from_utf8(&strkey).unwrap()),
    )
}

struct Urgent {
    targets: Vec<Address>,
    functions: Vec<Symbol>,
    args: Vec<Vec<Val>>,
    hash: BytesN<32>,
    id: BytesN<32>,
}

fn propose_urgent(
    e: &Env,
    governor: &DaoGovernorContractClient,
    proposer: &Address,
    target: &TargetContractClient,
    value: u32,
    text: &str,
) -> Urgent {
    let targets = vec![e, target.address.clone()];
    let functions = vec![e, symbol_short!("set_value")];
    let args = vec![e, vec![e, value.into_val(e)]];
    let description = with_suffix(e, text, proposer);
    let hash = description_hash(e, &description);
    let id = governor.propose_urgent(&targets, &functions, &args, &description, proposer);
    Urgent {
        targets,
        functions,
        args,
        hash,
        id,
    }
}

/// A tribe the real Manager creates with the fast track on (75%) passes an
/// urgent proposal early, queues it with the fast delay, and runs it through the
/// real Treasury with only its own authorisation. Each step fits the network's
/// default budget.
#[test]
fn a_tribe_created_with_the_fast_track_on_runs_an_urgent_proposal() {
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
    let deployer = Address::generate(&e);
    let mut params = slug_params_with(&e, &deployer, 1, "fast-tribe", Vec::new(&e));
    params.initial_config.governance.fast_track = manager_fast(7_500);
    // Long normal timings, so the fast ones show.
    params.initial_config.governance.voting_delay = 86_400;
    params.initial_config.governance.voting_period = 3 * 86_400;
    params.initial_config.governance.queue_delay = 2 * 86_400;
    let dao = manager.create_dao(&params);
    let governor = DaoGovernorContractClient::new(&e, &dao.governor);
    let treasury = DaoTreasuryContractClient::new(&e, &dao.treasury);
    let token = DaoTokenContractClient::new(&e, &dao.token);
    assert_eq!(governor.fast_track(), Some(fast(7_500, false)));

    let members: std::vec::Vec<Address> = (0..4).map(|_| Address::generate(&e)).collect();
    for member in &members {
        token.mint(&deployer, member);
    }
    manager.launch_dao(&dao.token, &no_modules());
    e.ledger().set_sequence_number(200);

    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
    let start = e.ledger().timestamp();
    e.cost_estimate().budget().reset_default();
    let p = propose_urgent(&e, &governor, &members[0], &target, 7, "Pause sales now");
    // 4 members, one vote each (the deployer holds none): ceil(4 * 0.75) = 3.
    assert_eq!(governor.proposal_fast_track(&p.id).unwrap().fast_votes, 3);
    let info = governor.proposal(&p.id);
    assert_eq!(info.vote_start, start + 300);
    assert_eq!(info.vote_end, start + 300 + 600);

    e.ledger().set_timestamp(start + 300);
    for member in &members[..2] {
        e.cost_estimate().budget().reset_default();
        governor.cast_vote(&p.id, &1, &String::from_str(&e, ""), member);
    }
    assert_eq!(governor.proposal_state(&p.id), ProposalState::Active);
    e.cost_estimate().budget().reset_default();
    governor.cast_vote(&p.id, &1, &String::from_str(&e, ""), &members[2]);
    assert_eq!(governor.proposal_state(&p.id), ProposalState::Succeeded);
    // Voting has closed: the last member's vote is refused, not counted.
    assert!(governor
        .try_cast_vote(&p.id, &0, &String::from_str(&e, ""), &members[3])
        .is_err());

    e.cost_estimate().budget().reset_default();
    governor.queue(&p.targets, &p.functions, &p.args, &p.hash, &0, &members[0]);
    let eta = governor.proposal(&p.id).eta;
    assert_eq!(eta, start + 300 + FAST_QUEUE_DELAY_MIN as u64);
    e.ledger().set_timestamp(eta);
    e.set_auths(&[]);
    e.cost_estimate().budget().reset_default();
    treasury.execute(&p.targets, &p.functions, &p.args, &p.hash);
    e.mock_all_auths();
    assert_eq!(target.get_value(), 7);
    // About a day after the proposal, against six days on the normal path.
    assert!(eta - start < 86_400);
}

/// The members cancel a queued proposal by vote with an urgent proposal at the
/// threshold, in time, on a tribe the Manager created with the fast track on.
#[test]
fn an_urgent_cancellation_beats_a_queued_proposal() {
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
    let deployer = Address::generate(&e);
    let mut params = slug_params_with(&e, &deployer, 1, "fast-cancel", Vec::new(&e));
    params.initial_config.governance.fast_track = manager_fast(7_500);
    params.initial_config.governance.queue_delay = 2 * 86_400;
    let dao = manager.create_dao(&params);
    let governor = DaoGovernorContractClient::new(&e, &dao.governor);
    let treasury = DaoTreasuryContractClient::new(&e, &dao.treasury);
    let token = DaoTokenContractClient::new(&e, &dao.token);
    let members: std::vec::Vec<Address> = (0..4).map(|_| Address::generate(&e)).collect();
    for member in &members {
        token.mint(&deployer, member);
    }
    manager.launch_dao(&dao.token, &no_modules());
    e.ledger().set_sequence_number(200);
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));

    // A proposal one member passes at low turnout, queued for two days.
    let targets = vec![&e, target.address.clone()];
    let functions = vec![&e, symbol_short!("set_value")];
    let args = vec![&e, vec![&e, 666_u32.into_val(&e)]];
    let description = with_suffix(&e, "Drain", &members[0]);
    let hash = description_hash(&e, &description);
    let bad = governor.propose(&targets, &functions, &args, &description, &members[0]);
    let start = e.ledger().timestamp();
    e.ledger().set_timestamp(start + 300);
    governor.cast_vote(&bad, &1, &String::from_str(&e, ""), &members[0]);
    e.ledger().set_timestamp(start + 600);
    governor.queue(&targets, &functions, &args, &hash, &0, &members[0]);
    let bad_eta = governor.proposal(&bad).eta;

    // The rest respond with an urgent proposal that cancels it.
    e.ledger().set_sequence_number(300);
    let cancel_targets = vec![&e, governor.address.clone()];
    let cancel_functions = vec![&e, Symbol::new(&e, "veto")];
    let cancel_args = vec![
        &e,
        vec![
            &e,
            bad.clone().into_val(&e),
            treasury.address.clone().into_val(&e),
        ],
    ];
    let cancel_description = with_suffix(&e, "Cancel the drain", &members[1]);
    let cancel_hash = description_hash(&e, &cancel_description);
    let cancel = governor.propose_urgent(
        &cancel_targets,
        &cancel_functions,
        &cancel_args,
        &cancel_description,
        &members[1],
    );
    let vote_start = governor.proposal(&cancel).vote_start;
    e.ledger().set_timestamp(vote_start);
    // Three of four reach the 75% threshold, and voting closes.
    for member in &members[1..] {
        governor.cast_vote(&cancel, &1, &String::from_str(&e, ""), member);
    }
    governor.queue(
        &cancel_targets,
        &cancel_functions,
        &cancel_args,
        &cancel_hash,
        &0,
        &members[1],
    );
    let cancel_eta = governor.proposal(&cancel).eta;
    assert!(cancel_eta < bad_eta);
    e.ledger().set_timestamp(cancel_eta);
    e.set_auths(&[]);
    treasury.execute(
        &cancel_targets,
        &cancel_functions,
        &cancel_args,
        &cancel_hash,
    );
    e.mock_all_auths();
    assert_eq!(governor.proposal_state(&bad), ProposalState::Canceled);
    e.ledger().set_timestamp(bad_eta);
    assert!(treasury
        .try_execute(&targets, &functions, &args, &hash)
        .is_err());
    assert_eq!(target.get_value(), 0);
}

/// An NQG tribe on the fast track: the threshold is a share of the epoch's
/// total power, a member above it passes an urgent proposal early, and one
/// below it is Defeated whatever its majority.
#[test]
fn an_nqg_tribe_uses_the_fast_track_on_epoch_power() {
    const ONE: i128 = 1_000_000_000_000_000_000;
    const VOTE: u128 = 1_000_000_000;
    const DELAY: u64 = 3 * 300 + common::MIN_NQG_ACTIVATION_DELAY;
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
    let mut params = slug_params_with(&e, &deployer, 1, "fast-nqg", Vec::new(&e));
    params.initial_config.governance.vote_source =
        manager::VoteSource::Nqg(manager::NqgVoteConfig {
            source: nqg.address.clone(),
            decimals: 9,
            activation_delay: DELAY,
        });
    params.initial_config.governance.proposal_threshold = VOTE;
    params.initial_config.token_settings.transfers_locked = true;
    params.initial_config.governance.fast_track = manager_fast(6_000);
    let adapter = NqgVotesClient::new(&e, &manager.predict_vote_adapter(&deployer, &1));
    let dao = manager.create_dao(&params);
    let token = DaoTokenContractClient::new(&e, &dao.token);
    let alice = Address::generate(&e);
    let bob = Address::generate(&e);
    for member in [&deployer, &alice, &bob] {
        token.mint(&deployer, member);
    }
    let mut powers: Map<Address, I256> = Map::new(&e);
    powers.set(alice.clone(), I256::from_i128(&e, 7 * ONE));
    powers.set(bob.clone(), I256::from_i128(&e, 3 * ONE));
    nqg.set_voting_powers(&powers);
    let epoch = adapter.open_epoch(&false);
    while adapter.stage(&epoch, &40) > 0 {}
    e.ledger().set_timestamp(e.ledger().timestamp() + DELAY);
    adapter.activate(&epoch);
    manager.launch_dao(&dao.token, &no_modules());
    e.ledger().set_sequence_number(200);

    let governor = DaoGovernorContractClient::new(&e, &dao.governor);
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
    // 60% of 10 votes: 6 votes, in adapter units.
    let a = propose_urgent(&e, &governor, &alice, &target, 1, "Alice alone");
    assert_eq!(
        governor.proposal_fast_track(&a.id).unwrap().fast_votes,
        6 * VOTE
    );
    let b = propose_urgent(&e, &governor, &bob, &target, 2, "Bob alone");
    let start = governor.proposal(&a.id).vote_start;
    e.ledger().set_timestamp(start);
    governor.cast_vote(&a.id, &1, &String::from_str(&e, ""), &alice);
    assert_eq!(governor.proposal_state(&a.id), ProposalState::Succeeded);
    // Bob is the only voter on his: a majority of votes cast, below the threshold.
    governor.cast_vote(&b.id, &1, &String::from_str(&e, ""), &bob);
    e.ledger().set_timestamp(governor.proposal(&b.id).vote_end);
    assert_eq!(governor.proposal_state(&b.id), ProposalState::Defeated);
}

/// A tribe on the 0.6.1 Governor upgrades it and turns the fast track on in one
/// proposal: the new code runs from the next action. A normal proposal made
/// before the upgrade still runs after it, and an urgent one works at once.
#[test]
fn one_proposal_upgrades_a_0_6_1_governor_and_turns_the_fast_track_on() {
    use common::testutils::{MockManager, MockManagerClient};
    let e = Env::default();
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().set_sequence_number(100);
    e.ledger().set_timestamp(1_000);
    let mgr = MockManagerClient::new(&e, &e.register(MockManager, ()));
    let old_hash = e.deployer().upload_contract_wasm(GOVERNOR_0_6_1);
    let new_hash = upload_module_wasm(&e, "governor");
    mgr.register(&old_hash, &String::from_str(&e, "0.6.1"));
    mgr.register(&new_hash, &String::from_str(&e, "0.8.0"));
    mgr.approve(&old_hash, &new_hash);

    let owner = Address::generate(&e);
    let treasury_id = Address::generate(&e);
    let token_id = e.register(
        DaoTokenContract,
        (
            owner.clone(),
            treasury_id.clone(),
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
    e.register_at(
        &treasury_id,
        DaoTreasuryContract,
        (
            owner.clone(),
            governor_id.clone(),
            mgr.address.clone(),
            BytesN::from_array(&e, &[2u8; 32]),
        ),
    );
    let treasury = DaoTreasuryContractClient::new(&e, &treasury_id);
    e.register_at(
        &governor_id,
        GOVERNOR_0_6_1,
        (
            owner.clone(),
            token_id.clone(),
            treasury_id.clone(),
            300_u32,
            300_u32,
            300_u32,
            1_u128,
            1_000_u32,
            mgr.address.clone(),
            old_hash.clone(),
        ),
    );
    let governor = DaoGovernorContractClient::new(&e, &governor_id);
    let members: std::vec::Vec<Address> = (0..4).map(|_| Address::generate(&e)).collect();
    for member in &members {
        token.mint(&owner, member);
    }
    token.launch(&treasury_id, &Vec::new(&e));
    governor.launch(&treasury_id);
    treasury.launch(&treasury_id);
    e.ledger().set_sequence_number(200);
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));

    // A normal proposal, in flight across the upgrade.
    let t0 = e.ledger().timestamp();
    let p_targets = vec![&e, target.address.clone()];
    let p_functions = vec![&e, symbol_short!("set_value")];
    let p_args = vec![&e, vec![&e, 5_u32.into_val(&e)]];
    let p_description = String::from_str(&e, "In flight");
    let p_hash = description_hash(&e, &p_description);
    let p = governor.propose(
        &p_targets,
        &p_functions,
        &p_args,
        &p_description,
        &members[0],
    );

    // Upgrade and turn the fast track on, in one proposal.
    let config = fast(7_500, false);
    let u_targets = vec![&e, governor_id.clone(), governor_id.clone()];
    let u_functions = vec![
        &e,
        Symbol::new(&e, "upgrade"),
        Symbol::new(&e, "set_fast_track"),
    ];
    let u_args = vec![
        &e,
        vec![
            &e,
            old_hash.clone().into_val(&e),
            new_hash.clone().into_val(&e),
        ],
        vec![&e, Some(config.clone()).into_val(&e)],
    ];
    let u_description = String::from_str(&e, "Upgrade and turn on the fast track");
    let u_hash = description_hash(&e, &u_description);
    let u = governor.propose(
        &u_targets,
        &u_functions,
        &u_args,
        &u_description,
        &members[0],
    );
    e.ledger().set_timestamp(t0 + 301);
    for member in &members {
        governor.cast_vote(&p, &1, &String::from_str(&e, ""), member);
        governor.cast_vote(&u, &1, &String::from_str(&e, ""), member);
    }
    e.ledger().set_timestamp(t0 + 602);
    governor.queue(&u_targets, &u_functions, &u_args, &u_hash, &0, &members[0]);
    e.ledger().set_timestamp(t0 + 903);
    e.set_auths(&[]);
    treasury.execute(&u_targets, &u_functions, &u_args, &u_hash);
    e.mock_all_auths();
    assert_eq!(governor.wasm_hash(), new_hash);
    assert_eq!(governor.fast_track(), Some(config));

    // The proposal made on the old code still queues and runs on the new code.
    governor.queue(&p_targets, &p_functions, &p_args, &p_hash, &0, &members[0]);
    e.ledger().set_timestamp(governor.proposal(&p).eta);
    e.set_auths(&[]);
    treasury.execute(&p_targets, &p_functions, &p_args, &p_hash);
    e.mock_all_auths();
    assert_eq!(target.get_value(), 5);

    // And the fast track works at once.
    e.ledger().set_sequence_number(300);
    let fast_one = propose_urgent(
        &e,
        &governor,
        &members[1],
        &target,
        9,
        "Urgent after upgrade",
    );
    e.ledger()
        .set_timestamp(governor.proposal(&fast_one.id).vote_start);
    for member in &members[..3] {
        governor.cast_vote(&fast_one.id, &1, &String::from_str(&e, ""), member);
    }
    assert_eq!(
        governor.proposal_state(&fast_one.id),
        ProposalState::Succeeded
    );
}

/// A tiny deterministic generator, so a failure reproduces.
struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        self.0 >> 33
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

/// Random tribes, thresholds and votes. Whatever happens:
/// - a proposal that passes before its vote ends has For at least its
///   `fast_votes`, which is more than half the supply, so more than Against
///   could ever be;
/// - an urgent proposal that ends passes exactly when For reached `fast_votes`;
/// - a cancellation by vote runs exactly when its proposal reached its
///   threshold.
#[test]
fn random_votes_keep_the_fast_track_rules() {
    let mut rng = Lcg(0x5eed_fa57_7ac4);
    for round in 0..24 {
        let e = Env::default();
        e.mock_all_auths();
        e.cost_estimate().budget().reset_unlimited();
        e.ledger().set_sequence_number(100);
        e.ledger().set_timestamp(1_000);
        let members = 1 + rng.below(9) as usize;
        let bps = 5_001 + rng.below(5_000) as u32;
        let early = rng.below(2) == 1;
        let manager = Address::generate(&e);
        let zero = BytesN::from_array(&e, &[0u8; 32]);
        let (e, token, treasury, governor, target, minter) =
            setup_with(e.clone(), manager, zero.clone(), zero);
        let voters: std::vec::Vec<Address> = (0..members)
            .map(|_| {
                let voter = Address::generate(&e);
                token.mint(&minter, &voter);
                voter
            })
            .collect();
        governor.set_fast_track(&Some(fast(bps, early)));
        e.ledger().set_sequence_number(e.ledger().sequence() + 10);
        let supply = members as u128;

        // A target to cancel, queued on the normal path.
        let t_targets = vec![&e, target.address.clone()];
        let t_functions = vec![&e, symbol_short!("set_value")];
        let t_args = vec![&e, vec![&e, 1_u32.into_val(&e)]];
        let t_description = with_suffix(&e, "Target", &voters[0]);
        let t_hash = description_hash(&e, &t_description);
        let t = governor.propose(
            &t_targets,
            &t_functions,
            &t_args,
            &t_description,
            &voters[0],
        );
        let urgent = rng.below(2) == 1;
        let c_targets = vec![&e, governor.address.clone()];
        let c_functions = vec![&e, Symbol::new(&e, "veto")];
        let c_args = vec![
            &e,
            vec![
                &e,
                t.clone().into_val(&e),
                treasury.address.clone().into_val(&e),
            ],
        ];
        let c_description = with_suffix(&e, "Cancel", &voters[0]);
        let c_hash = description_hash(&e, &c_description);
        let c = if urgent {
            governor.propose_urgent(
                &c_targets,
                &c_functions,
                &c_args,
                &c_description,
                &voters[0],
            )
        } else {
            governor.propose(
                &c_targets,
                &c_functions,
                &c_args,
                &c_description,
                &voters[0],
            )
        };
        let record = governor.proposal_fast_track(&c);
        assert_eq!(record.is_some(), urgent || early, "round {round}");
        if let Some(record) = &record {
            assert!(record.fast_votes * 2 > supply, "round {round}");
        }

        e.ledger().set_timestamp(governor.proposal(&t).vote_start);
        governor.cast_vote(&t, &1, &String::from_str(&e, ""), &voters[0]);
        e.ledger().set_timestamp(governor.proposal(&c).vote_start);
        let (mut for_votes, mut against) = (0u128, 0u128);
        for voter in &voters {
            if governor.proposal_state(&c) != ProposalState::Active {
                // Decided early: it must have reached its threshold.
                let record = record.clone().expect("only a record decides early");
                assert!(for_votes >= record.fast_votes, "round {round}");
                assert!(for_votes > supply - for_votes, "round {round}");
                break;
            }
            let support = rng.below(3) as u32;
            governor.cast_vote(&c, &support, &String::from_str(&e, ""), voter);
            match support {
                1 => for_votes += 1,
                0 => against += 1,
                _ => {}
            }
        }
        let reached = record.as_ref().is_some_and(|r| for_votes >= r.fast_votes);
        let end = governor
            .proposal(&c)
            .vote_end
            .max(governor.proposal(&t).vote_end);
        e.ledger().set_timestamp(end);
        let state = governor.proposal_state(&c);
        if urgent {
            assert_eq!(state == ProposalState::Succeeded, reached, "round {round}");
        }
        if governor.proposal_state(&t) == ProposalState::Succeeded {
            governor.queue(&t_targets, &t_functions, &t_args, &t_hash, &0, &voters[0]);
        }
        if state == ProposalState::Succeeded {
            governor.queue(&c_targets, &c_functions, &c_args, &c_hash, &0, &voters[0]);
            e.ledger().set_timestamp(governor.proposal(&c).eta);
            e.set_auths(&[]);
            let ran = treasury
                .try_execute(&c_targets, &c_functions, &c_args, &c_hash)
                .is_ok();
            e.mock_all_auths();
            assert_eq!(
                ran, reached,
                "round {round}: cancel ran {ran}, reached {reached}"
            );
        }
        let _ = against;
    }
}

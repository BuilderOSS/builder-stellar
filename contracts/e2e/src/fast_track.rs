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

// ---------------------------------------------------------------------------
// The extended pass (docs/qa/contract-test-pass-2026-12.md): thresholds and
// rounding, early decision on and off, a legacy quorum above 5,000 bp, the
// fast queue delay's floor and cap, changes with proposals in flight, recovery
// proposals (GOV-04), and a 0.6.0 Governor upgraded with proposals in flight.
// ---------------------------------------------------------------------------

use super::scenario::{fast as fast300, gov_err, oz_err, Actions, Tribe};
use governor::CustomGovernorError;
use stellar_governance::governor::GovernorError;

const GOVERNOR_0_6_0: &[u8] = include_bytes!("../fixtures/governor-0.6.0-4e9764a2.wasm");

/// `fast_votes` is `ceil(supply × bps / 10,000)` at the snapshot: an urgent
/// proposal one vote short of it is Defeated whatever its majority, and one at
/// it is decided at once, closing the vote. Thresholds either side of a
/// rounding boundary land on different vote counts.
#[test]
fn urgent_proposals_at_and_around_the_threshold_round_up() {
    // (members, threshold_bps, fast_votes)
    let cases = [
        (10, 5_001, 6),
        (10, 5_999, 6),
        (10, 6_000, 6),
        (10, 6_001, 7),
        (3, 6_666, 2),
        (3, 6_667, 3),
        (4, 7_500, 3),
        (4, 7_501, 4),
        (7, 10_000, 7),
        (1, 5_001, 1),
        (2, 5_001, 2),
    ];
    for (n, bps, expected) in cases {
        let t = Tribe::with_fast(n, fast300(bps, false));
        let p = t.m(0).clone();
        let at = t.set_value(1, &p);
        let at_id = t.propose_urgent(&at, &p);
        let short = t.set_value(2, &p);
        let short_id = t.propose_urgent(&short, &p);
        let record = t.governor.proposal_fast_track(&at_id).unwrap();
        assert_eq!(record.fast_votes, expected, "{n} members at {bps} bp");
        assert!(record.urgent);
        // fast_votes is always more than half the supply.
        assert!(record.fast_votes * 2 > n as u128);

        t.open(&at_id);
        let voters: std::vec::Vec<usize> = (0..expected as usize).collect();
        t.vote(&short_id, 1, &voters[..voters.len() - 1]);
        for (i, &v) in voters.iter().enumerate() {
            assert_eq!(t.state(&at_id), ProposalState::Active, "{n}/{bps} vote {i}");
            t.vote(&at_id, 1, &[v]);
        }
        assert_eq!(t.state(&at_id), ProposalState::Succeeded, "{n}/{bps}");
        if (expected as usize) < n {
            assert_eq!(
                t.try_vote(&at_id, 0, t.m(expected as usize)).err().unwrap(),
                oz_err(GovernorError::ProposalNotActive)
            );
        }
        t.close(&short_id);
        assert_eq!(
            t.state(&short_id),
            ProposalState::Defeated,
            "{n}/{bps} short"
        );
    }
}

/// Early decision on: a normal proposal that reaches the threshold passes at
/// once and queues with the fast queue delay; one that passes by majority at
/// the end queues with the normal delay. Early decision off: a normal
/// proposal has no record, stays Active to the end however many vote For,
/// and queues with the normal delay. An urgent proposal always queues fast.
#[test]
fn early_decision_on_and_off_for_normal_proposals() {
    for early in [true, false] {
        let t = Tribe::with_fast(10, fast300(6_000, early));
        // A normal queue delay longer than the fast one (3,600 s).
        t.governor.set_queue_delay(&7_200);
        t.next_ledger(1);
        let p = t.m(0).clone();

        let all = t.set_value(1, &p);
        let all_id = t.propose(&all, &p);
        let majority = t.set_value(2, &p);
        let majority_id = t.propose(&majority, &p);
        let urgent = t.set_value(3, &p);
        let urgent_id = t.propose_urgent(&urgent, &p);
        assert_eq!(t.governor.proposal_fast_track(&all_id).is_some(), early);

        t.open(&all_id);
        for i in 0..10 {
            if t.state(&all_id) != ProposalState::Active {
                break;
            }
            t.vote(&all_id, 1, &[i]);
        }
        t.vote(&majority_id, 1, &[0, 1, 2, 3, 4]);
        t.vote(&majority_id, 0, &[5]);
        t.vote(&urgent_id, 1, &[0, 1, 2, 3, 4, 5]);
        let decided_at = t.e.ledger().timestamp();
        assert_eq!(
            t.state(&all_id),
            if early {
                ProposalState::Succeeded
            } else {
                ProposalState::Active
            }
        );
        assert_eq!(t.counts(&all_id).for_votes, if early { 6 } else { 10 });
        assert_eq!(t.state(&majority_id), ProposalState::Active);
        assert_eq!(t.state(&urgent_id), ProposalState::Succeeded);
        if early {
            t.queue(&all);
            assert_eq!(t.governor.proposal(&all_id).eta, decided_at + 3_600);
        }
        t.queue(&urgent);
        assert_eq!(t.governor.proposal(&urgent_id).eta, decided_at + 3_600);

        t.close(&majority_id);
        let end = t.e.ledger().timestamp();
        t.queue(&majority);
        assert_eq!(t.governor.proposal(&majority_id).eta, end + 7_200);
        if !early {
            t.queue(&all);
            assert_eq!(t.governor.proposal(&all_id).eta, end + 7_200);
        }
        for (a, id) in [
            (&all, &all_id),
            (&majority, &majority_id),
            (&urgent, &urgent_id),
        ] {
            t.ready(id);
            assert_eq!(t.execute(a), Ok(id.clone()));
        }
        // The urgent one ran last.
        assert_eq!(t.target.get_value(), 3);
    }
}

/// The fast queue delay is at least `FAST_QUEUE_DELAY_MIN` (one hour) when set,
/// and each fast timing is capped at its normal one when a proposal is made:
/// with a 300 s normal queue delay the fast one is 300 s. The record keeps the
/// delay fixed at `propose`, so later changes to either setting do not move a
/// proposal in flight.
#[test]
fn the_fast_queue_delay_floor_cap_and_record() {
    let t = Tribe::new(4);
    let p = t.m(0).clone();
    let max = common::MAX_GOVERNANCE_DELAY;
    let with = |f: &dyn Fn(&mut FastTrack)| {
        let mut c = fast300(7_500, false);
        f(&mut c);
        t.governor.try_set_fast_track(&Some(c)).err()
    };
    let timing = Some(gov_err(CustomGovernorError::InvalidFastTrackTiming));
    let bps = Some(gov_err(CustomGovernorError::InvalidFastTrackBps));
    assert_eq!(with(&|c| c.queue_delay = FAST_QUEUE_DELAY_MIN - 1), timing);
    assert_eq!(with(&|c| c.queue_delay = max + 1), timing);
    assert_eq!(with(&|c| c.voting_delay = 299), timing);
    assert_eq!(with(&|c| c.voting_period = max + 1), timing);
    assert_eq!(with(&|c| c.threshold_bps = 5_000), bps);
    assert_eq!(with(&|c| c.threshold_bps = 10_001), bps);
    assert_eq!(with(&|c| c.queue_delay = max), None);
    assert_eq!(with(&|c| c.threshold_bps = 10_000), None);
    assert_eq!(with(&|c| c.queue_delay = FAST_QUEUE_DELAY_MIN), None);

    // Capped at the normal timings (all 300 s in the fixture).
    let long = FastTrack {
        threshold_bps: 7_500,
        voting_delay: 86_400,
        voting_period: 86_400,
        queue_delay: 86_400,
        early_decision: false,
    };
    t.governor.set_fast_track(&Some(long.clone()));
    let effective = t.governor.fast_track_effective().unwrap();
    assert_eq!(
        (
            effective.voting_delay,
            effective.voting_period,
            effective.queue_delay
        ),
        (300, 300, 300)
    );
    t.next_ledger(1);
    let u = t.set_value(1, &p);
    let u_id = t.propose_urgent(&u, &p);
    let info = t.governor.proposal(&u_id);
    assert_eq!(info.vote_end - info.vote_start, 300);
    assert_eq!(
        t.governor
            .proposal_fast_track(&u_id)
            .unwrap()
            .fast_queue_delay,
        300
    );

    // With a two-day normal queue delay, the fast one is the floor's hour.
    t.governor.set_queue_delay(&172_800);
    t.governor.set_fast_track(&Some(fast300(7_500, false)));
    t.next_ledger(1);
    let v = t.set_value(2, &p);
    let v_id = t.propose_urgent(&v, &p);
    assert_eq!(
        t.governor
            .proposal_fast_track(&v_id)
            .unwrap()
            .fast_queue_delay,
        3_600
    );
    // Settings changed after propose: the record holds.
    t.governor.set_queue_delay(&300);
    t.governor.set_fast_track(&Some(long));
    t.open(&v_id);
    t.vote(&v_id, 1, &[0, 1, 2]);
    let now = t.e.ledger().timestamp();
    t.queue(&v);
    assert_eq!(t.governor.proposal(&v_id).eta, now + 3_600);
    // The older proposal keeps its 300 s.
    t.open(&u_id);
    t.vote(&u_id, 1, &[0, 1, 2]);
    let now = t.e.ledger().timestamp();
    t.queue(&u);
    assert_eq!(t.governor.proposal(&u_id).eta, now + 300);
}

/// Turning the fast track off, on, or retuning it never changes a proposal in
/// flight: an urgent proposal made while on still passes at its own
/// threshold after it is turned off; an early-decision proposal still
/// decides early; a proposal made while off never gets a record; and
/// `propose_urgent` fails `FastTrackOff` once it is off.
#[test]
fn changing_the_fast_track_leaves_proposals_in_flight_alone() {
    let t = Tribe::with_fast(10, fast300(6_000, true));
    let p = t.m(0).clone();
    let u = t.set_value(1, &p);
    let u_id = t.propose_urgent(&u, &p);
    let n = t.set_value(2, &p);
    let n_id = t.propose(&n, &p);
    // Retune to 90% by vote-equivalent admin call, then off.
    t.governor.set_fast_track(&Some(fast300(9_000, true)));
    assert_eq!(t.governor.proposal_fast_track(&u_id).unwrap().fast_votes, 6);
    t.governor.set_fast_track(&None);
    assert_eq!(
        t.try_propose_urgent(&t.set_value(3, &p), &p).err().unwrap(),
        gov_err(CustomGovernorError::FastTrackOff)
    );
    t.next_ledger(1);
    let off = t.set_value(4, &p);
    let off_id = t.propose(&off, &p);
    // On again with early decision: the proposal made while off has no record.
    t.governor.set_fast_track(&Some(fast300(6_000, true)));
    assert_eq!(t.governor.proposal_fast_track(&off_id), None);

    t.open(&u_id);
    t.vote(&u_id, 1, &[0, 1, 2, 3, 4, 5]);
    t.vote(&n_id, 1, &[0, 1, 2, 3, 4, 5]);
    t.open(&off_id);
    t.vote(&off_id, 1, &[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert_eq!(t.state(&u_id), ProposalState::Succeeded);
    assert_eq!(t.state(&n_id), ProposalState::Succeeded);
    assert_eq!(t.state(&off_id), ProposalState::Active);
    for a in [&u, &n] {
        t.queue(a);
    }
    t.ready(&n_id);
    assert_eq!(t.execute(&u), Ok(u_id));
    assert_eq!(t.execute(&n), Ok(n_id));
    t.close(&off_id);
    assert_eq!(t.state(&off_id), ProposalState::Succeeded);
}

/// GOV-04: while a migration is due, a recovery proposal (only `upgrade` and
/// `migrate` on the Governor or Treasury) gets no fast-track record even with
/// early decision on, cannot be made urgent, and so never passes early. Any
/// other proposal, and an empty one, is refused. Running the recovery
/// proposal migrates, and normal proposals work again.
#[test]
fn recovery_proposals_never_pass_early() {
    let t = Tribe::with_fast(4, fast300(5_001, true));
    let p = t.m(0).clone();
    t.set_layout(governor::STORAGE_VERSION - 1);
    let r = Actions::new(&t.e, t.text("Recover", &p)).call(
        &t.e,
        &t.governor.address,
        "migrate",
        Vec::new(&t.e),
    );
    assert_eq!(
        t.try_propose_urgent(&r, &p).err().unwrap(),
        gov_err(CustomGovernorError::StorageVersionMismatch)
    );
    assert_eq!(
        t.try_propose(&t.set_value(1, &p), &p).err().unwrap(),
        gov_err(CustomGovernorError::StorageVersionMismatch)
    );
    assert_eq!(
        t.try_propose(&Actions::new(&t.e, t.text("Empty", &p)), &p)
            .err()
            .unwrap(),
        gov_err(CustomGovernorError::StorageVersionMismatch)
    );
    let r_id = t.propose(&r, &p);
    assert_eq!(t.governor.proposal_fast_track(&r_id), None);
    t.open(&r_id);
    t.vote(&r_id, 1, &[0, 1, 2, 3]);
    assert_eq!(t.state(&r_id), ProposalState::Active);
    t.close(&r_id);
    let end = t.e.ledger().timestamp();
    t.queue(&r);
    assert_eq!(t.governor.proposal(&r_id).eta, end + 300);
    t.ready(&r_id);
    assert_eq!(t.execute(&r), Ok(r_id));
    assert_eq!(t.governor.storage_version(), governor::STORAGE_VERSION);
    // Back to normal: an early-decision proposal decides early again.
    t.next_ledger(1);
    let a = t.set_value(5, &p);
    let a_id = t.propose(&a, &p);
    assert!(t.governor.proposal_fast_track(&a_id).is_some());
    t.open(&a_id);
    t.vote(&a_id, 1, &[0, 1, 2]);
    assert_eq!(t.state(&a_id), ProposalState::Succeeded);
}

/// A tribe on the 0.6.0 Governor with an 80% quorum (allowed then) upgrades
/// and turns the fast track on (60%, early decision) in one proposal, with
/// proposals in flight:
/// - the legacy quorum is kept, and `set_quorum_bps` now refuses it;
/// - a proposal made on 0.6.0 has no record: it never decides early, and if
///   it is a veto it cannot run now that the fast track is on;
/// - an urgent proposal must meet the legacy quorum too: For at the
///   threshold is not enough until Abstain makes up the quorum.
#[test]
fn a_0_6_0_governor_with_a_legacy_quorum_upgrades_with_proposals_in_flight() {
    let (t, mgr, old_hash) = Tribe::on_release(GOVERNOR_0_6_0, 8_000, 10);
    let new_hash = upload_module_wasm(&t.e, "governor");
    mgr.register(&new_hash, &String::from_str(&t.e, "0.8.0"));
    mgr.approve(&old_hash, &new_hash);
    let p = t.m(0).clone();
    let all: std::vec::Vec<usize> = (0..10).collect();

    // In flight on 0.6.0: a spend, and a veto of it.
    let spend = t.set_value(7, &p);
    let spend_id = t.propose(&spend, &p);
    let config = fast300(6_000, true);
    let up = t.and_set_fast(
        t.blank("Upgrade and turn on", &p).call(
            &t.e,
            &t.governor.address,
            "upgrade",
            vec![
                &t.e,
                old_hash.clone().into_val(&t.e),
                new_hash.clone().into_val(&t.e),
            ],
        ),
        Some(config.clone()),
    );
    let up_id = t.propose(&up, &p);
    t.open(&up_id);
    t.vote(&up_id, 1, &all);
    t.vote(&spend_id, 1, &all);
    t.close(&up_id);
    t.queue(&spend);
    let veto = t.veto_of(&spend_id, &p);
    let veto_id = t.propose(&veto, &p);
    t.queue(&up);
    t.ready(&up_id);
    assert_eq!(t.execute(&up), Ok(up_id));
    assert_eq!(t.governor.wasm_hash(), new_hash);
    assert_eq!(t.governor.fast_track(), Some(config));
    assert_eq!(t.governor.quorum_bps(), 8_000);
    assert_eq!(
        t.governor.try_set_quorum_bps(&8_000).err().unwrap(),
        gov_err(CustomGovernorError::InvalidQuorumBps)
    );

    // The veto made on 0.6.0 has no record: all ten For, never early, and it
    // cannot cancel now that the fast track is on.
    assert_eq!(t.governor.proposal_fast_track(&veto_id), None);
    t.open(&veto_id);
    t.vote(&veto_id, 1, &all);
    assert_eq!(t.state(&veto_id), ProposalState::Active);
    t.close(&veto_id);
    t.queue(&veto);
    t.ready(&veto_id);
    assert_eq!(
        t.execute(&veto),
        Err(gov_err(CustomGovernorError::VetoNotFastTrack))
    );
    assert_eq!(t.execute(&spend), Ok(spend_id));
    assert_eq!(t.target.get_value(), 7);

    // Urgent after the upgrade: quorum 8 of 10, fast_votes 6.
    t.next_ledger(1);
    let u = t.set_value(8, &p);
    let u_id = t.propose_urgent(&u, &p);
    assert_eq!(t.governor.proposal(&u_id).quorum, 8);
    assert_eq!(t.governor.proposal_fast_track(&u_id).unwrap().fast_votes, 6);
    t.open(&u_id);
    t.vote(&u_id, 1, &[0, 1, 2, 3, 4, 5, 6]);
    t.vote(&u_id, 0, &[7]);
    assert_eq!(t.state(&u_id), ProposalState::Active);
    t.vote(&u_id, 2, &[8]);
    assert_eq!(t.state(&u_id), ProposalState::Succeeded);
    // Another urgent one ends with For above the threshold but short of the
    // quorum: Defeated.
    let w = t.set_value(9, &p);
    let w_id = t.propose_urgent(&w, &p);
    t.open(&w_id);
    t.vote(&w_id, 1, &[0, 1, 2, 3, 4, 5, 6]);
    t.close(&w_id);
    assert_eq!(t.state(&w_id), ProposalState::Defeated);
}

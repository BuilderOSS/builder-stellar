//! A tribe that votes with Neural Quorum Governance scores, end to end
//! (docs/designs/nqg-compatibility.md): the Manager deploys an `NqgVotes`
//! adapter at `create_dao` (or an approved one is named), gating
//! by the real locked Token, synced from an NQG source, and voting through
//! the real Governor. A new epoch activated mid-vote leaves the open proposal on
//! the epoch it snapshotted.

use super::*;
use manager::ManagerError as M;
use nqg_votes::testutils::{NqgSourceMock, NqgSourceMockClient};
use nqg_votes::{NqgVotes, NqgVotesClient, NqgVotesError};
use soroban_sdk::{Map, I256};

/// 10^18: a score of 1.0 in NQG units.
const ONE: i128 = 1_000_000_000_000_000_000;
/// 10^9: a score of 1.0 in adapter units.
const VOTE: u128 = 1_000_000_000;
/// The shortest delay the Manager accepts for these tribes: the Governor's
/// whole cycle (voting delay, voting period and queue delay, 300 seconds
/// each in `slug_params_with`) plus one day.
const DELAY: u64 = 3 * 300 + common::MIN_NQG_ACTIVATION_DELAY;

fn scores(e: &Env, entries: &[(&Address, i128)]) -> Map<Address, I256> {
    let mut map = Map::new(e);
    for (a, p) in entries {
        map.set((*a).clone(), I256::from_i128(e, *p));
    }
    map
}

fn no_modules() -> manager::LaunchConfig {
    manager::LaunchConfig {
        launch_auction: false,
        launch_marketplace: false,
    }
}

fn sync(e: &Env, adapter: &NqgVotesClient) {
    let id = adapter.open_epoch(&false);
    while adapter.stage(&id, &40) > 0 {}
    e.ledger().set_timestamp(e.ledger().timestamp() + DELAY);
    adapter.activate(&id);
}

/// Upload the built `nqg_votes` WASM, register it as `NqgVotes`, and make it
/// the implementation NQG tribes get. Returns its hash.
fn register_nqg_votes(e: &Env, manager: &ManagerContractClient) -> BytesN<32> {
    let hash = upload_module_wasm(e, "nqg_votes");
    manager.register_implementation(
        &String::from_str(e, "NqgVotes"),
        &String::from_str(e, "0.1.0"),
        &hash,
    );
    manager.set_current_nqg_votes(&hash);
    hash
}

fn nqg_choice(source: &Address, activation_delay: u64) -> manager::VoteSource {
    manager::VoteSource::Nqg(manager::NqgVoteConfig {
        source: source.clone(),
        decimals: 9,
        activation_delay,
    })
}

#[test]
fn nqg_tribe_votes_on_frozen_epoch_scores() {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_sequence_number(100);
    e.ledger().set_timestamp(1_000);
    e.cost_estimate().budget().reset_unlimited();

    let manager_id = e.register(
        ManagerContract,
        (
            Address::generate(&e),
            BytesN::from_array(&e, &[0; 32]),
            String::from_str(&e, "0.1.0"),
            TEST_UPGRADE_DELAY,
        ),
    );
    let manager = ManagerContractClient::new(&e, &manager_id);
    register_factory(&e, &manager);

    // The Manager deploys the adapter: NQG is chosen at creation, from the
    // registered NqgVotes implementation, with no per-tribe approval.
    let nqg_hash = register_nqg_votes(&e, &manager);
    let deployer = Address::generate(&e);
    let nqg = NqgSourceMockClient::new(
        &e,
        &e.register(NqgSourceMock, (Address::generate(&e), 1u32)),
    );
    let mut params = slug_params_with(&e, &deployer, 1, "nqg-tribe", Vec::new(&e));
    params.initial_config.governance.vote_source = nqg_choice(&nqg.address, DELAY);
    params.initial_config.governance.proposal_threshold = VOTE; // a score of 1.0
    assert_eq!(
        manager.try_create_dao(&params),
        Err(Ok(M::VoteSourceNeedsLockedToken))
    );
    params.initial_config.token_settings.transfers_locked = true;
    let adapter_id = manager.predict_vote_adapter(&deployer, &1);
    let dao = manager.create_dao(&params);
    let adapter = NqgVotesClient::new(&e, &adapter_id);
    assert_eq!(
        adapter_id.executable(),
        Some(soroban_sdk::Executable::Wasm(nqg_hash))
    );
    let config = adapter.config();
    assert_eq!(config.membership_token, dao.token);
    assert_eq!(config.admin, dao.treasury);
    assert_eq!(config.source, nqg.address);
    assert!(!manager.is_vote_source_approved(&adapter_id));

    let token = DaoTokenContractClient::new(&e, &dao.token);
    let alice = Address::generate(&e);
    let bob = Address::generate(&e);
    let carol = Address::generate(&e);
    let outsider = Address::generate(&e); // scored by NQG, not a member
    for member in [&deployer, &alice, &bob, &carol] {
        token.mint(&deployer, member);
    }

    // No epoch yet: launching would leave no one able to propose.
    assert_eq!(
        manager.try_launch_dao(&dao.token, &no_modules()),
        Err(Ok(M::LaunchSupplyZero))
    );
    nqg.set_voting_powers(&scores(
        &e,
        &[
            (&alice, 6 * ONE),
            (&bob, 4 * ONE),
            (&carol, -2 * ONE),
            (&outsider, 50 * ONE),
        ],
    ));
    sync(&e, &adapter);
    manager.launch_dao(&dao.token, &no_modules());

    e.ledger().set_sequence_number(200);
    let start = e.ledger().timestamp();
    let governor = DaoGovernorContractClient::new(&e, &dao.governor);
    let treasury = DaoTreasuryContractClient::new(&e, &dao.treasury);
    assert_eq!(governor.vote_source(), adapter.address);
    assert_eq!(adapter.get_total_supply(), 10 * VOTE); // the outsider is gated out

    // Round 2 is copied before the proposal and activates during its vote,
    // making Bob decisive if it were counted.
    nqg.set_current_round(&2);
    nqg.set_voting_powers(&scores(&e, &[(&alice, 6 * ONE), (&bob, 100 * ONE)]));
    let epoch2 = adapter.open_epoch(&false);
    adapter.stage(&epoch2, &40);
    // The proposal is created near the end of the activation delay.
    let proposed_at = start + DELAY - 300;
    e.ledger().set_timestamp(proposed_at);

    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
    let targets = vec![&e, target.address.clone()];
    let functions = vec![&e, symbol_short!("set_value")];
    let args = proposal_args(&e);
    let description = String::from_str(&e, "NQG-weighted proposal");
    let desc_hash = description_hash(&e, &description);

    // A member without a score, and a non-member with one, cannot propose.
    assert!(governor
        .try_propose(&targets, &functions, &args, &description, &deployer)
        .is_err());
    assert!(governor
        .try_propose(&targets, &functions, &args, &description, &outsider)
        .is_err());
    let proposal_id = governor.propose(&targets, &functions, &args, &description, &alice);
    assert_eq!(governor.proposal(&proposal_id).quorum, VOTE); // ceil(10 votes × 10%)

    e.ledger().set_sequence_number(201);
    e.ledger().set_timestamp(proposed_at + 301);
    adapter.activate(&epoch2);
    e.ledger().set_sequence_number(202);
    assert_eq!(adapter.get_votes(&bob), 100 * VOTE);

    assert!(governor
        .try_cast_vote(&proposal_id, &1, &String::from_str(&e, ""), &outsider)
        .is_err());
    assert!(governor
        .try_cast_vote(&proposal_id, &1, &String::from_str(&e, ""), &carol)
        .is_err());
    governor.cast_vote(&proposal_id, &1, &String::from_str(&e, "yes"), &alice);
    governor.cast_vote(&proposal_id, &0, &String::from_str(&e, "no"), &bob);

    // Counted on epoch 1: 6 for, 4 against.
    e.ledger().set_timestamp(proposed_at + 601);
    assert_eq!(
        governor.proposal_state(&proposal_id),
        ProposalState::Succeeded
    );
    governor.queue(&targets, &functions, &args, &desc_hash, &0, &alice);
    e.ledger().set_timestamp(proposed_at + 901);
    e.set_auths(&[]);
    treasury.execute(&targets, &functions, &args, &desc_hash);
    assert_eq!(target.get_value(), 42);
}

#[test]
fn unlocking_the_token_stops_nqg_syncs() {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_sequence_number(100);
    e.cost_estimate().budget().reset_unlimited();
    let manager_id = e.register(
        ManagerContract,
        (
            Address::generate(&e),
            BytesN::from_array(&e, &[0; 32]),
            String::from_str(&e, "0.1.0"),
            TEST_UPGRADE_DELAY,
        ),
    );
    let manager = ManagerContractClient::new(&e, &manager_id);
    register_factory(&e, &manager);
    let deployer = Address::generate(&e);
    let predicted = manager.predict_addresses(&deployer, &1);
    let nqg = NqgSourceMockClient::new(
        &e,
        &e.register(NqgSourceMock, (Address::generate(&e), 1u32)),
    );
    let adapter = NqgVotesClient::new(
        &e,
        &e.register(
            NqgVotes,
            (
                &nqg.address,
                &predicted.token,
                &predicted.treasury,
                9u32,
                DELAY,
                String::from_str(&e, "NQG"),
            ),
        ),
    );
    manager.approve_vote_source(&adapter.address, &true, &String::from_str(&e, "NQG"));
    let mut params = slug_params_with(&e, &deployer, 1, "nqg-unlock", Vec::new(&e));
    params.initial_config.governance.vote_source =
        manager::VoteSource::Approved(adapter.address.clone());
    params.initial_config.token_settings.transfers_locked = true;
    let dao = manager.create_dao(&params);
    let token = DaoTokenContractClient::new(&e, &dao.token);
    token.mint(&deployer, &deployer);
    nqg.set_voting_powers(&scores(&e, &[(&deployer, ONE)]));

    // Unlocked in Setup: the adapter refuses to stage, and the Manager to launch.
    token.set_transfers_locked(&false);
    let id = adapter.open_epoch(&false);
    assert_eq!(
        adapter.try_stage(&id, &40),
        Err(Ok(NqgVotesError::MembershipUnlocked))
    );
    token.set_transfers_locked(&true);
    adapter.stage(&id, &40);
    e.ledger().set_timestamp(e.ledger().timestamp() + DELAY);
    adapter.activate(&id);
    token.set_transfers_locked(&false);
    assert_eq!(
        manager.try_launch_dao(&dao.token, &no_modules()),
        Err(Ok(M::VoteSourceNeedsLockedToken))
    );
    token.set_transfers_locked(&true);
    manager.launch_dao(&dao.token, &no_modules());
}

#[test]
fn revoking_nqg_votes_blocks_a_pending_nqg_tribe() {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_sequence_number(100);
    e.cost_estimate().budget().reset_unlimited();
    let manager_id = e.register(
        ManagerContract,
        (
            Address::generate(&e),
            BytesN::from_array(&e, &[0; 32]),
            String::from_str(&e, "0.1.0"),
            TEST_UPGRADE_DELAY,
        ),
    );
    let manager = ManagerContractClient::new(&e, &manager_id);
    register_factory(&e, &manager);
    let hash = register_nqg_votes(&e, &manager);
    let nqg = NqgSourceMockClient::new(
        &e,
        &e.register(NqgSourceMock, (Address::generate(&e), 1u32)),
    );
    let deployer = Address::generate(&e);
    let mut params = slug_params_with(&e, &deployer, 1, "nqg-revoked", Vec::new(&e));
    params.initial_config.governance.vote_source = nqg_choice(&nqg.address, DELAY);
    params.initial_config.token_settings.transfers_locked = true;
    let dao = manager.create_dao(&params);
    let adapter = NqgVotesClient::new(&e, &manager.predict_vote_adapter(&deployer, &1));
    DaoTokenContractClient::new(&e, &dao.token).mint(&deployer, &deployer);
    nqg.set_voting_powers(&scores(&e, &[(&deployer, ONE)]));
    sync(&e, &adapter);

    // Revoked between create and launch: the adapter's code is no longer
    // accepted, as a withdrawn approval would not be.
    manager.revoke_implementation(&hash);
    assert_eq!(
        manager.try_launch_dao(&dao.token, &no_modules()),
        Err(Ok(M::VoteSourceNotApproved))
    );
}

#[test]
fn launch_refuses_nqg_code_with_another_admin() {
    // A hand-deployed NqgVotes adapter whose admin is not the Treasury, approved
    // and then withdrawn: its registered code alone must not let the tribe launch.
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_sequence_number(100);
    e.cost_estimate().budget().reset_unlimited();
    let manager_id = e.register(
        ManagerContract,
        (
            Address::generate(&e),
            BytesN::from_array(&e, &[0; 32]),
            String::from_str(&e, "0.1.0"),
            TEST_UPGRADE_DELAY,
        ),
    );
    let manager = ManagerContractClient::new(&e, &manager_id);
    register_factory(&e, &manager);
    let hash = register_nqg_votes(&e, &manager);
    let nqg = NqgSourceMockClient::new(
        &e,
        &e.register(NqgSourceMock, (Address::generate(&e), 1u32)),
    );
    let deployer = Address::generate(&e);
    let predicted = manager.predict_addresses(&deployer, &1);
    let outsider_admin = Address::generate(&e);
    let adapter_id = e
        .deployer()
        .with_address(Address::generate(&e), BytesN::from_array(&e, &[9; 32]))
        .deploy_contract(
            soroban_sdk::ContractExecutable::Wasm(hash),
            (
                nqg.address.clone(),
                predicted.token.clone(),
                outsider_admin,
                9u32,
                DELAY,
                String::from_str(&e, "hand-deployed"),
            ),
        );
    let name = String::from_str(&e, "hand-deployed NQG");
    manager.approve_vote_source(&adapter_id, &true, &name);
    let mut params = slug_params_with(&e, &deployer, 1, "nqg-other-admin", Vec::new(&e));
    params.initial_config.governance.vote_source =
        manager::VoteSource::Approved(adapter_id.clone());
    params.initial_config.token_settings.transfers_locked = true;
    let dao = manager.create_dao(&params);
    DaoTokenContractClient::new(&e, &dao.token).mint(&deployer, &deployer);
    nqg.set_voting_powers(&scores(&e, &[(&deployer, ONE)]));
    sync(&e, &NqgVotesClient::new(&e, &adapter_id));

    manager.approve_vote_source(&adapter_id, &false, &name);
    assert_eq!(
        manager.try_launch_dao(&dao.token, &no_modules()),
        Err(Ok(M::VoteSourceNotApproved))
    );
}

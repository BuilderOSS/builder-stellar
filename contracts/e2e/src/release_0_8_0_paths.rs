//! Governor 0.8.0 reached in place from every earlier Governor build a tribe runs, not only from
//! 0.7.0: the two 0.4.0 builds (`8bc3a922…`, the dev Manager's, and `41ad48e8…`, production's
//! before release 0.5.0), 0.6.0 (`4e9764a2…`), and 0.6.1 (`0772f78c…`). The 0.7.0 path is
//! `release_0_8_0_upgrades_0_7_0_in_place` in the parent module.
//!
//! Each test builds a tribe on the Manager and the seven modules of its release, byte for byte
//! (`fixtures/README.md`), and gives it live state on the old Governor: an executed proposal that
//! changes its settings, a defeated one, and one still Active with votes cast. Its Manager then
//! moves, one release at a time, through every later Manager build to this checkout's 0.8.0
//! Manager, which registers Governor 0.8.0 and approves the one path `old → 0.8.0`. The tribe
//! upgrades its Governor by its own proposal through its own (old) Treasury, and only its
//! Governor: the other six modules keep their release's code, as a tribe that takes only this
//! upgrade would.
//!
//! After the upgrade the Governor reports 0.8.0, every old proposal keeps its state and tally,
//! the open proposal is voted, queued, and executed on the new code, the settings are unchanged,
//! the fast track and the vetoer read as unset (keys the old code never wrote), and the tribe can
//! turn the fast track on, pass an urgent proposal, and name a vetoer who vetoes. These are the
//! `approve_upgrade` steps that docs/plans/release-dev-contracts-0.8.0.md lists as proven. None of
//! them approves a path back from 0.8.0 (GOV-06).
//!
//! An NQG tribe created on 0.6.1 upgrades its Governor too, and its votes are still weighed at
//! the lesser of the snapshot and the ledger before the vote (VS-01) through its 0.6.1 adapter.
//!
//! Build the WASMs first (`stellar contract build`).

use super::*;
use nqg_votes::testutils::{NqgSourceMock, NqgSourceMockClient};

mod prod_manager_040 {
    soroban_sdk::contractimport!(file = "fixtures/manager-0.4.0-f5b32ab1.wasm");
}

mod dev_manager_040 {
    soroban_sdk::contractimport!(file = "fixtures/manager-0.4.0-ab1d0d17.wasm");
}

mod manager_060 {
    soroban_sdk::contractimport!(file = "fixtures/manager-0.6.0-76937cc1.wasm");
}

mod manager_061 {
    soroban_sdk::contractimport!(file = "fixtures/manager-0.6.1-13fa94e6.wasm");
}

mod nqg_061 {
    soroban_sdk::contractimport!(file = "fixtures/nqg_votes-0.6.1-51183a4e.wasm");
}

/// The Manager's notice in these tests, in ledgers. The real notice is tested in each release's
/// own file; a short one keeps the walk through five Manager releases quick.
const NOTICE: u32 = 10;

/// The tribe's voting period after its first proposal, long enough that a proposal opened before
/// the Governor's upgrade is still open after the proposal that upgrades it has run.
const LONG_PERIOD: u32 = 3_000;
/// Its quorum and queue delay after that proposal.
const RAISED_QUORUM: u32 = 1_500;
const LONGER_QUEUE: u32 = 600;

/// A Manager build, as a step in the walk to 0.8.0.
struct ManagerStep {
    wasm: &'static [u8],
    /// The label it is registered under.
    version: &'static str,
}

const M_DEV_040: ManagerStep = ManagerStep {
    wasm: dev_manager_040::WASM,
    // Production registered this build as 0.5.0 (`release_0_5_0.rs`).
    version: "0.5.0",
};
const M_060: ManagerStep = ManagerStep {
    wasm: manager_060::WASM,
    version: "0.6.0",
};
const M_061: ManagerStep = ManagerStep {
    wasm: manager_061::WASM,
    version: "0.6.1",
};
const M_070: ManagerStep = ManagerStep {
    wasm: old_manager::WASM,
    version: "0.7.0",
};

/// A tribe's four contracts that matter here.
struct Tribe {
    token: Address,
    metadata: Address,
    governor: Address,
    treasury: Address,
}

/// One earlier Governor build and the release it shipped with.
struct Source {
    /// The registry label of the release.
    version: &'static str,
    /// The Manager that created its tribes, and the Manager builds released after it, in order.
    manager: &'static [u8],
    later: &'static [ManagerStep],
    /// The seven modules, in the order of `CurrentImplementations`.
    modules: [&'static [u8]; 7],
    /// The Governor's hash, from `fixtures/README.md`.
    governor_hash: &'static str,
    create: fn(&Env, &Address, &Address) -> Tribe,
    launch: fn(&Env, &Address, &Address),
}

const TOKEN_040: &[u8] = include_bytes!("../fixtures/token-0.4.0-3f36abc9.wasm");
const AUCTION_040: &[u8] = include_bytes!("../fixtures/auction-0.4.0-8130c851.wasm");
const TREASURY_040: &[u8] = include_bytes!("../fixtures/treasury-0.4.0-597a9e04.wasm");
const MARKETPLACE_040: &[u8] = include_bytes!("../fixtures/marketplace-0.4.0-f28ebc99.wasm");
const MINTER_040: &[u8] = include_bytes!("../fixtures/minter-0.4.0-e1c18db9.wasm");

/// Defines `create` and `launch` for a Manager fixture module: a token-weighted tribe with no
/// optional modules. `$vote_source` is the field each release's `GovernanceConfig` adds, if any.
macro_rules! old_tribe {
    ($create:ident, $launch:ident, $m:ident $(, $vote_source:expr)?) => {
        fn $create(e: &Env, manager: &Address, founder: &Address) -> Tribe {
            let dao = $m::Client::new(e, manager).create_dao(&$m::DaoCreationParams {
                deployer: founder.clone(),
                nonce: 1,
                launch_admin: founder.clone(),
                initial_config: $m::InitialDaoConfigValues {
                    token_name: s(e, "Path Tribe"),
                    token_symbol: s(e, "PATH"),
                    profile: s(e, r#"{"v":1,"description":"Governor 0.8.0 upgrade path"}"#),
                    renderer_base: s(e, "https://example.com/render/"),
                    slug: s(e, "path-live"),
                    governance: $m::GovernanceConfig {
                        voting_delay: 300,
                        voting_period: 300,
                        queue_delay: 300,
                        proposal_threshold: 1,
                        quorum_bps: 1000,
                        $(vote_source: $vote_source,)?
                    },
                    modules: Vec::new(e),
                    token_settings: $m::TokenSettings {
                        dao_recovery: false,
                        members_only_delegation: false,
                        transfers_locked: false,
                    },
                    transfer_agents: Vec::new(e),
                },
            });
            Tribe {
                token: dao.token,
                metadata: dao.metadata,
                governor: dao.governor,
                treasury: dao.treasury,
            }
        }

        fn $launch(e: &Env, manager: &Address, token: &Address) {
            $m::Client::new(e, manager).launch_dao(
                token,
                &$m::LaunchConfig {
                    launch_auction: false,
                    launch_marketplace: false,
                },
            );
        }
    };
}

old_tribe!(create_prod_040, launch_prod_040, prod_manager_040);
old_tribe!(create_dev_040, launch_dev_040, dev_manager_040, None);
old_tribe!(
    create_060,
    launch_060,
    manager_060,
    manager_060::VoteSource::Token
);
old_tribe!(
    create_061,
    launch_061,
    manager_061,
    manager_061::VoteSource::Token
);

/// Production before release 0.5.0: Governor and Metadata of their own, the other five modules the
/// same code as the dev Manager's 0.4.0 (`release_0_5_0.rs`).
const PROD_040: Source = Source {
    version: "0.4.0",
    manager: prod_manager_040::WASM,
    later: &[M_DEV_040, M_060, M_061, M_070],
    modules: [
        TOKEN_040,
        include_bytes!("../fixtures/metadata-0.4.0-44a0c4b6.wasm"),
        AUCTION_040,
        include_bytes!("../fixtures/governor-0.4.0-41ad48e8.wasm"),
        TREASURY_040,
        MARKETPLACE_040,
        MINTER_040,
    ],
    governor_hash: "41ad48e8fdbe4a4229ce7821fd207c1c7d06033a24e6bfa09efeb74a02b054dd",
    create: create_prod_040,
    launch: launch_prod_040,
};

/// The dev Manager before release 0.6.0, the code 58 dev tribes' Governors still run.
const DEV_040: Source = Source {
    version: "0.4.0",
    manager: dev_manager_040::WASM,
    later: &[M_060, M_061, M_070],
    modules: [
        TOKEN_040,
        include_bytes!("../fixtures/metadata-0.4.0-a378c228.wasm"),
        AUCTION_040,
        include_bytes!("../fixtures/governor-0.4.0-8bc3a922.wasm"),
        TREASURY_040,
        MARKETPLACE_040,
        MINTER_040,
    ],
    governor_hash: "8bc3a9223bb083f4d91bd342becd89f9b35acec40da76e7def89deac44465807",
    create: create_dev_040,
    launch: launch_dev_040,
};

const REL_060: Source = Source {
    version: "0.6.0",
    manager: manager_060::WASM,
    later: &[M_061, M_070],
    modules: [
        include_bytes!("../fixtures/token-0.6.0-72ac91a5.wasm"),
        include_bytes!("../fixtures/metadata-0.6.0-a4c31285.wasm"),
        include_bytes!("../fixtures/auction-0.6.0-47ddb3c6.wasm"),
        include_bytes!("../fixtures/governor-0.6.0-4e9764a2.wasm"),
        include_bytes!("../fixtures/treasury-0.6.0-82311b3d.wasm"),
        include_bytes!("../fixtures/marketplace-0.6.0-2cd443ff.wasm"),
        include_bytes!("../fixtures/minter-0.6.0-fe90c5a5.wasm"),
    ],
    governor_hash: "4e9764a2b36b31e74b2f7920128c18df1bb66a05e664016c192bf1d4aa907c86",
    create: create_060,
    launch: launch_060,
};

const MODULES_061: [&[u8]; 7] = [
    include_bytes!("../fixtures/token-0.6.1-ca37741e.wasm"),
    include_bytes!("../fixtures/metadata-0.6.1-0880ffb2.wasm"),
    include_bytes!("../fixtures/auction-0.6.1-548fadae.wasm"),
    include_bytes!("../fixtures/governor-0.6.1-0772f78c.wasm"),
    include_bytes!("../fixtures/treasury-0.6.1-6397f978.wasm"),
    include_bytes!("../fixtures/marketplace-0.6.1-3894b40a.wasm"),
    include_bytes!("../fixtures/minter-0.6.1-08a4d295.wasm"),
];

/// Both Managers since release 2; three dev tribes' Governors still run it.
const REL_061: Source = Source {
    version: "0.6.1",
    manager: manager_061::WASM,
    later: &[M_070],
    modules: MODULES_061,
    governor_hash: "0772f78cf8487408abffde6b219426d2b21b8afbdcdbd152352f355780c1412e",
    create: create_061,
    launch: launch_061,
};

/// Calls `function` on `contract` with no typed client, for the calls every Manager release
/// shares; the result is ignored.
fn call(e: &Env, contract: &Address, function: &str, args: Vec<Val>) {
    let _: Val = e.invoke_contract(contract, &Symbol::new(e, function), args);
}

/// A Manager built from `source.manager`, with the release's seven modules registered, latest,
/// and current. Returns the Manager and the modules' hashes.
fn old_manager_with(
    e: &Env,
    admin: &Address,
    source: &Source,
) -> (Address, BytesN<32>, std::vec::Vec<BytesN<32>>) {
    let manager_hash = upload(e, source.manager);
    let manager = e.register(
        source.manager,
        (
            admin.clone(),
            manager_hash.clone(),
            s(e, source.version),
            NOTICE,
        ),
    );
    // The upgrade script registers the Manager's own hash (scripts/upgrade-contract.mjs).
    call(
        e,
        &manager,
        "register_implementation",
        vec![
            e,
            s(e, "Manager").into_val(e),
            s(e, source.version).into_val(e),
            manager_hash.into_val(e),
        ],
    );
    let hashes: std::vec::Vec<BytesN<32>> = source.modules.iter().map(|m| upload(e, m)).collect();
    for (module, hash) in OLD_MODULES.iter().zip(&hashes) {
        let name = s(e, module.name).into_val(e);
        call(
            e,
            &manager,
            "register_implementation",
            vec![e, name, s(e, source.version).into_val(e), hash.into_val(e)],
        );
        call(
            e,
            &manager,
            "set_latest_implementation",
            vec![e, name, hash.into_val(e)],
        );
    }
    // Every release's `CurrentImplementations` has the same seven fields.
    let current = manager::CurrentImplementations {
        token: hashes[TOKEN].clone(),
        metadata: hashes[METADATA].clone(),
        auction: hashes[AUCTION].clone(),
        governor: hashes[GOVERNOR].clone(),
        treasury: hashes[TREASURY].clone(),
        marketplace: hashes[MARKETPLACE].clone(),
        claims: hashes[CLAIMS].clone(),
    };
    call(
        e,
        &manager,
        "set_current_implementations",
        vec![e, current.into_val(e)],
    );
    (manager, manager_hash, hashes)
}

/// One Manager upgrade in place, as every release has done it: register, make latest, approve,
/// wait out the notice, upgrade. Returns the new hash.
fn upgrade_manager_once(
    e: &Env,
    manager: &Address,
    from: &BytesN<32>,
    wasm: &[u8],
    version: &str,
) -> BytesN<32> {
    let to = upload(e, wasm);
    let name = s(e, "Manager").into_val(e);
    call(
        e,
        manager,
        "register_implementation",
        vec![e, name, s(e, version).into_val(e), to.into_val(e)],
    );
    call(
        e,
        manager,
        "set_latest_implementation",
        vec![e, name, to.into_val(e)],
    );
    call(
        e,
        manager,
        "approve_upgrade",
        vec![e, from.into_val(e), to.into_val(e)],
    );
    e.ledger()
        .set_sequence_number(e.ledger().sequence() + NOTICE + 1);
    call(
        e,
        manager,
        "upgrade_manager",
        vec![e, from.into_val(e), to.into_val(e)],
    );
    assert_eq!(code(manager), to, "Manager {version}");
    to
}

/// Walks the Manager from `source.manager` through every later release to this checkout's 0.8.0,
/// then registers Governor 0.8.0, approves `old → 0.8.0`, and makes it latest. Returns the 0.8.0
/// Manager's client and the 0.8.0 Governor hash.
fn manager_to_0_8_0<'a>(
    e: &'a Env,
    manager: &Address,
    manager_hash: &BytesN<32>,
    later: &[ManagerStep],
    old_governor: &BytesN<32>,
) -> (ManagerContractClient<'a>, BytesN<32>) {
    let mut current = manager_hash.clone();
    for step in later {
        current = upgrade_manager_once(e, manager, &current, step.wasm, step.version);
    }
    upgrade_manager_once(e, manager, &current, &built("manager"), RELEASE);
    let client = ManagerContractClient::new(e, manager);
    assert_eq!(client.version(), s(e, RELEASE));
    assert_eq!(client.storage_version(), 1);

    let new_governor = upload(e, &built("governor"));
    assert_ne!(&new_governor, old_governor);
    let name = s(e, "Governor");
    client.register_implementation(&name, &s(e, RELEASE), &new_governor);
    client.approve_upgrade(old_governor, &new_governor);
    client.set_latest_implementation(&name, &new_governor);
    assert!(client.is_upgrade_approved(old_governor, &new_governor));
    (client, new_governor)
}

/// The tally of a proposal, read from the Governor's storage.
fn tally(e: &Env, governor: &Address, id: &BytesN<32>) -> (u128, u128, u128) {
    let counts = e.as_contract(governor, || {
        stellar_governance::governor::get_proposal_vote_counts(e, id)
    });
    (counts.for_votes, counts.against_votes, counts.abstain_votes)
}

/// The settings a proposal changes, as the Governor reports them.
fn settings(governor: &DaoGovernorContractClient) -> (u32, u32, u128, u32) {
    (
        governor.voting_delay(),
        governor.voting_period(),
        governor.proposal_threshold(),
        governor.quorum_bps(),
    )
}

/// Opens the vote on `id`, casts each `(voter, support)`, then moves past the vote's end.
fn vote_to_end(
    e: &Env,
    governor: &DaoGovernorContractClient,
    id: &BytesN<32>,
    votes: &[(&Address, u32)],
) {
    let info = governor.proposal(id);
    e.ledger()
        .set_timestamp(e.ledger().timestamp().max(info.vote_start));
    next_ledger(e);
    for (voter, support) in votes {
        governor.cast_vote(id, support, &s(e, "vote"), voter);
    }
    e.ledger().set_timestamp(info.vote_end + 1);
}

/// The whole path for one source build. See the module docs.
fn upgrade_path(source: &Source) {
    let e = Env::default();
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().set_sequence_number(1_000);
    e.ledger().set_timestamp(10_000);
    let admin = Address::generate(&e);

    // --- The release as it ran, with a live token-weighted tribe of three --------------------------
    let (manager_id, manager_hash, old_hashes) = old_manager_with(&e, &admin, source);
    let old_governor = old_hashes[GOVERNOR].clone();
    assert_eq!(hex(&old_governor), source.governor_hash);
    let founder = Address::generate(&e);
    let second = Address::generate(&e);
    let third = Address::generate(&e);
    let tribe = (source.create)(&e, &manager_id, &founder);
    set_up(&e, &tribe.token, &tribe.metadata, &founder);
    let token = DaoTokenContractClient::new(&e, &tribe.token);
    token.mint(&founder, &second);
    token.mint(&founder, &third);
    (source.launch)(&e, &manager_id, &tribe.token);
    let governor = DaoGovernorContractClient::new(&e, &tribe.governor);
    let treasury = DaoTreasuryContractClient::new(&e, &tribe.treasury);
    let voters = [&founder, &second, &third];
    assert_eq!(code(&tribe.governor), old_governor);
    assert_eq!(version(&e, &tribe.governor), s(&e, source.version));
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));

    // --- Live state on the old Governor ------------------------------------------------------------
    // Executed: the settings move away from the creation defaults (two For, one Against).
    let tune = Actions {
        targets: vec![
            &e,
            tribe.governor.clone(),
            tribe.governor.clone(),
            tribe.governor.clone(),
        ],
        functions: vec![
            &e,
            Symbol::new(&e, "set_voting_period"),
            Symbol::new(&e, "set_quorum_bps"),
            Symbol::new(&e, "set_queue_delay"),
        ],
        args: vec![
            &e,
            vec![&e, LONG_PERIOD.into_val(&e)],
            vec![&e, RAISED_QUORUM.into_val(&e)],
            vec![&e, LONGER_QUEUE.into_val(&e)],
        ],
        description: s(&e, "Lengthen the vote, raise the quorum, and wait longer"),
    };
    next_ledger(&e);
    let tune_id = propose(&governor, &founder, &tune);
    vote_to_end(
        &e,
        &governor,
        &tune_id,
        &[(&founder, 1), (&second, 1), (&third, 0)],
    );
    governor.queue(
        &tune.targets,
        &tune.functions,
        &tune.args,
        &tune.hash(&e),
        &0,
        &founder,
    );
    e.ledger().set_timestamp(governor.proposal(&tune_id).eta);
    assert_eq!(execute(&e, &treasury, &tune), Ok(tune_id.clone()));
    let tuned = settings(&governor);
    assert_eq!(tuned, (300, LONG_PERIOD, 1, RAISED_QUORUM));

    // Defeated: everyone against.
    let rejected = Actions::one(
        &e,
        &target.address,
        "set_value",
        vec![&e, 13u32.into_val(&e)],
        "Set the value to 13",
    );
    next_ledger(&e);
    let rejected_id = propose(&governor, &founder, &rejected);
    vote_to_end(
        &e,
        &governor,
        &rejected_id,
        &[(&founder, 0), (&second, 0), (&third, 2)],
    );
    assert_eq!(
        governor.proposal_state(&rejected_id),
        ProposalState::Defeated
    );

    // The Governor upgrade, proposed against the 0.8.0 build and passed before the Manager
    // approves it (as `e2e-w09` will: the Manager answers only when the proposal runs).
    let new_governor_preview = upload(&e, &built("governor"));
    let upgrade = Actions::one(
        &e,
        &tribe.governor,
        "upgrade",
        upgrade_args(&e, &old_governor, &new_governor_preview),
        "Upgrade proposals and votes to 0.8.0",
    );
    next_ledger(&e);
    let upgrade_id = propose(&governor, &founder, &upgrade);
    let upgrade_info = governor.proposal(&upgrade_id);
    e.ledger().set_timestamp(upgrade_info.vote_start);
    next_ledger(&e);
    for voter in voters {
        governor.cast_vote(&upgrade_id, &1, &s(&e, "for"), voter);
    }

    // Open across the upgrade: the founder votes For and the second Against on the old code, the
    // third votes on 0.8.0. Proposed late enough that its vote outlasts the upgrade's queue delay.
    let open = Actions::one(
        &e,
        &target.address,
        "set_value",
        vec![&e, 5u32.into_val(&e)],
        "Set the value to 5",
    );
    e.ledger().set_timestamp(e.ledger().timestamp() + 1_000);
    next_ledger(&e);
    let open_id = propose(&governor, &founder, &open);
    e.ledger()
        .set_timestamp(governor.proposal(&open_id).vote_start);
    next_ledger(&e);
    governor.cast_vote(&open_id, &1, &s(&e, "for"), &founder);
    governor.cast_vote(&open_id, &0, &s(&e, "against"), &second);
    assert_eq!(governor.proposal_state(&open_id), ProposalState::Active);
    let open_before = governor.proposal(&open_id);

    // --- The Manager reaches 0.8.0 and approves old -> 0.8.0 -----------------------------------
    let (manager, new_governor) =
        manager_to_0_8_0(&e, &manager_id, &manager_hash, source.later, &old_governor);
    assert_eq!(new_governor, new_governor_preview);
    assert_eq!(version(&e, &tribe.governor), s(&e, source.version));

    // --- The tribe upgrades its Governor by its own proposal, through its old Treasury ----------
    e.ledger().set_timestamp(upgrade_info.vote_end + 1);
    governor.queue(
        &upgrade.targets,
        &upgrade.functions,
        &upgrade.args,
        &upgrade.hash(&e),
        &0,
        &founder,
    );
    e.ledger().set_timestamp(governor.proposal(&upgrade_id).eta);
    assert_eq!(execute(&e, &treasury, &upgrade), Ok(upgrade_id.clone()));
    assert_eq!(code(&tribe.governor), new_governor);
    assert_eq!(governor.wasm_hash(), new_governor);
    assert_eq!(governor.version(), s(&e, RELEASE));
    assert_eq!(governor.storage_version(), 1);
    // Only the Governor moved.
    assert_eq!(code(&tribe.treasury), old_hashes[TREASURY]);
    assert_eq!(code(&tribe.token), old_hashes[TOKEN]);

    // --- Old proposals keep their state and tally ----------------------------------------------
    assert_eq!(governor.proposal_state(&tune_id), ProposalState::Executed);
    assert_eq!(tally(&e, &tribe.governor, &tune_id), (2, 1, 0));
    assert_eq!(
        governor.proposal_state(&rejected_id),
        ProposalState::Defeated
    );
    assert_eq!(tally(&e, &tribe.governor, &rejected_id), (0, 2, 1));
    assert_eq!(
        governor.proposal_state(&upgrade_id),
        ProposalState::Executed
    );
    assert_eq!(tally(&e, &tribe.governor, &upgrade_id), (3, 0, 0));
    assert_eq!(governor.proposal(&open_id), open_before);
    assert_eq!(tally(&e, &tribe.governor, &open_id), (1, 1, 0));
    assert_eq!(governor.proposal_count(), 4);
    assert_eq!(governor.treasury(), tribe.treasury);
    assert_eq!(governor.vote_source(), tribe.token);

    // --- Settings unchanged; the new keys, never written, read as unset -----------------------
    assert_eq!(settings(&governor), tuned);
    assert_eq!(governor.fast_track(), None);
    assert_eq!(governor.fast_track_effective(), None);
    assert_eq!(governor.vetoer(), None);
    assert_eq!(governor.vetoer_until(), None);
    assert_eq!(governor.pending_vetoer(), None);
    for id in [&tune_id, &rejected_id, &upgrade_id, &open_id] {
        assert_eq!(governor.proposal_fast_track(id), None);
    }

    // --- The proposal opened on the old code is voted, queued, and executed on 0.8.0 ------------
    assert_eq!(open_before.state, ProposalState::Active);
    assert!(e.ledger().timestamp() < open_before.vote_end);
    next_ledger(&e);
    assert_eq!(
        governor
            .try_cast_vote(&open_id, &1, &s(&e, "again"), &founder)
            .err()
            .unwrap()
            .unwrap(),
        soroban_sdk::Error::from_contract_error(ALREADY_VOTED),
        "the founder's vote cast on {} still counts as cast",
        source.version
    );
    assert_eq!(governor.cast_vote(&open_id, &1, &s(&e, "for"), &third), 1);
    assert_eq!(tally(&e, &tribe.governor, &open_id), (2, 1, 0));
    e.ledger().set_timestamp(open_before.vote_end + 1);
    assert_eq!(governor.proposal_state(&open_id), ProposalState::Succeeded);
    governor.queue(
        &open.targets,
        &open.functions,
        &open.args,
        &open.hash(&e),
        &0,
        &founder,
    );
    e.ledger().set_timestamp(governor.proposal(&open_id).eta);
    assert_eq!(execute(&e, &treasury, &open), Ok(open_id.clone()));
    assert_eq!(target.get_value(), 5);

    // --- The fast track: off until the tribe turns it on by proposal ---------------------------
    next_ledger(&e);
    assert_eq!(
        governor
            .try_propose_urgent(
                &vec![&e, target.address.clone()],
                &vec![&e, symbol_short!("set_value")],
                &vec![&e, vec![&e, 1u32.into_val(&e)]],
                &with_suffix(&e, "Too early", &founder),
                &founder,
            )
            .err()
            .unwrap()
            .unwrap(),
        governor_error(CustomGovernorError::FastTrackOff)
    );
    assert_eq!(CustomGovernorError::FastTrackOff as u32, 7526);
    pass(
        &e,
        &governor,
        &treasury,
        &voters,
        &Actions::one(
            &e,
            &tribe.governor,
            "set_fast_track",
            vec![&e, Some(fast_config()).into_val(&e)],
            "Turn the fast track on",
        ),
    );
    assert_eq!(governor.fast_track(), Some(fast_config()));
    // Each fast timing is capped at the tribe's own, which the old Governor set.
    let config = fast_config();
    assert_eq!(
        governor.fast_track_effective(),
        Some(FastTrack {
            voting_delay: config.voting_delay.min(300),
            voting_period: config.voting_period.min(LONG_PERIOD),
            queue_delay: config.queue_delay.min(LONGER_QUEUE),
            ..config
        })
    );
    pass_urgent(
        &e,
        &governor,
        &treasury,
        &voters,
        Actions::one(
            &e,
            &target.address,
            "set_value",
            vec![&e, 7u32.into_val(&e)],
            "Set the value now",
        ),
    );
    assert_eq!(target.get_value(), 7);

    // --- A vetoer, named by an urgent proposal, accepts and vetoes ------------------------------
    let vetoer = Address::generate(&e);
    let until = e.ledger().timestamp() + 30 * DAY;
    pass_urgent(
        &e,
        &governor,
        &treasury,
        &voters,
        Actions::one(
            &e,
            &tribe.governor,
            "set_vetoer",
            vec![
                &e,
                Some(vetoer.clone()).into_val(&e),
                Some(until).into_val(&e),
            ],
            "Name a vetoer",
        ),
    );
    assert_eq!(
        governor.pending_vetoer(),
        Some(PendingVetoer {
            vetoer: vetoer.clone(),
            until: Some(until),
        })
    );
    governor.accept_vetoer();
    assert_eq!(governor.vetoer(), Some(vetoer.clone()));
    assert_eq!(governor.vetoer_until(), Some(until));
    let doomed = Actions::one(
        &e,
        &target.address,
        "set_value",
        vec![&e, 99u32.into_val(&e)],
        "Set the value to 99",
    );
    next_ledger(&e);
    let doomed_id = propose(&governor, &founder, &doomed);
    e.ledger()
        .set_timestamp(governor.proposal(&doomed_id).vote_start);
    next_ledger(&e);
    governor.cast_vote(&doomed_id, &1, &s(&e, "for"), &founder);
    governor.veto(&doomed_id, &vetoer);
    assert!(vetoed(&e, &tribe.governor, &doomed_id, &vetoer, false));
    assert_eq!(governor.proposal_state(&doomed_id), ProposalState::Canceled);
    assert_eq!(target.get_value(), 7);

    // --- GOV-06: no way back -------------------------------------------------------------------
    assert!(!manager.is_upgrade_approved(&new_governor, &old_governor));
}

#[test]
fn path_fixtures_are_the_released_code() {
    let e = Env::default();
    for (wasm, hash) in [
        (
            prod_manager_040::WASM,
            "f5b32ab19f0817a563606c9a88ab290da05871a8bf21e006fb408406659e69c1",
        ),
        (
            dev_manager_040::WASM,
            "ab1d0d172f65f47cdcb2e11391e34745a65ec9635f735df9e9a06289ffb7d853",
        ),
        (
            manager_060::WASM,
            "76937cc1129cf550b586e12e835435f5d7c2fdeec2115a0159a4d37db655fe5a",
        ),
        (
            manager_061::WASM,
            "13fa94e61265905515d3ff536caa8948e12a58c752d56e3c25b7a5dc2aef12ed",
        ),
        (
            nqg_061::WASM,
            "51183a4e2ddaedf336deb5fd53aaa48852cdd4223146931513a27b8dbcd19795",
        ),
    ] {
        assert_eq!(hex(&upload(&e, wasm)), hash);
    }
    for source in [&PROD_040, &DEV_040, &REL_060, &REL_061] {
        assert_eq!(
            hex(&upload(&e, source.modules[GOVERNOR])),
            source.governor_hash
        );
    }
}

#[test]
fn release_0_8_0_upgrades_governor_0_4_0_8bc3a922_in_place() {
    upgrade_path(&DEV_040);
}

#[test]
fn release_0_8_0_upgrades_governor_0_4_0_41ad48e8_in_place() {
    upgrade_path(&PROD_040);
}

#[test]
fn release_0_8_0_upgrades_governor_0_6_0_in_place() {
    upgrade_path(&REL_060);
}

#[test]
fn release_0_8_0_upgrades_governor_0_6_1_in_place() {
    upgrade_path(&REL_061);
}

/// An NQG tribe created on 0.6.1 upgrades its Governor to 0.8.0 and keeps its 0.6.1 adapter, which
/// can't be upgraded. The new Governor weighs each vote at the lesser of the voter's NQG votes at
/// the snapshot and at the ledger before the vote (VS-01), both read through the old adapter.
#[test]
fn release_0_8_0_upgrades_an_nqg_tribe_from_0_6_1_in_place() {
    let e = Env::default();
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().set_sequence_number(1_000);
    e.ledger().set_timestamp(10_000);
    let admin = Address::generate(&e);
    let (manager_id, manager_hash, old_hashes) = old_manager_with(&e, &admin, &REL_061);
    let old = manager_061::Client::new(&e, &manager_id);
    let nqg_hash = upload(&e, nqg_061::WASM);
    old.register_implementation(&s(&e, "NqgVotes"), &s(&e, "0.6.1"), &nqg_hash);
    old.set_current_nqg_votes(&nqg_hash);

    // --- An NQG tribe as release 0.6.1 created it --------------------------------------------
    let source = NqgSourceMockClient::new(
        &e,
        &e.register(NqgSourceMock, (Address::generate(&e), 1u32)),
    );
    let delay = 3 * 300 + common::MIN_NQG_ACTIVATION_DELAY;
    let founder = Address::generate(&e);
    let adapter_id = old.predict_vote_adapter(&founder, &1);
    let dao = old.create_dao(&manager_061::DaoCreationParams {
        deployer: founder.clone(),
        nonce: 1,
        launch_admin: founder.clone(),
        initial_config: manager_061::InitialDaoConfigValues {
            token_name: s(&e, "Path NQG"),
            token_symbol: s(&e, "PNQG"),
            profile: s(
                &e,
                r#"{"v":1,"description":"Governor 0.8.0 upgrade path, NQG"}"#,
            ),
            renderer_base: s(&e, "https://example.com/render/"),
            slug: s(&e, "path-nqg"),
            governance: manager_061::GovernanceConfig {
                voting_delay: 300,
                voting_period: 300,
                queue_delay: 300,
                proposal_threshold: 1_000_000_000,
                quorum_bps: 1000,
                vote_source: manager_061::VoteSource::Nqg(manager_061::NqgVoteConfig {
                    source: source.address.clone(),
                    decimals: 9,
                    activation_delay: delay,
                }),
            },
            modules: Vec::new(&e),
            token_settings: manager_061::TokenSettings {
                dao_recovery: false,
                members_only_delegation: false,
                transfers_locked: true,
            },
            transfer_agents: Vec::new(&e),
        },
    });
    assert_eq!(code(&adapter_id), nqg_hash);
    let adapter = nqg_061::Client::new(&e, &adapter_id);
    let member = Address::generate(&e);
    DaoTokenContractClient::new(&e, &dao.token).mint(&founder, &member);
    source.set_voting_powers(&nqg_power(&e, &member, 3_000_000_000_000_000_000));
    let epoch = adapter.open_epoch(&false);
    while adapter.stage(&epoch, &40) > 0 {}
    e.ledger().set_timestamp(e.ledger().timestamp() + delay);
    adapter.activate(&epoch);
    old.launch_dao(
        &dao.token,
        &manager_061::LaunchConfig {
            launch_auction: false,
            launch_marketplace: false,
        },
    );
    let governor = DaoGovernorContractClient::new(&e, &dao.governor);
    let treasury = DaoTreasuryContractClient::new(&e, &dao.treasury);
    let member_only = [&member];

    // An executed proposal on 0.6.1.
    pass(
        &e,
        &governor,
        &treasury,
        &member_only,
        &Actions::one(
            &e,
            &dao.governor,
            "set_quorum_bps",
            vec![&e, 2_000u32.into_val(&e)],
            "Raise quorum to 20%",
        ),
    );
    assert_eq!(governor.quorum_bps(), 2_000);

    // --- The Manager reaches 0.8.0; the tribe upgrades its Governor by proposal -------------------
    let (manager, new_governor) = manager_to_0_8_0(
        &e,
        &manager_id,
        &manager_hash,
        REL_061.later,
        &old_hashes[GOVERNOR],
    );
    pass(
        &e,
        &governor,
        &treasury,
        &member_only,
        &Actions::one(
            &e,
            &dao.governor,
            "upgrade",
            upgrade_args(&e, &old_hashes[GOVERNOR], &new_governor),
            "Upgrade proposals and votes to 0.8.0",
        ),
    );
    assert_eq!(code(&dao.governor), new_governor);
    assert_eq!(governor.version(), s(&e, RELEASE));
    assert_eq!(governor.vote_source(), adapter_id);
    assert_eq!(code(&adapter_id), nqg_hash);
    assert_eq!(governor.quorum_bps(), 2_000);
    assert_eq!(governor.fast_track(), None);
    assert_eq!(governor.vetoer(), None);
    assert_eq!(manager.current_nqg_votes(), Some(nqg_hash.clone()));

    // --- VS-01 through the 0.6.1 adapter ---------------------------------------------------------
    // The next round lowers the member's score to 1.0. It is staged now and counts from its
    // activation, which falls after the proposal's snapshot and before the vote.
    source.set_current_round(&2);
    source.set_voting_powers(&nqg_power(&e, &member, 1_000_000_000_000_000_000));
    let lower = adapter.open_epoch(&false);
    while adapter.stage(&lower, &40) > 0 {}
    let activates_at = e.ledger().timestamp() + delay;
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
    let a = Actions::one(
        &e,
        &target.address,
        "set_value",
        vec![&e, 3u32.into_val(&e)],
        "Set the value to 3",
    );
    e.ledger().set_timestamp(activates_at - 100);
    next_ledger(&e);
    let id = propose(&governor, &member, &a);
    let info = governor.proposal(&id);
    assert!(info.vote_start > activates_at);
    next_ledger(&e);
    e.ledger().set_timestamp(activates_at);
    adapter.activate(&lower);
    e.ledger().set_timestamp(info.vote_start);
    next_ledger(&e);
    assert_eq!(adapter.get_votes(&member), 1_000_000_000);
    // 3.0 at the snapshot, 1.0 at the ledger before the vote: the vote weighs 1.0.
    assert_eq!(
        governor.cast_vote(&id, &1, &s(&e, "for"), &member),
        1_000_000_000
    );
    assert_eq!(tally(&e, &dao.governor, &id), (1_000_000_000, 0, 0));
    e.ledger().set_timestamp(info.vote_end + 1);
    governor.queue(&a.targets, &a.functions, &a.args, &a.hash(&e), &0, &member);
    e.ledger().set_timestamp(governor.proposal(&id).eta);
    assert_eq!(execute(&e, &treasury, &a), Ok(id));
    assert_eq!(target.get_value(), 3);
}

//! Release 0.6.1, the security audit's fixes, against the code dev.tribes.build actually runs
//! (docs/plans/release-dev-contracts-0.6.1.md).
//!
//! The dev Manager (`CDZOPJBW…26RTYY`) runs Manager 0.6.0, all seven modules 0.6.0, and NqgVotes
//! 0.6.0 for new NQG tribes (`deploys/dev-release-0.6.0/post-release-state.json`). These tests start
//! from that code (`fixtures/README.md`) and replay the release in the plan's order: the Manager
//! upgrades in place after its notice, the seven modules are registered, approved, announced and
//! made current, NqgVotes 0.6.1 becomes current, a tribe in setup upgrades directly and launches, a
//! live tribe upgrades the Treasury first and then every other module by proposal, an NQG tribe
//! created on 0.6.0 keeps its adapter, and new tribes are created on the new code. Build the WASMs
//! first (`stellar contract build`).
//!
//! The new code here is this checkout's native build. The release uploads the container build of
//! the same commit (`releases/hashes.json`), whose bytes differ only by build platform
//! (docs/REPRODUCIBLE_BUILDS.md).

use super::*;
use minter::ClaimMinterClient;
use nqg_votes::testutils::{NqgSourceMock, NqgSourceMockClient};
use nqg_votes::NqgVotesClient;
use soroban_sdk::{xdr::ToXdr, Executable};

mod dev_manager {
    soroban_sdk::contractimport!(file = "fixtures/manager-0.6.0-76937cc1.wasm");
}

mod dev_nqg {
    soroban_sdk::contractimport!(file = "fixtures/nqg_votes-0.6.0-d4c94eef.wasm");
}

const DEV_MANAGER_HASH: &str = "76937cc1129cf550b586e12e835435f5d7c2fdeec2115a0159a4d37db655fe5a";
const DEV_NQG_HASH: &str = "d4c94eef15c537a937aa51427b528f4450509973e38bf0e73291e8df735d077c";

/// One of the seven modules as the dev Manager runs it.
struct DevModule {
    /// The registry name (`register_implementation`).
    name: &'static str,
    /// The crate, which names the built WASM.
    krate: &'static str,
    /// The deployed code, byte for byte.
    wasm: &'static [u8],
    /// Its hash, from `deploys/dev-release-0.6.0/post-release-state.json`.
    hash: &'static str,
}

/// In the order of `CurrentImplementations` and `contracts_of`.
const DEV_MODULES: [DevModule; 7] = [
    DevModule {
        name: "Token",
        krate: "token",
        wasm: include_bytes!("../fixtures/token-0.6.0-72ac91a5.wasm"),
        hash: "72ac91a5d085eab8d60f572fae6458d6caf982aaa075613b73d473247e230764",
    },
    DevModule {
        name: "Metadata",
        krate: "metadata",
        wasm: include_bytes!("../fixtures/metadata-0.6.0-a4c31285.wasm"),
        hash: "a4c31285cb7515eb32eaa3dfe09e5a4f487b963247952639085cf1abb5f0f0be",
    },
    DevModule {
        name: "Auction",
        krate: "auction",
        wasm: include_bytes!("../fixtures/auction-0.6.0-47ddb3c6.wasm"),
        hash: "47ddb3c6d0f39a3be7ec749371564abd095d529174272b9a945dd8a47d2d5c23",
    },
    DevModule {
        name: "Governor",
        krate: "governor",
        wasm: include_bytes!("../fixtures/governor-0.6.0-4e9764a2.wasm"),
        hash: "4e9764a2b36b31e74b2f7920128c18df1bb66a05e664016c192bf1d4aa907c86",
    },
    DevModule {
        name: "Treasury",
        krate: "treasury",
        wasm: include_bytes!("../fixtures/treasury-0.6.0-82311b3d.wasm"),
        hash: "82311b3d8ded93da1ab6433fb8fece9a4e986e770c1c5be926abcf6286453330",
    },
    DevModule {
        name: "Marketplace",
        krate: "marketplace",
        wasm: include_bytes!("../fixtures/marketplace-0.6.0-2cd443ff.wasm"),
        hash: "2cd443ffe6346f01ba81868c78f8bdfee0f9a0d565199e07a0057bf690a63c1c",
    },
    DevModule {
        name: "ClaimMinter",
        krate: "minter",
        wasm: include_bytes!("../fixtures/minter-0.6.0-fe90c5a5.wasm"),
        hash: "fe90c5a51fa89eb03859fcd3d6a5bdb512de5d98a8fd23083a76353bb60e3a6d",
    },
];
const TOKEN: usize = 0;
const METADATA: usize = 1;
const AUCTION: usize = 2;
const GOVERNOR: usize = 3;
const TREASURY: usize = 4;
const MARKETPLACE: usize = 5;
const CLAIMS: usize = 6;

/// The dev Manager's upgrade notice, in ledgers (`configs/testnet-dev-manager.json`).
const DEV_UPGRADE_DELAY: u32 = 720;
const DAY: u64 = 86_400;
const OLD: &str = "0.6.0";
const RELEASE: &str = "0.6.1";

fn hex(hash: &BytesN<32>) -> std::string::String {
    hash.to_array()
        .iter()
        .map(|b| std::format!("{b:02x}"))
        .collect()
}

fn upload(e: &Env, bytes: &[u8]) -> BytesN<32> {
    e.deployer()
        .upload_contract_wasm(soroban_sdk::Bytes::from_slice(e, bytes))
}

fn s(e: &Env, value: &str) -> String {
    String::from_str(e, value)
}

/// The code a contract runs, as the host reports it.
fn code(contract: &Address) -> BytesN<32> {
    match contract.executable() {
        Some(Executable::Wasm(hash)) => hash,
        _ => panic!("not a WASM contract"),
    }
}

/// `version()`, which every contract reads from the Manager's registry.
fn version(e: &Env, contract: &Address) -> String {
    e.invoke_contract(contract, &Symbol::new(e, "version"), Vec::new(e))
}

/// The seven contracts of a tribe the dev Manager created with every module.
fn contracts_of(dao: &dev_manager::DaoAddresses) -> [Address; 7] {
    [
        dao.token.clone(),
        dao.metadata.clone(),
        dao.auction.clone().expect("created with an auction"),
        dao.governor.clone(),
        dao.treasury.clone(),
        dao.marketplace.clone().expect("created with a market"),
        dao.claims.clone().expect("created with a claims module"),
    ]
}

/// `contracts_of` for a tribe the upgraded Manager created.
fn contracts_of_new(dao: &manager::DaoAddresses) -> [Address; 7] {
    [
        dao.token.clone(),
        dao.metadata.clone(),
        dao.auction.clone().expect("created with an auction"),
        dao.governor.clone(),
        dao.treasury.clone(),
        dao.marketplace.clone().expect("created with a market"),
        dao.claims.clone().expect("created with a claims module"),
    ]
}

/// A tribe as the deployed Manager takes it: token-weighted, with every module priced in `asset`.
fn dev_params(
    e: &Env,
    deployer: &Address,
    slug: &str,
    asset: &Address,
) -> dev_manager::DaoCreationParams {
    dev_manager::DaoCreationParams {
        deployer: deployer.clone(),
        nonce: 1,
        launch_admin: deployer.clone(),
        initial_config: dev_manager::InitialDaoConfigValues {
            token_name: s(e, "Dev Tribe"),
            token_symbol: s(e, "DEV"),
            profile: s(e, r#"{"v":1,"description":"Release 0.6.1 rehearsal"}"#),
            renderer_base: s(e, "https://example.com/render/"),
            slug: s(e, slug),
            governance: dev_manager::GovernanceConfig {
                voting_delay: 300,
                voting_period: 300,
                queue_delay: 300,
                proposal_threshold: 1,
                quorum_bps: 1000,
                vote_source: dev_manager::VoteSource::Token,
            },
            modules: vec![
                e,
                dev_manager::ModuleSpec::Auction(dev_manager::AuctionConfig {
                    duration: 300,
                    reserve_price: 10_000_000,
                    time_buffer: 60,
                    payment_asset: asset.clone(),
                }),
                dev_manager::ModuleSpec::Marketplace(dev_manager::MarketplaceConfig {
                    payment_asset: asset.clone(),
                    secondary_fee_bps: 250,
                }),
                dev_manager::ModuleSpec::Claims(dev_manager::ClaimsConfig {
                    payment_asset: asset.clone(),
                }),
            ],
            token_settings: dev_manager::TokenSettings {
                dao_recovery: false,
                members_only_delegation: false,
                transfers_locked: false,
            },
            transfer_agents: Vec::new(e),
        },
    }
}

/// The setup a tribe needs before launch: one trait, then a founder token.
fn set_up(e: &Env, token: &Address, metadata: &Address, founder: &Address) {
    MetadataContractClient::new(e, metadata).add_properties(
        &vec![e, s(e, "Background")],
        &vec![
            e,
            ItemParam {
                property_id: 0,
                name: s(e, "Blue"),
                is_new_property: true,
            },
        ],
        &IpfsGroup {
            base_uri: s(e, "ipfs://art"),
            extension: s(e, ".png"),
        },
    );
    // Minted after the artwork, so the token is seeded and has a token_uri.
    DaoTokenContractClient::new(e, token).mint(founder, founder);
}

/// The root of a one-leaf claim tree: the leaf itself, so the proof is empty.
fn single_leaf_root(e: &Env, claimer: &Address, amount: u128) -> BytesN<32> {
    let mut leaf = claimer.clone().to_xdr(e);
    leaf.extend_from_array(&amount.to_be_bytes());
    e.crypto().sha256(&leaf).into()
}

/// The arguments of `upgrade(from, to)`, which every module takes.
fn upgrade_args(e: &Env, from: &BytesN<32>, to: &BytesN<32>) -> Vec<Val> {
    vec![e, from.into_val(e), to.into_val(e)]
}

/// A voting power for the NQG source mock, at its 18 decimals.
fn nqg_power(
    e: &Env,
    member: &Address,
    score: i128,
) -> soroban_sdk::Map<Address, soroban_sdk::I256> {
    let mut powers = soroban_sdk::Map::new(e);
    powers.set(member.clone(), soroban_sdk::I256::from_i128(e, score));
    powers
}

/// Propose, vote, queue and execute through the Treasury, with the clock moved by the tribe's own
/// timings and only the Treasury's own authorization reaching the targets. Returns the proposal id.
#[allow(clippy::too_many_arguments)]
fn pass_and_execute(
    e: &Env,
    governor: &DaoGovernorContractClient,
    treasury: &DaoTreasuryContractClient,
    voter: &Address,
    targets: &Vec<Address>,
    functions: &Vec<Symbol>,
    args: &Vec<Vec<Val>>,
    description: &str,
) -> BytesN<32> {
    let description = s(e, description);
    let hash: BytesN<32> = e.crypto().keccak256(&description.to_bytes()).to_bytes();
    let start = e.ledger().timestamp();
    e.ledger().set_sequence_number(e.ledger().sequence() + 1);
    let id = governor.propose(targets, functions, args, &description, voter);
    e.ledger().set_timestamp(start + 301);
    e.ledger().set_sequence_number(e.ledger().sequence() + 1);
    governor.cast_vote(&id, &1, &s(e, "for"), voter);
    e.ledger().set_timestamp(start + 602);
    governor.queue(targets, functions, args, &hash, &0, voter);
    e.ledger().set_timestamp(start + 903);
    e.set_auths(&[]);
    treasury.execute(targets, functions, args, &hash);
    e.mock_all_auths();
    assert_eq!(governor.proposal_state(&id), ProposalState::Executed);
    id
}

#[test]
fn fixtures_are_dev_0_6_0_code() {
    let e = Env::default();
    assert_eq!(hex(&upload(&e, dev_manager::WASM)), DEV_MANAGER_HASH);
    assert_eq!(hex(&upload(&e, dev_nqg::WASM)), DEV_NQG_HASH);
    for module in &DEV_MODULES {
        assert_eq!(
            hex(&upload(&e, module.wasm)),
            module.hash,
            "{}",
            module.name
        );
    }
}

#[test]
fn release_0_6_1_upgrades_dev_in_place() {
    let e = Env::default();
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().set_sequence_number(1_000);
    e.ledger().set_timestamp(10_000);
    let admin = Address::generate(&e);
    let payment = e.register_stellar_asset_contract_v2(Address::generate(&e));
    let asset = payment.address();

    // --- dev.tribes.build as it runs today ------------------------------------------------------
    let old_manager_hash = upload(&e, dev_manager::WASM);
    let manager_id = e.register(
        dev_manager::WASM,
        (
            admin.clone(),
            old_manager_hash.clone(),
            s(&e, OLD),
            DEV_UPGRADE_DELAY,
        ),
    );
    let old = dev_manager::Client::new(&e, &manager_id);
    let old_hashes: std::vec::Vec<BytesN<32>> =
        DEV_MODULES.iter().map(|m| upload(&e, m.wasm)).collect();
    for (module, hash) in DEV_MODULES.iter().zip(&old_hashes) {
        old.register_implementation(&s(&e, module.name), &s(&e, OLD), hash);
        old.set_latest_implementation(&s(&e, module.name), hash);
    }
    old.set_current_implementations(&dev_manager::CurrentImplementations {
        token: old_hashes[TOKEN].clone(),
        metadata: old_hashes[METADATA].clone(),
        auction: old_hashes[AUCTION].clone(),
        governor: old_hashes[GOVERNOR].clone(),
        treasury: old_hashes[TREASURY].clone(),
        marketplace: old_hashes[MARKETPLACE].clone(),
        claims: old_hashes[CLAIMS].clone(),
    });
    let old_nqg_hash = upload(&e, dev_nqg::WASM);
    old.register_implementation(&s(&e, "NqgVotes"), &s(&e, OLD), &old_nqg_hash);
    old.set_current_nqg_votes(&old_nqg_hash);

    // A live tribe with every module, its auction running and a free claim list open from setup.
    let founder = Address::generate(&e);
    let live = old.create_dao(&dev_params(&e, &founder, "dev-live", &asset));
    let live_contracts = contracts_of(&live);
    set_up(&e, &live.token, &live.metadata, &founder);
    let claimer = Address::generate(&e);
    let claims = ClaimMinterClient::new(&e, &live_contracts[CLAIMS]);
    DaoTokenContractClient::new(&e, &live.token).increase_mint_allowance(&claims.address, &2);
    let list = claims.open_list(
        &single_leaf_root(&e, &claimer, 2),
        &s(&e, "ipfs://bafyreleasedevlist"),
        &asset,
        &0,
        &(e.ledger().timestamp() + 30 * DAY),
        &2,
        &None,
    );
    old.launch_dao(
        &live.token,
        &dev_manager::LaunchConfig {
            launch_auction: true,
            launch_marketplace: true,
        },
    );
    // A tribe left in setup across the release.
    let setup_founder = Address::generate(&e);
    let setup = old.create_dao(&dev_params(&e, &setup_founder, "dev-setup", &asset));
    let setup_contracts = contracts_of(&setup);
    set_up(&e, &setup.token, &setup.metadata, &setup_founder);

    // An NQG tribe launched on 0.6.0: its adapter can't be upgraded and must keep working.
    let old_source = NqgSourceMockClient::new(
        &e,
        &e.register(NqgSourceMock, (Address::generate(&e), 1u32)),
    );
    let old_nqg_founder = Address::generate(&e);
    let mut old_nqg_params = dev_params(&e, &old_nqg_founder, "dev-nqg-old", &asset);
    old_nqg_params.initial_config.modules = Vec::new(&e);
    old_nqg_params
        .initial_config
        .token_settings
        .transfers_locked = true;
    old_nqg_params.initial_config.governance.proposal_threshold = 1_000_000_000;
    old_nqg_params.initial_config.governance.vote_source =
        dev_manager::VoteSource::Nqg(dev_manager::NqgVoteConfig {
            source: old_source.address.clone(),
            decimals: 9,
            activation_delay: 300,
        });
    let old_adapter_id = old.predict_vote_adapter(&old_nqg_founder, &1);
    let old_nqg_dao = old.create_dao(&old_nqg_params);
    assert_eq!(code(&old_adapter_id), old_nqg_hash);
    let old_adapter = dev_nqg::Client::new(&e, &old_adapter_id);
    let old_member = Address::generate(&e);
    DaoTokenContractClient::new(&e, &old_nqg_dao.token).mint(&old_nqg_founder, &old_member);
    old_source.set_voting_powers(&nqg_power(&e, &old_member, 3_000_000_000_000_000_000));
    let epoch = old_adapter.open_epoch(&false);
    while old_adapter.stage(&epoch, &40) > 0 {}
    e.ledger().set_timestamp(e.ledger().timestamp() + 300);
    old_adapter.activate(&epoch);
    old.launch_dao(
        &old_nqg_dao.token,
        &dev_manager::LaunchConfig {
            launch_auction: false,
            launch_marketplace: false,
        },
    );

    let token = DaoTokenContractClient::new(&e, &live.token);
    let governor = DaoGovernorContractClient::new(&e, &live.governor);
    let treasury = DaoTreasuryContractClient::new(&e, &live.treasury);
    let auction = DaoAuctionContractClient::new(&e, &live_contracts[AUCTION]);
    let uri_before = token.token_uri(&0);
    let auctioned = auction.get_auction().token_id;
    // The deployed code has none of the new entry points.
    assert!(treasury
        .try_check_actions(&Vec::new(&e), &Vec::new(&e), &Vec::new(&e))
        .is_err());
    let manager = ManagerContractClient::new(&e, &manager_id);
    assert!(manager
        .try_revoke_upgrade(&old_hashes[TOKEN], &old_hashes[TOKEN])
        .is_err());

    // --- Phase 5.1 and 5.2: the Manager, after its notice ---------------------------------------
    let new_manager_hash = upload(&e, &built("manager"));
    // The dev Manager registered its own 0.6.0 hash during that release (scripts/upgrade-contract.mjs).
    old.register_implementation(&s(&e, "Manager"), &s(&e, OLD), &old_manager_hash);
    old.register_implementation(&s(&e, "Manager"), &s(&e, RELEASE), &new_manager_hash);
    old.set_latest_implementation(&s(&e, "Manager"), &new_manager_hash);
    old.approve_upgrade(&old_manager_hash, &new_manager_hash);
    let notice_from =
        old.upgrade_approved_ledger(&old_manager_hash, &new_manager_hash)
            .expect("approval recorded")
            .max(old.latest_pointer(&s(&e, "Manager")).unwrap().set_ledger) as u32;
    // Refused on the run that approves, and one ledger before the notice ends.
    assert_eq!(
        old.try_upgrade_manager(&old_manager_hash, &new_manager_hash),
        Err(Ok(dev_manager::ManagerError::UpgradeDelayNotElapsed))
    );
    e.ledger()
        .set_sequence_number(notice_from + DEV_UPGRADE_DELAY - 1);
    assert_eq!(
        old.try_upgrade_manager(&old_manager_hash, &new_manager_hash),
        Err(Ok(dev_manager::ManagerError::UpgradeDelayNotElapsed))
    );
    e.ledger()
        .set_sequence_number(notice_from + DEV_UPGRADE_DELAY);
    old.upgrade_manager(&old_manager_hash, &new_manager_hash);

    assert_eq!(manager.wasm_hash(), new_manager_hash);
    assert_eq!(code(&manager_id), new_manager_hash);
    assert_eq!(manager.version(), s(&e, RELEASE));
    assert_eq!(manager.storage_version(), 1);

    // --- Everything the dev Manager stored still reads ------------------------------------------
    assert_eq!(manager.get_dao_by_slug(&s(&e, "dev-live")), live.token);
    assert_eq!(manager.get_slug(&live.token), Some(s(&e, "dev-live")));
    assert_eq!(
        manager.get_dao_by_slug(&s(&e, "dev-nqg-old")),
        old_nqg_dao.token
    );
    let pending = manager.get_pending_dao(&setup.token).unwrap();
    assert_eq!(pending.slug, s(&e, "dev-setup"));
    assert_eq!(pending.launch_admin, setup_founder);
    assert_eq!(manager.current_nqg_votes(), Some(old_nqg_hash.clone()));
    for (module, hash) in DEV_MODULES.iter().zip(&old_hashes) {
        let record = manager.get_implementation(hash).unwrap();
        assert_eq!(record.version, s(&e, OLD));
        assert!(!record.revoked);
        assert_eq!(
            manager
                .get_latest_implementation(&s(&e, module.name))
                .unwrap()
                .wasm_hash,
            *hash
        );
    }
    assert_eq!(version(&e, &live.governor), s(&e, OLD));
    // The new Manager can withdraw an approval: here, the path it has just used.
    manager.revoke_upgrade(&old_manager_hash, &new_manager_hash);
    assert!(!manager.is_upgrade_approved(&old_manager_hash, &new_manager_hash));

    // --- Phase 5.3 and 5.4: the seven modules, registered, approved, latest and current ---------
    let new_hashes: std::vec::Vec<BytesN<32>> = DEV_MODULES
        .iter()
        .map(|m| upload(&e, &built(m.krate)))
        .collect();
    for ((module, from), to) in DEV_MODULES.iter().zip(&old_hashes).zip(&new_hashes) {
        assert_ne!(from, to, "{} must change in this release", module.name);
        manager.register_implementation(&s(&e, module.name), &s(&e, RELEASE), to);
        manager.approve_upgrade(from, to);
        manager.set_latest_implementation(&s(&e, module.name), to);
        assert!(manager.is_upgrade_approved(from, to));
    }
    let new_current = manager::CurrentImplementations {
        token: new_hashes[TOKEN].clone(),
        metadata: new_hashes[METADATA].clone(),
        auction: new_hashes[AUCTION].clone(),
        governor: new_hashes[GOVERNOR].clone(),
        treasury: new_hashes[TREASURY].clone(),
        marketplace: new_hashes[MARKETPLACE].clone(),
        claims: new_hashes[CLAIMS].clone(),
    };
    manager.set_current_implementations(&new_current);
    assert_eq!(manager.current_implementations(), Some(new_current));

    // --- Phase 5.5: NqgVotes 0.6.1 for new NQG tribes -------------------------------------------
    let nqg_hash = upload(&e, &built("nqg_votes"));
    assert_ne!(nqg_hash, old_nqg_hash);
    manager.register_implementation(&s(&e, "NqgVotes"), &s(&e, RELEASE), &nqg_hash);
    manager.set_current_nqg_votes(&nqg_hash);
    assert_eq!(manager.current_nqg_votes(), Some(nqg_hash.clone()));

    // The NQG tribe from 0.6.0 keeps its adapter and its votes.
    assert_eq!(code(&old_adapter_id), old_nqg_hash);
    e.ledger().set_sequence_number(e.ledger().sequence() + 1);
    assert_eq!(old_adapter.get_votes(&old_member), 3_000_000_000);
    assert_eq!(
        DaoGovernorContractClient::new(&e, &old_nqg_dao.governor).vote_source(),
        old_adapter_id
    );

    // --- The tribe in setup upgrades directly, then launches ------------------------------------
    for ((contract, from), to) in setup_contracts.iter().zip(&old_hashes).zip(&new_hashes) {
        // The launch admin signs each upgrade (Apply N upgrades).
        e.invoke_contract::<()>(
            contract,
            &Symbol::new(&e, "upgrade"),
            upgrade_args(&e, from, to),
        );
        assert_eq!(code(contract), *to);
        assert_eq!(version(&e, contract), s(&e, RELEASE));
    }
    manager.launch_dao(
        &setup.token,
        &manager::LaunchConfig {
            launch_auction: true,
            launch_marketplace: true,
        },
    );
    assert!(manager.get_pending_dao(&setup.token).is_none());
    let setup_token = DaoTokenContractClient::new(&e, &setup.token);
    assert!(setup_token.is_live());
    assert_eq!(setup_token.admin(), setup.treasury);

    // --- The live tribe: the Treasury alone first ------------------------------------------------
    pass_and_execute(
        &e,
        &governor,
        &treasury,
        &founder,
        &vec![&e, live.treasury.clone()],
        &vec![&e, Symbol::new(&e, "upgrade")],
        &vec![
            &e,
            upgrade_args(&e, &old_hashes[TREASURY], &new_hashes[TREASURY]),
        ],
        "Upgrade the treasury to 0.6.1",
    );
    assert_eq!(code(&live.treasury), new_hashes[TREASURY]);
    assert_eq!(treasury.version(), s(&e, RELEASE));

    // --- Then every other module in one proposal ------------------------------------------------
    let batch = [TOKEN, GOVERNOR, AUCTION, MARKETPLACE, METADATA, CLAIMS];
    let mut targets = Vec::new(&e);
    let mut functions = Vec::new(&e);
    let mut args: Vec<Vec<Val>> = Vec::new(&e);
    for i in batch {
        targets.push_back(live_contracts[i].clone());
        functions.push_back(Symbol::new(&e, "upgrade"));
        args.push_back(upgrade_args(&e, &old_hashes[i], &new_hashes[i]));
    }
    pass_and_execute(
        &e,
        &governor,
        &treasury,
        &founder,
        &targets,
        &functions,
        &args,
        "Upgrade the membership token, proposals and votes, the auction, the market, artwork and profile, and the claims module to 0.6.1",
    );
    for i in batch {
        assert_eq!(
            code(&live_contracts[i]),
            new_hashes[i],
            "{}",
            DEV_MODULES[i].name
        );
        assert_eq!(version(&e, &live_contracts[i]), s(&e, RELEASE));
        assert_eq!(
            e.invoke_contract::<u32>(
                &live_contracts[i],
                &Symbol::new(&e, "storage_version"),
                Vec::new(&e)
            ),
            1,
            "{}",
            DEV_MODULES[i].name
        );
    }

    // Same tribe, same members, same art, same auction.
    assert_eq!(token.owner_of(&0), founder);
    assert_eq!(token.token_uri(&0), uri_before);
    assert_eq!(governor.vote_source(), live.token);
    assert_eq!(auction.get_auction().token_id, auctioned);
    assert_eq!(manager.get_dao_by_slug(&s(&e, "dev-live")), live.token);

    // --- The new behaviour works ----------------------------------------------------------------
    // A proposal the Treasury could never run is refused at `propose`, before any vote.
    e.ledger().set_sequence_number(e.ledger().sequence() + 1);
    let bad_targets = vec![&e, live.treasury.clone()];
    let bad_functions = vec![&e, Symbol::new(&e, "transfer_ownership")];
    let bad_args = vec![&e, Vec::<Val>::new(&e)];
    let proposals = governor.proposal_count();
    assert_eq!(
        governor
            .try_propose(
                &bad_targets,
                &bad_functions,
                &bad_args,
                &s(&e, "bad self call"),
                &founder,
            )
            .err()
            .unwrap()
            .unwrap(),
        treasury::TreasuryError::UnknownSelfCall.into()
    );
    assert_eq!(governor.proposal_count(), proposals);
    // Quorum is at most 50%.
    assert!(governor.try_set_quorum_bps(&5_001).is_err());
    governor.set_quorum_bps(&5_000);
    governor.set_quorum_bps(&1_000);

    // The free list opened in setup still mints on the new ClaimMinter.
    claims.claim(&list, &claimer, &2, &1, &Vec::new(&e), &0);
    assert_eq!(token.balance(&claimer), 1);

    // --- A new token-weighted tribe on the new code ---------------------------------------------
    let newcomer = Address::generate(&e);
    let created = manager.create_dao(&slug_params(&e, &newcomer, 1, "dev-new", &asset));
    for (contract, hash) in contracts_of_new(&created).iter().zip(&new_hashes) {
        assert_eq!(code(contract), *hash);
    }
    set_up(&e, &created.token, &created.metadata, &newcomer);
    manager.launch_dao(
        &created.token,
        &manager::LaunchConfig {
            launch_auction: true,
            launch_marketplace: false,
        },
    );
    assert_eq!(manager.get_dao_by_slug(&s(&e, "dev-new")), created.token);
    let created_governor = DaoGovernorContractClient::new(&e, &created.governor);
    e.ledger().set_sequence_number(e.ledger().sequence() + 1);
    assert_eq!(created_governor.votes_needed_to_propose(), 1);

    // --- A new NQG tribe on NqgVotes 0.6.1 ------------------------------------------------------
    let nqg = NqgSourceMockClient::new(
        &e,
        &e.register(NqgSourceMock, (Address::generate(&e), 1u32)),
    );
    let nqg_founder = Address::generate(&e);
    // The shortest delay the Manager accepts: the Governor's cycle (300 seconds each for voting
    // delay, voting period and queue delay) plus a day.
    let nqg_delay = 3 * 300 + common::MIN_NQG_ACTIVATION_DELAY;
    let mut params = slug_params_with(&e, &nqg_founder, 1, "dev-nqg", Vec::new(&e));
    params.initial_config.token_settings.transfers_locked = true;
    params.initial_config.governance.vote_source =
        manager::VoteSource::Nqg(manager::NqgVoteConfig {
            source: nqg.address.clone(),
            decimals: 9,
            activation_delay: nqg_delay,
        });
    params.initial_config.governance.proposal_threshold = 1_000_000_000;
    let adapter_id = manager.predict_vote_adapter(&nqg_founder, &1);
    let nqg_dao = manager.create_dao(&params);
    assert_eq!(code(&adapter_id), nqg_hash);
    let adapter = NqgVotesClient::new(&e, &adapter_id);
    assert_eq!(adapter.config().admin, nqg_dao.treasury);

    let member = Address::generate(&e);
    DaoTokenContractClient::new(&e, &nqg_dao.token).mint(&nqg_founder, &member);
    nqg.set_voting_powers(&nqg_power(&e, &member, 2_000_000_000_000_000_000));
    let epoch = adapter.open_epoch(&false);
    while adapter.stage(&epoch, &40) > 0 {}
    e.ledger().set_timestamp(e.ledger().timestamp() + nqg_delay);
    adapter.activate(&epoch);
    manager.launch_dao(
        &nqg_dao.token,
        &manager::LaunchConfig {
            launch_auction: false,
            launch_marketplace: false,
        },
    );
    assert_eq!(
        DaoGovernorContractClient::new(&e, &nqg_dao.governor).vote_source(),
        adapter_id
    );
    e.ledger().set_sequence_number(e.ledger().sequence() + 1);
    assert_eq!(adapter.get_votes(&member), 2_000_000_000);
    assert_eq!(adapter.checkpoint_count(), 1);
}

/// The built WASM for `name`, from `stellar contract build`.
fn built(name: &str) -> std::vec::Vec<u8> {
    let path = std::format!(
        "{}/../../target/wasm32v1-none/release/{name}.wasm",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read(&path).unwrap_or_else(|err| {
        panic!("missing {path} ({err}); run stellar contract build before dao-e2e")
    })
}

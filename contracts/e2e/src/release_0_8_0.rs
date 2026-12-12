//! Release 0.8.0, the optional vetoer and the supermajority fast track, against the code
//! dev.tribes.build runs.
//!
//! The dev Manager (`CDZOPJBW…26RTYY`) runs Manager 0.7.0, all seven modules 0.7.0, and NqgVotes
//! 0.7.0 for new NQG tribes, byte for byte the container build of `contracts-0.7.0`
//! (`releases/hashes.json` at that tag). These tests start from that code (`fixtures/README.md`)
//! and replay the release: the Manager upgrades in place after its notice, Governor 0.8.0 is
//! registered, approved, and made current, NqgVotes 0.8.0 becomes current, a live tribe upgrades
//! its Governor by proposal with a proposal open across the upgrade, then turns the fast track on,
//! passes an urgent proposal early, names a vetoer that vetoes, an NQG tribe created on 0.7.0 keeps
//! its adapter (and its upgraded Governor still counts votes through it), and new tribes are
//! created with the fast track on or off. Build the WASMs first (`stellar contract build`).
//!
//! Only the Manager, the Governor, and NqgVotes changed since `contracts-0.7.0`. The other six
//! modules build to the same bytes as at that tag on the same platform, so the release registers
//! nothing for them and tribes keep running their 0.7.0 code. Their native build here can differ
//! from the container build in the fixtures by build platform alone
//! (docs/REPRODUCIBLE_BUILDS.md), so this file does not compare them.
//!
//! The new code here is this checkout's native build. The release uploads the container build of
//! the same commit (`releases/hashes.json`), whose bytes differ only by build platform.
//!
//! GOV-06 release rule: nothing here approves an upgrade from the 0.8.0 Governor back to the 0.7.0
//! one, which has no fast-track gate; such an approval would let one simple-majority proposal
//! downgrade a fast-track tribe's Governor and then cancel another proposal
//! (docs/AGENT_WORKFLOW.md, release promotion; docs/SECURITY_MODEL.md, the fast-track gate). The
//! test checks that no such path is approved.

use super::*;
use common::fast_track::{FastTrack, FAST_QUEUE_DELAY_MIN};
use governor::{CustomGovernorError, PendingVetoer};
use nqg_votes::testutils::{NqgSourceMock, NqgSourceMockClient};
use nqg_votes::NqgVotesClient;
use soroban_sdk::Executable;

mod old_manager {
    soroban_sdk::contractimport!(file = "fixtures/manager-0.7.0-71213cf3.wasm");
}

mod old_nqg {
    soroban_sdk::contractimport!(file = "fixtures/nqg_votes-0.7.0-60a0c929.wasm");
}

const OLD_MANAGER_HASH: &str = "71213cf34f7b4827619af6e17a59cba1f3d49f810ce5a8d0fdee04f09e967cd0";
const OLD_NQG_HASH: &str = "60a0c9298b065a57f57bf02c4a2681b9e1e058a95c9bf61bd101931f3f3d4998";

/// One of the seven modules as the dev Manager runs it.
struct OldModule {
    /// The registry name (`register_implementation`).
    name: &'static str,
    /// The deployed code, byte for byte.
    wasm: &'static [u8],
    /// Its hash, from `releases/hashes.json` at `contracts-0.7.0`.
    hash: &'static str,
}

/// In the order of `CurrentImplementations` and `contracts_of`.
const OLD_MODULES: [OldModule; 7] = [
    OldModule {
        name: "Token",
        wasm: include_bytes!("../fixtures/token-0.7.0-8e322954.wasm"),
        hash: "8e3229542125fea9a4378b04496712a7a4beb792072bb55f335b2dc58f10a380",
    },
    OldModule {
        name: "Metadata",
        wasm: include_bytes!("../fixtures/metadata-0.7.0-48c3c1f9.wasm"),
        hash: "48c3c1f9a09106c5c2fc686621e65dddb36012580ad8b88ff1c1623c9c747117",
    },
    OldModule {
        name: "Auction",
        wasm: include_bytes!("../fixtures/auction-0.7.0-11c369e7.wasm"),
        hash: "11c369e7f90c1e10f81629f9155cf0551f704c536dfe7848771dc8eb742a4627",
    },
    OldModule {
        name: "Governor",
        wasm: include_bytes!("../fixtures/governor-0.7.0-d59ccab1.wasm"),
        hash: "d59ccab1f593385dcaaca4976d23071d0fd3e54fbd550eb70643ea858a4263d9",
    },
    OldModule {
        name: "Treasury",
        wasm: include_bytes!("../fixtures/treasury-0.7.0-af69ea96.wasm"),
        hash: "af69ea96c2f6d72c7d399d31f1802517a4b3430dc657603598fd7fcfeb7df920",
    },
    OldModule {
        name: "Marketplace",
        wasm: include_bytes!("../fixtures/marketplace-0.7.0-59ca48fc.wasm"),
        hash: "59ca48fc620d1665550bdf261397bfd766556f6f1cf9966ef5b8371539d5fcaa",
    },
    OldModule {
        name: "ClaimMinter",
        wasm: include_bytes!("../fixtures/minter-0.7.0-727f8ddf.wasm"),
        hash: "727f8ddf7569998319553109415569c369d761b025eed213c69db3b20e169534",
    },
];
const TOKEN: usize = 0;
const METADATA: usize = 1;
const AUCTION: usize = 2;
const GOVERNOR: usize = 3;
const TREASURY: usize = 4;
const MARKETPLACE: usize = 5;
const CLAIMS: usize = 6;

/// The upgrade notice of the dev Manager, in ledgers (`configs/testnet-dev-manager.json`).
const UPGRADE_DELAY: u32 = 720;
const DAY: u64 = 86_400;
const OLD: &str = "0.7.0";
const RELEASE: &str = "0.8.0";

/// OpenZeppelin's `AlreadyVoted` and `ProposalNotActive`, the same on both sides of the release.
const ALREADY_VOTED: u32 = 4216;
const PROPOSAL_NOT_ACTIVE: u32 = 4205;

/// The live tribe's voting period: long enough that a proposal opened before the release is
/// still open after the proposal that upgrades its Governor has run.
const LONG_PERIOD: u32 = 3_000;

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

fn next_ledger(e: &Env) {
    e.ledger().set_sequence_number(e.ledger().sequence() + 1);
}

fn governor_error(code: CustomGovernorError) -> soroban_sdk::Error {
    code.into()
}

/// The seven contracts of a tribe the 0.7.0 Manager created with every module.
fn contracts_of(dao: &old_manager::DaoAddresses) -> [Address; 7] {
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

/// A tribe as the 0.7.0 Manager takes it: token-weighted, with every module priced in `asset`.
fn dev_params(
    e: &Env,
    deployer: &Address,
    slug: &str,
    asset: &Address,
) -> old_manager::DaoCreationParams {
    old_manager::DaoCreationParams {
        deployer: deployer.clone(),
        nonce: 1,
        launch_admin: deployer.clone(),
        initial_config: old_manager::InitialDaoConfigValues {
            token_name: s(e, "Release Tribe"),
            token_symbol: s(e, "REL"),
            profile: s(e, r#"{"v":1,"description":"Release 0.8.0 rehearsal"}"#),
            renderer_base: s(e, "https://example.com/render/"),
            slug: s(e, slug),
            governance: old_manager::GovernanceConfig {
                voting_delay: 300,
                voting_period: 300,
                queue_delay: 300,
                proposal_threshold: 1,
                quorum_bps: 1000,
                vote_source: old_manager::VoteSource::Token,
            },
            modules: vec![
                e,
                old_manager::ModuleSpec::Auction(old_manager::AuctionConfig {
                    duration: 300,
                    reserve_price: 10_000_000,
                    time_buffer: 60,
                    payment_asset: asset.clone(),
                }),
                old_manager::ModuleSpec::Marketplace(old_manager::MarketplaceConfig {
                    payment_asset: asset.clone(),
                    secondary_fee_bps: 250,
                }),
                old_manager::ModuleSpec::Claims(old_manager::ClaimsConfig {
                    payment_asset: asset.clone(),
                }),
            ],
            token_settings: old_manager::TokenSettings {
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

/// A fast track inside the bounds: 60% of the voting supply, shorter timings.
fn fast_config() -> FastTrack {
    FastTrack {
        threshold_bps: 6_000,
        voting_delay: 300,
        voting_period: 600,
        queue_delay: FAST_QUEUE_DELAY_MIN,
        early_decision: false,
    }
}

/// `fast_config` as the Manager's `GovernanceConfig` takes it.
fn manager_fast(threshold_bps: u32) -> manager::FastTrackSetting {
    let config = fast_config();
    manager::FastTrackSetting::On(manager::FastTrackConfig {
        threshold_bps,
        voting_delay: config.voting_delay,
        voting_period: config.voting_period,
        queue_delay: config.queue_delay,
        early_decision: config.early_decision,
    })
}

/// `text` with the `#proposer=` suffix naming `proposer`, which urgent proposals need.
fn with_suffix(e: &Env, text: &str, proposer: &Address) -> String {
    let mut strkey = [0u8; 56];
    proposer.to_string().copy_into_slice(&mut strkey);
    String::from_str(
        e,
        &std::format!("{text}#proposer={}", core::str::from_utf8(&strkey).unwrap()),
    )
}

/// A proposal's actions and description.
struct Actions {
    targets: Vec<Address>,
    functions: Vec<Symbol>,
    args: Vec<Vec<Val>>,
    description: String,
}

impl Actions {
    fn one(e: &Env, target: &Address, function: &str, args: Vec<Val>, description: &str) -> Self {
        Self {
            targets: vec![e, target.clone()],
            functions: vec![e, Symbol::new(e, function)],
            args: vec![e, args],
            description: s(e, description),
        }
    }

    fn hash(&self, e: &Env) -> BytesN<32> {
        e.crypto()
            .keccak256(&self.description.to_bytes())
            .to_bytes()
    }
}

fn propose(governor: &DaoGovernorContractClient, proposer: &Address, a: &Actions) -> BytesN<32> {
    governor.propose(&a.targets, &a.functions, &a.args, &a.description, proposer)
}

/// Opens the vote, every voter votes For, and the proposal is queued once its vote has ended.
fn vote_and_queue(
    e: &Env,
    governor: &DaoGovernorContractClient,
    voters: &[&Address],
    a: &Actions,
    id: &BytesN<32>,
) {
    let info = governor.proposal(id);
    e.ledger()
        .set_timestamp(e.ledger().timestamp().max(info.vote_start));
    next_ledger(e);
    for voter in voters {
        governor.cast_vote(id, &1, &s(e, "for"), voter);
    }
    e.ledger().set_timestamp(info.vote_end + 1);
    governor.queue(&a.targets, &a.functions, &a.args, &a.hash(e), &0, voters[0]);
    e.ledger().set_timestamp(governor.proposal(id).eta);
}

/// Runs a queued proposal with no mocked auth, so only the Treasury's own authorization (as the
/// direct invoker) reaches its targets.
fn execute(
    e: &Env,
    treasury: &DaoTreasuryContractClient,
    a: &Actions,
) -> Result<BytesN<32>, soroban_sdk::Error> {
    e.set_auths(&[]);
    let result = treasury
        .try_execute(&a.targets, &a.functions, &a.args, &a.hash(e))
        .map(|ok| ok.unwrap())
        .map_err(|err| err.unwrap());
    e.mock_all_auths();
    result
}

/// Proposes, passes, and runs `a` on the normal path. Returns the proposal id.
fn pass(
    e: &Env,
    governor: &DaoGovernorContractClient,
    treasury: &DaoTreasuryContractClient,
    voters: &[&Address],
    a: &Actions,
) -> BytesN<32> {
    next_ledger(e);
    let id = propose(governor, voters[0], a);
    vote_and_queue(e, governor, voters, a, &id);
    assert_eq!(execute(e, treasury, a), Ok(id.clone()));
    assert_eq!(governor.proposal_state(&id), ProposalState::Executed);
    id
}

/// Proposes `a` as urgent (its description gets the proposer suffix), votes For one voter at a
/// time until it passes, which must happen before its vote ends, then queues and runs it.
fn pass_urgent(
    e: &Env,
    governor: &DaoGovernorContractClient,
    treasury: &DaoTreasuryContractClient,
    voters: &[&Address],
    mut a: Actions,
) -> BytesN<32> {
    let text = std::string::ToString::to_string(&a.description);
    a.description = with_suffix(e, &text, voters[0]);
    next_ledger(e);
    let id = governor.propose_urgent(&a.targets, &a.functions, &a.args, &a.description, voters[0]);
    let record = governor.proposal_fast_track(&id).expect("an urgent record");
    assert!(record.urgent);
    let info = governor.proposal(&id);
    e.ledger().set_timestamp(info.vote_start);
    next_ledger(e);
    let mut cast = 0;
    for voter in voters {
        assert_eq!(governor.proposal_state(&id), ProposalState::Active);
        governor.cast_vote(&id, &1, &s(e, "for"), voter);
        cast += 1;
        if governor.proposal_state(&id) == ProposalState::Succeeded {
            break;
        }
    }
    // Passed early, at the threshold: one token, one vote, so the For votes equal it.
    assert_eq!(governor.proposal_state(&id), ProposalState::Succeeded);
    assert_eq!(cast as u128, record.fast_votes);
    assert!(e.ledger().timestamp() < info.vote_end);
    governor.queue(&a.targets, &a.functions, &a.args, &a.hash(e), &0, voters[0]);
    let eta = governor.proposal(&id).eta;
    assert_eq!(eta, e.ledger().timestamp() + record.fast_queue_delay as u64);
    e.ledger().set_timestamp(eta);
    assert_eq!(execute(e, treasury, &a), Ok(id.clone()));
    id
}

/// Whether the last invocation's events include the Governor's
/// `ProposalVetoed { proposal_id, vetoed_by, by_tribe }`. Matched by topics and data, since the
/// Governor's `events` module is private.
fn vetoed(e: &Env, governor: &Address, id: &BytesN<32>, by: &Address, by_tribe: bool) -> bool {
    use soroban_sdk::testutils::Events as _;
    use soroban_sdk::xdr::{ContractEventBody, ScVal};
    use soroban_sdk::TryFromVal;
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

#[test]
fn fixtures_are_0_7_0_code() {
    let e = Env::default();
    assert_eq!(hex(&upload(&e, old_manager::WASM)), OLD_MANAGER_HASH);
    assert_eq!(hex(&upload(&e, old_nqg::WASM)), OLD_NQG_HASH);
    for module in &OLD_MODULES {
        assert_eq!(
            hex(&upload(&e, module.wasm)),
            module.hash,
            "{}",
            module.name
        );
    }
}

#[test]
fn the_new_errors_keep_their_numbers() {
    assert_eq!(manager::ManagerError::InvalidFastTrack as u32, 7155);
    assert_eq!(CustomGovernorError::FastTrackOff as u32, 7526);
    assert_eq!(CustomGovernorError::VetoNotFastTrack as u32, 7529);
}

#[test]
fn release_0_8_0_upgrades_0_7_0_in_place() {
    let e = Env::default();
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().set_sequence_number(1_000);
    e.ledger().set_timestamp(10_000);
    let admin = Address::generate(&e);
    let payment = e.register_stellar_asset_contract_v2(Address::generate(&e));
    let asset = payment.address();

    // --- dev.tribes.build as it runs today -------------------------------------------------------
    let old_manager_hash = upload(&e, old_manager::WASM);
    let manager_id = e.register(
        old_manager::WASM,
        (
            admin.clone(),
            old_manager_hash.clone(),
            s(&e, OLD),
            UPGRADE_DELAY,
        ),
    );
    let old = old_manager::Client::new(&e, &manager_id);
    let old_hashes: std::vec::Vec<BytesN<32>> =
        OLD_MODULES.iter().map(|m| upload(&e, m.wasm)).collect();
    for (module, hash) in OLD_MODULES.iter().zip(&old_hashes) {
        old.register_implementation(&s(&e, module.name), &s(&e, OLD), hash);
        old.set_latest_implementation(&s(&e, module.name), hash);
    }
    let old_current = old_manager::CurrentImplementations {
        token: old_hashes[TOKEN].clone(),
        metadata: old_hashes[METADATA].clone(),
        auction: old_hashes[AUCTION].clone(),
        governor: old_hashes[GOVERNOR].clone(),
        treasury: old_hashes[TREASURY].clone(),
        marketplace: old_hashes[MARKETPLACE].clone(),
        claims: old_hashes[CLAIMS].clone(),
    };
    old.set_current_implementations(&old_current);
    let old_nqg_hash = upload(&e, old_nqg::WASM);
    old.register_implementation(&s(&e, "NqgVotes"), &s(&e, OLD), &old_nqg_hash);
    old.set_current_nqg_votes(&old_nqg_hash);

    // A live token-weighted tribe with every module and three members, with a long voting period.
    let founder = Address::generate(&e);
    let second = Address::generate(&e);
    let third = Address::generate(&e);
    let mut live_params = dev_params(&e, &founder, "rel-live", &asset);
    live_params.initial_config.governance.voting_period = LONG_PERIOD;
    let live = old.create_dao(&live_params);
    let live_contracts = contracts_of(&live);
    set_up(&e, &live.token, &live.metadata, &founder);
    let token = DaoTokenContractClient::new(&e, &live.token);
    token.mint(&founder, &second);
    token.mint(&founder, &third);
    old.launch_dao(
        &live.token,
        &old_manager::LaunchConfig {
            launch_auction: true,
            launch_marketplace: true,
        },
    );
    let voters = [&founder, &second, &third];

    // An NQG tribe launched on 0.7.0: its adapter can't be upgraded and must keep working.
    let old_source = NqgSourceMockClient::new(
        &e,
        &e.register(NqgSourceMock, (Address::generate(&e), 1u32)),
    );
    let old_nqg_founder = Address::generate(&e);
    let mut old_nqg_params = dev_params(&e, &old_nqg_founder, "rel-nqg-old", &asset);
    old_nqg_params.initial_config.modules = Vec::new(&e);
    old_nqg_params
        .initial_config
        .token_settings
        .transfers_locked = true;
    old_nqg_params.initial_config.governance.proposal_threshold = 1_000_000_000;
    old_nqg_params.initial_config.governance.vote_source =
        old_manager::VoteSource::Nqg(old_manager::NqgVoteConfig {
            source: old_source.address.clone(),
            decimals: 9,
            activation_delay: 3 * 300 + common::MIN_NQG_ACTIVATION_DELAY,
        });
    let old_adapter_id = old.predict_vote_adapter(&old_nqg_founder, &1);
    let old_nqg_dao = old.create_dao(&old_nqg_params);
    assert_eq!(code(&old_adapter_id), old_nqg_hash);
    let old_adapter = old_nqg::Client::new(&e, &old_adapter_id);
    let old_member = Address::generate(&e);
    DaoTokenContractClient::new(&e, &old_nqg_dao.token).mint(&old_nqg_founder, &old_member);
    old_source.set_voting_powers(&nqg_power(&e, &old_member, 3_000_000_000_000_000_000));
    let epoch = old_adapter.open_epoch(&false);
    while old_adapter.stage(&epoch, &40) > 0 {}
    e.ledger()
        .set_timestamp(e.ledger().timestamp() + 3 * 300 + common::MIN_NQG_ACTIVATION_DELAY);
    old_adapter.activate(&epoch);
    old.launch_dao(
        &old_nqg_dao.token,
        &old_manager::LaunchConfig {
            launch_auction: false,
            launch_marketplace: false,
        },
    );

    let governor = DaoGovernorContractClient::new(&e, &live.governor);
    let treasury = DaoTreasuryContractClient::new(&e, &live.treasury);
    let auction = DaoAuctionContractClient::new(&e, &live_contracts[AUCTION]);
    let uri_before = token.token_uri(&0);
    let auctioned = auction.get_auction().token_id;
    let new_governor_hash = upload(&e, &built("governor"));
    assert_ne!(new_governor_hash, old_hashes[GOVERNOR]);

    // --- Proposals on the 0.7.0 Governor, before any upgrade -----------------------------------
    // The Governor upgrade, proposed against the announced 0.8.0 hash, first: a proposal made
    // after it with the same timings is still open once it has run.
    let upgrade = Actions::one(
        &e,
        &live.governor,
        "upgrade",
        upgrade_args(&e, &old_hashes[GOVERNOR], &new_governor_hash),
        "Upgrade proposals and votes to 0.8.0",
    );
    next_ledger(&e);
    let upgrade_id = propose(&governor, &founder, &upgrade);
    e.ledger()
        .set_timestamp(governor.proposal(&upgrade_id).vote_start);
    next_ledger(&e);
    for voter in voters {
        governor.cast_vote(&upgrade_id, &1, &s(&e, "for"), voter);
    }
    // The proposal open across the upgrade: the founder votes on 0.7.0, the others on 0.8.0.
    let open = Actions::one(
        &e,
        &live.governor,
        "set_quorum_bps",
        vec![&e, 2_000u32.into_val(&e)],
        "Raise quorum to 20%",
    );
    e.ledger().set_timestamp(e.ledger().timestamp() + 100);
    next_ledger(&e);
    let open_id = propose(&governor, &founder, &open);
    e.ledger()
        .set_timestamp(governor.proposal(&open_id).vote_start);
    next_ledger(&e);
    governor.cast_vote(&open_id, &1, &s(&e, "for"), &founder);
    assert_eq!(
        governor
            .try_cast_vote(&open_id, &1, &s(&e, "again"), &founder)
            .err()
            .unwrap()
            .unwrap(),
        soroban_sdk::Error::from_contract_error(ALREADY_VOTED)
    );
    assert_eq!(governor.proposal_state(&open_id), ProposalState::Active);

    // --- The Manager, after its notice -----------------------------------------------------------
    let manager = ManagerContractClient::new(&e, &manager_id);
    let new_manager_hash = upload(&e, &built("manager"));
    assert_ne!(new_manager_hash, old_manager_hash);
    // The dev Manager registered its own 0.7.0 hash during release 0.7.0
    // (scripts/upgrade-contract.mjs).
    old.register_implementation(&s(&e, "Manager"), &s(&e, OLD), &old_manager_hash);
    old.register_implementation(&s(&e, "Manager"), &s(&e, RELEASE), &new_manager_hash);
    old.set_latest_implementation(&s(&e, "Manager"), &new_manager_hash);
    old.approve_upgrade(&old_manager_hash, &new_manager_hash);
    let notice_from =
        old.upgrade_approved_ledger(&old_manager_hash, &new_manager_hash)
            .expect("approval recorded")
            .max(old.latest_pointer(&s(&e, "Manager")).unwrap().set_ledger) as u32;
    assert_eq!(
        old.try_upgrade_manager(&old_manager_hash, &new_manager_hash),
        Err(Ok(old_manager::ManagerError::UpgradeDelayNotElapsed))
    );
    e.ledger()
        .set_sequence_number(notice_from + UPGRADE_DELAY - 1);
    assert_eq!(
        old.try_upgrade_manager(&old_manager_hash, &new_manager_hash),
        Err(Ok(old_manager::ManagerError::UpgradeDelayNotElapsed))
    );
    e.ledger().set_sequence_number(notice_from + UPGRADE_DELAY);
    old.upgrade_manager(&old_manager_hash, &new_manager_hash);

    assert_eq!(manager.wasm_hash(), new_manager_hash);
    assert_eq!(code(&manager_id), new_manager_hash);
    assert_eq!(manager.version(), s(&e, RELEASE));
    // No layout change, so no `migrate`.
    assert_eq!(manager.storage_version(), 1);

    // --- Everything the 0.7.0 Manager stored still reads ----------------------------------------
    assert_eq!(manager.get_dao_by_slug(&s(&e, "rel-live")), live.token);
    assert_eq!(manager.get_slug(&live.token), Some(s(&e, "rel-live")));
    assert_eq!(
        manager.get_dao_by_slug(&s(&e, "rel-nqg-old")),
        old_nqg_dao.token
    );
    assert_eq!(manager.current_nqg_votes(), Some(old_nqg_hash.clone()));
    for (module, hash) in OLD_MODULES.iter().zip(&old_hashes) {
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

    // --- Governor 0.8.0: registered, approved, latest and current --------------------------------
    // The only module whose code changed; the other six stay registered and current as 0.7.0.
    let governor_name = s(&e, OLD_MODULES[GOVERNOR].name);
    manager.register_implementation(&governor_name, &s(&e, RELEASE), &new_governor_hash);
    manager.approve_upgrade(&old_hashes[GOVERNOR], &new_governor_hash);
    manager.set_latest_implementation(&governor_name, &new_governor_hash);
    assert!(manager.is_upgrade_approved(&old_hashes[GOVERNOR], &new_governor_hash));
    let new_current = manager::CurrentImplementations {
        token: old_hashes[TOKEN].clone(),
        metadata: old_hashes[METADATA].clone(),
        auction: old_hashes[AUCTION].clone(),
        governor: new_governor_hash.clone(),
        treasury: old_hashes[TREASURY].clone(),
        marketplace: old_hashes[MARKETPLACE].clone(),
        claims: old_hashes[CLAIMS].clone(),
    };
    manager.set_current_implementations(&new_current);
    assert_eq!(manager.current_implementations(), Some(new_current));
    let mut new_hashes = old_hashes.clone();
    new_hashes[GOVERNOR] = new_governor_hash.clone();

    // --- NqgVotes 0.8.0 for new NQG tribes --------------------------------------------------------
    let nqg_hash = upload(&e, &built("nqg_votes"));
    assert_ne!(nqg_hash, old_nqg_hash);
    manager.register_implementation(&s(&e, "NqgVotes"), &s(&e, RELEASE), &nqg_hash);
    manager.set_current_nqg_votes(&nqg_hash);
    assert_eq!(manager.current_nqg_votes(), Some(nqg_hash.clone()));

    // --- The live tribe upgrades its Governor by the proposal made on 0.7.0 ---------------------
    e.ledger()
        .set_timestamp(governor.proposal(&upgrade_id).vote_end + 1);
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
    assert_eq!(code(&live.governor), new_governor_hash);
    assert_eq!(governor.wasm_hash(), new_governor_hash);
    assert_eq!(governor.version(), s(&e, RELEASE));
    assert_eq!(governor.storage_version(), 1);
    assert_eq!(
        governor.proposal_state(&upgrade_id),
        ProposalState::Executed
    );

    // Same tribe, same members, same art, same auction.
    assert_eq!(token.owner_of(&0), founder);
    assert_eq!(token.token_uri(&0), uri_before);
    assert_eq!(governor.vote_source(), live.token);
    assert_eq!(governor.treasury(), live.treasury);
    assert_eq!(auction.get_auction().token_id, auctioned);
    assert_eq!(manager.get_dao_by_slug(&s(&e, "rel-live")), live.token);

    // No constructor reran: the fast track is off and there is no vetoer.
    assert_eq!(governor.fast_track(), None);
    assert_eq!(governor.fast_track_effective(), None);
    assert_eq!(governor.vetoer(), None);
    assert_eq!(governor.vetoer_until(), None);
    assert_eq!(governor.pending_vetoer(), None);
    assert_eq!(governor.proposal_fast_track(&open_id), None);

    // --- The proposal opened on 0.7.0 is still voted, queued, and executed on 0.8.0 ---------------
    let open_info = governor.proposal(&open_id);
    assert_eq!(open_info.state, ProposalState::Active);
    assert!(e.ledger().timestamp() < open_info.vote_end);
    next_ledger(&e);
    governor.cast_vote(&open_id, &1, &s(&e, "for"), &second);
    governor.cast_vote(&open_id, &0, &s(&e, "against"), &third);
    assert_eq!(
        governor
            .try_cast_vote(&open_id, &1, &s(&e, "again"), &founder)
            .err()
            .unwrap()
            .unwrap(),
        soroban_sdk::Error::from_contract_error(ALREADY_VOTED),
        "the founder's vote cast on 0.7.0 still counts as cast"
    );
    e.ledger().set_timestamp(open_info.vote_end + 1);
    assert_eq!(governor.proposal_state(&open_id), ProposalState::Succeeded);
    assert_eq!(
        governor
            .try_cast_vote(&open_id, &1, &s(&e, "late"), &founder)
            .err()
            .unwrap()
            .unwrap(),
        soroban_sdk::Error::from_contract_error(PROPOSAL_NOT_ACTIVE)
    );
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
    assert_eq!(governor.proposal_state(&open_id), ProposalState::Executed);
    assert_eq!(governor.quorum_bps(), 2_000);

    // --- The fast track, turned on by proposal -------------------------------------------------
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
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
    pass(
        &e,
        &governor,
        &treasury,
        &voters,
        &Actions::one(
            &e,
            &live.governor,
            "set_fast_track",
            vec![&e, Some(fast_config()).into_val(&e)],
            "Turn the fast track on",
        ),
    );
    assert_eq!(governor.fast_track(), Some(fast_config()));
    // Each fast timing is capped at the tribe's normal one.
    assert_eq!(
        governor.fast_track_effective(),
        Some(FastTrack {
            queue_delay: 300,
            ..fast_config()
        })
    );

    // An urgent proposal passes as soon as its For votes reach the threshold.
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

    // --- A vetoer, named by proposal while the fast track is on ---------------------------------
    let vetoer = Address::generate(&e);
    let name_vetoer = |description: &str| {
        Actions::one(
            &e,
            &live.governor,
            "set_vetoer",
            vec![
                &e,
                Some(vetoer.clone()).into_val(&e),
                Some(e.ledger().timestamp() + 30 * DAY).into_val(&e),
            ],
            description,
        )
    };
    // A normal proposal passes but cannot name one: the whole execution reverts.
    let normal = name_vetoer("Name a vetoer by simple majority");
    next_ledger(&e);
    let normal_id = propose(&governor, &founder, &normal);
    vote_and_queue(&e, &governor, &voters, &normal, &normal_id);
    assert_eq!(
        execute(&e, &treasury, &normal),
        Err(governor_error(CustomGovernorError::VetoNotFastTrack))
    );
    assert_eq!(governor.proposal_state(&normal_id), ProposalState::Queued);
    assert_eq!(governor.pending_vetoer(), None);

    // An urgent proposal at the threshold can.
    let urgent = name_vetoer("Name a vetoer at the threshold");
    let until = e.ledger().timestamp() + 30 * DAY;
    pass_urgent(&e, &governor, &treasury, &voters, urgent);
    assert_eq!(
        governor.pending_vetoer(),
        Some(PendingVetoer {
            vetoer: vetoer.clone(),
            until: Some(until),
        })
    );
    assert_eq!(governor.vetoer(), None);
    governor.accept_vetoer();
    assert_eq!(governor.vetoer(), Some(vetoer.clone()));
    assert_eq!(governor.vetoer_until(), Some(until));
    assert_eq!(governor.pending_vetoer(), None);

    // The vetoer cancels a live proposal.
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
    assert_eq!(governor.proposal_state(&doomed_id), ProposalState::Active);
    governor.veto(&doomed_id, &vetoer);
    assert!(vetoed(&e, &live.governor, &doomed_id, &vetoer, false));
    assert_eq!(governor.proposal_state(&doomed_id), ProposalState::Canceled);
    assert_eq!(governor.proposal(&doomed_id).state, ProposalState::Canceled);
    assert_eq!(target.get_value(), 7);

    // --- The NQG tribe from 0.7.0 keeps its adapter --------------------------------------------
    assert_eq!(code(&old_adapter_id), old_nqg_hash);
    next_ledger(&e);
    assert_eq!(old_adapter.get_votes(&old_member), 3_000_000_000);
    let old_nqg_governor = DaoGovernorContractClient::new(&e, &old_nqg_dao.governor);
    let old_nqg_treasury = DaoTreasuryContractClient::new(&e, &old_nqg_dao.treasury);
    assert_eq!(old_nqg_governor.vote_source(), old_adapter_id);
    // Its Governor upgrades by proposal, and the 0.8.0 Governor counts votes through the 0.7.0
    // adapter, at the snapshot and at the ledger before each vote.
    pass(
        &e,
        &old_nqg_governor,
        &old_nqg_treasury,
        &[&old_member],
        &Actions::one(
            &e,
            &old_nqg_dao.governor,
            "upgrade",
            upgrade_args(&e, &old_hashes[GOVERNOR], &new_governor_hash),
            "Upgrade proposals and votes to 0.8.0",
        ),
    );
    assert_eq!(code(&old_nqg_dao.governor), new_governor_hash);
    assert_eq!(old_nqg_governor.vote_source(), old_adapter_id);
    pass(
        &e,
        &old_nqg_governor,
        &old_nqg_treasury,
        &[&old_member],
        &Actions::one(
            &e,
            &old_nqg_dao.governor,
            "set_quorum_bps",
            vec![&e, 2_000u32.into_val(&e)],
            "Raise quorum to 20%",
        ),
    );
    assert_eq!(old_nqg_governor.quorum_bps(), 2_000);

    // --- New token-weighted tribes on the upgraded Manager -------------------------------------
    // With the fast track on.
    let newcomer = Address::generate(&e);
    let mut on = slug_params(&e, &newcomer, 1, "rel-fast", &asset);
    on.initial_config.governance.fast_track = manager_fast(6_000);
    let created = manager.create_dao(&on);
    for (contract, hash) in contracts_of_new(&created).iter().zip(&new_hashes) {
        assert_eq!(code(contract), *hash);
    }
    let created_governor = DaoGovernorContractClient::new(&e, &created.governor);
    assert_eq!(created_governor.fast_track(), Some(fast_config()));
    assert_eq!(created_governor.vetoer(), None);
    set_up(&e, &created.token, &created.metadata, &newcomer);
    manager.launch_dao(
        &created.token,
        &manager::LaunchConfig {
            launch_auction: true,
            launch_marketplace: false,
        },
    );
    assert_eq!(manager.get_dao_by_slug(&s(&e, "rel-fast")), created.token);
    assert_eq!(created_governor.fast_track(), Some(fast_config()));

    // With it off.
    let plain_founder = Address::generate(&e);
    let off = slug_params(&e, &plain_founder, 1, "rel-plain", &asset);
    assert_eq!(
        off.initial_config.governance.fast_track,
        manager::FastTrackSetting::Off
    );
    let plain = manager.create_dao(&off);
    assert_eq!(code(&plain.governor), new_governor_hash);
    assert_eq!(
        DaoGovernorContractClient::new(&e, &plain.governor).fast_track(),
        None
    );

    // Out of bounds: a threshold at half the supply is refused, and nothing is created.
    let refused_founder = Address::generate(&e);
    let mut refused = slug_params(&e, &refused_founder, 1, "rel-refused", &asset);
    refused.initial_config.governance.fast_track = manager_fast(5_000);
    assert_eq!(
        manager.try_create_dao(&refused),
        Err(Ok(manager::ManagerError::InvalidFastTrack))
    );
    assert_eq!(manager::ManagerError::InvalidFastTrack as u32, 7155);

    // --- A new NQG tribe on NqgVotes 0.8.0 ------------------------------------------------------
    let nqg = NqgSourceMockClient::new(
        &e,
        &e.register(NqgSourceMock, (Address::generate(&e), 1u32)),
    );
    let nqg_founder = Address::generate(&e);
    let nqg_delay = 3 * 300 + common::MIN_NQG_ACTIVATION_DELAY;
    let mut params = slug_params_with(&e, &nqg_founder, 1, "rel-nqg", Vec::new(&e));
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
    assert_eq!(code(&nqg_dao.governor), new_governor_hash);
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
    next_ledger(&e);
    assert_eq!(adapter.get_votes(&member), 2_000_000_000);
    // The 0.7.0 tribe still runs the 0.7.0 adapter.
    assert_eq!(code(&old_adapter_id), old_nqg_hash);

    // --- GOV-06: no way back from the gate -------------------------------------------------------
    // Nothing in this release approves 0.8.0 -> 0.7.0 for the Governor (docs/AGENT_WORKFLOW.md,
    // release promotion; docs/SECURITY_MODEL.md, the fast-track gate).
    assert!(!manager.is_upgrade_approved(&new_governor_hash, &old_hashes[GOVERNOR]));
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

/// Governor 0.8.0 from the 0.4.0, 0.6.0, and 0.6.1 builds, with this file's helpers.
#[path = "release_0_8_0_paths.rs"]
mod paths;

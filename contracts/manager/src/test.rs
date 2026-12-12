#![cfg(test)]

extern crate std;

use soroban_sdk::{
    contract, contractimpl,
    testutils::Address as _,
    xdr::{LedgerEntryData, Limits, ScAddress, ScVal, WriteXdr},
    Address, Bytes, BytesN, Env, String,
};

use crate::{ManagerContract, ManagerContractClient};

fn setup() -> (Env, ManagerContractClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let contract_id = env.register(
        ManagerContract,
        (
            admin.clone(),
            BytesN::from_array(&env, &[0u8; 32]),
            String::from_str(&env, "0.1.0"),
            TEST_UPGRADE_DELAY,
        ),
    );
    let client = ManagerContractClient::new(&env, &contract_id);

    (env, client, admin)
}

#[test]
fn test_initialization() {
    let (env, client, admin) = setup();

    assert_eq!(client.version(), String::from_str(&env, "0.1.0"));
    assert_eq!(client.wasm_hash(), BytesN::from_array(&env, &[0u8; 32]));
    let _ = client;
    let _ = admin;
}

#[test]
fn implementation_version_is_available_by_hash() {
    let (env, client, _admin) = setup();
    let wasm_hash = BytesN::from_array(&env, &[1u8; 32]);
    let version = String::from_str(&env, "1.2.3");

    client.register_implementation(&String::from_str(&env, "Token"), &version, &wasm_hash);

    assert_eq!(client.get_implementation_version(&wasm_hash), Some(version));
}

#[test]
#[should_panic(expected = "Error(Contract, #7105)")]
fn reject_cross_module_upgrade_approval() {
    let (env, client, _admin) = setup();
    let token_hash = BytesN::from_array(&env, &[1u8; 32]);
    let auction_hash = BytesN::from_array(&env, &[2u8; 32]);

    client.register_implementation(
        &String::from_str(&env, "Token"),
        &String::from_str(&env, "1.0.0"),
        &token_hash,
    );
    client.register_implementation(
        &String::from_str(&env, "Auction"),
        &String::from_str(&env, "1.0.0"),
        &auction_hash,
    );

    client.approve_upgrade(&token_hash, &auction_hash);
}

#[test]
fn test_register_implementation() {
    let (env, client, admin) = setup();

    let name = String::from_str(&env, "Token");
    let version = String::from_str(&env, "1");
    let wasm_hash = BytesN::from_array(&env, &[0u8; 32]);

    client.register_implementation(&name, &version, &wasm_hash);

    // Registration alone does not select "latest".
    assert!(client.get_latest_implementation(&name).is_none());
    client.set_latest_implementation(&name, &wasm_hash);

    let implementation = client.get_latest_implementation(&name);
    assert!(implementation.is_some());

    let impl_data = implementation.unwrap();
    assert_eq!(impl_data.name, name);
    assert_eq!(impl_data.version, version);
    assert_eq!(impl_data.wasm_hash, wasm_hash);
    assert!(!impl_data.revoked);

    let _ = admin;
}

#[test]
fn test_approve_upgrade() {
    let (env, client, admin) = setup();

    let name = String::from_str(&env, "Token");
    let from_hash = BytesN::from_array(&env, &[1u8; 32]);
    let to_hash = BytesN::from_array(&env, &[2u8; 32]);

    // Register both implementations
    client.register_implementation(&name, &String::from_str(&env, "1"), &from_hash);
    client.register_implementation(&name, &String::from_str(&env, "2"), &to_hash);

    // Approve upgrade
    client.approve_upgrade(&from_hash, &to_hash);

    // Verify upgrade is approved
    assert!(client.is_upgrade_approved(&from_hash, &to_hash));

    let _ = admin;
}

#[test]
fn test_revoke_implementation() {
    let (env, client, admin) = setup();

    let name = String::from_str(&env, "Token");
    let wasm_hash = BytesN::from_array(&env, &[1u8; 32]);

    // Register implementation
    client.register_implementation(&name, &String::from_str(&env, "1"), &wasm_hash);

    // Revoke it
    client.revoke_implementation(&wasm_hash);

    // Verify it's revoked
    let implementation = client.get_implementation(&wasm_hash);
    assert!(implementation.is_some());
    assert!(implementation.unwrap().revoked);

    let _ = admin;
}

#[test]
fn test_factory_pause() {
    let (env, client, admin) = setup();

    // Pause factory
    client.pause_factory();

    // Unpause factory
    client.unpause_factory();

    let _ = env;
    let _ = admin;
}

/// Registers one placeholder hash per factory slot (bytes 1..=7) and returns
/// them as the `CurrentImplementations` to set.
fn register_placeholder_implementations(
    env: &Env,
    client: &ManagerContractClient,
) -> crate::storage::CurrentImplementations {
    let names = [
        "Token",
        "Metadata",
        "Auction",
        "Governor",
        "Treasury",
        "Marketplace",
        "ClaimMinter",
    ];
    let hashes: std::vec::Vec<BytesN<32>> = (1..=7u8)
        .map(|b| BytesN::from_array(env, &[b; 32]))
        .collect();
    for (name, hash) in names.iter().zip(hashes.iter()) {
        client.register_implementation(
            &String::from_str(env, name),
            &String::from_str(env, "1"),
            hash,
        );
    }
    placeholder_hashes(env)
}

/// The placeholder hashes `register_placeholder_implementations` registers.
fn placeholder_hashes(env: &Env) -> crate::storage::CurrentImplementations {
    let h = |b: u8| BytesN::from_array(env, &[b; 32]);
    crate::storage::CurrentImplementations {
        token: h(1),
        metadata: h(2),
        auction: h(3),
        governor: h(4),
        treasury: h(5),
        marketplace: h(6),
        claims: h(7),
    }
}

#[test]
fn test_set_current_implementations() {
    let (env, client, admin) = setup();
    assert_eq!(client.current_implementations(), None);
    let expected = register_placeholder_implementations(&env, &client);
    client.set_current_implementations(&expected);
    let token_impl = client.get_implementation(&expected.token).unwrap();
    assert_eq!(token_impl.name, String::from_str(&env, "Token"));
    assert_eq!(client.current_implementations(), Some(expected.clone()));

    // A hash under another slot's name is refused.
    let mut swapped = expected.clone();
    swapped.claims = expected.marketplace.clone();
    assert_eq!(
        client.try_set_current_implementations(&swapped),
        Err(Ok(crate::ManagerError::InvalidImplementationName))
    );

    // Revoking a current hash does not hide it: DAOs created from it still run
    // it, and platform code renewal must keep finding it.
    client.revoke_implementation(&expected.token);
    assert_eq!(client.current_implementations(), Some(expected));

    let _ = admin;
}

#[test]
#[should_panic]
fn test_set_current_implementations_rejects_unknown_hash() {
    let (env, client, admin) = setup();
    // Unknown implementation hashes must not become deployable defaults.
    client.set_current_implementations(&placeholder_hashes(&env));
    let _ = admin;
}

#[test]
fn test_predict_addresses() {
    let (env, client, admin) = setup();
    let current = register_placeholder_implementations(&env, &client);
    client.set_current_implementations(&current);

    let creator = Address::generate(&env);
    let nonce = 123u64;

    // Predict addresses
    let addresses = client.predict_addresses(&creator, &nonce);

    // Verify all addresses are returned
    assert_ne!(addresses.token, addresses.metadata);
    assert_ne!(Some(addresses.token.clone()), addresses.auction);
    assert_ne!(addresses.auction, addresses.claims);
    assert_ne!(addresses.token, addresses.governor);
    assert_ne!(addresses.token, addresses.treasury);

    // Predicting with same parameters should give same addresses
    let addresses2 = client.predict_addresses(&creator, &nonce);
    assert_eq!(addresses.token, addresses2.token);
    assert_eq!(addresses.metadata, addresses2.metadata);
    assert_eq!(addresses.auction, addresses2.auction);
    assert_eq!(addresses.governor, addresses2.governor);
    assert_eq!(addresses.treasury, addresses2.treasury);

    // Different nonce should give different addresses
    let addresses3 = client.predict_addresses(&creator, &456u64);
    assert_ne!(addresses.token, addresses3.token);

    let _ = admin;
}

#[test]
#[should_panic]
fn test_create_dao_when_paused_fails() {
    use crate::storage::DaoCreationParams;

    let (env, client, _admin) = setup();

    // Pause the factory
    client.pause_factory();

    // Try to create DAO - should fail
    let deployer = Address::generate(&env);
    let params = DaoCreationParams {
        deployer: deployer.clone(),
        nonce: 1,
        launch_admin: deployer,
        initial_config: crate::storage::InitialDaoConfigValues {
            token_name: String::from_str(&env, "DAO"),
            token_symbol: String::from_str(&env, "DAO"),
            profile: String::from_str(&env, r#"{"v":1,"description":"Test DAO"}"#),
            renderer_base: String::from_str(&env, "https://example.com/render"),
            slug: String::from_str(&env, "dao-one"),
            governance: crate::storage::GovernanceConfig {
                voting_delay: 1,
                voting_period: 1,
                queue_delay: 1,
                proposal_threshold: 1,
                quorum_bps: 1,
                vote_source: crate::storage::VoteSource::Token,
                fast_track: crate::storage::FastTrackSetting::Off,
            },
            modules: soroban_sdk::vec![
                &env,
                crate::storage::ModuleSpec::Auction(crate::storage::AuctionConfig {
                    duration: 1,
                    reserve_price: 1,
                    time_buffer: common::MIN_AUCTION_TIME_BUFFER,
                    payment_asset: Address::generate(&env),
                }),
                crate::storage::ModuleSpec::Marketplace(crate::storage::MarketplaceConfig {
                    payment_asset: Address::generate(&env),
                    secondary_fee_bps: 1,
                }),
            ],
            token_settings: Default::default(),
            transfer_agents: soroban_sdk::Vec::new(&env),
        },
    };

    client.create_dao(&params);
}

#[test]
fn test_multiple_implementation_versions() {
    let (env, client, admin) = setup();

    let name = String::from_str(&env, "Token");
    let v1_wasm = BytesN::from_array(&env, &[1u8; 32]);
    let v2_wasm = BytesN::from_array(&env, &[2u8; 32]);
    let v3_wasm = BytesN::from_array(&env, &[3u8; 32]);

    // Register multiple versions
    client.register_implementation(&name, &String::from_str(&env, "1"), &v1_wasm);
    client.register_implementation(&name, &String::from_str(&env, "2"), &v2_wasm);
    client.register_implementation(&name, &String::from_str(&env, "3"), &v3_wasm);

    // "Latest" is selected explicitly; registering an older release after it
    // (e.g. a v2 patch) never regresses it.
    client.set_latest_implementation(&name, &v3_wasm);
    client.register_implementation(
        &name,
        &String::from_str(&env, "2.1"),
        &BytesN::from_array(&env, &[4u8; 32]),
    );
    let latest = client.get_latest_implementation(&name).unwrap();
    assert_eq!(latest.version, String::from_str(&env, "3"));
    assert_eq!(latest.wasm_hash, v3_wasm);

    // All versions should be retrievable by hash
    let v1_impl = client.get_implementation(&v1_wasm).unwrap();
    assert_eq!(v1_impl.version, String::from_str(&env, "1"));

    let v2_impl = client.get_implementation(&v2_wasm).unwrap();
    assert_eq!(v2_impl.version, String::from_str(&env, "2"));

    let _ = admin;
}

#[test]
fn test_implementation_not_found() {
    let (env, client, admin) = setup();

    let nonexistent_hash = BytesN::from_array(&env, &[99u8; 32]);

    // Should return None for nonexistent implementation
    assert!(client.get_implementation(&nonexistent_hash).is_none());

    let name = String::from_str(&env, "NonExistent");
    assert!(client.get_latest_implementation(&name).is_none());

    let _ = admin;
}

#[test]
fn test_upgrade_approval_workflow() {
    let (env, client, admin) = setup();

    let name = String::from_str(&env, "Token");
    let v1_wasm = BytesN::from_array(&env, &[1u8; 32]);
    let v2_wasm = BytesN::from_array(&env, &[2u8; 32]);
    let v3_wasm = BytesN::from_array(&env, &[3u8; 32]);

    // Register versions
    client.register_implementation(&name, &String::from_str(&env, "1"), &v1_wasm);
    client.register_implementation(&name, &String::from_str(&env, "2"), &v2_wasm);
    client.register_implementation(&name, &String::from_str(&env, "3"), &v3_wasm);

    // Approve multiple upgrade paths
    client.approve_upgrade(&v1_wasm, &v2_wasm); // v1 -> v2
    client.approve_upgrade(&v2_wasm, &v3_wasm); // v2 -> v3

    // Verify approved paths
    assert!(client.is_upgrade_approved(&v1_wasm, &v2_wasm));
    assert!(client.is_upgrade_approved(&v2_wasm, &v3_wasm));

    // Verify non-approved paths
    assert!(!client.is_upgrade_approved(&v1_wasm, &v3_wasm)); // v1 -> v3 not approved

    let _ = admin;
}

#[test]
fn test_factory_pause_unpause_idempotent() {
    let (env, client, _admin) = setup();

    // Pause twice - should not panic
    client.pause_factory();
    client.pause_factory();

    // Unpause twice - should not panic
    client.unpause_factory();
    client.unpause_factory();

    let _ = env;
}

#[test]
fn test_register_same_hash_twice_is_rejected() {
    let (env, client, _admin) = setup();

    let name = String::from_str(&env, "Token");
    let wasm_hash = BytesN::from_array(&env, &[1u8; 32]);

    client.register_implementation(&name, &String::from_str(&env, "1"), &wasm_hash);

    // Re-registering (same or different metadata) must not overwrite.
    for (n, v) in [("Token", "1"), ("Auction", "9")] {
        let r = client.try_register_implementation(
            &String::from_str(&env, n),
            &String::from_str(&env, v),
            &wasm_hash,
        );
        assert_eq!(
            r.err().unwrap().unwrap(),
            crate::ManagerError::ImplementationAlreadyRegistered
        );
    }

    // Revoked records cannot be un-revoked by re-registering.
    client.revoke_implementation(&wasm_hash);
    let r = client.try_register_implementation(&name, &String::from_str(&env, "1"), &wasm_hash);
    assert_eq!(
        r.err().unwrap().unwrap(),
        crate::ManagerError::ImplementationAlreadyRegistered
    );
    let implementation = client.get_implementation(&wasm_hash).unwrap();
    assert!(implementation.revoked);
    assert_eq!(implementation.version, String::from_str(&env, "1"));
}

#[test]
fn test_revoked_source_can_be_approved_and_migrate_away() {
    let (env, client, _admin) = setup();
    let name = String::from_str(&env, "Token");
    let b = BytesN::from_array(&env, &[2u8; 32]);
    let c = BytesN::from_array(&env, &[3u8; 32]);
    client.register_implementation(&name, &String::from_str(&env, "2"), &b);
    client.register_implementation(&name, &String::from_str(&env, "3"), &c);

    client.revoke_implementation(&b);
    client.approve_upgrade(&b, &c);
    assert!(client.is_upgrade_approved(&b, &c));
    // The revoked version is still readable, so the module's version() keeps working.
    assert_eq!(
        client.get_implementation_version(&b),
        Some(String::from_str(&env, "2"))
    );
}

#[test]
fn test_revoked_target_is_rejected_for_approval_and_for_existing_approval() {
    let (env, client, _admin) = setup();
    let name = String::from_str(&env, "Token");
    let a = BytesN::from_array(&env, &[1u8; 32]);
    let b = BytesN::from_array(&env, &[2u8; 32]);
    let c = BytesN::from_array(&env, &[3u8; 32]);
    client.register_implementation(&name, &String::from_str(&env, "1"), &a);
    client.register_implementation(&name, &String::from_str(&env, "2"), &b);
    client.register_implementation(&name, &String::from_str(&env, "3"), &c);

    client.approve_upgrade(&a, &b);
    client.revoke_implementation(&b);
    assert!(!client.is_upgrade_approved(&a, &b));

    client.revoke_implementation(&c);
    let r = client.try_approve_upgrade(&a, &c);
    assert_eq!(
        r.err().unwrap().unwrap(),
        crate::ManagerError::InvalidUpgradePath
    );
}

#[test]
fn test_cancel_pending_admin() {
    let (env, client, admin) = setup();
    let new_admin = Address::generate(&env);

    // Nothing pending.
    let r = client.try_cancel_pending_admin();
    assert_eq!(
        r.err().unwrap().unwrap(),
        crate::ManagerError::NoPendingAdmin
    );

    client.propose_admin(&new_admin);
    client.cancel_pending_admin();
    assert_eq!(client.get_pending_admin(), None);
    assert_eq!(client.get_admin(), Some(admin));
    // The cancelled proposal can no longer be accepted.
    let r = client.try_accept_admin();
    assert_eq!(
        r.err().unwrap().unwrap(),
        crate::ManagerError::NoPendingAdmin
    );
}

#[test]
#[should_panic]
fn test_revoke_already_revoked_implementation_fails() {
    let (env, client, _admin) = setup();

    let name = String::from_str(&env, "Token");
    let wasm_hash = BytesN::from_array(&env, &[1u8; 32]);

    client.register_implementation(&name, &String::from_str(&env, "1"), &wasm_hash);
    client.revoke_implementation(&wasm_hash);

    // Revoke again - should panic with ImplementationAlreadyRevoked
    client.revoke_implementation(&wasm_hash);

    let _ = env;
}

#[test]
fn test_approve_same_upgrade_twice() {
    let (env, client, _admin) = setup();

    let name = String::from_str(&env, "Token");
    let from_hash = BytesN::from_array(&env, &[1u8; 32]);
    let to_hash = BytesN::from_array(&env, &[2u8; 32]);

    client.register_implementation(&name, &String::from_str(&env, "1"), &from_hash);
    client.register_implementation(&name, &String::from_str(&env, "2"), &to_hash);

    // Approve once
    client.approve_upgrade(&from_hash, &to_hash);

    // Approve again - should not panic
    client.approve_upgrade(&from_hash, &to_hash);

    assert!(client.is_upgrade_approved(&from_hash, &to_hash));

    let _ = env;
}

#[test]
fn test_get_latest_implementation_with_revoked() {
    let (env, client, _admin) = setup();

    let name = String::from_str(&env, "Token");
    let v1_wasm = BytesN::from_array(&env, &[1u8; 32]);
    let v2_wasm = BytesN::from_array(&env, &[2u8; 32]);

    client.register_implementation(&name, &String::from_str(&env, "1"), &v1_wasm);
    client.register_implementation(&name, &String::from_str(&env, "2"), &v2_wasm);
    client.set_latest_implementation(&name, &v2_wasm);

    // Revoke v2 (latest)
    client.revoke_implementation(&v2_wasm);

    // Revoked implementations must never be returned as deployable latest versions.
    assert!(client.get_latest_implementation(&name).is_none());

    let _ = env;
}

// ============================================================================
// Storage-growth tests (instance entry must stay bounded)
// ============================================================================

use crate::storage::{
    AuctionConfig, DaoCreationParams, GovernanceConfig, InitialDaoConfigValues, LaunchConfig,
    ManagerKey, MarketplaceConfig, ModuleSpec, PendingDao,
};

/// Platform upgrade notice used by these tests (short; a deploy-time choice).
const TEST_UPGRADE_DELAY: u32 = 1_000;

/// The hash native mocks and modules report as their own code (their stored
/// `wasm_hash()`, the hash empty WASM had as every native contract's code
/// before soroban-sdk 28). Registered by `register_native_hash`, so module
/// upgrades and claim recoveries can start from it.
fn native_hash(env: &Env) -> BytesN<32> {
    env.crypto().sha256(&Bytes::new(env)).into()
}

/// The code `contract` runs, as `launch_dao` reads it (`executable()`). Since
/// soroban-sdk 28 every natively registered contract gets its own code entry.
fn code_of(contract: &Address) -> BytesN<32> {
    match contract.executable() {
        Some(soroban_sdk::Executable::Wasm(hash)) => hash,
        other => panic!("{contract:?} runs no WASM: {other:?}"),
    }
}

/// Register the code each of `contracts` runs, as `ClaimMinter` like
/// `register_native_hash`, so DAOs built from native contracts can launch.
fn register_code(env: &Env, client: &ManagerContractClient, contracts: &[&Address]) {
    for contract in contracts {
        let hash = code_of(contract);
        if client.get_implementation(&hash).is_none() {
            client.register_implementation(
                &String::from_str(env, "ClaimMinter"),
                &String::from_str(env, "1"),
                &hash,
            );
        }
    }
}

/// `register_code` for every contract a pending DAO names.
fn register_dao_code(env: &Env, client: &ManagerContractClient, a: &crate::storage::DaoAddresses) {
    let mut all = std::vec![&a.token, &a.metadata, &a.governor, &a.treasury];
    all.extend(a.auction.iter());
    all.extend(a.marketplace.iter());
    all.extend(a.claims.iter());
    register_code(env, client, &all);
}

/// Register `native_hash` once, so DAOs built from native mocks can launch.
/// It is registered as `ClaimMinter`, the only name `recover_claims` moves a
/// drive's ClaimMinter to (along an approved path, so from the same name).
fn register_native_hash(env: &Env, client: &ManagerContractClient) -> BytesN<32> {
    let hash = native_hash(env);
    if client.get_implementation(&hash).is_none() {
        client.register_implementation(
            &String::from_str(env, "ClaimMinter"),
            &String::from_str(env, "1"),
            &hash,
        );
    }
    hash
}

/// A fresh Stellar Asset Contract: the only kind of payment asset the
/// Manager accepts.
fn test_asset(env: &Env) -> Address {
    env.register_stellar_asset_contract_v2(Address::generate(env))
        .address()
}

/// Minimal valid Soroban WASM exporting `__constructor(ctor_arity)` and one
/// more function (`second`: name and arity), both returning void. Lets
/// `create_dao` run its real deploy path without the full module WASMs (the
/// Token stub exports `register_module`, which `create_dao` calls).
fn stub_wasm(env: &Env, tag: &str, ctor_arity: usize, second: (&str, usize)) -> Bytes {
    let (second_name, init_arity) = second;
    fn func_type(out: &mut std::vec::Vec<u8>, arity: usize) {
        out.push(0x60);
        out.push(arity as u8);
        out.extend(core::iter::repeat_n(0x7e, arity));
        out.extend([0x01, 0x7e]);
    }
    fn section(out: &mut std::vec::Vec<u8>, id: u8, body: &[u8]) {
        out.push(id);
        out.push(body.len() as u8);
        out.extend(body);
    }
    let mut m: std::vec::Vec<u8> = std::vec![0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
    // Env meta: interface version 27 (matches soroban-sdk 27).
    let mut meta = std::vec![17u8];
    meta.extend(b"contractenvmetav0");
    meta.extend([0, 0, 0, 0, 0, 0, 0, 27, 0, 0, 0, 0]);
    section(&mut m, 0, &meta);
    let mut types = std::vec![2u8];
    func_type(&mut types, ctor_arity);
    func_type(&mut types, init_arity);
    section(&mut m, 1, &types);
    section(&mut m, 3, &[2, 0, 1]);
    let mut exports = std::vec![2u8, 13];
    exports.extend(b"__constructor");
    exports.extend([0x00, 0x00, second_name.len() as u8]);
    exports.extend(second_name.as_bytes());
    exports.extend([0x00, 0x01]);
    section(&mut m, 7, &exports);
    section(&mut m, 10, &[2, 4, 0, 0x42, 2, 0x0b, 4, 0, 0x42, 2, 0x0b]);
    // Trailing custom section makes each stub's hash unique even when arities match.
    let mut tail = std::vec![tag.len() as u8];
    tail.extend(tag.as_bytes());
    section(&mut m, 0, &tail);
    Bytes::from_slice(env, &m)
}

/// Registers stub implementations matching the current constructor arities and
/// sets them as the factory defaults.
fn register_stub_implementations(env: &Env, client: &ManagerContractClient) {
    let specs: [(&str, usize, (&str, usize)); 7] = [
        ("Token", 8, ("register_module", 3)),
        ("Metadata", 10, ("initialize", 0)),
        ("Auction", 10, ("initialize", 0)),
        ("Governor", 11, ("initialize", 0)),
        ("Treasury", 4, ("initialize", 0)),
        ("Marketplace", 7, ("initialize", 0)),
        ("ClaimMinter", 6, ("initialize", 0)),
    ];
    let mut hashes = std::vec::Vec::new();
    for (name, ctor, second) in specs {
        let hash = env
            .deployer()
            .upload_contract_wasm(stub_wasm(env, name, ctor, second));
        client.register_implementation(
            &String::from_str(env, name),
            &String::from_str(env, "1"),
            &hash,
        );
        client.set_latest_implementation(&String::from_str(env, name), &hash);
        hashes.push(hash);
    }
    client.set_current_implementations(&crate::storage::CurrentImplementations {
        token: hashes[0].clone(),
        metadata: hashes[1].clone(),
        auction: hashes[2].clone(),
        governor: hashes[3].clone(),
        treasury: hashes[4].clone(),
        marketplace: hashes[5].clone(),
        claims: hashes[6].clone(),
    });
}

/// Unique per-nonce slug ("dao-<nonce>") so tests can create many DAOs.
fn slug_for_nonce(env: &Env, nonce: u64) -> String {
    let mut digits = [0u8; 20];
    let mut n = nonce;
    let mut i = digits.len();
    loop {
        i -= 1;
        digits[i] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    let mut buf = [0u8; 24];
    buf[..4].copy_from_slice(b"dao-");
    let d = &digits[i..];
    buf[4..4 + d.len()].copy_from_slice(d);
    String::from_bytes(env, &buf[..4 + d.len()])
}

fn dao_params(env: &Env, deployer: &Address, nonce: u64) -> DaoCreationParams {
    let asset = test_asset(env);
    DaoCreationParams {
        deployer: deployer.clone(),
        nonce,
        launch_admin: deployer.clone(),
        initial_config: InitialDaoConfigValues {
            token_name: String::from_str(env, "DAO"),
            token_symbol: String::from_str(env, "DAO"),
            profile: String::from_str(env, r#"{"v":1,"description":"Test DAO"}"#),
            renderer_base: String::from_str(env, "https://example.com/render"),
            slug: slug_for_nonce(env, nonce),
            governance: GovernanceConfig {
                voting_delay: 300,
                voting_period: 300,
                queue_delay: 300,
                proposal_threshold: 1,
                quorum_bps: 1000,
                vote_source: crate::storage::VoteSource::Token,
                fast_track: crate::storage::FastTrackSetting::Off,
            },
            modules: soroban_sdk::vec![
                env,
                ModuleSpec::Auction(AuctionConfig {
                    duration: 300,
                    reserve_price: 1000,
                    time_buffer: common::MIN_AUCTION_TIME_BUFFER,
                    payment_asset: asset.clone(),
                }),
                ModuleSpec::Marketplace(MarketplaceConfig {
                    payment_asset: asset,
                    secondary_fee_bps: 100,
                }),
            ],
            token_settings: Default::default(),
            transfer_agents: soroban_sdk::Vec::new(env),
        },
    }
}

/// The auction spec in `params` (tests tweak its bounds).
fn auction_spec(params: &mut DaoCreationParams) -> AuctionConfig {
    match params.initial_config.modules.get(0) {
        Some(ModuleSpec::Auction(config)) => config,
        _ => panic!("dao_params lists the auction first"),
    }
}

/// Replace the auction spec in `params`.
fn set_auction_spec(params: &mut DaoCreationParams, config: AuctionConfig) {
    params
        .initial_config
        .modules
        .set(0, ModuleSpec::Auction(config));
}

/// XDR length of the Manager contract instance ledger entry.
fn instance_entry_xdr_len(env: &Env, manager: &Address) -> usize {
    let target = ScAddress::from(manager);
    let snapshot = env.to_ledger_snapshot();
    for (_, (entry, _)) in snapshot.ledger_entries.iter() {
        if let LedgerEntryData::ContractData(cd) = &entry.data {
            if cd.contract == target && cd.key == ScVal::LedgerKeyContractInstance {
                return entry.to_xdr(Limits::none()).unwrap().len();
            }
        }
    }
    panic!("manager instance entry not found");
}

/// Mock module used to let `launch_dao` complete for a seeded PendingDao.
/// Real-module launch behavior is covered by the `real_dao` tests below.
#[contract]
struct MockModule;

#[contractimpl]
impl MockModule {
    pub fn wasm_hash(e: Env) -> BytesN<32> {
        e.storage()
            .instance()
            .get(&2u32)
            .unwrap_or(BytesN::from_array(&e, &[0u8; 32]))
    }
    pub fn admin(e: Env) -> Address {
        e.storage().instance().get(&1u32).unwrap()
    }
    pub fn total_supply(_e: Env) -> i128 {
        1
    }
    /// Unlocked unless a test set instance key 4.
    pub fn transfers_locked(e: Env) -> bool {
        e.storage().instance().get(&4u32).unwrap_or(false)
    }
    /// Everyone holds one token.
    pub fn balance(_e: Env, _account: Address) -> u32 {
        1
    }
    pub fn launch(
        _e: Env,
        _treasury: Address,
        _grants: soroban_sdk::Vec<common::modules::MintGrant>,
    ) {
    }
    pub fn register_module(
        _e: Env,
        _kind: soroban_sdk::Symbol,
        _address: Address,
        _non_voting: bool,
    ) {
    }
    /// Mock tokens never go Live (the launch path does not mark them).
    pub fn is_live(_e: Env) -> bool {
        false
    }
    /// A fixed Treasury stand-in for `create_module`'s wiring.
    pub fn treasury(e: Env) -> Address {
        e.current_contract_address()
    }
    /// The module of `kind` in the seeded registry.
    pub fn module(e: Env, kind: soroban_sdk::Symbol) -> Option<Address> {
        Self::modules(e)
            .iter()
            .find(|m| m.kind == kind)
            .map(|m| m.address)
    }
    /// The registry `seed_registry` wrote (empty by default).
    pub fn modules(e: Env) -> soroban_sdk::Vec<common::modules::ModuleEntry> {
        e.storage()
            .instance()
            .get(&3u32)
            .unwrap_or(soroban_sdk::Vec::new(&e))
    }
}

/// Give a mock token a registry holding mock Auction and Marketplace modules,
/// as `create_dao` registers them.
fn seed_registry(env: &Env, token: &Address, auction: &Address, marketplace: &Address) {
    use common::modules::ModuleEntry;
    let entries = soroban_sdk::vec![
        env,
        ModuleEntry {
            kind: soroban_sdk::Symbol::new(env, "auction"),
            address: auction.clone(),
            non_voting: true,
        },
        ModuleEntry {
            kind: soroban_sdk::Symbol::new(env, "marketplace"),
            address: marketplace.clone(),
            non_voting: true,
        },
    ];
    env.as_contract(token, || env.storage().instance().set(&3u32, &entries));
}

#[contract]
struct MockLaunchModule;

#[contractimpl]
impl MockLaunchModule {
    pub fn wasm_hash(e: Env) -> BytesN<32> {
        e.storage()
            .instance()
            .get(&2u32)
            .unwrap_or(BytesN::from_array(&e, &[0u8; 32]))
    }
    pub fn launch(_e: Env, _treasury: Address) {}
    /// A Governor's vote source when a test set one (key 3); otherwise the
    /// call fails, as on a Governor older than the view.
    pub fn vote_source(e: Env) -> Address {
        e.storage().instance().get(&3u32).unwrap()
    }
}

#[contract]
struct MockToggleModule;

#[contractimpl]
impl MockToggleModule {
    pub fn wasm_hash(e: Env) -> BytesN<32> {
        e.storage()
            .instance()
            .get(&2u32)
            .unwrap_or(BytesN::from_array(&e, &[0u8; 32]))
    }
    pub fn launch(_e: Env, _treasury: Address, _flag: bool) {}
    /// Mocks are paid in themselves; seeded PendingDaos record the same.
    pub fn payment_asset(e: Env) -> Address {
        e.current_contract_address()
    }
}

/// Provide auth for `create_dao` from exactly the given signers.
fn mock_create_dao_auth(
    env: &Env,
    client: &ManagerContractClient,
    signers: &[&Address],
    params: &DaoCreationParams,
) {
    use soroban_sdk::{
        testutils::{MockAuth, MockAuthInvoke},
        IntoVal,
    };
    let invoke = MockAuthInvoke {
        contract: &client.address,
        fn_name: "create_dao",
        args: (params.clone(),).into_val(env),
        sub_invokes: &[],
    };
    let auths: std::vec::Vec<MockAuth> = signers
        .iter()
        .map(|a| MockAuth {
            address: a,
            invoke: &invoke,
        })
        .collect();
    env.mock_auths(&auths);
}

fn split_params(env: &Env) -> (Address, Address, DaoCreationParams) {
    let deployer = Address::generate(env);
    let admin = Address::generate(env);
    let mut params = dao_params(env, &deployer, 1);
    params.launch_admin = admin.clone();
    (deployer, admin, params)
}

#[test]
fn create_dao_fails_with_only_deployer_auth() {
    let (env, client, _a) = setup();
    register_stub_implementations(&env, &client);
    let (deployer, _admin, params) = split_params(&env);
    mock_create_dao_auth(&env, &client, &[&deployer], &params);
    assert!(client.try_create_dao(&params).is_err());
}

#[test]
fn create_dao_fails_with_only_launch_admin_auth() {
    let (env, client, _a) = setup();
    register_stub_implementations(&env, &client);
    let (_deployer, admin, params) = split_params(&env);
    mock_create_dao_auth(&env, &client, &[&admin], &params);
    assert!(client.try_create_dao(&params).is_err());
}

#[test]
fn create_dao_succeeds_with_both_auths() {
    let (env, client, _a) = setup();
    register_stub_implementations(&env, &client);
    let (deployer, admin, params) = split_params(&env);
    mock_create_dao_auth(&env, &client, &[&deployer, &admin], &params);
    let addrs = client.create_dao(&params);
    let pending = client.get_pending_dao(&addrs.token).unwrap();
    assert_eq!(pending.launch_admin, admin);
}

#[test]
fn create_dao_succeeds_with_single_auth_when_deployer_is_launch_admin() {
    let (env, client, _a) = setup();
    register_stub_implementations(&env, &client);
    let deployer = Address::generate(&env);
    let params = dao_params(&env, &deployer, 1);
    mock_create_dao_auth(&env, &client, &[&deployer], &params);
    assert!(client.try_create_dao(&params).is_ok());
}

#[test]
fn test_instance_entry_size_constant_across_500_create_dao() {
    let (env, client, _admin) = setup();
    register_stub_implementations(&env, &client);
    let deployer = Address::generate(&env);

    env.cost_estimate().budget().reset_unlimited();
    client.create_dao(&dao_params(&env, &deployer, 0));
    let before = instance_entry_xdr_len(&env, &client.address);

    let mut last = None;
    for nonce in 1..=500u64 {
        env.cost_estimate().budget().reset_unlimited();
        last = Some(client.create_dao(&dao_params(&env, &deployer, nonce)));
    }
    let after = instance_entry_xdr_len(&env, &client.address);
    assert_eq!(before, after, "instance entry grew with create_dao calls");

    // Pending entries live in persistent storage and remain readable.
    let first = client.predict_addresses(&deployer, &0u64);
    assert!(client.get_pending_dao(&first.token).is_some());
    let last = last.unwrap();
    assert!(client.get_pending_dao(&last.token).is_some());
    // Pending DAOs only hold their requested slug; nothing is claimed yet.
    for dao in [&first, &last] {
        let slug = client.get_pending_dao(&dao.token).unwrap().slug;
        assert!(client.get_slug(&dao.token).is_none());
        assert!(client.try_get_dao_by_slug(&slug).is_err());
    }
}

#[test]
fn test_registry_reads_work_after_500_registrations() {
    let (env, client, _admin) = setup();
    let name = String::from_str(&env, "Token");
    let base = BytesN::from_array(&env, &[0xAA; 32]);
    client.register_implementation(&name, &String::from_str(&env, "base"), &base);
    let before = instance_entry_xdr_len(&env, &client.address);

    let hash_for = |i: u32| {
        let mut raw = [0u8; 32];
        raw[..4].copy_from_slice(&i.to_be_bytes());
        BytesN::from_array(&env, &raw)
    };

    let mut prev = base.clone();
    for i in 0..500u32 {
        env.cost_estimate().budget().reset_unlimited();
        let next = hash_for(i);
        client.register_implementation(&name, &String::from_str(&env, "v"), &next);
        client.approve_upgrade(&prev, &next);
        prev = next;
    }
    assert_eq!(before, instance_entry_xdr_len(&env, &client.address));

    assert!(client.is_upgrade_approved(&base, &hash_for(0)));
    assert!(client.is_upgrade_approved(&hash_for(498), &hash_for(499)));
    assert!(!client.is_upgrade_approved(&base, &hash_for(499)));
    client.set_latest_implementation(&name, &hash_for(499));
    assert_eq!(
        client.get_latest_implementation(&name).unwrap().wasm_hash,
        hash_for(499)
    );
    assert!(client.get_implementation(&base).is_some());
}

#[test]
fn test_pending_dao_launches_after_500_unrelated_create_dao() {
    let (env, client, _admin) = setup();
    register_stub_implementations(&env, &client);

    // Seed a PendingDao whose modules are mocks so launch_dao can complete.
    // Mocks run the native hash, which must be registered.
    register_native_hash(&env, &client);
    let launch_admin = Address::generate(&env);
    let token = env.register(MockModule, ());
    let governor = env.register(MockLaunchModule, ());
    let treasury = env.register(MockLaunchModule, ());
    let metadata = env.register(MockLaunchModule, ());
    let auction = env.register(MockToggleModule, ());
    let marketplace = env.register(MockToggleModule, ());
    env.as_contract(&token, || {
        env.storage().instance().set(&1u32, &launch_admin);
    });
    seed_registry(&env, &token, &auction, &marketplace);
    let pending = PendingDao {
        addresses: crate::storage::DaoAddresses {
            token: token.clone(),
            metadata,
            auction: Some(auction.clone()),
            governor,
            treasury,
            marketplace: Some(marketplace.clone()),
            claims: None,
        },
        launch_admin: launch_admin.clone(),
        slug: String::from_str(&env, "mock-dao"),
        auction_payment_asset: Some(auction),
        marketplace_payment_asset: Some(marketplace),
        claims_payment_asset: None,
    };
    env.as_contract(&client.address, || {
        crate::storage::set_persistent(&env, &ManagerKey::PendingDao(token.clone()), &pending);
    });
    register_dao_code(&env, &client, &pending.addresses);

    let deployer = Address::generate(&env);
    for nonce in 0..500u64 {
        env.cost_estimate().budget().reset_unlimited();
        client.create_dao(&dao_params(&env, &deployer, nonce));
    }

    assert_eq!(client.get_pending_dao(&token), Some(pending));
    client.launch_dao(
        &token,
        &LaunchConfig {
            launch_auction: true,
            launch_marketplace: true,
        },
    );
    assert!(client.get_pending_dao(&token).is_none());
}

// ============================================================================
// Admin handover
// ============================================================================

#[test]
fn test_two_step_admin_handover() {
    let (env, client, admin) = setup();
    let new_admin = Address::generate(&env);
    assert_eq!(client.get_admin(), Some(admin));

    client.propose_admin(&new_admin);
    assert_eq!(client.get_pending_admin(), Some(new_admin.clone()));
    assert_ne!(client.get_admin(), Some(new_admin.clone()));

    client.accept_admin();
    assert_eq!(client.get_admin(), Some(new_admin));
    assert_eq!(client.get_pending_admin(), None);
}

#[test]
#[should_panic]
fn test_accept_admin_without_proposal_fails() {
    let (_env, client, _admin) = setup();
    client.accept_admin();
}

// ============================================================================
// Real-module launch tests (task #1: lifecycle and authority)
// ============================================================================

mod real_dao {
    use super::*;
    use crate::error::ManagerError;
    use common::CommonError;
    use soroban_sdk::{
        testutils::{Ledger, MockAuth, MockAuthInvoke},
        vec, IntoVal, Symbol, Vec,
    };

    pub struct RealDao {
        pub env: Env,
        pub client: ManagerContractClient<'static>,
        pub launch_admin: Address,
        pub addresses: crate::storage::DaoAddresses,
        pub token: token::DaoTokenContractClient<'static>,
        pub governor: governor::DaoGovernorContractClient<'static>,
        pub treasury: treasury::DaoTreasuryContractClient<'static>,
        pub auction: auction::DaoAuctionContractClient<'static>,
        pub marketplace: marketplace::MarketplaceContractClient<'static>,
        pub claims: minter::ClaimMinterClient<'static>,
        pub metadata: metadata::MetadataContractClient<'static>,
        pub payment: Address,
    }

    /// Deploys the four core contracts and three modules (Auction,
    /// Marketplace, ClaimMinter) at pre-generated addresses, registers the
    /// modules on the Token as `create_dao` does, mints one founder token as
    /// launch_admin, and seeds the Manager's PendingDao.
    pub fn build() -> RealDao {
        let (env, client, _admin) = setup();
        env.ledger().set_sequence_number(100);
        env.ledger().set_timestamp(1_000);
        let manager = client.address.clone();
        let launch_admin = Address::generate(&env);
        // Every contract here is native, so its code is `native_hash`; the
        // constructors record the same hash, so `wasm_hash()` agrees.
        let hash = native_hash(&env);

        let auction_id = Address::generate(&env);
        let marketplace_id = Address::generate(&env);
        let claims_id = Address::generate(&env);
        let addresses = crate::storage::DaoAddresses {
            token: Address::generate(&env),
            metadata: Address::generate(&env),
            governor: Address::generate(&env),
            treasury: Address::generate(&env),
            auction: Some(auction_id.clone()),
            marketplace: Some(marketplace_id.clone()),
            claims: Some(claims_id.clone()),
        };
        let payment = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();

        env.register_at(
            &addresses.token,
            token::DaoTokenContract,
            (
                launch_admin.clone(),
                addresses.treasury.clone(),
                String::from_str(&env, "DAO"),
                String::from_str(&env, "DAO"),
                addresses.metadata.clone(),
                manager.clone(),
                hash.clone(),
                common::modules::TokenSettings::default(),
            ),
        );
        env.register_at(
            &addresses.metadata,
            metadata::MetadataContract,
            (
                addresses.token.clone(),
                String::from_str(&env, r#"{"v":1,"description":"desc"}"#),
                String::from_str(&env, "https://example.com/r"),
                manager.clone(),
                hash.clone(),
                launch_admin.clone(),
                addresses.treasury.clone(),
                Vec::<String>::new(&env),
                Vec::<soroban_sdk::Val>::new(&env),
                crate::storage::ArtworkIpfsGroup {
                    base_uri: String::from_str(&env, ""),
                    extension: String::from_str(&env, ""),
                },
            ),
        );
        env.register_at(
            &addresses.treasury,
            treasury::DaoTreasuryContract,
            (
                launch_admin.clone(),
                addresses.governor.clone(),
                manager.clone(),
                hash.clone(),
            ),
        );
        env.register_at(
            &addresses.governor,
            governor::DaoGovernorContract,
            (
                launch_admin.clone(),
                addresses.token.clone(),
                addresses.treasury.clone(),
                300_u32,
                300_u32,
                300_u32,
                1_u128,
                1_000_u32,
                manager.clone(),
                hash.clone(),
                None::<common::fast_track::FastTrack>,
            ),
        );
        env.register_at(
            &auction_id,
            auction::DaoAuctionContract,
            (
                launch_admin.clone(),
                addresses.token.clone(),
                addresses.treasury.clone(),
                300_u64,
                10_000_000_i128,
                10_u32,
                common::MIN_AUCTION_TIME_BUFFER,
                payment.clone(),
                manager.clone(),
                hash.clone(),
            ),
        );
        env.register_at(
            &marketplace_id,
            marketplace::MarketplaceContract,
            (
                addresses.token.clone(),
                launch_admin.clone(),
                addresses.treasury.clone(),
                payment.clone(),
                manager.clone(),
                hash.clone(),
                250_u32,
            ),
        );
        env.register_at(
            &claims_id,
            minter::ClaimMinter,
            (
                launch_admin.clone(),
                addresses.token.clone(),
                addresses.treasury.clone(),
                manager.clone(),
                payment.clone(),
                hash.clone(),
            ),
        );

        // The modules run the native hash; launch_dao requires it registered.
        // As `ClaimMinter`: `recover_claims` upgrades only to that name, and
        // an approved path keeps the name of the code it starts from.
        client.register_implementation(
            &String::from_str(&env, "ClaimMinter"),
            &String::from_str(&env, "0.1.0"),
            &hash,
        );
        // And the code each module runs, its own since soroban-sdk 28.
        register_dao_code(&env, &client, &addresses);
        let token = token::DaoTokenContractClient::new(&env, &addresses.token);
        for (kind, module, non_voting) in [
            ("auction", &auction_id, true),
            ("marketplace", &marketplace_id, true),
            ("claims", &claims_id, false),
        ] {
            token.register_module(&Symbol::new(&env, kind), module, &non_voting);
        }
        token.mint(&launch_admin, &launch_admin);

        let pending = PendingDao {
            addresses: addresses.clone(),
            launch_admin: launch_admin.clone(),
            slug: String::from_str(&env, "real-dao"),
            auction_payment_asset: Some(payment.clone()),
            marketplace_payment_asset: Some(payment.clone()),
            claims_payment_asset: Some(payment.clone()),
        };
        env.as_contract(&manager, || {
            crate::storage::set_persistent(
                &env,
                &ManagerKey::PendingDao(addresses.token.clone()),
                &pending,
            );
            // The ClaimMinter runs the code the platform deploys now, as
            // `set_current_implementations` records it (`open_assurance`
            // checks it).
            env.storage().instance().set(
                &common::ns(&env, ManagerKey::CurrentClaimsWasm),
                &code_of(&claims_id),
            );
        });

        RealDao {
            governor: governor::DaoGovernorContractClient::new(&env, &addresses.governor),
            treasury: treasury::DaoTreasuryContractClient::new(&env, &addresses.treasury),
            auction: auction::DaoAuctionContractClient::new(&env, &auction_id),
            marketplace: marketplace::MarketplaceContractClient::new(&env, &marketplace_id),
            claims: minter::ClaimMinterClient::new(&env, &claims_id),
            metadata: metadata::MetadataContractClient::new(&env, &addresses.metadata),
            token,
            addresses,
            launch_admin,
            client,
            payment,
            env,
        }
    }

    fn cfg(_env: &Env, launch_auction: bool, launch_marketplace: bool) -> LaunchConfig {
        LaunchConfig {
            launch_auction,
            launch_marketplace,
        }
    }

    fn already_live() -> soroban_sdk::Error {
        CommonError::AlreadyLive.into()
    }

    /// Acceptance (a): a second `launch` on every module panics AlreadyLive.
    #[test]
    fn second_launch_panics_already_live_for_all_six_modules() {
        let dao = build();
        dao.client
            .launch_dao(&dao.addresses.token, &cfg(&dao.env, true, true));

        let env = &dao.env;
        let attacker = Address::generate(env);
        let no_grants = Vec::<common::modules::MintGrant>::new(env);
        let results: [(&str, soroban_sdk::Error); 6] = [
            (
                "token",
                dao.token
                    .try_launch(&attacker, &no_grants)
                    .err()
                    .unwrap()
                    .unwrap(),
            ),
            (
                "governor",
                dao.governor.try_launch(&attacker).err().unwrap().unwrap(),
            ),
            (
                "treasury",
                dao.treasury.try_launch(&attacker).err().unwrap().unwrap(),
            ),
            (
                "auction",
                dao.auction
                    .try_launch(&attacker, &true)
                    .err()
                    .unwrap()
                    .unwrap(),
            ),
            (
                "marketplace",
                dao.marketplace
                    .try_launch(&attacker, &true)
                    .err()
                    .unwrap()
                    .unwrap(),
            ),
            (
                "metadata",
                dao.metadata.try_launch(&attacker).err().unwrap().unwrap(),
            ),
        ];
        for (module, err) in results {
            assert_eq!(err, already_live(), "{module} second launch");
        }
        // The pending record is gone, so the Manager cannot launch it again either.
        assert!(dao.client.get_pending_dao(&dao.addresses.token).is_none());
        assert_eq!(
            dao.client
                .try_launch_dao(&dao.addresses.token, &cfg(&dao.env, true, true))
                .err()
                .unwrap()
                .unwrap(),
            ManagerError::DaoNotFound
        );
    }

    /// Acceptance (b): with every auth mocked, the Manager (and anyone) cannot
    /// change owners, mint authority, or pause state of a launched DAO.
    #[test]
    fn manager_has_no_authority_after_launch() {
        let dao = build();
        dao.client
            .launch_dao(&dao.addresses.token, &cfg(&dao.env, true, true));
        let env = &dao.env;
        let treasury = dao.addresses.treasury.clone();
        let attacker = Address::generate(env);

        let metadata_owner = || -> Option<Address> { Some(dao.metadata.admin()) };
        let snapshot = || {
            (
                dao.token.admin(),
                dao.governor.admin(),
                dao.treasury.admin(),
                dao.auction.admin(),
                dao.auction.paused(),
                dao.marketplace.get_config(),
                {
                    let c = dao.auction.get_config();
                    (c.treasury, c.payment_token, c.duration, c.reserve_price)
                },
                metadata_owner(),
                dao.token.mint_allowance(&attacker),
                dao.token.mint_allowance(&dao.auction.address),
            )
        };
        let before = snapshot();

        // Every previously Manager-gated entrypoint is now `launch`; every call
        // must be rejected with AlreadyLive (not silently ignored).
        let rejected: [(&str, Option<soroban_sdk::Error>); 6] = [
            (
                "token",
                dao.token
                    .try_launch(&attacker, &Vec::new(env))
                    .err()
                    .and_then(|e| e.ok()),
            ),
            (
                "governor",
                dao.governor
                    .try_launch(&attacker)
                    .err()
                    .and_then(|e| e.ok()),
            ),
            (
                "treasury",
                dao.treasury
                    .try_launch(&attacker)
                    .err()
                    .and_then(|e| e.ok()),
            ),
            (
                "auction",
                dao.auction
                    .try_launch(&attacker, &false)
                    .err()
                    .and_then(|e| e.ok()),
            ),
            (
                "marketplace",
                dao.marketplace
                    .try_launch(&attacker, &false)
                    .err()
                    .and_then(|e| e.ok()),
            ),
            (
                "metadata",
                dao.metadata
                    .try_launch(&attacker)
                    .err()
                    .and_then(|e| e.ok()),
            ),
        ];
        for (module, err) in rejected {
            assert_eq!(
                err,
                Some(already_live()),
                "{module} launch must be AlreadyLive"
            );
        }
        // The old entrypoints no longer exist at all.
        for (contract, function) in [
            (&dao.addresses.token, "finalize_ownership"),
            (&dao.addresses.token, "enable_mint_authority_by_manager"),
            (&dao.addresses.token, "set_mint_authority"),
            (&dao.addresses.token, "minter"),
            (&dao.addresses.governor, "finalize_ownership"),
            (&dao.addresses.treasury, "finalize_ownership"),
            (&dao.auction.address, "finalize_ownership"),
            (&dao.marketplace.address, "finalize_ownership"),
            (&dao.addresses.metadata, "finalize_upgrade_authority"),
        ] {
            assert!(
                env.try_invoke_contract::<(), soroban_sdk::Error>(
                    contract,
                    &Symbol::new(env, function),
                    vec![env, treasury.to_val()],
                )
                .is_err(),
                "{function} must not exist"
            );
        }

        assert_eq!(before, snapshot());
        assert_eq!(dao.token.admin(), treasury.clone());
        assert_eq!(metadata_owner(), Some(treasury));
    }

    /// Acceptance (e): wiring setters and the governor authority role are gone.
    /// The Rust clients above no longer expose them (compile-time absence); this
    /// also asserts at runtime that the exported contract functions do not exist.
    #[test]
    fn deleted_setters_are_not_exported_by_any_module() {
        let dao = build();
        let env = &dao.env;
        let who = Address::generate(env);
        for (contract, function) in [
            (&dao.addresses.governor, "set_treasury"),
            (&dao.addresses.governor, "set_token_contract"),
            (&dao.addresses.governor, "set_governor_authority"),
            (&dao.addresses.governor, "governor_authority"),
            (&dao.addresses.treasury, "set_governor"),
            (&dao.auction.address, "set_treasury"),
            (&dao.addresses.metadata, "initialize"),
        ] {
            assert!(
                env.try_invoke_contract::<(), soroban_sdk::Error>(
                    contract,
                    &Symbol::new(env, function),
                    vec![env, who.to_val()],
                )
                .is_err(),
                "{function} must not exist"
            );
        }
        // The display strings moved to the event-only profile, and artwork
        // renewal to the footprint sweep. Each is called with arguments of its
        // old signature, so only a missing function can fail.
        let text = soroban_sdk::String::from_str(env, "x").to_val();
        for (function, args) in [
            ("update_description", vec![env, text]),
            ("update_project_uri", vec![env, text]),
            ("update_contract_image", vec![env, text]),
            ("description", vec![env]),
            ("project_uri", vec![env]),
            ("contract_image", vec![env]),
            (
                "bump_artwork_ttl",
                vec![env, 0u32.into_val(env), 1u32.into_val(env)],
            ),
        ] {
            assert!(
                env.try_invoke_contract::<soroban_sdk::Val, soroban_sdk::Error>(
                    &dao.addresses.metadata,
                    &Symbol::new(env, function),
                    args,
                )
                .is_err(),
                "{function} must not exist"
            );
        }
    }

    /// Acceptance (d): exactly the canonical mint set. The ClaimMinter keeps
    /// what the launch admin granted it in Setup.
    #[test]
    fn launch_grants_exactly_the_canonical_mint_set() {
        let dao = build();
        dao.token.increase_mint_allowance(&dao.claims.address, &25);
        dao.client
            .launch_dao(&dao.addresses.token, &cfg(&dao.env, true, true));

        let a = &dao.addresses;
        // The Treasury mints as admin without an allowance; only the started
        // Auction gets one at launch (docs/designs/membership-models.md §1).
        assert_eq!(dao.token.mint_allowance(&a.treasury), 0);
        // The Marketplace is funded per pool, by proposal.
        assert_eq!(dao.token.mint_allowance(&dao.marketplace.address), 0);
        assert_eq!(dao.token.mint_allowance(&dao.auction.address), u32::MAX);
        assert_eq!(dao.token.mint_allowance(&dao.claims.address), 25);
        assert_eq!(dao.token.mint_allowance(&dao.launch_admin), 0);
        assert_eq!(dao.token.mint_allowance(&a.governor), 0);
        // Every contract, core and registered module, is the Treasury's.
        assert_eq!(dao.token.admin(), a.treasury.clone());
        assert_eq!(dao.governor.admin(), a.treasury.clone());
        assert_eq!(dao.treasury.admin(), a.treasury.clone());
        assert_eq!(dao.auction.admin(), a.treasury.clone());
        assert_eq!(dao.marketplace.admin(), a.treasury.clone());
        assert_eq!(dao.claims.admin(), a.treasury.clone());
        assert_eq!(dao.metadata.admin(), a.treasury.clone());
        assert!(!dao.auction.paused());
        assert!(!dao.marketplace.get_config().paused);
        // launch_admin can no longer mint.
        assert!(dao
            .token
            .try_mint(&dao.launch_admin, &dao.launch_admin)
            .is_err());
    }

    #[test]
    fn launch_without_auction_omits_auction_minter_and_stays_paused() {
        let dao = build();
        dao.client
            .launch_dao(&dao.addresses.token, &cfg(&dao.env, false, false));
        assert_eq!(dao.token.mint_allowance(&dao.auction.address), 0);
        assert_eq!(dao.token.mint_allowance(&dao.marketplace.address), 0);
        assert!(dao.auction.paused());
        assert!(dao.marketplace.get_config().paused);
    }

    /// `DaoLaunched` carries the registry, so the indexer knows the launch
    /// set (review 2 B3).
    #[test]
    fn dao_launched_lists_the_registered_modules() {
        use soroban_sdk::testutils::Events as _;
        use soroban_sdk::Event as _;
        let dao = build();
        dao.client
            .launch_dao(&dao.addresses.token, &cfg(&dao.env, true, false));
        let events = dao.env.events().all();
        let registry = dao.token.modules();
        assert_eq!(registry.len(), 3);
        assert_eq!(
            events.events().last().unwrap(),
            &crate::events::DaoLaunched {
                token_address: dao.addresses.token.clone(),
                launched_ledger: dao.env.ledger().sequence() as u64,
                modules: dao.addresses.clone(),
                launch_auction: true,
                launch_marketplace: false,
                registry,
            }
            .to_xdr(&dao.env, &dao.client.address)
        );
    }

    /// A ClaimMinter whose asset changed in Setup blocks the launch like the
    /// Auction and Marketplace do.
    #[test]
    fn launch_checks_every_registered_modules_payment_asset() {
        let dao = build();
        let mut pending = dao.client.get_pending_dao(&dao.addresses.token).unwrap();
        pending.claims_payment_asset = Some(Address::generate(&dao.env));
        dao.env.as_contract(&dao.client.address, || {
            crate::storage::set_persistent(
                &dao.env,
                &ManagerKey::PendingDao(dao.addresses.token.clone()),
                &pending,
            );
        });
        assert_eq!(
            dao.client
                .try_launch_dao(&dao.addresses.token, &cfg(&dao.env, true, true)),
            Err(Ok(ManagerError::PaymentAssetMismatch))
        );
        assert_eq!(dao.claims.admin(), dao.launch_admin);
    }

    #[test]
    fn launch_with_zero_supply_returns_launch_supply_zero() {
        let dao = build();
        // A second DAO's pending record whose token has no supply.
        let env = &dao.env;
        let empty_token = env.register(
            token::DaoTokenContract,
            (
                dao.launch_admin.clone(),
                dao.addresses.treasury.clone(),
                String::from_str(env, "n"),
                String::from_str(env, "s"),
                Address::generate(env),
                dao.client.address.clone(),
                BytesN::from_array(env, &[0u8; 32]),
                common::modules::TokenSettings::default(),
            ),
        );
        let mut addresses = dao.addresses.clone();
        addresses.token = empty_token.clone();
        register_code(env, &dao.client, &[&empty_token]);
        env.as_contract(&dao.client.address, || {
            crate::storage::set_persistent(
                env,
                &ManagerKey::PendingDao(empty_token.clone()),
                &PendingDao {
                    addresses,
                    launch_admin: dao.launch_admin.clone(),
                    slug: String::from_str(env, "empty-dao"),
                    auction_payment_asset: Some(dao.payment.clone()),
                    marketplace_payment_asset: Some(dao.payment.clone()),
                    claims_payment_asset: None,
                },
            );
        });
        let r = dao
            .client
            .try_launch_dao(&empty_token, &cfg(&dao.env, true, true));
        assert_eq!(r.err().unwrap().unwrap(), ManagerError::LaunchSupplyZero);
    }

    /// Acceptance (g): nothing can start before launch.
    #[test]
    fn auction_unpause_and_marketplace_pools_are_not_live_before_launch() {
        let dao = build();
        let not_live: soroban_sdk::Error = CommonError::NotLive.into();
        assert_eq!(
            dao.auction
                .try_unpause(&dao.launch_admin)
                .err()
                .unwrap()
                .unwrap(),
            not_live
        );
        assert_eq!(
            dao.marketplace
                .try_open_pool(
                    &100,
                    &dao.payment,
                    &10_000,
                    &1,
                    &1,
                    &1,
                    &60,
                    &common::gate::SaleGate::Open
                )
                .err()
                .unwrap()
                .unwrap(),
            not_live
        );
    }

    /// Acceptance (c) with the real token: the launch admin cannot give an
    /// arbitrary address mint rights in setup, only a registered module (and
    /// only the Manager registers modules before launch).
    #[test]
    fn launch_admin_cannot_grant_mint_rights_to_a_non_module_in_setup() {
        let dao = build();
        let r = dao
            .token
            .try_increase_mint_allowance(&Address::generate(&dao.env), &1);
        assert_eq!(
            r.err().unwrap().unwrap(),
            soroban_sdk::Error::from_contract_error(7209)
        );
    }

    /// Acceptance (h): no module exposes an admin transfer, two-step handover or
    /// renounce; the launch handoff is the only admin change.
    #[test]
    fn no_module_exposes_admin_transfer_or_renounce() {
        let dao = build();
        let env = &dao.env;
        let who = Address::generate(env);
        let a = &dao.addresses;
        for contract in [
            &a.token,
            &a.governor,
            &a.treasury,
            &dao.auction.address,
            &dao.marketplace.address,
            &dao.claims.address,
            &a.metadata,
        ] {
            for function in [
                "transfer_ownership",
                "accept_ownership",
                "renounce_ownership",
                "set_admin",
                "get_owner",
            ] {
                assert!(
                    env.try_invoke_contract::<(), soroban_sdk::Error>(
                        contract,
                        &Symbol::new(env, function),
                        vec![env, who.to_val()],
                    )
                    .is_err(),
                    "{function} must not exist"
                );
            }
        }
        dao.client
            .launch_dao(&dao.addresses.token, &cfg(&dao.env, true, true));
        let t = dao.addresses.treasury.clone();
        assert_eq!(dao.token.admin(), t);
        assert_eq!(dao.governor.admin(), t);
        assert_eq!(dao.treasury.admin(), t);
        assert_eq!(dao.auction.admin(), t);
        assert_eq!(dao.marketplace.admin(), t);
        assert_eq!(dao.metadata.admin(), t);
    }

    /// Acceptance (f): create_dao rejects zero quorum and zero proposal threshold.
    #[test]
    fn create_dao_rejects_zero_quorum_and_zero_threshold() {
        let (env, client, _admin) = setup();
        register_stub_implementations(&env, &client);
        let deployer = Address::generate(&env);

        let mut zero_quorum = dao_params(&env, &deployer, 0);
        zero_quorum.initial_config.governance.quorum_bps = 0;
        assert_eq!(
            client.try_create_dao(&zero_quorum).err().unwrap().unwrap(),
            ManagerError::InvalidQuorumBps
        );

        let mut zero_threshold = dao_params(&env, &deployer, 1);
        zero_threshold.initial_config.governance.proposal_threshold = 0;
        assert_eq!(
            client
                .try_create_dao(&zero_threshold)
                .err()
                .unwrap()
                .unwrap(),
            ManagerError::InvalidProposalThreshold
        );

        // Sanity: valid params still succeed.
        client.create_dao(&dao_params(&env, &deployer, 2));
    }

    /// The Manager and the governor validate against the same `common` bounds.
    #[test]
    fn governance_timing_cap_matches_governor_constants() {
        assert_eq!(governor::MAX_VOTING_DELAY, common::MAX_GOVERNANCE_DELAY);
        assert_eq!(governor::MAX_VOTING_PERIOD, common::MAX_GOVERNANCE_DELAY);
        assert_eq!(governor::MAX_QUEUE_DELAY, common::MAX_GOVERNANCE_DELAY);
    }

    #[test]
    fn create_dao_rejects_governance_timing_above_max_and_accepts_max() {
        let (env, client, _admin) = setup();
        register_stub_implementations(&env, &client);
        let deployer = Address::generate(&env);
        let max = governor::MAX_VOTING_DELAY;

        for field in 0..3u32 {
            let mut p = dao_params(&env, &deployer, u64::from(field));
            let g = &mut p.initial_config.governance;
            match field {
                0 => g.voting_delay = max + 1,
                1 => g.voting_period = governor::MAX_VOTING_PERIOD + 1,
                _ => g.queue_delay = governor::MAX_QUEUE_DELAY + 1,
            }
            assert_eq!(
                client.try_create_dao(&p).err().unwrap().unwrap(),
                ManagerError::InvalidGovernanceTiming
            );
        }

        let mut ok = dao_params(&env, &deployer, 10);
        let g = &mut ok.initial_config.governance;
        g.voting_delay = governor::MAX_VOTING_DELAY;
        g.voting_period = governor::MAX_VOTING_PERIOD;
        g.queue_delay = governor::MAX_QUEUE_DELAY;
        client.create_dao(&ok);
    }

    #[test]
    fn create_dao_validates_time_buffer_upper_bound() {
        let (env, client, _admin) = setup();
        register_stub_implementations(&env, &client);
        let deployer = Address::generate(&env);

        for (nonce, bad) in [
            (0u64, u64::MAX),
            (1, common::MAX_AUCTION_TIME_BUFFER + 1),
            (2, 0),
            (4, common::MIN_AUCTION_TIME_BUFFER - 1),
        ] {
            let mut p = dao_params(&env, &deployer, nonce);
            let mut auction = auction_spec(&mut p);
            auction.time_buffer = bad;
            set_auction_spec(&mut p, auction);
            assert_eq!(
                client.try_create_dao(&p).err().unwrap().unwrap(),
                ManagerError::InvalidTimeBuffer
            );
        }
        for (nonce, good) in [
            (3u64, common::MAX_AUCTION_TIME_BUFFER),
            (5, common::MIN_AUCTION_TIME_BUFFER),
        ] {
            let mut ok = dao_params(&env, &deployer, nonce);
            let mut auction = auction_spec(&mut ok);
            auction.time_buffer = good;
            set_auction_spec(&mut ok, auction);
            client.create_dao(&ok);
        }
    }

    /// A quorum above 50% would let members who never vote block every
    /// proposal, including the one that lowers it.
    #[test]
    fn create_dao_caps_quorum_at_half_the_voting_supply() {
        let (env, client, _admin) = setup();
        register_stub_implementations(&env, &client);
        let deployer = Address::generate(&env);
        for (nonce, bad) in [(0u64, common::MAX_QUORUM_BPS + 1), (1, 10_000)] {
            let mut p = dao_params(&env, &deployer, nonce);
            p.initial_config.governance.quorum_bps = bad;
            assert_eq!(
                client.try_create_dao(&p),
                Err(Ok(ManagerError::InvalidQuorumBps))
            );
        }
        let mut ok = dao_params(&env, &deployer, 2);
        ok.initial_config.governance.quorum_bps = common::MAX_QUORUM_BPS;
        client.create_dao(&ok);
    }

    /// The fast track at creation: `On` is checked against the same bounds as
    /// the Governor (`common::fast_track::check`), `Off` is the default.
    #[test]
    fn create_dao_checks_the_fast_track() {
        use crate::storage::{FastTrackConfig, FastTrackSetting};
        let (env, client, _admin) = setup();
        register_stub_implementations(&env, &client);
        let deployer = Address::generate(&env);
        let good = FastTrackConfig {
            threshold_bps: 7_500,
            voting_delay: 300,
            voting_period: 3_600,
            queue_delay: common::fast_track::FAST_QUEUE_DELAY_MIN,
            early_decision: false,
        };
        let bad = [
            FastTrackConfig {
                threshold_bps: 5_000,
                ..good.clone()
            },
            FastTrackConfig {
                threshold_bps: 10_001,
                ..good.clone()
            },
            FastTrackConfig {
                voting_delay: 299,
                ..good.clone()
            },
            FastTrackConfig {
                voting_period: common::MAX_GOVERNANCE_DELAY + 1,
                ..good.clone()
            },
            FastTrackConfig {
                queue_delay: common::fast_track::FAST_QUEUE_DELAY_MIN - 1,
                ..good.clone()
            },
        ];
        for (nonce, config) in bad.into_iter().enumerate() {
            let mut p = dao_params(&env, &deployer, nonce as u64);
            p.initial_config.governance.fast_track = FastTrackSetting::On(config);
            assert_eq!(
                client.try_create_dao(&p),
                Err(Ok(ManagerError::InvalidFastTrack))
            );
        }
        let mut on = dao_params(&env, &deployer, 10);
        on.initial_config.governance.fast_track = FastTrackSetting::On(FastTrackConfig {
            threshold_bps: 5_001,
            early_decision: true,
            ..good.clone()
        });
        client.create_dao(&on);
        let mut off = dao_params(&env, &deployer, 11);
        off.initial_config.governance.fast_track = FastTrackSetting::Off;
        client.create_dao(&off);
    }

    /// `FastTrackConfig` mirrors `common::fast_track::FastTrack` field for
    /// field, so the Governor constructor decodes what the Manager sends.
    #[test]
    fn fast_track_config_encodes_like_the_shared_type() {
        use crate::storage::FastTrackConfig;
        use soroban_sdk::TryFromVal;
        let env = Env::default();
        let config = FastTrackConfig {
            threshold_bps: 8_000,
            voting_delay: 600,
            voting_period: 7_200,
            queue_delay: 3_600,
            early_decision: true,
        };
        let val: soroban_sdk::Val = config.clone().into_val(&env);
        let shared = common::fast_track::FastTrack::try_from_val(&env, &val).unwrap();
        assert_eq!(shared, config.to_common());
    }

    /// Item 3: payment assets recorded at create_dao are asserted at launch.
    #[test]
    fn launch_dao_rejects_payment_asset_changed_during_setup() {
        let dao = build();
        let other = dao
            .env
            .register_stellar_asset_contract_v2(Address::generate(&dao.env))
            .address();

        // launch_admin swaps the auction payment token in setup.
        dao.auction.set_payment_token(&other);
        let r = dao
            .client
            .try_launch_dao(&dao.addresses.token, &cfg(&dao.env, true, true));
        assert_eq!(r, Err(Ok(ManagerError::PaymentAssetMismatch)));
        assert!(dao.client.get_pending_dao(&dao.addresses.token).is_some());
        assert_eq!(dao.token.admin(), dao.launch_admin.clone());
        dao.auction.set_payment_token(&dao.payment);

        // ...and the marketplace payment asset.
        dao.marketplace.set_payment_asset(&other);
        let r = dao
            .client
            .try_launch_dao(&dao.addresses.token, &cfg(&dao.env, true, true));
        assert_eq!(r, Err(Ok(ManagerError::PaymentAssetMismatch)));
        assert!(dao.client.get_pending_dao(&dao.addresses.token).is_some());
        dao.marketplace.set_payment_asset(&dao.payment);

        // Unchanged assets launch fine.
        dao.client
            .launch_dao(&dao.addresses.token, &cfg(&dao.env, true, true));
        assert!(dao.client.get_pending_dao(&dao.addresses.token).is_none());
    }

    /// Item 7: launch_marketplace=false forces paused even if unpaused in setup.
    #[test]
    fn launch_without_marketplace_forces_paused() {
        let dao = build();
        dao.marketplace.unpause();
        assert!(!dao.marketplace.get_config().paused);
        dao.client
            .launch_dao(&dao.addresses.token, &cfg(&dao.env, true, false));
        assert!(dao.marketplace.get_config().paused);
    }

    /// Item 5: negative-auth tests WITHOUT mock_all_auths.
    #[test]
    fn launch_dao_requires_launch_admin_auth() {
        let dao = build();
        let env = &dao.env;
        let stranger = Address::generate(env);
        let config = cfg(env, true, true);
        env.mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &MockAuthInvoke {
                contract: &dao.client.address,
                fn_name: "launch_dao",
                args: (dao.addresses.token.clone(), config.clone()).into_val(env),
                sub_invokes: &[],
            },
        }]);
        assert!(dao
            .client
            .try_launch_dao(&dao.addresses.token, &config)
            .is_err());
        assert!(dao.client.get_pending_dao(&dao.addresses.token).is_some());
        assert_eq!(dao.token.admin(), dao.launch_admin.clone());
    }

    #[test]
    fn module_launch_requires_manager_auth_for_every_module() {
        let dao = build();
        let env = &dao.env;
        let t = dao.addresses.treasury.clone();
        let stranger = Address::generate(env);
        let grants = Vec::<common::modules::MintGrant>::new(env);

        // Authorize only a non-manager address for each call, one at a time.
        macro_rules! only_stranger {
            ($addr:expr, $fn_name:expr, $args:expr) => {
                env.mock_auths(&[MockAuth {
                    address: &stranger,
                    invoke: &MockAuthInvoke {
                        contract: $addr,
                        fn_name: $fn_name,
                        args: $args.into_val(env),
                        sub_invokes: &[],
                    },
                }]);
            };
        }
        only_stranger!(&dao.addresses.token, "launch", (&t, &grants));
        assert!(dao.token.try_launch(&t, &grants).is_err());
        only_stranger!(&dao.addresses.governor, "launch", (&t,));
        assert!(dao.governor.try_launch(&t).is_err());
        only_stranger!(&dao.addresses.treasury, "launch", (&t,));
        assert!(dao.treasury.try_launch(&t).is_err());
        only_stranger!(&dao.auction.address, "launch", (&t, true, &dao.payment));
        assert!(dao.auction.try_launch(&t, &true).is_err());
        only_stranger!(&dao.marketplace.address, "launch", (&t, true, &dao.payment));
        assert!(dao.marketplace.try_launch(&t, &true).is_err());
        only_stranger!(&dao.addresses.metadata, "launch", (&t,));
        assert!(dao.metadata.try_launch(&t).is_err());

        // None of them went live.
        env.mock_all_auths();
        assert!(!dao.token.is_live());
        assert!(dao.client.get_pending_dao(&dao.addresses.token).is_some());
    }
    // ------------------------------------------------------------------
    // Assurance launch (docs/designs/membership-models.md §2)
    // ------------------------------------------------------------------

    const DAY: u64 = 86_400;

    /// Two leaves of one token each; returns (root, proof_a, proof_b).
    fn two_leaves(
        env: &Env,
        a: &Address,
        b: &Address,
    ) -> (BytesN<32>, Vec<BytesN<32>>, Vec<BytesN<32>>) {
        use soroban_sdk::xdr::ToXdr;
        let leaf = |who: &Address| -> BytesN<32> {
            let mut data = Bytes::new(env);
            data.append(&who.clone().to_xdr(env));
            data.extend_from_array(&1u128.to_be_bytes());
            env.crypto().sha256(&data).into()
        };
        let (la, lb) = (leaf(a), leaf(b));
        let (lo, hi) = if la.to_array() <= lb.to_array() {
            (la.clone(), lb.clone())
        } else {
            (lb.clone(), la.clone())
        };
        let mut pair = Bytes::new(env);
        pair.extend_from_array(&lo.to_array());
        pair.extend_from_array(&hi.to_array());
        (
            env.crypto().sha256(&pair).into(),
            vec![env, lb],
            vec![env, la],
        )
    }

    /// A real DAO with artwork and an open assurance drive over two leaves
    /// (price 10, threshold 2, deadline in 10 days). Returns the claimers
    /// with their proofs, both funded.
    fn drive(
        dao: &RealDao,
        launch: LaunchConfig,
    ) -> ((Address, Vec<BytesN<32>>), (Address, Vec<BytesN<32>>)) {
        let env = &dao.env;
        dao.metadata.add_properties(
            &vec![env, String::from_str(env, "Background")],
            &vec![
                env,
                metadata::ItemParam {
                    property_id: 0,
                    name: String::from_str(env, "Blue"),
                    is_new_property: true,
                },
            ],
            &metadata::IpfsGroup {
                base_uri: String::from_str(env, "ipfs://art/"),
                extension: String::from_str(env, ".png"),
            },
        );
        let (alice, bob) = (Address::generate(env), Address::generate(env));
        let (root, pa, pb) = two_leaves(env, &alice, &bob);
        for who in [&alice, &bob] {
            soroban_sdk::token::StellarAssetClient::new(env, &dao.payment).mint(who, &100);
        }
        let now = env.ledger().timestamp();
        // The test host's shadow budget (auth recording) is cumulative over a
        // test's calls, and each native contract has its own code entry since
        // soroban-sdk 28.
        env.cost_estimate().budget().reset_unlimited();
        dao.client.open_assurance(
            &dao.addresses.token,
            &crate::storage::AssuranceListParams {
                root,
                tree_uri: String::from_str(env, "ipfs://bafytree"),
                price: 10,
                expires_at: now + 30 * DAY,
                total: 2,
                threshold_claimers: 2,
                deadline: now + 10 * DAY,
            },
            &launch,
        );
        ((alice, pa), (bob, pb))
    }

    #[test]
    fn a_met_drive_launches_with_the_stored_config_and_releases_the_escrow() {
        let dao = build();
        let env = &dao.env;
        let token = &dao.addresses.token;
        let ((alice, pa), (bob, pb)) = drive(&dao, cfg(env, true, false));
        {
            use soroban_sdk::testutils::Events as _;
            use soroban_sdk::Event as _;
            let events = env.events().all();
            assert!(events.events().contains(
                &crate::events::AssuranceOpened {
                    token_address: token.clone(),
                    claim_minter: dao.claims.address.clone(),
                    list_id: 0,
                    deadline: env.ledger().timestamp() + 10 * DAY,
                    launch_auction: true,
                    launch_marketplace: false,
                }
                .to_xdr(env, &dao.client.address)
            ));
        }

        // Frozen: every admin is the Treasury, nothing is Live.
        let treasury = dao.addresses.treasury.clone();
        for admin in [
            dao.token.admin(),
            dao.metadata.admin(),
            dao.governor.admin(),
            dao.treasury.admin(),
            dao.auction.admin(),
            dao.marketplace.admin(),
            dao.claims.admin(),
        ] {
            assert_eq!(admin, treasury);
        }
        assert!(!dao.token.is_live());
        // The launch admin's setters and mints now need the Treasury.
        env.mock_auths(&[]);
        assert!(dao
            .token
            .try_mint(&dao.launch_admin, &dao.launch_admin)
            .is_err());
        env.mock_all_auths();
        assert!(dao
            .token
            .try_mint(&dao.launch_admin, &dao.launch_admin)
            .is_err());
        for (contract, function, args) in [
            (
                &dao.governor.address,
                "set_quorum_bps",
                (2_000u32,).into_val(env),
            ),
            (
                &dao.auction.address,
                "set_duration",
                (600u64,).into_val(env),
            ),
        ] {
            env.mock_auths(&[MockAuth {
                address: &dao.launch_admin,
                invoke: &MockAuthInvoke {
                    contract,
                    fn_name: function,
                    args,
                    sub_invokes: &[],
                },
            }]);
            let refused = if function == "set_quorum_bps" {
                dao.governor.try_set_quorum_bps(&2_000).is_err()
            } else {
                dao.auction.try_set_duration(&600).is_err()
            };
            assert!(refused, "{function} must need the Treasury now");
        }
        env.mock_all_auths();
        // The slug is reserved and fixed.
        assert_eq!(
            dao.client.get_slug(token),
            Some(String::from_str(env, "real-dao"))
        );
        assert_eq!(
            dao.client
                .try_update_pending_slug(token, &String::from_str(env, "other-name")),
            Err(Ok(ManagerError::AssuranceOpen))
        );
        // Not yet: one claimer of two.
        dao.claims.claim(&0, &alice, &1, &1, &pa, &10);
        assert_eq!(
            dao.client.try_launch_when_ready(token),
            Err(Ok(ManagerError::AssuranceNotMet))
        );
        assert_eq!(
            dao.client.try_launch_dao(token, &cfg(env, true, true)),
            Err(Ok(ManagerError::AssuranceNotMet))
        );
        dao.claims.claim(&0, &bob, &1, &1, &pb, &10);

        // Anyone launches, with the stored config (auction on, market off).
        dao.client.launch_when_ready(token);
        assert!(dao.token.is_live());
        assert!(!dao.auction.paused());
        assert!(dao.marketplace.get_config().paused);
        let pay = soroban_sdk::token::TokenClient::new(env, &dao.payment);
        assert_eq!(pay.balance(&treasury), 20);
        assert_eq!(pay.balance(&dao.claims.address), 0);
        assert_eq!(dao.client.get_pending_dao(token), None);
        assert_eq!(dao.client.get_assurance(token), None);
        assert_eq!(
            dao.client
                .get_dao_by_slug(&String::from_str(env, "real-dao")),
            token.clone()
        );
    }

    #[test]
    fn launch_dao_during_a_drive_uses_the_stored_config() {
        let dao = build();
        let env = &dao.env;
        let ((alice, pa), (bob, pb)) = drive(&dao, cfg(env, false, false));
        dao.claims.claim(&0, &alice, &1, &1, &pa, &10);
        dao.claims.claim(&0, &bob, &1, &1, &pb, &10);
        // The launch admin asks for an open auction; the stored config wins.
        dao.client
            .launch_dao(&dao.addresses.token, &cfg(env, true, true));
        assert!(dao.auction.paused());
        assert_eq!(dao.token.mint_allowance(&dao.auction.address), 0);
    }

    #[test]
    fn a_failed_drive_refuses_every_launch_refunds_and_frees_its_slug() {
        let dao = build();
        let env = &dao.env;
        let token = &dao.addresses.token;
        let ((alice, pa), (bob, pb)) = drive(&dao, cfg(env, true, true));
        // Met, but the launch is blocked until the deadline (R1): here the
        // platform paused the factory (review S3).
        dao.claims.claim(&0, &alice, &1, &1, &pa, &10);
        dao.claims.claim(&0, &bob, &1, &1, &pb, &10);
        dao.client.pause_factory();
        assert_eq!(
            dao.client.try_launch_when_ready(token),
            Err(Ok(ManagerError::FactoryPaused))
        );
        assert_eq!(
            dao.client.try_release_slug(token),
            Err(Ok(ManagerError::AssuranceNotFailed))
        );
        env.ledger()
            .set_timestamp(env.ledger().timestamp() + 10 * DAY + 1);
        // Unpausing after the deadline does not revive the drive.
        dao.client.unpause_factory();
        assert_eq!(
            dao.client.try_launch_when_ready(token),
            Err(Ok(ManagerError::AssuranceFailed))
        );
        assert_eq!(
            dao.client.try_launch_dao(token, &cfg(env, true, true)),
            Err(Ok(ManagerError::AssuranceFailed))
        );
        assert_eq!(dao.claims.refund(&0, &alice), 10);
        dao.client.release_slug(token);
        {
            use soroban_sdk::testutils::Events as _;
            use soroban_sdk::Event as _;
            assert_eq!(
                env.events().all().events().last().unwrap(),
                &crate::events::SlugReleased {
                    token_address: token.clone(),
                    slug: String::from_str(env, "real-dao"),
                }
                .to_xdr(env, &dao.client.address)
            );
        }
        assert_eq!(dao.client.get_slug(token), None);
        assert_eq!(
            dao.client
                .try_get_dao_by_slug(&String::from_str(env, "real-dao")),
            Err(Ok(ManagerError::SlugNotFound))
        );
        assert_eq!(
            dao.client.try_release_slug(token),
            Err(Ok(ManagerError::SlugNotFound))
        );
        assert!(!dao.token.is_live());
    }

    #[test]
    fn open_assurance_bounds_the_deadline_and_runs_once() {
        let dao = build();
        let env = &dao.env;
        let token = &dao.addresses.token;
        let now = env.ledger().timestamp();
        let params = |deadline: u64| crate::storage::AssuranceListParams {
            root: BytesN::from_array(env, &[1; 32]),
            tree_uri: String::from_str(env, "ipfs://bafytree"),
            price: 10,
            expires_at: now + 100 * DAY,
            total: 2,
            threshold_claimers: 1,
            deadline,
        };
        assert_eq!(
            dao.client.try_open_assurance(
                token,
                &params(now + crate::MAX_ASSURANCE_WINDOW + 1),
                &cfg(env, true, true)
            ),
            Err(Ok(ManagerError::DeadlineTooFar))
        );
        drive(&dao, cfg(env, true, true));
        assert_eq!(
            dao.client
                .try_open_assurance(token, &params(now + DAY), &cfg(env, true, true)),
            Err(Ok(ManagerError::AssuranceExists))
        );
        let recorded = dao.client.get_assurance(token).unwrap();
        assert_eq!(recorded.claim_minter, dao.claims.address);
        assert_eq!(recorded.deadline, now + 10 * DAY);
    }

    fn drive_list(env: &Env) -> crate::storage::AssuranceListParams {
        let now = env.ledger().timestamp();
        crate::storage::AssuranceListParams {
            root: BytesN::from_array(env, &[1; 32]),
            tree_uri: String::from_str(env, "ipfs://bafytree"),
            price: 10,
            expires_at: now + 30 * DAY,
            total: 2,
            threshold_claimers: 2,
            deadline: now + 10 * DAY,
        }
    }

    /// The ClaimMinter holds members' payments, so a drive opens only on the
    /// ClaimMinter code the platform deploys now. Code the launch admin
    /// installed in Setup, registered and approved but neither current nor
    /// announced, is refused, and nothing changes.
    #[test]
    fn open_assurance_refuses_claim_minter_code_that_is_not_current() {
        use common::testutils::empty_wasm;
        let dao = build();
        let env = &dao.env;
        let token = &dao.addresses.token;
        let other = empty_wasm(env);
        dao.client.register_implementation(
            &String::from_str(env, "ClaimMinter"),
            &String::from_str(env, "0.0.9"),
            &other,
        );
        dao.client.approve_upgrade(&native_hash(env), &other);
        // The launch admin's own Setup upgrade, which the registry allows.
        dao.claims.upgrade(&native_hash(env), &other);
        assert_eq!(
            dao.claims.address.executable(),
            Some(soroban_sdk::Executable::Wasm(other.clone()))
        );
        assert_eq!(
            dao.client
                .try_open_assurance(token, &drive_list(env), &cfg(env, true, true)),
            Err(Ok(ManagerError::DriveCodeNotAllowed))
        );
        // Nothing changed: no drive, no slug, the launch admin still holds it.
        assert!(dao.client.get_assurance(token).is_none());
        assert_eq!(dao.token.admin(), dao.launch_admin);
        // Announcing that code as the latest ClaimMinter starts its notice;
        // until the notice has passed the drive still cannot open on it.
        env.as_contract(&dao.client.address, || {
            crate::storage::set_persistent(
                env,
                &ManagerKey::LatestImplementation(String::from_str(env, "ClaimMinter")),
                &common::upgrade::LatestPointer {
                    wasm_hash: other.clone(),
                    set_ledger: env.ledger().sequence() as u64,
                },
            );
        });
        env.ledger()
            .with_mut(|l| l.sequence_number += TEST_UPGRADE_DELAY - 1);
        assert_eq!(
            dao.client
                .try_open_assurance(token, &drive_list(env), &cfg(env, true, true)),
            Err(Ok(ManagerError::DriveCodeNotAllowed))
        );
    }

    /// Code announced as the latest ClaimMinter at least a notice ago opens a
    /// drive even when it is not yet what `create_dao` deploys.
    #[test]
    fn open_assurance_accepts_the_latest_claim_minter_once_its_notice_has_passed() {
        let dao = build();
        let env = &dao.env;
        let token = &dao.addresses.token;
        env.as_contract(&dao.client.address, || {
            env.storage().instance().set(
                &common::ns(env, ManagerKey::CurrentClaimsWasm),
                &BytesN::from_array(env, &[9; 32]),
            );
            crate::storage::set_persistent(
                env,
                &ManagerKey::LatestImplementation(String::from_str(env, "ClaimMinter")),
                &common::upgrade::LatestPointer {
                    wasm_hash: code_of(&dao.claims.address),
                    set_ledger: env.ledger().sequence() as u64,
                },
            );
        });
        assert_eq!(
            dao.client
                .try_open_assurance(token, &drive_list(env), &cfg(env, true, true)),
            Err(Ok(ManagerError::DriveCodeNotAllowed))
        );
        env.ledger()
            .with_mut(|l| l.sequence_number += TEST_UPGRADE_DELAY);
        drive(&dao, cfg(env, true, true));
        assert_eq!(
            dao.client.get_assurance(token).unwrap().claim_minter,
            dao.claims.address
        );
    }

    /// Register `to` under the running ClaimMinter's name, approve the path
    /// from the native code, and announce `to` as latest: everything a
    /// recovery needs except the notice.
    fn announce_recovery(dao: &RealDao, to: &BytesN<32>) -> BytesN<32> {
        let env = &dao.env;
        let from = native_hash(env);
        dao.client.register_implementation(
            &String::from_str(env, "ClaimMinter"),
            &String::from_str(env, "0.2.0"),
            to,
        );
        dao.client.approve_upgrade(&from, to);
        dao.client
            .set_latest_implementation(&String::from_str(env, "ClaimMinter"), to);
        from
    }

    /// Move the ledger on by `ledgers` and the clock to `timestamp`.
    fn move_to(env: &Env, ledgers: u32, timestamp: u64) {
        env.ledger().with_mut(|l| {
            l.sequence_number += ledgers;
            l.timestamp = timestamp;
        });
    }

    #[test]
    fn recover_claims_waits_for_a_failed_drive_and_needs_the_launch_admin() {
        use common::testutils::empty_wasm;
        let dao = build();
        let env = &dao.env;
        let token = &dao.addresses.token;
        let ((alice, pa), (bob, pb)) = drive(&dao, cfg(env, true, true));
        let deadline = dao.client.get_assurance(token).unwrap().deadline;
        let to = empty_wasm(env);
        let from = announce_recovery(&dao, &to);
        // Neither while Open...
        assert_eq!(
            dao.client.try_recover_claims(token, &from, &to),
            Err(Ok(ManagerError::AssuranceNotFailed))
        );
        // ...nor while Met.
        dao.claims.claim(&0, &alice, &1, &1, &pa, &10);
        dao.claims.claim(&0, &bob, &1, &1, &pb, &10);
        assert_eq!(
            dao.claims.assurance_state(&0),
            common::modules::AssuranceState::Met
        );
        assert_eq!(
            dao.client.try_recover_claims(token, &from, &to),
            Err(Ok(ManagerError::AssuranceNotFailed))
        );
        move_to(
            env,
            recovery_notice_ledgers(),
            deadline + recovery_window_seconds() + 1,
        );
        let stranger = Address::generate(env);
        env.mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &MockAuthInvoke {
                contract: &dao.client.address,
                fn_name: "recover_claims",
                args: (token.clone(), from.clone(), to.clone()).into_val(env),
                sub_invokes: &[],
            },
        }]);
        assert!(dao.client.try_recover_claims(token, &from, &to).is_err());
        env.mock_all_auths();
        dao.client.recover_claims(token, &from, &to);
        env.as_contract(&dao.claims.address, || {
            assert_eq!(common::upgrade::current_hash(env), to);
        });
    }

    /// A recovery target announced well before the deadline still waits the
    /// whole notice after the drive fails, and members refund in that time
    /// from the code they paid into.
    #[test]
    fn recovery_waits_out_the_notice_after_the_deadline_so_members_refund_first() {
        use common::testutils::empty_wasm;
        let dao = build();
        let env = &dao.env;
        let token = &dao.addresses.token;
        let ((alice, pa), _) = drive(&dao, cfg(env, true, true));
        dao.claims.claim(&0, &alice, &1, &1, &pa, &10);
        let deadline = dao.client.get_assurance(token).unwrap().deadline;
        let to = empty_wasm(env);
        let from = announce_recovery(&dao, &to);

        // The notice since the approval and announcement passes before the
        // deadline; the drive then fails.
        move_to(env, recovery_notice_ledgers(), deadline + 1);
        assert_eq!(
            dao.claims.assurance_state(&0),
            common::modules::AssuranceState::Failed
        );
        assert_eq!(
            dao.client.try_recover_claims(token, &from, &to),
            Err(Ok(ManagerError::UpgradeDelayNotElapsed))
        );
        // Members take their refunds during the notice.
        let pay = soroban_sdk::token::TokenClient::new(env, &dao.payment);
        assert_eq!(dao.claims.refund(&0, &alice), 10);
        assert_eq!(pay.balance(&alice), 100);
        // Still refused on the notice's last second...
        move_to(env, 0, deadline + recovery_window_seconds());
        assert_eq!(
            dao.client.try_recover_claims(token, &from, &to),
            Err(Ok(ManagerError::UpgradeDelayNotElapsed))
        );
        // ...and applied after it.
        move_to(env, 1, deadline + recovery_window_seconds() + 1);
        dao.client.recover_claims(token, &from, &to);
        env.as_contract(&dao.claims.address, || {
            assert_eq!(common::upgrade::current_hash(env), to);
        });
    }

    /// A drive opens only while every contract runs registered, active code:
    /// members' money must not go into code the platform revoked.
    #[test]
    fn open_assurance_checks_the_code_every_contract_runs() {
        let dao = build();
        let env = &dao.env;
        let token = &dao.addresses.token;
        dao.client
            .revoke_implementation(&code_of(&dao.addresses.token));
        let now = env.ledger().timestamp();
        let list = crate::storage::AssuranceListParams {
            root: BytesN::from_array(env, &[1u8; 32]),
            tree_uri: String::from_str(env, "ipfs://bafytree"),
            price: 10,
            expires_at: now + 30 * DAY,
            total: 2,
            threshold_claimers: 2,
            deadline: now + 10 * DAY,
        };
        assert_eq!(
            dao.client
                .try_open_assurance(token, &list, &cfg(env, true, true)),
            Err(Ok(ManagerError::PendingDaoUsesRevokedImplementation))
        );
        assert!(dao.client.get_assurance(token).is_none());
        assert_eq!(dao.token.admin(), dao.launch_admin);
    }

    /// Lowering the upgrade notice long before the deadline does not shorten
    /// the time members have to take their refunds.
    #[test]
    fn a_lowered_notice_still_leaves_members_the_refund_floor() {
        use common::testutils::empty_wasm;
        let dao = build();
        let env = &dao.env;
        let token = &dao.addresses.token;
        let ((alice, pa), _) = drive(&dao, cfg(env, true, true));
        dao.claims.claim(&0, &alice, &1, &1, &pa, &10);
        let deadline = dao.client.get_assurance(token).unwrap().deadline;
        let to = empty_wasm(env);
        let from = announce_recovery(&dao, &to);
        // The notice drops to nothing once the notice in force has passed,
        // all before the deadline.
        dao.client.set_upgrade_delay(&0);
        move_to(env, TEST_UPGRADE_DELAY, deadline + 1);
        assert_eq!(dao.client.upgrade_delay(), 0);
        assert_eq!(
            dao.client.try_recover_claims(token, &from, &to),
            Err(Ok(ManagerError::UpgradeDelayNotElapsed))
        );
        move_to(env, 0, deadline + crate::MIN_RECOVERY_REFUND_WINDOW);
        assert_eq!(
            dao.client.try_recover_claims(token, &from, &to),
            Err(Ok(ManagerError::UpgradeDelayNotElapsed))
        );
        assert_eq!(dao.claims.refund(&0, &alice), 10);
        // The notice since the announcement has the same floor in ledgers.
        move_to(
            env,
            crate::MIN_RECOVERY_NOTICE_LEDGERS - TEST_UPGRADE_DELAY - 1,
            deadline + crate::MIN_RECOVERY_REFUND_WINDOW + 1,
        );
        assert_eq!(
            dao.client.try_recover_claims(token, &from, &to),
            Err(Ok(ManagerError::UpgradeDelayNotElapsed))
        );
        move_to(env, 1, env.ledger().timestamp());
        dao.client.recover_claims(token, &from, &to);

        // A second target right after the first still waits the floor, with
        // the notice at zero and the deadline long past: members refund with
        // the first recovery's code in that time.
        let next = BytesN::from_array(env, &[5u8; 32]);
        dao.client.register_implementation(
            &String::from_str(env, "ClaimMinter"),
            &String::from_str(env, "0.3.0"),
            &next,
        );
        dao.client.approve_upgrade(&to, &next);
        dao.client
            .set_latest_implementation(&String::from_str(env, "ClaimMinter"), &next);
        assert_eq!(
            dao.client.try_recover_claims(token, &to, &next),
            Err(Ok(ManagerError::UpgradeDelayNotElapsed))
        );
    }

    /// A target registered after the drive failed applies only once it is
    /// the announced latest and the notice has passed since the approval and
    /// the announcement.
    #[test]
    fn a_newly_registered_recovery_target_waits_for_its_announcement_and_notice() {
        use common::testutils::empty_wasm;
        let dao = build();
        let env = &dao.env;
        let token = &dao.addresses.token;
        drive(&dao, cfg(env, true, true));
        let deadline = dao.client.get_assurance(token).unwrap().deadline;
        // Long after the failure, so only the approval and announcement count.
        move_to(env, 0, deadline + recovery_window_seconds() + 1);

        let name = String::from_str(env, "ClaimMinter");
        let from = native_hash(env);
        let to = empty_wasm(env);
        dao.client
            .register_implementation(&name, &String::from_str(env, "0.2.0"), &to);
        dao.client.approve_upgrade(&from, &to);
        // The announcement comes later than the approval; the notice counts
        // from the later of the two.
        move_to(env, 500, env.ledger().timestamp());
        // Approved but never announced as latest.
        assert_eq!(
            dao.client.try_recover_claims(token, &from, &to),
            Err(Ok(ManagerError::UpgradeNotLatest))
        );
        // Another hash announced as latest: still not this one.
        dao.client.set_latest_implementation(&name, &from);
        assert_eq!(
            dao.client.try_recover_claims(token, &from, &to),
            Err(Ok(ManagerError::UpgradeNotLatest))
        );
        dao.client.set_latest_implementation(&name, &to);
        assert_eq!(
            dao.client.try_recover_claims(token, &from, &to),
            Err(Ok(ManagerError::UpgradeDelayNotElapsed))
        );
        move_to(env, recovery_notice_ledgers() - 1, env.ledger().timestamp());
        assert_eq!(
            dao.client.try_recover_claims(token, &from, &to),
            Err(Ok(ManagerError::UpgradeDelayNotElapsed))
        );
        move_to(env, 1, env.ledger().timestamp());
        dao.client.recover_claims(token, &from, &to);
        env.as_contract(&dao.claims.address, || {
            assert_eq!(common::upgrade::current_hash(env), to);
        });
    }

    /// Give the pending DAO a Governor voting through `source`, as
    /// `create_dao` would have built it for that vote source (a fresh
    /// contract: a Governor's vote source is fixed at construction).
    fn govern_with(dao: &RealDao, source: &Address) {
        let env = &dao.env;
        let governor = env.register(
            governor::DaoGovernorContract,
            (
                dao.launch_admin.clone(),
                source.clone(),
                dao.addresses.treasury.clone(),
                300_u32,
                300_u32,
                300_u32,
                1_u128,
                1_000_u32,
                dao.client.address.clone(),
                native_hash(env),
                None::<common::fast_track::FastTrack>,
            ),
        );
        register_code(env, &dao.client, &[&governor]);
        let mut pending = dao.client.get_pending_dao(&dao.addresses.token).unwrap();
        pending.addresses.governor = governor;
        env.as_contract(&dao.client.address, || {
            crate::storage::set_persistent(
                env,
                &ManagerKey::PendingDao(dao.addresses.token.clone()),
                &pending,
            );
        });
    }

    /// The drive's freeze would make these launch checks unfixable, so
    /// `open_assurance` runs them first and nothing changes on a refusal.
    /// The supply checks are left to the launch: an NQG adapter with no
    /// power yet still opens a drive.
    #[test]
    fn open_assurance_runs_the_launch_checks_the_freeze_would_make_unfixable() {
        let dao = build();
        let env = &dao.env;
        let token = &dao.addresses.token;
        let launch = cfg(env, true, true);
        let refused = |expected: ManagerError| {
            assert_eq!(
                dao.client
                    .try_open_assurance(token, &drive_list(env), &launch),
                Err(Ok(expected))
            );
            assert!(dao.client.get_assurance(token).is_none());
            assert!(dao.client.get_slug(token).is_none());
            assert_eq!(dao.token.admin(), dao.launch_admin);
        };

        // A payment asset changed in Setup.
        let other = env
            .register_stellar_asset_contract_v2(Address::generate(env))
            .address();
        dao.auction.set_payment_token(&other);
        refused(ManagerError::PaymentAssetMismatch);
        dao.auction.set_payment_token(&dao.payment);

        // A vote source the admin never approved.
        let unapproved = super::mock_adapter(env);
        govern_with(&dao, &unapproved.address);
        refused(ManagerError::VoteSourceNotApproved);

        // A source that gates by membership while the Token's transfers are
        // unlocked.
        let (gated, _) = super::nqg_adapter(env, token, &dao.addresses.treasury);
        dao.client
            .approve_vote_source(&gated.address, &true, &String::from_str(env, "NQG"));
        govern_with(&dao, &gated.address);
        refused(ManagerError::VoteSourceNeedsLockedToken);

        // Locked: the drive opens, although the adapter has no power until
        // its first epoch is synced.
        dao.token.set_transfers_locked(&true);
        assert_eq!(
            common::clients::VoteSourceClient::new(env, &gated.address).get_total_supply(),
            0
        );
        // The test host's shadow budget (auth recording) is cumulative over
        // this test's calls.
        env.cost_estimate().budget().reset_unlimited();
        drive(&dao, launch.clone());
        assert_eq!(
            dao.client.get_assurance(token).unwrap().claim_minter,
            dao.claims.address
        );
    }

    /// A DAO voting through an NQG adapter with no power yet opens a drive
    /// only when its deadline is later than now plus the adapter's
    /// `activation_delay`: scores staged now could not activate sooner, and
    /// launch needs voting power. A refusal changes nothing.
    #[test]
    fn open_assurance_refuses_an_nqg_drive_shorter_than_the_activation_delay() {
        let dao = build();
        let env = &dao.env;
        let token = &dao.addresses.token;
        let launch = cfg(env, true, true);
        let (gated, _) = super::nqg_adapter(env, token, &dao.addresses.treasury);
        dao.client
            .approve_vote_source(&gated.address, &true, &String::from_str(env, "NQG"));
        govern_with(&dao, &gated.address);
        dao.token.set_transfers_locked(&true);
        let delay = gated.config().activation_delay;
        assert_eq!(delay, common::MIN_NQG_ACTIVATION_DELAY);
        let now = env.ledger().timestamp();
        let list = |deadline: u64| crate::storage::AssuranceListParams {
            deadline,
            ..drive_list(env)
        };
        // The test host's shadow budget (auth recording) is cumulative.
        for short in [now + DAY / 2, now + delay, now + delay + DAY] {
            env.cost_estimate().budget().reset_unlimited();
            assert_eq!(
                dao.client.try_open_assurance(token, &list(short), &launch),
                Err(Ok(ManagerError::NqgDriveTooShort))
            );
            assert!(dao.client.get_assurance(token).is_none());
            assert!(dao.client.get_slug(token).is_none());
            assert_eq!(dao.token.admin(), dao.launch_admin);
        }
        // One second past the delay plus a day's margin is enough.
        dao.metadata.add_properties(
            &vec![env, String::from_str(env, "Background")],
            &vec![
                env,
                metadata::ItemParam {
                    property_id: 0,
                    name: String::from_str(env, "Blue"),
                    is_new_property: true,
                },
            ],
            &metadata::IpfsGroup {
                base_uri: String::from_str(env, "ipfs://art/"),
                extension: String::from_str(env, ".png"),
            },
        );
        env.cost_estimate().budget().reset_unlimited();
        dao.client
            .open_assurance(token, &list(now + delay + DAY + 1), &launch);
        assert_eq!(
            dao.client.get_assurance(token).unwrap().deadline,
            now + delay + DAY + 1
        );
    }

    /// A revoked approval stops a recovery; approving the path again
    /// restarts the notice from the new approval. A recovery that applies
    /// emits `ClaimsRecovered`.
    #[test]
    fn a_revoked_recovery_approval_refuses_and_a_new_one_restarts_the_notice() {
        use common::testutils::empty_wasm;
        use soroban_sdk::testutils::Events as _;
        use soroban_sdk::Event as _;
        let dao = build();
        let env = &dao.env;
        let token = &dao.addresses.token;
        drive(&dao, cfg(env, true, true));
        let deadline = dao.client.get_assurance(token).unwrap().deadline;
        let to = empty_wasm(env);
        let from = announce_recovery(&dao, &to);
        let half = recovery_notice_ledgers() / 2;

        // The drive has failed and the refund time has passed.
        move_to(env, half, deadline + recovery_window_seconds() + 1);
        dao.client.revoke_upgrade(&from, &to);
        assert!(!dao.client.is_upgrade_approved(&from, &to));
        assert_eq!(
            dao.client.try_recover_claims(token, &from, &to),
            Err(Ok(ManagerError::InvalidUpgradePath))
        );

        // Approved again: the notice counts from the new approval, so the
        // ledger at which the first approval's notice ends is too early.
        let again = env.ledger().sequence();
        dao.client.approve_upgrade(&from, &to);
        assert_eq!(
            dao.client.upgrade_approved_ledger(&from, &to),
            Some(again as u64)
        );
        move_to(
            env,
            recovery_notice_ledgers() - half,
            env.ledger().timestamp(),
        );
        assert_eq!(
            dao.client.try_recover_claims(token, &from, &to),
            Err(Ok(ManagerError::UpgradeDelayNotElapsed))
        );
        move_to(env, half, env.ledger().timestamp());
        dao.client.recover_claims(token, &from, &to);
        assert!(env.events().all().events().contains(
            &crate::events::ClaimsRecovered {
                token_address: token.clone(),
                claim_minter: dao.claims.address.clone(),
                from_hash: from.clone(),
                to_hash: to.clone(),
            }
            .to_xdr(env, &dao.client.address)
        ));
        env.as_contract(&dao.claims.address, || {
            assert_eq!(common::upgrade::current_hash(env), to);
        });
    }
}

// ============================================================================
// Hardening: auction duration bound, DaoCreated hashes, revoked-source migration
// ============================================================================

#[test]
fn create_dao_rejects_auction_duration_above_30_days() {
    let (env, client, _admin) = setup();
    register_stub_implementations(&env, &client);
    let deployer = Address::generate(&env);

    let mut params = dao_params(&env, &deployer, 1);
    let mut auction = auction_spec(&mut params);
    auction.duration = 2_592_001;
    set_auction_spec(&mut params, auction.clone());
    let r = client.try_create_dao(&params);
    assert_eq!(
        r.err().unwrap().unwrap(),
        crate::ManagerError::InvalidDuration
    );

    // The boundary itself is accepted.
    auction.duration = 2_592_000;
    set_auction_spec(&mut params, auction);
    env.cost_estimate().budget().reset_unlimited();
    client.create_dao(&params);
}

#[test]
fn create_dao_emits_dao_created_with_module_wasm_hashes() {
    use crate::events::DaoCreated;
    use crate::storage::DaoWasmHashes;
    use soroban_sdk::{testutils::Events, Event as _};

    let (env, client, _admin) = setup();
    register_stub_implementations(&env, &client);
    let deployer = Address::generate(&env);
    env.cost_estimate().budget().reset_unlimited();
    let addresses = client.create_dao(&dao_params(&env, &deployer, 7));
    let emitted = env.events().all();

    let hash_of = |name: &str| {
        // The stub hashes are the registered "latest" implementation per name.
        client
            .get_latest_implementation(&String::from_str(&env, name))
            .unwrap()
            .wasm_hash
    };
    let expected = DaoCreated {
        token_address: addresses.token.clone(),
        deployer: deployer.clone(),
        launch_admin: deployer.clone(),
        created_ledger: env.ledger().sequence() as u64,
        modules: addresses.clone(),
        wasm_hashes: DaoWasmHashes {
            token: hash_of("Token"),
            metadata: hash_of("Metadata"),
            governor: hash_of("Governor"),
            treasury: hash_of("Treasury"),
            auction: Some(hash_of("Auction")),
            marketplace: Some(hash_of("Marketplace")),
            claims: None,
        },
        slug: String::from_str(&env, "dao-7"),
    }
    .to_xdr(&env, &client.address);
    assert!(emitted.events().contains(&expected));
}

/// `revoke_upgrade` × a DAO module's `upgrade`: once the Manager withdraws
/// the approval of a path, a module on that path is refused
/// (`UpgradeNotApproved`) and keeps its code; approving it again re-opens it.
#[test]
fn a_revoked_path_refuses_a_module_upgrade() {
    use common::testutils::empty_wasm;
    use common::CommonError;
    use marketplace::MarketplaceContractClient;

    let (env, client, _admin) = setup();
    let name = String::from_str(&env, "Marketplace");
    let b = BytesN::from_array(&env, &[0xB; 32]);
    let c = empty_wasm(&env);
    client.register_implementation(&name, &String::from_str(&env, "0.2.0"), &b);
    client.register_implementation(&name, &String::from_str(&env, "0.3.0"), &c);
    let id = env.register(
        marketplace::MarketplaceContract,
        (
            Address::generate(&env),
            Address::generate(&env),
            Address::generate(&env),
            env.register_stellar_asset_contract_v2(Address::generate(&env))
                .address(),
            client.address.clone(),
            b.clone(),
            250u32,
        ),
    );
    let m = MarketplaceContractClient::new(&env, &id);

    client.approve_upgrade(&b, &c);
    client.revoke_upgrade(&b, &c);
    assert!(!client.is_upgrade_approved(&b, &c));
    assert_eq!(
        m.try_upgrade(&b, &c).err().unwrap().unwrap(),
        CommonError::UpgradeNotApproved.into()
    );
    env.as_contract(&id, || {
        assert_eq!(common::upgrade::current_hash(&env), b);
    });
    assert_eq!(m.version(), String::from_str(&env, "0.2.0"));

    // Approved again, the same path works.
    client.approve_upgrade(&b, &c);
    m.upgrade(&b, &c);
    env.as_contract(&id, || {
        assert_eq!(common::upgrade::current_hash(&env), c);
    });
}

/// Module on a REVOKED hash can still migrate to an approved active hash, and
/// still answers `version()`; a revoked TARGET is rejected by the module.
#[test]
fn module_on_revoked_hash_migrates_away_and_keeps_its_version() {
    use common::testutils::empty_wasm;
    use common::CommonError;
    use marketplace::MarketplaceContractClient;

    let (env, client, _admin) = setup();
    let name = String::from_str(&env, "Marketplace");
    let b = BytesN::from_array(&env, &[0xB; 32]);
    let c = empty_wasm(&env);
    let bad = BytesN::from_array(&env, &[0xD; 32]);
    client.register_implementation(&name, &String::from_str(&env, "0.2.0"), &b);
    client.register_implementation(&name, &String::from_str(&env, "0.3.0"), &c);
    client.register_implementation(&name, &String::from_str(&env, "0.4.0"), &bad);

    let module = |b: &BytesN<32>| {
        let id = env.register(
            marketplace::MarketplaceContract,
            (
                Address::generate(&env),
                Address::generate(&env),
                Address::generate(&env),
                env.register_stellar_asset_contract_v2(Address::generate(&env))
                    .address(),
                client.address.clone(),
                b.clone(),
                250u32,
            ),
        );
        (id.clone(), MarketplaceContractClient::new(&env, &id))
    };
    let (id, m) = module(&b);

    // Vulnerability found in B: revoke it, then approve the emergency migration.
    client.revoke_implementation(&b);
    client.approve_upgrade(&b, &bad);
    client.approve_upgrade(&b, &c);
    client.revoke_implementation(&bad);

    // version() still answers for a module whose current hash is revoked.
    assert_eq!(m.version(), String::from_str(&env, "0.2.0"));

    // Revoked target is rejected.
    let r = m.try_upgrade(&b, &bad);
    assert_eq!(
        r.err().unwrap().unwrap(),
        CommonError::UpgradeNotApproved.into()
    );

    // Migration off the revoked hash to the active, approved target succeeds.
    m.upgrade(&b, &c);
    // The contract code is now an empty module; read the stored keys directly.
    env.as_contract(&id, || {
        assert_eq!(common::upgrade::current_hash(&env), c);
        assert_eq!(
            common::upgrade::version(&env, &client.address),
            String::from_str(&env, "0.3.0")
        );
    });
}

// ============================================================================
// Negative authorization: admin-only registry/governance methods
// ============================================================================

mod admin_auth {
    use super::*;
    use soroban_sdk::{
        testutils::{MockAuth, MockAuthInvoke},
        IntoVal, Val, Vec,
    };

    fn h(env: &Env, n: u8) -> BytesN<32> {
        BytesN::from_array(env, &[n; 32])
    }

    /// Runs `call` with no auths, then with only a stranger's auth (both must
    /// fail), then with the admin's auth (must succeed). `args` must match the call.
    fn check<T: core::fmt::Debug, E: core::fmt::Debug>(
        env: &Env,
        client: &ManagerContractClient,
        admin: &Address,
        fn_name: &'static str,
        args: Vec<Val>,
        call: impl Fn() -> Result<T, E>,
    ) {
        env.mock_auths(&[]);
        assert!(call().is_err(), "{fn_name} must fail with no auths");

        let stranger = Address::generate(env);
        for (who, ok) in [(&stranger, false), (admin, true)] {
            let invoke = MockAuthInvoke {
                contract: &client.address,
                fn_name,
                args: args.clone(),
                sub_invokes: &[],
            };
            env.mock_auths(&[MockAuth {
                address: who,
                invoke: &invoke,
            }]);
            let r = call();
            assert_eq!(
                r.is_ok(),
                ok,
                "{fn_name} as {}",
                if ok { "admin" } else { "stranger" }
            );
        }
    }

    #[test]
    fn register_implementation_requires_admin_auth() {
        let (env, client, admin) = setup();
        let (name, version, hash) = (
            String::from_str(&env, "Token"),
            String::from_str(&env, "1"),
            h(&env, 1),
        );
        check(
            &env,
            &client,
            &admin,
            "register_implementation",
            (name.clone(), version.clone(), hash.clone()).into_val(&env),
            || {
                client
                    .try_register_implementation(&name, &version, &hash)
                    .map(|_| ())
                    .map_err(|_| ())
            },
        );
        assert!(client.get_implementation(&hash).is_some());
    }

    #[test]
    fn approve_upgrade_requires_admin_auth() {
        let (env, client, admin) = setup();
        let name = String::from_str(&env, "Token");
        let v = String::from_str(&env, "1");
        client.register_implementation(&name, &v, &h(&env, 1));
        client.register_implementation(&name, &v, &h(&env, 2));
        let (from, to) = (h(&env, 1), h(&env, 2));
        check(
            &env,
            &client,
            &admin,
            "approve_upgrade",
            (from.clone(), to.clone()).into_val(&env),
            || {
                client
                    .try_approve_upgrade(&from, &to)
                    .map(|_| ())
                    .map_err(|_| ())
            },
        );
        assert!(client.is_upgrade_approved(&from, &to));
    }

    #[test]
    fn revoke_upgrade_requires_admin_auth() {
        let (env, client, admin) = setup();
        let name = String::from_str(&env, "Token");
        let v = String::from_str(&env, "1");
        let (from, to) = (h(&env, 1), h(&env, 2));
        client.register_implementation(&name, &v, &from);
        client.register_implementation(&name, &v, &to);
        client.approve_upgrade(&from, &to);
        check(
            &env,
            &client,
            &admin,
            "revoke_upgrade",
            (from.clone(), to.clone()).into_val(&env),
            || {
                client
                    .try_revoke_upgrade(&from, &to)
                    .map(|_| ())
                    .map_err(|_| ())
            },
        );
        assert!(!client.is_upgrade_approved(&from, &to));
    }

    #[test]
    fn revoke_implementation_requires_admin_auth() {
        let (env, client, admin) = setup();
        let hash = h(&env, 1);
        client.register_implementation(
            &String::from_str(&env, "Token"),
            &String::from_str(&env, "1"),
            &hash,
        );
        check(
            &env,
            &client,
            &admin,
            "revoke_implementation",
            (hash.clone(),).into_val(&env),
            || {
                client
                    .try_revoke_implementation(&hash)
                    .map(|_| ())
                    .map_err(|_| ())
            },
        );
        assert!(client.get_implementation(&hash).unwrap().revoked);
    }

    #[test]
    fn set_current_implementations_requires_admin_auth() {
        let (env, client, admin) = setup();
        let names = [
            "Token",
            "Metadata",
            "Auction",
            "Governor",
            "Treasury",
            "Marketplace",
        ];
        for (i, n) in names.iter().enumerate() {
            client.register_implementation(
                &String::from_str(&env, n),
                &String::from_str(&env, "1"),
                &h(&env, i as u8 + 1),
            );
        }
        client.register_implementation(
            &String::from_str(&env, "ClaimMinter"),
            &String::from_str(&env, "1"),
            &h(&env, 7),
        );
        let current = crate::storage::CurrentImplementations {
            token: h(&env, 1),
            metadata: h(&env, 2),
            auction: h(&env, 3),
            governor: h(&env, 4),
            treasury: h(&env, 5),
            marketplace: h(&env, 6),
            claims: h(&env, 7),
        };
        check(
            &env,
            &client,
            &admin,
            "set_current_implementations",
            (current.clone(),).into_val(&env),
            || {
                client
                    .try_set_current_implementations(&current)
                    .map(|_| ())
                    .map_err(|_| ())
            },
        );
    }

    #[test]
    fn cancel_pending_admin_requires_admin_auth() {
        let (env, client, admin) = setup();
        client.propose_admin(&Address::generate(&env));
        check(
            &env,
            &client,
            &admin,
            "cancel_pending_admin",
            ().into_val(&env),
            || {
                client
                    .try_cancel_pending_admin()
                    .map(|_| ())
                    .map_err(|_| ())
            },
        );
        assert_eq!(client.get_pending_admin(), None);
    }
}

// ============================================================================
// launch_dao re-checks the registry status of every module's current hash
// ============================================================================

mod launch_revocation {
    use super::*;
    use crate::error::ManagerError;

    struct Mocks {
        token: Address,
        all: [Address; 6],
        launch_admin: Address,
    }

    fn seed(env: &Env, client: &ManagerContractClient) -> Mocks {
        let launch_admin = Address::generate(env);
        let token = env.register(MockModule, ());
        let metadata = env.register(MockLaunchModule, ());
        let auction = env.register(MockToggleModule, ());
        let governor = env.register(MockLaunchModule, ());
        let treasury = env.register(MockLaunchModule, ());
        let marketplace = env.register(MockToggleModule, ());
        env.as_contract(&token, || {
            env.storage().instance().set(&1u32, &launch_admin);
        });
        seed_registry(env, &token, &auction, &marketplace);
        let pending = PendingDao {
            addresses: crate::storage::DaoAddresses {
                token: token.clone(),
                metadata: metadata.clone(),
                auction: Some(auction.clone()),
                governor: governor.clone(),
                treasury: treasury.clone(),
                marketplace: Some(marketplace.clone()),
                claims: None,
            },
            launch_admin: launch_admin.clone(),
            slug: String::from_str(env, "mock-dao"),
            auction_payment_asset: Some(auction.clone()),
            marketplace_payment_asset: Some(marketplace.clone()),
            claims_payment_asset: None,
        };
        env.as_contract(&client.address, || {
            crate::storage::set_persistent(env, &ManagerKey::PendingDao(token.clone()), &pending);
        });
        register_dao_code(env, client, &pending.addresses);
        Mocks {
            all: [
                token.clone(),
                metadata,
                auction,
                governor,
                treasury,
                marketplace,
            ],
            token,
            launch_admin,
        }
    }

    fn cfg(_env: &Env) -> LaunchConfig {
        LaunchConfig {
            launch_auction: true,
            launch_marketplace: true,
        }
    }

    fn register(env: &Env, client: &ManagerContractClient, n: u8) -> BytesN<32> {
        let hash = BytesN::from_array(env, &[n; 32]);
        client.register_implementation(
            &String::from_str(env, "Token"),
            &String::from_str(env, "1"),
            &hash,
        );
        hash
    }

    /// Have every mock report `hash` from its own `wasm_hash()`.
    fn report(env: &Env, m: &Mocks, hash: &BytesN<32>) {
        for module in &m.all {
            env.as_contract(module, || env.storage().instance().set(&2u32, hash));
        }
    }

    /// Run `contract` on `hash` without touching its storage, so its own
    /// `wasm_hash()` no longer matches its code. Swapping to the hash it ran
    /// before (`code_of`) puts a mock back on its native code.
    fn swap_code(env: &Env, contract: &Address, hash: &BytesN<32>) {
        env.as_contract(contract, || {
            env.deployer()
                .update_current_contract(soroban_sdk::ContractExecutable::Wasm(hash.clone()))
        });
    }

    #[test]
    fn launch_checks_the_code_the_host_runs_not_the_hash_a_contract_reports() {
        let (env, client, _admin) = setup();
        let native = register_native_hash(&env, &client);
        let reported = register(&env, &client, 9);
        let m = seed(&env, &client);
        let _ = &m.launch_admin;
        // Every contract reports a registered, active hash, but the code they
        // run is revoked: launch is refused and nothing launches.
        report(&env, &m, &reported);
        client.revoke_implementation(&native);
        for module in &m.all {
            client.revoke_implementation(&code_of(module));
        }
        assert_eq!(
            client.try_launch_dao(&m.token, &cfg(&env)),
            Err(Ok(ManagerError::PendingDaoUsesRevokedImplementation))
        );
        assert!(client.get_pending_dao(&m.token).is_some());

        // The reverse: active code launches whatever the contracts report.
        let (env, client, _admin) = setup();
        register_native_hash(&env, &client);
        let m = seed(&env, &client);
        report(&env, &m, &BytesN::from_array(&env, &[77u8; 32]));
        client.launch_dao(&m.token, &cfg(&env));
        assert!(client.get_pending_dao(&m.token).is_none());
    }

    #[test]
    fn launch_rejects_each_contract_on_revoked_or_unregistered_code() {
        for i in 0..6 {
            let (env, client, _admin) = setup();
            let native = register_native_hash(&env, &client);
            let m = seed(&env, &client);
            report(&env, &m, &native);
            let running = code_of(&m.all[i]);
            // Unregistered code on contract i, checked before any call into it.
            let other = env.deployer().upload_contract_wasm(stub_wasm(
                &env,
                "swapped",
                0,
                ("initialize", 0),
            ));
            swap_code(&env, &m.all[i], &other);
            assert_eq!(
                client.try_launch_dao(&m.token, &cfg(&env)),
                Err(Ok(ManagerError::PendingDaoUsesRevokedImplementation)),
                "contract {i} on unregistered code"
            );
            // Registered, then revoked: still refused.
            client.register_implementation(
                &String::from_str(&env, "Token"),
                &String::from_str(&env, "2"),
                &other,
            );
            client.revoke_implementation(&other);
            assert_eq!(
                client.try_launch_dao(&m.token, &cfg(&env)),
                Err(Ok(ManagerError::PendingDaoUsesRevokedImplementation)),
                "contract {i} on revoked code"
            );
            // Back on registered, active code: the launch goes through.
            swap_code(&env, &m.all[i], &running);
            client.launch_dao(&m.token, &cfg(&env));
            assert!(client.get_pending_dao(&m.token).is_none());
        }
    }
}

// ============================================================================
// Slug registry
// ============================================================================

fn params_with_slug(env: &Env, nonce: u64, slug: &str) -> DaoCreationParams {
    let deployer = Address::generate(env);
    let mut p = dao_params(env, &deployer, nonce);
    p.initial_config.slug = String::from_str(env, slug);
    p
}

/// Seed a pending DAO backed by mock modules (so `launch_dao` completes)
/// that requests `slug`. Returns its token address.
fn seed_mock_pending(env: &Env, client: &ManagerContractClient, slug: &str) -> Address {
    // Mocks run the native hash, which launch_dao requires registered.
    register_native_hash(env, client);
    let launch_admin = Address::generate(env);
    let token = env.register(MockModule, ());
    env.as_contract(&token, || {
        env.storage().instance().set(&1u32, &launch_admin);
    });
    let auction = env.register(MockToggleModule, ());
    let marketplace = env.register(MockToggleModule, ());
    seed_registry(env, &token, &auction, &marketplace);
    let pending = PendingDao {
        addresses: crate::storage::DaoAddresses {
            token: token.clone(),
            metadata: env.register(MockLaunchModule, ()),
            auction: Some(auction.clone()),
            governor: env.register(MockLaunchModule, ()),
            treasury: env.register(MockLaunchModule, ()),
            marketplace: Some(marketplace.clone()),
            claims: None,
        },
        launch_admin,
        slug: String::from_str(env, slug),
        auction_payment_asset: Some(auction),
        marketplace_payment_asset: Some(marketplace),
        claims_payment_asset: None,
    };
    env.as_contract(&client.address, || {
        crate::storage::set_persistent(env, &ManagerKey::PendingDao(token.clone()), &pending);
    });
    register_dao_code(env, client, &pending.addresses);
    token
}

fn launch_cfg(_env: &Env) -> LaunchConfig {
    LaunchConfig {
        launch_auction: true,
        launch_marketplace: true,
    }
}

#[test]
fn slug_is_requested_at_create_and_claimed_at_launch() {
    let (env, client, _a) = setup();
    register_stub_implementations(&env, &client);
    env.mock_all_auths();
    let addrs = client.create_dao(&params_with_slug(&env, 1, "nouns-builders"));
    let slug = String::from_str(&env, "nouns-builders");
    // Requested only: the pending DAO carries it, nothing resolves yet.
    assert_eq!(client.get_pending_dao(&addrs.token).unwrap().slug, slug);
    assert!(client.get_slug(&addrs.token).is_none());
    assert_eq!(
        client.try_get_dao_by_slug(&slug),
        Err(Ok(crate::ManagerError::SlugNotFound))
    );

    let token = seed_mock_pending(&env, &client, "launched-dao");
    client.launch_dao(&token, &launch_cfg(&env));
    let launched = String::from_str(&env, "launched-dao");
    assert_eq!(client.get_dao_by_slug(&launched), token);
    assert_eq!(client.get_slug(&token), Some(launched));
}

#[test]
fn first_launch_wins_a_contested_slug_and_the_other_can_rename() {
    let (env, client, _a) = setup();
    env.mock_all_auths();
    let first = seed_mock_pending(&env, &client, "contested");
    let second = seed_mock_pending(&env, &client, "contested");
    client.launch_dao(&first, &launch_cfg(&env));
    assert_eq!(
        client.try_launch_dao(&second, &launch_cfg(&env)),
        Err(Ok(crate::ManagerError::SlugTaken))
    );
    // Renaming to a claimed slug is refused, a free one works.
    assert_eq!(
        client.try_update_pending_slug(&second, &String::from_str(&env, "contested")),
        Err(Ok(crate::ManagerError::SlugTaken))
    );
    assert_eq!(
        client.try_update_pending_slug(&second, &String::from_str(&env, "Bad_Slug")),
        Err(Ok(crate::ManagerError::InvalidSlug))
    );
    client.update_pending_slug(&second, &String::from_str(&env, "runner-up"));
    client.launch_dao(&second, &launch_cfg(&env));
    assert_eq!(
        client.get_dao_by_slug(&String::from_str(&env, "runner-up")),
        second
    );
    assert_eq!(
        client.get_dao_by_slug(&String::from_str(&env, "contested")),
        first
    );
}

#[test]
fn create_dao_rejects_a_slug_claimed_by_a_launched_dao() {
    let (env, client, _a) = setup();
    register_stub_implementations(&env, &client);
    env.mock_all_auths();
    // Pending duplicates are allowed: nothing is claimed until launch.
    client.create_dao(&params_with_slug(&env, 1, "taken"));
    client.create_dao(&params_with_slug(&env, 2, "taken"));
    let token = seed_mock_pending(&env, &client, "taken");
    client.launch_dao(&token, &launch_cfg(&env));
    assert_eq!(
        client.try_create_dao(&params_with_slug(&env, 3, "taken")),
        Err(Ok(crate::ManagerError::SlugTaken))
    );
}

#[test]
fn update_pending_slug_requires_the_launch_admin() {
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    use soroban_sdk::IntoVal;
    let (env, client, _a) = setup();
    env.mock_all_auths();
    let token = seed_mock_pending(&env, &client, "mine");
    let new_slug = String::from_str(&env, "theirs");
    let stranger = Address::generate(&env);
    env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "update_pending_slug",
            args: (token.clone(), new_slug.clone()).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client.try_update_pending_slug(&token, &new_slug).is_err());
    assert_eq!(
        client.get_pending_dao(&token).unwrap().slug,
        String::from_str(&env, "mine")
    );
}

#[test]
fn launch_dao_is_blocked_while_the_factory_is_paused() {
    let (env, client, _a) = setup();
    env.mock_all_auths();
    let token = seed_mock_pending(&env, &client, "paused-dao");
    client.pause_factory();
    assert_eq!(
        client.try_launch_dao(&token, &launch_cfg(&env)),
        Err(Ok(crate::ManagerError::FactoryPaused))
    );
    client.unpause_factory();
    client.launch_dao(&token, &launch_cfg(&env));
}

#[test]
fn set_latest_implementation_validates_the_record() {
    let (env, client, _a) = setup();
    let name = String::from_str(&env, "Token");
    let hash = BytesN::from_array(&env, &[5u8; 32]);
    assert_eq!(
        client.try_set_latest_implementation(&name, &hash),
        Err(Ok(crate::ManagerError::ImplementationNotFound))
    );
    client.register_implementation(&name, &String::from_str(&env, "1"), &hash);
    assert_eq!(
        client.try_set_latest_implementation(&String::from_str(&env, "Auction"), &hash),
        Err(Ok(crate::ManagerError::InvalidImplementationName))
    );
    client.revoke_implementation(&hash);
    assert_eq!(
        client.try_set_latest_implementation(&name, &hash),
        Err(Ok(crate::ManagerError::ImplementationNotFound))
    );
}

#[test]
fn invalid_slugs_are_rejected() {
    let (env, client, _a) = setup();
    register_stub_implementations(&env, &client);
    env.mock_all_auths();
    for bad in [
        "abc",
        "-abc",
        "abc-",
        "a--b",
        "Abc",
        "ab_c",
        "ab c",
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    ] {
        assert_eq!(
            client.try_create_dao(&params_with_slug(&env, 1, bad)),
            Err(Ok(crate::ManagerError::InvalidSlug)),
            "{bad}"
        );
    }
    client.create_dao(&params_with_slug(&env, 1, "a-b-1"));
    client.create_dao(&params_with_slug(&env, 2, "abcd"));
    client.create_dao(&params_with_slug(
        &env,
        3,
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    ));
}

#[test]
fn unknown_slug_is_not_found() {
    let (env, client, _a) = setup();
    let slug = String::from_str(&env, "nope");
    assert_eq!(
        client.try_get_dao_by_slug(&slug),
        Err(Ok(crate::ManagerError::SlugNotFound))
    );
}

// Retired: slug_survives_ttl_bump_past_original_expiry.
// Value: protects=(none now) the permissionless `bump_slug_ttl` renewal of the
// slug pair; retired_because=`bump_slug_ttl` is removed by docs/STORAGE_DIET.md
// § 7: the slug pair is renewed with every other DAO key by one
// ExtendFootprintTTL sweep; replacement=e2e `protocol_runs_on_chain_state_only`
// (the renewal inventory lists `SlugToDao` and `DaoSlug` and must match the
// ledger).

// ============================================================================
// change_slug
// ============================================================================

/// A token whose `admin()` must never be reached: `change_slug` has to reject
/// unknown tokens before calling into them.
#[contract]
struct PanickingAdminToken;

#[contractimpl]
impl PanickingAdminToken {
    pub fn admin(_e: Env) -> Address {
        panic!("change_slug called into an unknown token")
    }
}

/// Launch a mock DAO under `slug`, then hand its token admin to a fresh
/// "treasury" address, as the real launch does. Returns (token, treasury).
fn launch_mock(env: &Env, client: &ManagerContractClient, slug: &str) -> (Address, Address) {
    let token = seed_mock_pending(env, client, slug);
    client.launch_dao(&token, &launch_cfg(env));
    let treasury = Address::generate(env);
    env.as_contract(&token, || {
        env.storage().instance().set(&1u32, &treasury);
    });
    (token, treasury)
}

fn s(env: &Env, slug: &str) -> String {
    String::from_str(env, slug)
}

#[test]
fn change_slug_moves_the_dao_and_releases_the_old_slug() {
    let (env, client, _a) = setup();
    env.mock_all_auths();
    let (token, _treasury) = launch_mock(&env, &client, "old-name");
    client.change_slug(&token, &s(&env, "new-name"));

    assert_eq!(client.get_slug(&token), Some(s(&env, "new-name")));
    assert_eq!(client.get_dao_by_slug(&s(&env, "new-name")), token);
    assert_eq!(
        client.try_get_dao_by_slug(&s(&env, "old-name")),
        Err(Ok(crate::ManagerError::SlugNotFound))
    );

    // The freed slug is claimable by another DAO at launch.
    let other = seed_mock_pending(&env, &client, "old-name");
    client.launch_dao(&other, &launch_cfg(&env));
    assert_eq!(client.get_dao_by_slug(&s(&env, "old-name")), other);
}

#[test]
fn change_slug_emits_slug_changed() {
    use soroban_sdk::testutils::Events as _;
    use soroban_sdk::Event as _;
    let (env, client, _a) = setup();
    env.mock_all_auths();
    let (token, _treasury) = launch_mock(&env, &client, "before");
    client.change_slug(&token, &s(&env, "after"));
    let events = env.events().all();
    assert_eq!(
        events.events().last().unwrap(),
        &crate::events::SlugChanged {
            token_address: token.clone(),
            new_slug: s(&env, "after"),
            old_slug: s(&env, "before"),
        }
        .to_xdr(&env, &client.address)
    );
}

#[test]
fn change_slug_round_trips_and_chains() {
    let (env, client, _a) = setup();
    env.mock_all_auths();
    let (token, _treasury) = launch_mock(&env, &client, "first");
    client.change_slug(&token, &s(&env, "second"));
    client.change_slug(&token, &s(&env, "third"));
    assert_eq!(client.get_slug(&token), Some(s(&env, "third")));
    for gone in ["first", "second"] {
        assert_eq!(
            client.try_get_dao_by_slug(&s(&env, gone)),
            Err(Ok(crate::ManagerError::SlugNotFound))
        );
    }
    // Taking back a freed slug of its own is a normal claim.
    client.change_slug(&token, &s(&env, "first"));
    assert_eq!(client.get_dao_by_slug(&s(&env, "first")), token);
}

#[test]
fn change_slug_rejects_bad_targets() {
    let (env, client, _a) = setup();
    env.mock_all_auths();
    let (token, _t) = launch_mock(&env, &client, "mine");
    let (_other, _t2) = launch_mock(&env, &client, "theirs");
    assert_eq!(
        client.try_change_slug(&token, &s(&env, "mine")),
        Err(Ok(crate::ManagerError::SlugUnchanged))
    );
    assert_eq!(
        client.try_change_slug(&token, &s(&env, "theirs")),
        Err(Ok(crate::ManagerError::SlugTaken))
    );
    for bad in ["abc", "Bad_Slug", "a--b", "-abc"] {
        assert_eq!(
            client.try_change_slug(&token, &s(&env, bad)),
            Err(Ok(crate::ManagerError::InvalidSlug)),
            "{bad}"
        );
    }
    assert_eq!(client.get_slug(&token), Some(s(&env, "mine")));
}

#[test]
fn change_slug_rejects_pending_and_unknown_tokens_before_calling_them() {
    let (env, client, _a) = setup();
    env.mock_all_auths();
    let pending = seed_mock_pending(&env, &client, "pending-dao");
    assert_eq!(
        client.try_change_slug(&pending, &s(&env, "elsewhere")),
        Err(Ok(crate::ManagerError::SlugNotFound))
    );
    // An arbitrary contract never gets called: its admin() would panic.
    let unknown = env.register(PanickingAdminToken, ());
    assert_eq!(
        client.try_change_slug(&unknown, &s(&env, "elsewhere")),
        Err(Ok(crate::ManagerError::SlugNotFound))
    );
}

#[test]
fn change_slug_requires_the_token_admin() {
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    use soroban_sdk::IntoVal;
    let (env, client, _a) = setup();
    env.mock_all_auths();
    let (token, treasury) = launch_mock(&env, &client, "guarded");
    let (_b_token, b_treasury) = launch_mock(&env, &client, "dao-b-slug");
    // The launch admin no longer holds the token after launch.
    let launch_admin = Address::generate(&env);
    let target = s(&env, "hijacked");
    for signer in [&launch_admin, &b_treasury] {
        env.mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "change_slug",
                args: (token.clone(), target.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }]);
        assert!(client.try_change_slug(&token, &target).is_err());
        assert_eq!(client.get_slug(&token), Some(s(&env, "guarded")));
    }
    env.mock_auths(&[MockAuth {
        address: &treasury,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "change_slug",
            args: (token.clone(), target.clone()).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    client.change_slug(&token, &target);
    assert_eq!(client.get_slug(&token), Some(target));
}

#[test]
fn change_slug_is_blocked_while_the_factory_is_paused() {
    let (env, client, _a) = setup();
    env.mock_all_auths();
    let (token, _t) = launch_mock(&env, &client, "paused-rename");
    client.pause_factory();
    assert_eq!(
        client.try_change_slug(&token, &s(&env, "fresh-name")),
        Err(Ok(crate::ManagerError::FactoryPaused))
    );
    client.unpause_factory();
    client.change_slug(&token, &s(&env, "fresh-name"));
}

#[test]
fn pending_dao_requesting_the_new_slug_is_blocked_and_can_recover() {
    let (env, client, _a) = setup();
    env.mock_all_auths();
    let (token, _t) = launch_mock(&env, &client, "launched-one");
    let pending = seed_mock_pending(&env, &client, "wanted");
    client.change_slug(&token, &s(&env, "wanted"));
    assert_eq!(
        client.try_launch_dao(&pending, &launch_cfg(&env)),
        Err(Ok(crate::ManagerError::SlugTaken))
    );
    client.update_pending_slug(&pending, &s(&env, "launched-one"));
    client.launch_dao(&pending, &launch_cfg(&env));
    assert_eq!(client.get_dao_by_slug(&s(&env, "launched-one")), pending);
}

#[test]
fn storage_keys_do_not_collide() {
    use common::testutils::{assert_keys_disjoint, common_key_shapes, key_shapes};
    use soroban_sdk::Env;
    let e = Env::default();
    // The Manager links no OZ storage. Its keys share the `builder`
    // namespace with `common`'s, so keep them disjoint even though it uses
    // none of them today (it would clash on adopting `common::admin` if its
    // admin key were still `Admin`).
    assert_keys_disjoint(&[
        (
            "ManagerKey",
            key_shapes(&e, crate::storage::key_samples::all(&e)),
        ),
        ("common", common_key_shapes(&e)),
    ]);
}

/// The Manager's own upgrade waits out the notice, re-approval cannot restart
/// the clock, and the notice is changeable with a reduction that waits.
#[test]
fn manager_upgrade_waits_out_its_notice() {
    use crate::error::ManagerError;
    use common::testutils::empty_wasm;
    use soroban_sdk::testutils::Ledger as _;
    let (env, client, _admin) = setup();
    assert_eq!(client.upgrade_delay(), TEST_UPGRADE_DELAY);
    let from = BytesN::from_array(&env, &[0u8; 32]);
    let to = empty_wasm(&env);
    client.register_implementation(
        &String::from_str(&env, "Manager"),
        &String::from_str(&env, "0.1.0"),
        &from,
    );
    client.register_implementation(
        &String::from_str(&env, "Manager"),
        &String::from_str(&env, "0.2.0"),
        &to,
    );
    // Not approved at all.
    assert_eq!(
        client
            .try_upgrade_manager(&from, &to)
            .err()
            .unwrap()
            .unwrap(),
        ManagerError::InvalidUpgradePath
    );
    let approved_at = env.ledger().sequence();
    client.approve_upgrade(&from, &to);
    assert_eq!(
        client.upgrade_approved_ledger(&from, &to),
        Some(approved_at as u64)
    );
    // Approved but not announced as latest: never applies (D42).
    env.ledger()
        .with_mut(|l| l.sequence_number += TEST_UPGRADE_DELAY + 1);
    assert_eq!(
        client
            .try_upgrade_manager(&from, &to)
            .err()
            .unwrap()
            .unwrap(),
        ManagerError::UpgradeNotLatest
    );
    // Announced now: the notice restarts from the announcement.
    let announced = env.ledger().sequence();
    let name = String::from_str(&env, "Manager");
    client.set_latest_implementation(&name, &to);
    assert_eq!(
        client.latest_pointer(&name).unwrap().set_ledger,
        announced as u64
    );
    assert_eq!(
        client
            .try_upgrade_manager(&from, &to)
            .err()
            .unwrap()
            .unwrap(),
        ManagerError::UpgradeDelayNotElapsed
    );
    // Re-approving and re-announcing later keep their first ledgers.
    env.ledger().with_mut(|l| l.sequence_number += 10);
    client.approve_upgrade(&from, &to);
    client.set_latest_implementation(&name, &to);
    assert_eq!(
        client.upgrade_approved_ledger(&from, &to),
        Some(approved_at as u64)
    );
    assert_eq!(
        client.latest_pointer(&name).unwrap().set_ledger,
        announced as u64
    );
    // A reduction waits out the notice in force; a raise applies at once.
    // Either way it is announced: the feed tells members a notice changed.
    let reduced_at = env.ledger().sequence();
    client.set_upgrade_delay(&1);
    {
        use soroban_sdk::{testutils::Events, Event as _};
        assert_eq!(
            env.events().all().events().last().unwrap(),
            &common::upgrade::UpgradeDelayChanged {
                from_ledgers: TEST_UPGRADE_DELAY,
                to_ledgers: 1,
                effective_ledger: reduced_at + TEST_UPGRADE_DELAY,
            }
            .to_xdr(&env, &client.address)
        );
    }
    assert_eq!(client.upgrade_delay(), TEST_UPGRADE_DELAY);
    env.ledger()
        .with_mut(|l| l.sequence_number += TEST_UPGRADE_DELAY - 1);
    assert_eq!(client.upgrade_delay(), TEST_UPGRADE_DELAY);
    env.ledger().with_mut(|l| l.sequence_number += 1);
    assert_eq!(client.upgrade_delay(), 1);
    // The announcement's notice has passed by now too.
    client.upgrade_manager(&from, &to);
    // The empty test wasm exports nothing, so read the stored hash directly.
    let stored: BytesN<32> = env.as_contract(&client.address, || {
        env.storage()
            .instance()
            .get(&common::ns(
                &env,
                crate::storage::ManagerKey::CurrentManagerWasm,
            ))
            .unwrap()
    });
    assert_eq!(stored, to);
}

// ============================================================================
// create_module (docs/designs/membership-models.md §2)
// ============================================================================

fn claims_spec(env: &Env) -> ModuleSpec {
    ModuleSpec::Claims(crate::storage::ClaimsConfig {
        payment_asset: test_asset(env),
    })
}

#[test]
fn create_module_deploys_at_the_predicted_address_and_records_it_in_setup() {
    let (env, client, _a) = setup();
    register_stub_implementations(&env, &client);
    let token = seed_mock_pending(&env, &client, "mock-dao");
    assert_eq!(
        client.get_pending_dao(&token).unwrap().addresses.claims,
        None
    );
    let claims = soroban_sdk::Symbol::new(&env, "claims");
    assert_eq!(client.module_count(&token, &claims), 0);
    let predicted = client.predict_module_address(&token, &claims, &0);

    let spec = claims_spec(&env);
    let address = client.create_module(&token, &spec, &0);
    assert_eq!(address, predicted);
    {
        use soroban_sdk::testutils::Events as _;
        use soroban_sdk::Event as _;
        assert_eq!(
            env.events().all().events().last().unwrap(),
            &crate::events::ModuleCreated {
                token_address: token.clone(),
                kind: claims.clone(),
                n: 0,
                address: address.clone(),
            }
            .to_xdr(&env, &client.address)
        );
    }
    assert_eq!(client.module_count(&token, &claims), 1);
    // Setup: recorded for the launch checks.
    let pending = client.get_pending_dao(&token).unwrap();
    assert_eq!(pending.addresses.claims, Some(address.clone()));
    let ModuleSpec::Claims(config) = spec else {
        unreachable!()
    };
    assert_eq!(pending.claims_payment_asset, Some(config.payment_asset));
    // The next one has its own address, and so does another DAO's.
    assert_ne!(client.predict_module_address(&token, &claims, &1), address);
    assert_ne!(
        client.predict_module_address(&Address::generate(&env), &claims, &0),
        address
    );
}

#[test]
fn create_module_refuses_a_stale_index_and_unknown_tokens() {
    let (env, client, _a) = setup();
    register_stub_implementations(&env, &client);
    let token = seed_mock_pending(&env, &client, "mock-dao");
    let claims = soroban_sdk::Symbol::new(&env, "claims");
    // A proposal drafted for n = 1 while the count is 0, or the reverse.
    assert_eq!(
        client.try_create_module(&token, &claims_spec(&env), &1),
        Err(Ok(crate::ManagerError::StaleModuleIndex))
    );
    client.create_module(&token, &claims_spec(&env), &0);
    assert_eq!(
        client.try_create_module(&token, &claims_spec(&env), &0),
        Err(Ok(crate::ManagerError::StaleModuleIndex))
    );
    assert_eq!(client.module_count(&token, &claims), 1);
    // Only DAOs this Manager created.
    assert_eq!(
        client.try_create_module(&Address::generate(&env), &claims_spec(&env), &0),
        Err(Ok(crate::ManagerError::DaoNotFound))
    );
}

#[test]
fn create_module_needs_the_token_admin_and_an_unpaused_factory() {
    use soroban_sdk::{
        testutils::{MockAuth, MockAuthInvoke},
        IntoVal,
    };
    let (env, client, _a) = setup();
    register_stub_implementations(&env, &client);
    let token = seed_mock_pending(&env, &client, "mock-dao");
    let spec = claims_spec(&env);
    let stranger = Address::generate(&env);
    env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "create_module",
            args: (token.clone(), spec.clone(), 0u32).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client.try_create_module(&token, &spec, &0).is_err());
    env.mock_all_auths();
    client.pause_factory();
    assert_eq!(
        client.try_create_module(&token, &spec, &0),
        Err(Ok(crate::ManagerError::FactoryPaused))
    );
}

#[test]
fn create_dao_takes_any_set_of_modules_without_repeats() {
    let (env, client, _a) = setup();
    register_stub_implementations(&env, &client);
    let deployer = Address::generate(&env);
    env.cost_estimate().budget().reset_unlimited();
    // No modules at all: the four core contracts only.
    let mut bare = dao_params(&env, &deployer, 1);
    bare.initial_config.modules = soroban_sdk::Vec::new(&env);
    let dao = client.create_dao(&bare);
    assert_eq!(
        (dao.auction, dao.marketplace, dao.claims),
        (None, None, None)
    );
    let pending = client.get_pending_dao(&dao.token).unwrap();
    assert_eq!(pending.auction_payment_asset, None);
    let mut repeated = dao_params(&env, &deployer, 2);
    let first = repeated.initial_config.modules.get(0).unwrap();
    repeated.initial_config.modules.push_back(first);
    assert_eq!(
        client.try_create_dao(&repeated),
        Err(Ok(crate::ManagerError::InvalidModules))
    );
    // A ClaimMinter is optional and registered with the rest.
    let mut with_claims = dao_params(&env, &deployer, 3);
    with_claims
        .initial_config
        .modules
        .push_back(claims_spec(&env));
    let dao = client.create_dao(&with_claims);
    assert!(dao.claims.is_some());
    let pending = client.get_pending_dao(&dao.token).unwrap();
    assert!(pending.claims_payment_asset.is_some());
}

// ============================================================================
// Recovery does not trust the ClaimMinter (review 2 D4)
// ============================================================================

/// A ClaimMinter whose state machine is broken: it always reports `Open`.
#[contract]
struct LyingClaims;

#[contractimpl]
impl LyingClaims {
    pub fn assurance_state(_e: Env, _list_id: u32) -> common::modules::AssuranceState {
        common::modules::AssuranceState::Open
    }
    pub fn recovery_upgrade(e: Env, _from: BytesN<32>, to: BytesN<32>, version: String) {
        e.storage().instance().set(&9u32, &(to, version));
    }
    pub fn recovered(e: Env) -> Option<(BytesN<32>, String)> {
        e.storage().instance().get(&9u32)
    }
}

#[test]
fn a_lying_claim_minter_is_still_recovered_after_the_deadline() {
    use soroban_sdk::testutils::Ledger as _;
    let (env, client, _a) = setup();
    env.ledger().set_timestamp(1_000);
    let token = seed_mock_pending(&env, &client, "mock-dao");
    let lying = env.register(LyingClaims, ());
    register_code(&env, &client, &[&lying]);
    env.as_contract(&client.address, || {
        crate::storage::set_persistent(
            &env,
            &ManagerKey::Assurance(token.clone()),
            &crate::storage::Assurance {
                claim_minter: lying.clone(),
                list_id: 0,
                deadline: 2_000,
                launch_config: launch_cfg(&env),
            },
        );
    });
    let from = native_hash(&env);
    let to = BytesN::from_array(&env, &[9u8; 32]);
    client.register_implementation(
        &String::from_str(&env, "ClaimMinter"),
        &String::from_str(&env, "2"),
        &to,
    );
    client.approve_upgrade(&from, &to);
    let lying_client = LyingClaimsClient::new(&env, &lying);

    // Before the deadline: no recovery, and the drive is merely not met.
    assert_eq!(
        client.try_recover_claims(&token, &from, &to),
        Err(Ok(crate::ManagerError::AssuranceNotFailed))
    );
    assert_eq!(
        client.try_launch_when_ready(&token),
        Err(Ok(crate::ManagerError::AssuranceNotMet))
    );
    // After it, the Manager's own rule says failed, whatever the module says.
    env.ledger().set_timestamp(2_001);
    assert_eq!(
        client.try_launch_when_ready(&token),
        Err(Ok(crate::ManagerError::AssuranceFailed))
    );
    // An unapproved target is still refused.
    assert_eq!(
        client.try_recover_claims(&token, &from, &BytesN::from_array(&env, &[8u8; 32])),
        Err(Ok(crate::ManagerError::InvalidUpgradePath))
    );
    // The approved target applies once announced and its notice has passed.
    client.set_latest_implementation(&String::from_str(&env, "ClaimMinter"), &to);
    env.ledger().with_mut(|l| {
        l.sequence_number += recovery_notice_ledgers();
        l.timestamp = 2_000 + recovery_window_seconds() + 1;
    });
    client.recover_claims(&token, &from, &to);
    assert_eq!(
        lying_client.recovered(),
        Some((to, String::from_str(&env, "2")))
    );
}

/// The refund time `recover_claims` measures from the drive's deadline, in
/// seconds: the notice in seconds, never less than the floor.
fn recovery_window_seconds() -> u64 {
    (TEST_UPGRADE_DELAY as u64 * crate::SECONDS_PER_LEDGER).max(crate::MIN_RECOVERY_REFUND_WINDOW)
}

/// The notice, in ledgers, a recovery target waits after its approval and
/// announcement: the notice, never less than the floor.
fn recovery_notice_ledgers() -> u32 {
    TEST_UPGRADE_DELAY.max(crate::MIN_RECOVERY_NOTICE_LEDGERS)
}

#[test]
fn open_assurance_needs_a_claim_minter_and_a_pending_dao() {
    let (env, client, _a) = setup();
    let token = seed_mock_pending(&env, &client, "mock-dao");
    let params = crate::storage::AssuranceListParams {
        root: BytesN::from_array(&env, &[1; 32]),
        tree_uri: String::from_str(&env, "ipfs://bafytree"),
        price: 1,
        expires_at: 100_000,
        total: 1,
        threshold_claimers: 1,
        deadline: 50_000,
    };
    // The seeded DAO has an Auction and a Marketplace, no ClaimMinter.
    assert_eq!(
        client.try_open_assurance(&token, &params, &launch_cfg(&env)),
        Err(Ok(crate::ManagerError::NoClaimMinter))
    );
    assert_eq!(
        client.try_open_assurance(&Address::generate(&env), &params, &launch_cfg(&env)),
        Err(Ok(crate::ManagerError::DaoNotFound))
    );
    for r in [
        client.try_launch_when_ready(&token),
        client.try_release_slug(&token),
    ] {
        assert_eq!(r, Err(Ok(crate::ManagerError::NoAssurance)));
    }
    assert_eq!(client.get_assurance(&token), None);
}

/// docs/designs/locked-tokens.md: `transfer_agents` must name kinds this
/// `create_dao` creates, once each; checked before anything is deployed.
#[test]
fn create_dao_refuses_transfer_agents_it_does_not_create() {
    let (env, client, _a) = setup();
    register_stub_implementations(&env, &client);
    let deployer = Address::generate(&env);
    env.cost_estimate().budget().reset_unlimited();
    let kind = |k: &str| soroban_sdk::Symbol::new(&env, k);
    for (nonce, agents) in [
        (1u64, soroban_sdk::vec![&env, kind("claims")]),
        (2, soroban_sdk::vec![&env, kind("auction"), kind("auction")]),
        (3, soroban_sdk::vec![&env, kind("custom_circle")]),
    ] {
        let mut params = dao_params(&env, &deployer, nonce);
        params.initial_config.transfer_agents = agents;
        assert_eq!(
            client.try_create_dao(&params),
            Err(Ok(crate::ManagerError::UnknownAgentKind))
        );
    }
    // Nothing was deployed: the same nonce still creates a DAO.
    client.create_dao(&dao_params(&env, &deployer, 1));
}

// ============================================================================
// Vote sources (docs/designs/governance-adapter.md)
// ============================================================================

use crate::error::ManagerError;
use vote_adapter_mock::{VoteAdapterMock, VoteAdapterMockClient};

fn mock_adapter(env: &Env) -> VoteAdapterMockClient<'static> {
    let id = env.register(VoteAdapterMock, (Address::generate(env), 9u32));
    VoteAdapterMockClient::new(env, &id)
}

#[test]
fn approve_vote_source_probes_and_revokes() {
    let (env, client, _admin) = setup();
    let adapter = mock_adapter(&env);
    let name = String::from_str(&env, "Mock adapter");
    assert!(!client.is_vote_source_approved(&adapter.address));
    client.approve_vote_source(&adapter.address, &true, &name);
    assert!(client.is_vote_source_approved(&adapter.address));
    client.approve_vote_source(&adapter.address, &false, &name);
    assert!(!client.is_vote_source_approved(&adapter.address));

    // A contract without the interface is refused.
    let not_adapter = env.register(MockLaunchModule, ());
    assert_eq!(
        client.try_approve_vote_source(&not_adapter, &true, &name),
        Err(Ok(ManagerError::InvalidVoteSource))
    );
}

#[test]
#[should_panic]
fn approve_vote_source_needs_the_admin() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let id = env.register(
        ManagerContract,
        (
            admin,
            BytesN::from_array(&env, &[0u8; 32]),
            String::from_str(&env, "0.1.0"),
            TEST_UPGRADE_DELAY,
        ),
    );
    let client = ManagerContractClient::new(&env, &id);
    let adapter = mock_adapter(&env);
    client.approve_vote_source(&adapter.address, &true, &String::from_str(&env, "x"));
}

#[test]
fn create_dao_accepts_only_approved_vote_sources() {
    let (env, client, _admin) = setup();
    register_stub_implementations(&env, &client);
    let deployer = Address::generate(&env);
    let adapter = mock_adapter(&env);

    let mut params = dao_params(&env, &deployer, 1);
    params.initial_config.governance.vote_source =
        crate::storage::VoteSource::Approved(adapter.address.clone());
    assert_eq!(
        client.try_create_dao(&params),
        Err(Ok(ManagerError::VoteSourceNotApproved))
    );

    client.approve_vote_source(&adapter.address, &true, &String::from_str(&env, "Mock"));
    assert!(client.try_create_dao(&params).is_ok());

    // Naming the DAO's own (predicted) token is token-weighted voting.
    let mut own = dao_params(&env, &deployer, 2);
    let predicted = client.predict_addresses(&deployer, &2);
    own.initial_config.governance.vote_source =
        crate::storage::VoteSource::Approved(predicted.token);
    assert!(client.try_create_dao(&own).is_ok());
}

/// A pending mock DAO whose Governor reports `source` as its vote source.
fn seed_pending_with_source(
    env: &Env,
    client: &ManagerContractClient,
    slug: &str,
    source: &Address,
) -> Address {
    let token = seed_mock_pending(env, client, slug);
    let pending = client.get_pending_dao(&token).unwrap();
    env.as_contract(&pending.addresses.governor, || {
        env.storage().instance().set(&3u32, source);
    });
    token
}

#[test]
fn launch_requires_an_approved_vote_source_with_votes() {
    let (env, client, _admin) = setup();
    let adapter = mock_adapter(&env);
    let name = String::from_str(&env, "Mock");
    client.approve_vote_source(&adapter.address, &true, &name);
    let token = seed_pending_with_source(&env, &client, "adapter-dao", &adapter.address);

    // No adapter votes yet: launching would leave no one able to propose.
    assert_eq!(
        client.try_launch_dao(&token, &launch_cfg(&env)),
        Err(Ok(ManagerError::LaunchSupplyZero))
    );
    adapter.set_votes(&Address::generate(&env), &1);

    // Withdrawn between create and launch: the pending DAO can't launch.
    client.approve_vote_source(&adapter.address, &false, &name);
    assert_eq!(
        client.try_launch_dao(&token, &launch_cfg(&env)),
        Err(Ok(ManagerError::VoteSourceNotApproved))
    );

    client.approve_vote_source(&adapter.address, &true, &name);
    client.launch_dao(&token, &launch_cfg(&env));
}

// A source gated by membership (the NQG adapter, nqg-compatibility.md §6)

use nqg_votes::testutils::{NqgSourceMock, NqgSourceMockClient};
use nqg_votes::{NqgVotes, NqgVotesClient};

/// An NQG adapter gating by `token`, with the Treasury `admin`, the
/// shortest activation delay, and a fresh NQG source at round 1.
fn nqg_adapter(
    env: &Env,
    token: &Address,
    admin: &Address,
) -> (NqgVotesClient<'static>, NqgSourceMockClient<'static>) {
    let nqg = env.register(NqgSourceMock, (Address::generate(env), 1u32));
    let id = env.register(
        NqgVotes,
        (
            &nqg,
            token,
            admin,
            9u32,
            common::MIN_NQG_ACTIVATION_DELAY,
            String::from_str(env, "NQG votes"),
        ),
    );
    (
        NqgVotesClient::new(env, &id),
        NqgSourceMockClient::new(env, &nqg),
    )
}

#[test]
fn create_dao_requires_a_gated_source_to_gate_by_its_locked_token() {
    let (env, client, _admin) = setup();
    register_stub_implementations(&env, &client);
    let deployer = Address::generate(&env);
    let name = String::from_str(&env, "NQG");
    let predicted = client.predict_addresses(&deployer, &1);
    let (adapter, _) = nqg_adapter(&env, &predicted.token, &predicted.treasury);
    client.approve_vote_source(&adapter.address, &true, &name);

    let mut params = dao_params(&env, &deployer, 1);
    params.initial_config.governance.vote_source =
        crate::storage::VoteSource::Approved(adapter.address.clone());
    params.initial_config.token_settings.transfers_locked = false;
    assert_eq!(
        client.try_create_dao(&params),
        Err(Ok(ManagerError::VoteSourceNeedsLockedToken))
    );

    // Gating some other token: refused even when this one is locked.
    let (elsewhere, _) = nqg_adapter(&env, &Address::generate(&env), &predicted.treasury);
    client.approve_vote_source(&elsewhere.address, &true, &name);
    let mut wrong = params.clone();
    wrong.initial_config.token_settings.transfers_locked = true;
    wrong.initial_config.governance.vote_source =
        crate::storage::VoteSource::Approved(elsewhere.address.clone());
    assert_eq!(
        client.try_create_dao(&wrong),
        Err(Ok(ManagerError::VoteSourceWrongToken))
    );

    params.initial_config.token_settings.transfers_locked = true;
    let created = client.create_dao(&params);
    assert_eq!(created.token, predicted.token);
}

#[test]
fn launch_rechecks_a_gated_sources_token_and_lock() {
    let (env, client, _admin) = setup();
    let name = String::from_str(&env, "NQG");
    let token = seed_mock_pending(&env, &client, "nqg-dao");
    let treasury = client.get_pending_dao(&token).unwrap().addresses.treasury;
    let (adapter, nqg) = nqg_adapter(&env, &token, &treasury);
    client.approve_vote_source(&adapter.address, &true, &name);
    let token = {
        // Point the seeded Governor at the adapter.
        let pending = client.get_pending_dao(&token).unwrap();
        env.as_contract(&pending.addresses.governor, || {
            env.storage().instance().set(&3u32, &adapter.address);
        });
        token
    };

    // The Token's transfers were unlocked in Setup.
    assert_eq!(
        client.try_launch_dao(&token, &launch_cfg(&env)),
        Err(Ok(ManagerError::VoteSourceNeedsLockedToken))
    );
    env.as_contract(&token, || env.storage().instance().set(&4u32, &true));

    // Locked, but no epoch yet: nobody could propose.
    assert_eq!(
        client.try_launch_dao(&token, &launch_cfg(&env)),
        Err(Ok(ManagerError::LaunchSupplyZero))
    );

    // Sync NQG round 1 into the first epoch, then launch.
    let mut powers = soroban_sdk::Map::new(&env);
    powers.set(
        Address::generate(&env),
        soroban_sdk::I256::from_i128(&env, 2_000_000_000_000_000_000),
    );
    nqg.set_voting_powers(&powers);
    let epoch = adapter.open_epoch(&false);
    adapter.stage(&epoch, &10);
    {
        use soroban_sdk::testutils::Ledger as _;
        env.ledger()
            .with_mut(|l| l.timestamp += common::MIN_NQG_ACTIVATION_DELAY + 1);
    }
    adapter.activate(&epoch);
    client.launch_dao(&token, &launch_cfg(&env));
}

#[test]
fn launch_refuses_a_gated_source_naming_another_token() {
    let (env, client, _admin) = setup();
    let (adapter, _) = nqg_adapter(&env, &Address::generate(&env), &Address::generate(&env));
    client.approve_vote_source(&adapter.address, &true, &String::from_str(&env, "NQG"));
    let token = seed_pending_with_source(&env, &client, "wrong-gate", &adapter.address);
    assert_eq!(
        client.try_launch_dao(&token, &launch_cfg(&env)),
        Err(Ok(ManagerError::VoteSourceWrongToken))
    );
}

// NQG chosen at creation: the Manager deploys the adapter (VoteSource::Nqg)

/// Register a stub `NqgVotes` implementation (six constructor arguments) and
/// make it current; returns its hash.
fn register_nqg_stub(env: &Env, client: &ManagerContractClient) -> BytesN<32> {
    let hash =
        env.deployer()
            .upload_contract_wasm(stub_wasm(env, "NqgVotes", 6, ("initialize", 0)));
    client.register_implementation(
        &String::from_str(env, "NqgVotes"),
        &String::from_str(env, "1"),
        &hash,
    );
    hash
}

fn nqg_choice(env: &Env) -> crate::storage::VoteSource {
    let nqg = env.register(NqgSourceMock, (Address::generate(env), 1u32));
    crate::storage::VoteSource::Nqg(crate::storage::NqgVoteConfig {
        source: nqg,
        decimals: 9,
        activation_delay: common::MIN_NQG_ACTIVATION_DELAY + 3 * 300,
    })
}

#[test]
fn set_current_nqg_votes_takes_only_an_active_nqg_votes_hash() {
    let (env, client, _admin) = setup();
    register_stub_implementations(&env, &client);
    assert_eq!(client.current_nqg_votes(), None);
    let missing = BytesN::from_array(&env, &[7; 32]);
    assert_eq!(
        client.try_set_current_nqg_votes(&missing),
        Err(Ok(ManagerError::ImplementationNotFound))
    );
    // A registered hash under another name.
    let token = client.current_implementations().unwrap().token;
    assert_eq!(
        client.try_set_current_nqg_votes(&token),
        Err(Ok(ManagerError::InvalidImplementationName))
    );
    let hash = register_nqg_stub(&env, &client);
    client.set_current_nqg_votes(&hash);
    assert_eq!(client.current_nqg_votes(), Some(hash));
}

#[test]
fn create_dao_with_nqg_deploys_the_adapter_at_its_predicted_address() {
    let (env, client, _admin) = setup();
    register_stub_implementations(&env, &client);
    let deployer = Address::generate(&env);
    let mut params = dao_params(&env, &deployer, 1);
    params.initial_config.governance.vote_source = nqg_choice(&env);
    params.initial_config.token_settings.transfers_locked = true;

    // No NqgVotes implementation set yet.
    assert_eq!(
        client.try_create_dao(&params),
        Err(Ok(ManagerError::CurrentImplementationsNotSet))
    );
    let hash = register_nqg_stub(&env, &client);
    client.set_current_nqg_votes(&hash);

    let predicted = client.predict_vote_adapter(&deployer, &1);
    client.create_dao(&params);
    assert_eq!(
        predicted.executable(),
        Some(soroban_sdk::Executable::Wasm(hash.clone()))
    );
    // The NqgVotesDeployed event names the adapter and its source.
    use soroban_sdk::testutils::Events as _;
    let published = std::format!("{:?}", env.events().all());
    assert!(
        published.contains("nqg_votes_deployed"),
        "NqgVotesDeployed emitted"
    );

    // Revoking the implementation stops new NQG DAOs.
    client.revoke_implementation(&hash);
    let mut again = dao_params(&env, &deployer, 2);
    again.initial_config.governance.vote_source = nqg_choice(&env);
    again.initial_config.token_settings.transfers_locked = true;
    assert_eq!(
        client.try_create_dao(&again),
        Err(Ok(ManagerError::ImplementationNotFound))
    );
}

#[test]
fn create_dao_with_nqg_checks_the_token_and_the_config() {
    let (env, client, _admin) = setup();
    register_stub_implementations(&env, &client);
    let hash = register_nqg_stub(&env, &client);
    client.set_current_nqg_votes(&hash);
    let deployer = Address::generate(&env);
    let base = {
        let mut p = dao_params(&env, &deployer, 1);
        p.initial_config.governance.vote_source = nqg_choice(&env);
        p.initial_config.token_settings.transfers_locked = true;
        p
    };
    let with = |f: &dyn Fn(&mut crate::storage::NqgVoteConfig)| {
        let mut p = base.clone();
        if let crate::storage::VoteSource::Nqg(ref mut c) = p.initial_config.governance.vote_source
        {
            f(c);
        }
        p
    };

    let mut unlocked = base.clone();
    unlocked.initial_config.token_settings.transfers_locked = false;
    assert_eq!(
        client.try_create_dao(&unlocked),
        Err(Ok(ManagerError::VoteSourceNeedsLockedToken))
    );
    // `dao_params`' Governor cycle: voting delay, period and queue delay.
    let cycle = 3 * 300;
    for bad in [
        with(&|c| c.decimals = 19),
        with(&|c| c.activation_delay = common::MAX_NQG_ACTIVATION_DELAY + 1),
        with(&|c| c.activation_delay = 0),
        with(&|c| c.activation_delay = common::MIN_NQG_ACTIVATION_DELAY - 1),
        // A day, but not a day more than the Governor's cycle.
        with(&|c| c.activation_delay = common::MIN_NQG_ACTIVATION_DELAY),
        with(&|c| c.activation_delay = common::MIN_NQG_ACTIVATION_DELAY + cycle - 1),
        // A source that is not an NQG contract.
        with(&|c| c.source = Address::generate(&env)),
    ] {
        assert_eq!(
            client.try_create_dao(&bad),
            Err(Ok(ManagerError::InvalidNqgConfig))
        );
    }
    // A longer Governor cycle needs a longer delay: ten days of voting.
    let mut slow = base.clone();
    slow.nonce = 2;
    slow.initial_config.slug = slug_for_nonce(&env, 2);
    slow.initial_config.governance.voting_period = 10 * 86_400;
    assert_eq!(
        client.try_create_dao(&slow),
        Err(Ok(ManagerError::InvalidNqgConfig))
    );
    if let crate::storage::VoteSource::Nqg(ref mut c) = slow.initial_config.governance.vote_source {
        c.activation_delay = 300 + 10 * 86_400 + 300 + common::MIN_NQG_ACTIVATION_DELAY;
    }
    assert!(client.try_create_dao(&slow).is_ok());
    // Exactly the cycle plus a day (`nqg_choice`) is enough.
    assert!(client.try_create_dao(&base).is_ok());
}

#[test]
fn launch_with_a_governor_older_than_vote_source_uses_the_token() {
    // seed_mock_pending's Governor has no vote source set, so its
    // `vote_source` fails like a 0.4.0 Governor's.
    let (env, client, _admin) = setup();
    let token = seed_mock_pending(&env, &client, "old-governor");
    client.launch_dao(&token, &launch_cfg(&env));
}

// ============================================================================
// Payment assets must be Stellar Asset Contracts
// ============================================================================

/// Addresses that are not Stellar Asset Contracts: a contract running its
/// own code, an address with nothing deployed, and an account.
fn lookalike_assets(env: &Env) -> [Address; 3] {
    [
        env.register(MockToggleModule, ()),
        Address::generate(env),
        Address::from_str(
            env,
            "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
        ),
    ]
}

/// `params` with every module's payment asset set to `asset`.
fn with_asset(env: &Env, params: &DaoCreationParams, asset: &Address) -> DaoCreationParams {
    let mut params = params.clone();
    params.initial_config.modules = soroban_sdk::vec![
        env,
        ModuleSpec::Auction(AuctionConfig {
            duration: 300,
            reserve_price: 1000,
            time_buffer: common::MIN_AUCTION_TIME_BUFFER,
            payment_asset: asset.clone(),
        }),
        ModuleSpec::Marketplace(MarketplaceConfig {
            payment_asset: asset.clone(),
            secondary_fee_bps: 100,
        }),
        ModuleSpec::Claims(crate::storage::ClaimsConfig {
            payment_asset: asset.clone(),
        }),
    ];
    params
}

#[test]
fn create_dao_requires_a_stellar_asset_contract_for_every_payment_asset() {
    let (env, client, _admin) = setup();
    register_stub_implementations(&env, &client);
    let deployer = Address::generate(&env);
    let sac = test_asset(&env);
    let base = with_asset(&env, &dao_params(&env, &deployer, 1), &sac);
    for lookalike in lookalike_assets(&env) {
        // Each module in turn priced in the lookalike, the others in the SAC.
        for i in 0..base.initial_config.modules.len() {
            let mut params = base.clone();
            let spec = match params.initial_config.modules.get(i).unwrap() {
                ModuleSpec::Auction(mut c) => {
                    c.payment_asset = lookalike.clone();
                    ModuleSpec::Auction(c)
                }
                ModuleSpec::Marketplace(mut c) => {
                    c.payment_asset = lookalike.clone();
                    ModuleSpec::Marketplace(c)
                }
                ModuleSpec::Claims(mut c) => {
                    c.payment_asset = lookalike.clone();
                    ModuleSpec::Claims(c)
                }
            };
            params.initial_config.modules.set(i, spec);
            assert_eq!(
                client.try_create_dao(&params),
                Err(Ok(ManagerError::InvalidPaymentAsset)),
                "module {i} priced in a non-SAC asset"
            );
        }
    }
    // All three in the SAC: created.
    let addresses = client.create_dao(&base);
    let pending = client.get_pending_dao(&addresses.token).unwrap();
    assert_eq!(pending.claims_payment_asset, Some(sac));
}

#[test]
fn create_module_requires_a_stellar_asset_contract() {
    let (env, client, _admin) = setup();
    register_stub_implementations(&env, &client);
    let token = seed_mock_pending(&env, &client, "mock-dao");
    for lookalike in lookalike_assets(&env) {
        let spec = ModuleSpec::Claims(crate::storage::ClaimsConfig {
            payment_asset: lookalike,
        });
        assert_eq!(
            client.try_create_module(&token, &spec, &0),
            Err(Ok(ManagerError::InvalidPaymentAsset))
        );
    }
    // Nothing was deployed or counted.
    let claims = soroban_sdk::Symbol::new(&env, "claims");
    assert_eq!(client.module_count(&token, &claims), 0);
    client.create_module(&token, &claims_spec(&env), &0);
}

/// A ClaimMinter created with a contract asset before the creation check
/// existed cannot open a drive priced in that asset.
#[test]
fn open_assurance_refuses_a_recorded_asset_that_is_not_a_stellar_asset_contract() {
    use real_dao::*;
    let dao = build();
    let env = &dao.env;
    let token = &dao.addresses.token;
    let lookalike = env.register(MockToggleModule, ());
    // The ClaimMinter as an older Manager could have built it, and the
    // matching PendingDao record.
    env.register_at(
        &dao.claims.address,
        minter::ClaimMinter,
        (
            dao.launch_admin.clone(),
            token.clone(),
            dao.addresses.treasury.clone(),
            dao.client.address.clone(),
            lookalike.clone(),
            native_hash(env),
        ),
    );
    register_code(env, &dao.client, &[&dao.claims.address]);
    let mut pending = dao.client.get_pending_dao(token).unwrap();
    pending.claims_payment_asset = Some(lookalike);
    env.as_contract(&dao.client.address, || {
        crate::storage::set_persistent(env, &ManagerKey::PendingDao(token.clone()), &pending);
    });
    dao.metadata.add_properties(
        &soroban_sdk::vec![env, String::from_str(env, "Background")],
        &soroban_sdk::vec![
            env,
            metadata::ItemParam {
                property_id: 0,
                name: String::from_str(env, "Blue"),
                is_new_property: true,
            },
        ],
        &metadata::IpfsGroup {
            base_uri: String::from_str(env, "ipfs://art/"),
            extension: String::from_str(env, ".png"),
        },
    );
    let now = env.ledger().timestamp();
    let list = crate::storage::AssuranceListParams {
        root: BytesN::from_array(env, &[1u8; 32]),
        tree_uri: String::from_str(env, "ipfs://bafytree"),
        price: 10,
        expires_at: now + 30 * 86_400,
        total: 2,
        threshold_claimers: 2,
        deadline: now + 10 * 86_400,
    };
    let launch = LaunchConfig {
        launch_auction: true,
        launch_marketplace: true,
    };
    assert_eq!(
        dao.client.try_open_assurance(token, &list, &launch),
        Err(Ok(ManagerError::InvalidPaymentAsset))
    );
    // Nothing changed: no drive, no slug, the launch admin still holds it.
    assert!(dao.client.get_assurance(token).is_none());
    assert_eq!(dao.token.admin(), dao.launch_admin);
}

/// After an `upgrade_manager` whose `migrate` has not run, every entry point
/// that changes state refuses with the Manager's own error, apart from the
/// path that upgrades the Manager again; the views stay open; anyone may run
/// `migrate`, which brings everything back.
#[test]
fn a_skipped_migration_halts_the_manager_except_its_own_upgrade() {
    use crate::error::ManagerError;
    use common::assert_fails_with;
    use soroban_sdk::testutils::Ledger as _;

    let (env, client, admin) = setup();
    let token_hash = BytesN::from_array(&env, &[1u8; 32]);
    let token_name = String::from_str(&env, "Token");
    let version = String::from_str(&env, "0.1.0");
    client.register_implementation(&token_name, &version, &token_hash);
    let stored = crate::storage::STORAGE_VERSION - 1;
    common::testutils::set_stored_layout(&env, &client.address, stored);
    let mismatch = ManagerError::StorageVersionMismatch;
    let x = Address::generate(&env);
    let other_hash = BytesN::from_array(&env, &[2u8; 32]);
    let slug = String::from_str(&env, "a-slug");
    let launch = LaunchConfig {
        launch_auction: false,
        launch_marketplace: false,
    };
    let list = crate::storage::AssuranceListParams {
        root: BytesN::from_array(&env, &[1u8; 32]),
        tree_uri: String::from_str(&env, "ipfs://bafytree"),
        price: 10,
        expires_at: 10_000,
        total: 2,
        threshold_claimers: 2,
        deadline: 5_000,
    };

    // The registry, for any other name.
    assert_fails_with!(
        mismatch,
        client.try_register_implementation(&token_name, &version, &other_hash)
    );
    assert_fails_with!(
        mismatch,
        client.try_set_latest_implementation(&token_name, &token_hash)
    );
    assert_fails_with!(
        mismatch,
        client.try_approve_upgrade(&token_hash, &other_hash)
    );
    assert_fails_with!(mismatch, client.try_revoke_implementation(&token_hash));
    assert_fails_with!(
        mismatch,
        client.try_approve_vote_source(&x, &true, &token_name)
    );
    assert_fails_with!(
        mismatch,
        client.try_set_current_implementations(&placeholder_hashes(&env))
    );
    assert_fails_with!(mismatch, client.try_pause_factory());
    assert_fails_with!(mismatch, client.try_unpause_factory());
    // The factory, launch, drives and slugs.
    assert_fails_with!(mismatch, client.try_create_dao(&dao_params(&env, &x, 1)));
    assert_fails_with!(
        mismatch,
        client.try_create_module(
            &x,
            &crate::storage::ModuleSpec::Claims(crate::storage::ClaimsConfig {
                payment_asset: x.clone()
            }),
            &0
        )
    );
    assert_fails_with!(mismatch, client.try_update_pending_slug(&x, &slug));
    assert_fails_with!(mismatch, client.try_launch_dao(&x, &launch));
    assert_fails_with!(mismatch, client.try_open_assurance(&x, &list, &launch));
    assert_fails_with!(mismatch, client.try_launch_when_ready(&x));
    assert_fails_with!(mismatch, client.try_release_slug(&x));
    assert_fails_with!(
        mismatch,
        client.try_recover_claims(&x, &token_hash, &other_hash)
    );
    assert_fails_with!(mismatch, client.try_change_slug(&x, &slug));
    // Admin handover and the notice.
    assert_fails_with!(mismatch, client.try_propose_admin(&x));
    assert_fails_with!(mismatch, client.try_cancel_pending_admin());
    assert_fails_with!(mismatch, client.try_accept_admin());
    assert_fails_with!(mismatch, client.try_set_upgrade_delay(&1));

    // The views stay open: every DAO's upgrade reads them.
    assert_eq!(client.storage_version(), stored);
    assert_eq!(
        client.get_implementation_version(&token_hash),
        Some(version.clone())
    );
    assert!(!client.is_upgrade_approved(&token_hash, &other_hash));
    assert_eq!(client.get_admin(), Some(admin));
    assert_eq!(client.upgrade_delay(), TEST_UPGRADE_DELAY);

    // The recovery path: the admin can still register, announce, approve and
    // install a fixed Manager, after the notice.
    let manager = String::from_str(&env, "Manager");
    let running = client.wasm_hash();
    let fixed = common::testutils::empty_wasm(&env);
    client.register_implementation(&manager, &version, &running);
    client.register_implementation(&manager, &String::from_str(&env, "0.1.1"), &fixed);
    client.set_latest_implementation(&manager, &fixed);
    client.approve_upgrade(&running, &fixed);
    env.ledger()
        .with_mut(|l| l.sequence_number += TEST_UPGRADE_DELAY + 1);
    client.upgrade_manager(&running, &fixed);
    assert_eq!(
        client.address.executable(),
        Some(soroban_sdk::Executable::Wasm(fixed))
    );
}

/// `migrate` needs no authorization, refuses a current layout, and reopens
/// the Manager.
#[test]
fn anyone_runs_the_managers_migration() {
    use crate::error::ManagerError;
    let (env, client, _admin) = setup();
    assert_eq!(client.storage_version(), crate::storage::STORAGE_VERSION);
    assert_eq!(
        client.try_migrate().err().unwrap().unwrap(),
        soroban_sdk::Error::from(common::CommonError::NothingToMigrate)
    );
    common::testutils::set_stored_layout(
        &env,
        &client.address,
        crate::storage::STORAGE_VERSION - 1,
    );
    assert_eq!(
        client.try_pause_factory().err().unwrap().unwrap(),
        ManagerError::StorageVersionMismatch
    );
    env.set_auths(&[]);
    client.migrate();
    assert_eq!(client.storage_version(), crate::storage::STORAGE_VERSION);
    env.mock_all_auths();
    client.pause_factory();
}

/// A Manager deployed before storage versions were recorded holds none: it
/// reads as layout 1 and keeps working after an upgrade to this code.
#[test]
fn a_manager_without_a_recorded_layout_reads_as_version_one() {
    let (env, client, _admin) = setup();
    env.as_contract(&client.address, || {
        env.storage().instance().remove(&common::ns(
            &env,
            common::upgrade::UpgradeKey::StorageVersion,
        ));
    });
    assert_eq!(client.storage_version(), 1);
    client.pause_factory();
    client.unpause_factory();
}

// ============================================================================
// Audit 0.6.0: upgrade notice bounds, revoking an approval, registry checks
// ============================================================================

/// A Manager with `delay` as its upgrade notice, on `env`'s network.
fn manager_with_delay(env: &Env, delay: u32) -> ManagerContractClient<'static> {
    let id = env.register(
        ManagerContract,
        (
            Address::generate(env),
            BytesN::from_array(env, &[0u8; 32]),
            String::from_str(env, "0.1.0"),
            delay,
        ),
    );
    ManagerContractClient::new(env, &id)
}

/// Make `env` report Stellar's public network.
fn use_public_network(env: &Env) {
    use soroban_sdk::testutils::Ledger as _;
    let id: BytesN<32> = env
        .crypto()
        .sha256(&Bytes::from_slice(
            env,
            b"Public Global Stellar Network ; September 2015",
        ))
        .into();
    env.ledger().with_mut(|l| l.network_id = id.to_array());
}

#[test]
#[should_panic(expected = "Error(Contract, #7152)")]
fn constructor_refuses_a_notice_of_u32_max() {
    manager_with_delay(&Env::default(), u32::MAX);
}

#[test]
#[should_panic(expected = "Error(Contract, #7152)")]
fn constructor_refuses_a_notice_above_thirty_days() {
    manager_with_delay(&Env::default(), common::upgrade::MAX_UPGRADE_DELAY + 1);
}

#[test]
fn constructor_takes_any_notice_up_to_thirty_days_on_a_test_network() {
    for delay in [0, 1, TEST_UPGRADE_DELAY, common::upgrade::MAX_UPGRADE_DELAY] {
        let env = Env::default();
        assert_eq!(manager_with_delay(&env, delay).upgrade_delay(), delay);
    }
}

#[test]
fn set_upgrade_delay_refuses_a_notice_above_thirty_days() {
    let (env, client, _admin) = setup();
    let _ = &env;
    for bad in [u32::MAX, common::upgrade::MAX_UPGRADE_DELAY + 1] {
        assert_eq!(
            client.try_set_upgrade_delay(&bad),
            Err(Ok(ManagerError::InvalidUpgradeDelay))
        );
    }
    assert_eq!(client.upgrade_delay(), TEST_UPGRADE_DELAY);
    // A raise applies at once.
    client.set_upgrade_delay(&common::upgrade::MAX_UPGRADE_DELAY);
    assert_eq!(client.upgrade_delay(), common::upgrade::MAX_UPGRADE_DELAY);
}

#[test]
#[should_panic(expected = "Error(Contract, #7152)")]
fn constructor_refuses_a_short_notice_on_the_public_network() {
    let env = Env::default();
    use_public_network(&env);
    manager_with_delay(&env, 720);
}

#[test]
fn the_public_network_keeps_the_notice_between_seven_and_thirty_days() {
    let env = Env::default();
    env.mock_all_auths();
    use_public_network(&env);
    let week = common::upgrade::RECOMMENDED_UPGRADE_DELAY;
    let client = manager_with_delay(&env, week);
    assert_eq!(client.upgrade_delay(), week);
    for bad in [0, 720, week - 1, common::upgrade::MAX_UPGRADE_DELAY + 1] {
        assert_eq!(
            client.try_set_upgrade_delay(&bad),
            Err(Ok(ManagerError::InvalidUpgradeDelay))
        );
    }
    client.set_upgrade_delay(&common::upgrade::MAX_UPGRADE_DELAY);
    assert_eq!(client.upgrade_delay(), common::upgrade::MAX_UPGRADE_DELAY);
}

/// `revoke_upgrade` withdraws an approval: the Manager's own upgrade on that
/// path is refused, and approving it again restarts the notice.
#[test]
fn revoke_upgrade_withdraws_an_approval_and_a_new_one_restarts_the_notice() {
    use common::testutils::empty_wasm;
    use soroban_sdk::testutils::{Events as _, Ledger as _};
    use soroban_sdk::Event as _;
    let (env, client, _admin) = setup();
    let name = String::from_str(&env, "Manager");
    let from = BytesN::from_array(&env, &[0u8; 32]);
    let to = empty_wasm(&env);
    client.register_implementation(&name, &String::from_str(&env, "0.1.0"), &from);
    client.register_implementation(&name, &String::from_str(&env, "0.2.0"), &to);
    assert_eq!(
        client.try_revoke_upgrade(&from, &to),
        Err(Ok(ManagerError::UpgradeApprovalNotFound))
    );
    client.approve_upgrade(&from, &to);
    client.set_latest_implementation(&name, &to);
    // The first approval's notice has passed when it is revoked.
    env.ledger()
        .with_mut(|l| l.sequence_number += TEST_UPGRADE_DELAY);
    let revoked_at = env.ledger().sequence();
    client.revoke_upgrade(&from, &to);
    assert_eq!(
        env.events().all().events().last().unwrap(),
        &crate::events::UpgradeApprovalRevoked {
            from_hash: from.clone(),
            to_hash: to.clone(),
            ledger: revoked_at as u64,
        }
        .to_xdr(&env, &client.address)
    );
    assert!(!client.is_upgrade_approved(&from, &to));
    assert_eq!(client.upgrade_approved_ledger(&from, &to), None);
    assert_eq!(
        client.try_upgrade_manager(&from, &to),
        Err(Ok(ManagerError::InvalidUpgradePath))
    );
    assert_eq!(
        client.try_revoke_upgrade(&from, &to),
        Err(Ok(ManagerError::UpgradeApprovalNotFound))
    );
    // Approved again: a new approval ledger, and the notice starts over.
    env.ledger().with_mut(|l| l.sequence_number += 1);
    let again = env.ledger().sequence();
    client.approve_upgrade(&from, &to);
    assert_eq!(
        client.upgrade_approved_ledger(&from, &to),
        Some(again as u64)
    );
    assert_eq!(
        client.try_upgrade_manager(&from, &to),
        Err(Ok(ManagerError::UpgradeDelayNotElapsed))
    );
    env.ledger()
        .with_mut(|l| l.sequence_number += TEST_UPGRADE_DELAY);
    client.upgrade_manager(&from, &to);
}

#[test]
fn approve_upgrade_refuses_a_path_to_the_same_hash() {
    let (env, client, _admin) = setup();
    let hash = BytesN::from_array(&env, &[1u8; 32]);
    client.register_implementation(
        &String::from_str(&env, "Token"),
        &String::from_str(&env, "1"),
        &hash,
    );
    assert_eq!(
        client.try_approve_upgrade(&hash, &hash),
        Err(Ok(ManagerError::InvalidUpgradePath))
    );
    assert_eq!(client.upgrade_approved_ledger(&hash, &hash), None);
}

/// Withdrawing a vote source neither probes it nor needs a name; approving
/// still needs both.
#[test]
fn withdrawing_a_vote_source_needs_no_name() {
    let (env, client, _admin) = setup();
    let adapter = mock_adapter(&env);
    let empty = String::from_str(&env, "");
    assert_eq!(
        client.try_approve_vote_source(&adapter.address, &true, &empty),
        Err(Ok(ManagerError::StringEmpty))
    );
    client.approve_vote_source(
        &adapter.address,
        &true,
        &String::from_str(&env, "Mock adapter"),
    );
    client.approve_vote_source(&adapter.address, &false, &empty);
    assert!(!client.is_vote_source_approved(&adapter.address));
    // A contract without the interface can be withdrawn too.
    let not_adapter = env.register(MockLaunchModule, ());
    client.approve_vote_source(&not_adapter, &false, &empty);
}

/// `recover_claims` moves a failed drive's ClaimMinter only to code
/// registered as `ClaimMinter`, even along an approved, announced path.
#[test]
fn recover_claims_moves_only_to_claim_minter_code() {
    use soroban_sdk::testutils::Ledger as _;
    let (env, client, _a) = setup();
    env.ledger().set_timestamp(1_000);
    let token = seed_mock_pending(&env, &client, "mock-dao");
    let lying = env.register(LyingClaims, ());
    register_code(&env, &client, &[&lying]);
    env.as_contract(&client.address, || {
        crate::storage::set_persistent(
            &env,
            &ManagerKey::Assurance(token.clone()),
            &crate::storage::Assurance {
                claim_minter: lying.clone(),
                list_id: 0,
                deadline: 2_000,
                launch_config: launch_cfg(&env),
            },
        );
    });
    let name = String::from_str(&env, "Mock");
    let from = BytesN::from_array(&env, &[3u8; 32]);
    let to = BytesN::from_array(&env, &[4u8; 32]);
    client.register_implementation(&name, &String::from_str(&env, "1"), &from);
    client.register_implementation(&name, &String::from_str(&env, "2"), &to);
    client.approve_upgrade(&from, &to);
    client.set_latest_implementation(&name, &to);
    env.ledger().with_mut(|l| {
        l.sequence_number += recovery_notice_ledgers();
        l.timestamp = 2_000 + recovery_window_seconds() + 1;
    });
    assert_eq!(
        client.try_recover_claims(&token, &from, &to),
        Err(Ok(ManagerError::InvalidImplementationName))
    );
    assert_eq!(LyingClaimsClient::new(&env, &lying).recovered(), None);
}

/// `create_module` checks an Auction's time buffer like `create_dao`.
#[test]
fn create_module_checks_the_auction_time_buffer() {
    let (env, client, _admin) = setup();
    register_stub_implementations(&env, &client);
    let token = seed_mock_pending(&env, &client, "mock-dao");
    let asset = test_asset(&env);
    let auction = |time_buffer: u64| {
        ModuleSpec::Auction(AuctionConfig {
            duration: 300,
            reserve_price: 1000,
            time_buffer,
            payment_asset: asset.clone(),
        })
    };
    for bad in [
        0,
        common::MIN_AUCTION_TIME_BUFFER - 1,
        common::MAX_AUCTION_TIME_BUFFER + 1,
    ] {
        assert_eq!(
            client.try_create_module(&token, &auction(bad), &0),
            Err(Ok(ManagerError::InvalidTimeBuffer))
        );
    }
    client.create_module(&token, &auction(common::MIN_AUCTION_TIME_BUFFER), &0);
}

// ============================================================================
// Error paths the other tests do not reach
// ============================================================================

mod error_paths {
    use super::*;
    use soroban_sdk::testutils::Ledger as _;

    /// A vote source that answers every read until told to fail: `mode` 1
    /// fails the checkpoint reads, 2 fails `get_total_supply`.
    #[contract]
    struct ProbeSource;

    #[contractimpl]
    impl ProbeSource {
        pub fn set_mode(e: Env, mode: u32) {
            e.storage().instance().set(&0u32, &mode);
        }
        fn fails(e: &Env, mode: u32) {
            if e.storage().instance().get::<_, u32>(&0u32) == Some(mode) {
                panic!("probe source told to fail");
            }
        }
        pub fn get_votes_at_checkpoint(e: Env, _account: Address, _ledger: u32) -> u128 {
            Self::fails(&e, 1);
            1
        }
        pub fn get_total_supply_at_checkpoint(e: Env, _ledger: u32) -> u128 {
            Self::fails(&e, 1);
            1
        }
        pub fn get_total_supply(e: Env) -> u128 {
            Self::fails(&e, 2);
            1
        }
        pub fn voting_supply_at_previous_ledger(_e: Env) -> u128 {
            1
        }
        pub fn decimals(_e: Env) -> u32 {
            0
        }
    }

    fn probe_source(env: &Env) -> ProbeSourceClient<'static> {
        ProbeSourceClient::new(env, &env.register(ProbeSource, ()))
    }

    fn manager_name(env: &Env) -> String {
        String::from_str(env, "Manager")
    }

    #[test]
    fn upgrade_manager_refuses_a_from_hash_other_than_the_running_one() {
        let (env, client, _admin) = setup();
        let to = BytesN::from_array(&env, &[2u8; 32]);
        client.register_implementation(&manager_name(&env), &String::from_str(&env, "0.2.0"), &to);
        assert_eq!(
            client.try_upgrade_manager(&BytesN::from_array(&env, &[7u8; 32]), &to),
            Err(Ok(ManagerError::InvalidVersion))
        );
    }

    #[test]
    fn upgrade_manager_refuses_a_revoked_or_non_manager_target() {
        let (env, client, _admin) = setup();
        let from = BytesN::from_array(&env, &[0u8; 32]);
        let revoked = BytesN::from_array(&env, &[2u8; 32]);
        client.register_implementation(
            &manager_name(&env),
            &String::from_str(&env, "0.2.0"),
            &revoked,
        );
        client.revoke_implementation(&revoked);
        assert_eq!(
            client.try_upgrade_manager(&from, &revoked),
            Err(Ok(ManagerError::ImplementationNotFound))
        );

        let token = BytesN::from_array(&env, &[3u8; 32]);
        client.register_implementation(
            &String::from_str(&env, "Token"),
            &String::from_str(&env, "0.2.0"),
            &token,
        );
        assert_eq!(
            client.try_upgrade_manager(&from, &token),
            Err(Ok(ManagerError::InvalidUpgradePath))
        );
    }

    /// An approved target that is not the announced latest Manager never
    /// applies, even once another hash is announced.
    #[test]
    fn upgrade_manager_refuses_a_target_other_than_the_announced_latest() {
        let (env, client, _admin) = setup();
        let from = BytesN::from_array(&env, &[0u8; 32]);
        let approved = BytesN::from_array(&env, &[2u8; 32]);
        let announced = BytesN::from_array(&env, &[3u8; 32]);
        for (hash, version) in [
            (&from, "0.1.0"),
            (&approved, "0.2.0"),
            (&announced, "0.3.0"),
        ] {
            client.register_implementation(
                &manager_name(&env),
                &String::from_str(&env, version),
                hash,
            );
        }
        client.approve_upgrade(&from, &approved);
        client.set_latest_implementation(&manager_name(&env), &announced);
        env.ledger()
            .with_mut(|l| l.sequence_number += TEST_UPGRADE_DELAY + 1);
        assert_eq!(
            client.try_upgrade_manager(&from, &approved),
            Err(Ok(ManagerError::UpgradeNotLatest))
        );
    }

    /// With a past ledger to read, approval probes the checkpoint reads too.
    #[test]
    fn approve_vote_source_probes_the_checkpoint_reads() {
        let (env, client, _admin) = setup();
        env.ledger().set_sequence_number(10);
        let name = String::from_str(&env, "Probe");
        let source = probe_source(&env);
        client.approve_vote_source(&source.address, &true, &name);
        assert!(client.is_vote_source_approved(&source.address));

        let failing = probe_source(&env);
        failing.set_mode(&1);
        assert_eq!(
            client.try_approve_vote_source(&failing.address, &true, &name),
            Err(Ok(ManagerError::InvalidVoteSource))
        );
        assert!(!client.is_vote_source_approved(&failing.address));
    }

    /// An approved source that stops answering `get_total_supply` blocks
    /// the launch.
    #[test]
    fn launch_refuses_a_vote_source_that_stops_answering() {
        let (env, client, _admin) = setup();
        let source = probe_source(&env);
        client.approve_vote_source(&source.address, &true, &String::from_str(&env, "Probe"));
        let token = seed_pending_with_source(&env, &client, "probe-dao", &source.address);
        source.set_mode(&2);
        assert_eq!(
            client.try_launch_dao(&token, &launch_cfg(&env)),
            Err(Ok(ManagerError::InvalidVoteSource))
        );
        source.set_mode(&0);
        client.launch_dao(&token, &launch_cfg(&env));
    }

    /// A registry entry that runs no WASM (here an address with no contract)
    /// is refused like revoked code.
    #[test]
    fn launch_refuses_a_module_that_runs_no_wasm() {
        let (env, client, _admin) = setup();
        let token = seed_mock_pending(&env, &client, "no-wasm-dao");
        env.as_contract(&token, || {
            let mut entries: soroban_sdk::Vec<common::modules::ModuleEntry> =
                env.storage().instance().get(&3u32).unwrap();
            entries.push_back(common::modules::ModuleEntry {
                kind: soroban_sdk::Symbol::new(&env, "vault"),
                address: Address::generate(&env),
                non_voting: true,
            });
            env.storage().instance().set(&3u32, &entries);
        });
        assert_eq!(
            client.try_launch_dao(&token, &launch_cfg(&env)),
            Err(Ok(ManagerError::PendingDaoUsesRevokedImplementation))
        );
    }

    /// A drive opens only while the launch admin still holds the Token's
    /// admin, which the launch hands over.
    #[test]
    fn open_assurance_refuses_when_the_launch_admin_no_longer_holds_the_token() {
        let (env, client, _admin) = setup();
        let token = seed_mock_pending(&env, &client, "drive-dao");
        env.as_contract(&token, || {
            env.storage()
                .instance()
                .set(&1u32, &Address::generate(&env));
        });
        let now = env.ledger().timestamp();
        let list = crate::storage::AssuranceListParams {
            root: BytesN::from_array(&env, &[1u8; 32]),
            tree_uri: String::from_str(&env, "ipfs://bafytree"),
            price: 10,
            expires_at: now + 30 * 86_400,
            total: 2,
            threshold_claimers: 2,
            deadline: now + 10 * 86_400,
        };
        assert_eq!(
            client.try_open_assurance(&token, &list, &launch_cfg(&env)),
            Err(Ok(ManagerError::LaunchAdminNotOwner))
        );
        assert!(client.get_assurance(&token).is_none());
    }

    fn rejects(client: &ManagerContractClient, params: &DaoCreationParams, error: ManagerError) {
        assert_eq!(client.try_create_dao(params), Err(Ok(error)));
    }

    fn text(env: &Env, len: u32) -> String {
        String::from_str(env, &"a".repeat(len as usize))
    }

    #[test]
    fn create_dao_bounds_the_profile_and_strings() {
        let (env, client, _admin) = setup();
        register_stub_implementations(&env, &client);
        let deployer = Address::generate(&env);
        let base = dao_params(&env, &deployer, 1);

        let mut p = base.clone();
        p.initial_config.profile = String::from_str(&env, "");
        rejects(&client, &p, ManagerError::StringEmpty);

        let mut p = base.clone();
        p.initial_config.profile = text(&env, common::MAX_PROFILE_LENGTH + 1);
        rejects(&client, &p, ManagerError::StringTooLong);

        // Over the Manager's general string cap.
        let mut p = base.clone();
        p.initial_config.renderer_base = text(&env, common::MAX_STRING_LENGTH + 1);
        rejects(&client, &p, ManagerError::StringTooLong);

        // Within that cap, but over OpenZeppelin's token name and symbol caps.
        let mut p = base.clone();
        p.initial_config.token_name = text(&env, 41);
        rejects(&client, &p, ManagerError::StringTooLong);
        let mut p = base.clone();
        p.initial_config.token_symbol = text(&env, 11);
        rejects(&client, &p, ManagerError::StringTooLong);

        // The limits themselves are accepted.
        let mut p = base;
        p.initial_config.profile = text(&env, common::MAX_PROFILE_LENGTH);
        p.initial_config.token_name = text(&env, 40);
        p.initial_config.token_symbol = text(&env, 10);
        env.cost_estimate().budget().reset_unlimited();
        client.create_dao(&p);
    }

    #[test]
    fn create_dao_bounds_the_reserve_price_and_the_secondary_fee() {
        let (env, client, _admin) = setup();
        register_stub_implementations(&env, &client);
        let deployer = Address::generate(&env);
        let base = dao_params(&env, &deployer, 1);

        let mut p = base.clone();
        let mut auction = auction_spec(&mut p);
        auction.reserve_price = common::MIN_RESERVE_PRICE - 1;
        set_auction_spec(&mut p, auction);
        rejects(&client, &p, ManagerError::InvalidParamBounds);

        let mut p = base.clone();
        let Some(ModuleSpec::Marketplace(mut market)) = p.initial_config.modules.get(1) else {
            panic!("dao_params lists the marketplace second");
        };
        market.secondary_fee_bps = common::MAX_FEE_BPS + 1;
        p.initial_config
            .modules
            .set(1, ModuleSpec::Marketplace(market.clone()));
        rejects(&client, &p, ManagerError::InvalidFee);

        // The bounds themselves are accepted.
        let mut auction = auction_spec(&mut p);
        auction.reserve_price = common::MIN_RESERVE_PRICE;
        set_auction_spec(&mut p, auction);
        market.secondary_fee_bps = common::MAX_FEE_BPS;
        p.initial_config
            .modules
            .set(1, ModuleSpec::Marketplace(market));
        env.cost_estimate().budget().reset_unlimited();
        client.create_dao(&p);
    }

    /// A Manager deployed before storage versions were recorded holds
    /// layout 1: `migrate` reads a missing version as 1, so with code at
    /// layout 1 there is nothing to migrate (not `StorageVersionNotSet`).
    #[test]
    fn migrate_reads_a_missing_storage_version_as_layout_one() {
        let (env, client, _admin) = setup();
        assert_eq!(crate::storage::STORAGE_VERSION, 1);
        env.as_contract(&client.address, || {
            env.storage().instance().remove(&common::ns(
                &env,
                common::upgrade::UpgradeKey::StorageVersion,
            ));
        });
        assert_eq!(
            client.try_migrate().err().unwrap().unwrap(),
            common::CommonError::NothingToMigrate.into()
        );
    }
}

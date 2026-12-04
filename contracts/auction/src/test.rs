#![cfg(test)]

extern crate std;

use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    Address, BytesN, Env, IntoVal, String,
};

use crate::contract::{DaoAuctionContract, DaoAuctionContractClient};
use crate::error::AuctionError;

/// A Stellar Asset Contract, the only kind of payment token the Auction takes.
fn sac(e: &Env) -> Address {
    e.register_stellar_asset_contract_v2(Address::generate(e))
        .address()
}

fn setup_auction_contract(
    e: &Env,
) -> (
    DaoAuctionContractClient<'static>,
    Address,
    Address,
    Address,
    Address,
    Address,
) {
    let owner = Address::generate(e);
    let treasury = Address::generate(e);
    let token_contract = Address::generate(e);
    let payment_token = sac(e);

    let auction_address = e.register(
        DaoAuctionContract,
        (
            owner.clone(),
            token_contract.clone(),
            treasury.clone(),
            300_u64, // duration: 5 minutes (MIN_AUCTION_DURATION)
            10_000_000_i128,
            10_u32,
            60_u64, // time_buffer: 60 seconds (MIN_TIME_BUFFER)
            payment_token.clone(),
            Address::generate(e),
            BytesN::from_array(e, &[0u8; 32]),
        ),
    );
    let auction = DaoAuctionContractClient::new(e, &auction_address);

    (
        auction,
        owner,
        treasury,
        token_contract,
        auction_address,
        payment_token,
    )
}

fn setup_with_payment_token(
    e: &Env,
) -> (
    DaoAuctionContractClient<'static>,
    Address,
    Address,
    Address,
    Address,
    Address,
) {
    let owner = Address::generate(e);
    let treasury = Address::generate(e);
    let token_contract = Address::generate(e);
    let payment_token = sac(e);

    let auction_address = e.register(
        DaoAuctionContract,
        (
            owner.clone(),
            token_contract.clone(),
            treasury.clone(),
            500_u64, // duration: 500 seconds
            10_000_000_i128,
            10_u32,
            60_u64, // time_buffer: 60 seconds (MIN_TIME_BUFFER)
            payment_token.clone(),
            Address::generate(e),
            BytesN::from_array(e, &[0u8; 32]),
        ),
    );
    let auction = DaoAuctionContractClient::new(e, &auction_address);

    (
        auction,
        owner,
        treasury,
        token_contract,
        auction_address,
        payment_token,
    )
}

// ============================================================================
// Constructor Tests
// ============================================================================

#[test]
fn test_constructor_initializes_correctly() {
    let e = Env::default();
    let (auction, owner, treasury, token_contract, _, payment_token) = setup_auction_contract(&e);

    assert!(auction.paused());
    assert_eq!(auction.admin(), owner);
    assert_eq!(auction.wasm_hash(), BytesN::from_array(&e, &[0u8; 32]));

    let config = auction.get_config();
    assert_eq!(config.token_contract, token_contract);
    assert_eq!(config.treasury, treasury);
    assert_eq!(config.duration, 300);
    assert_eq!(config.reserve_price, 10_000_000);
    assert_eq!(config.min_bid_increment_percent, 10);
    assert_eq!(config.time_buffer, 60);
    assert_eq!(config.payment_token, payment_token);
}

#[test]
fn test_constructor_with_payment_token() {
    let e = Env::default();
    let (auction, _, _, _, _, payment_token) = setup_with_payment_token(&e);

    let config = auction.get_config();
    assert_eq!(config.payment_token, payment_token);
}

#[test]
#[should_panic(expected = "Error(Contract, #7408)")] // InvalidConfig
fn test_constructor_rejects_zero_duration() {
    let e = Env::default();
    let owner = Address::generate(&e);
    let treasury = Address::generate(&e);
    let token_contract = Address::generate(&e);

    e.register(
        DaoAuctionContract,
        (
            owner,
            token_contract,
            treasury,
            0_u64, // Invalid
            10_000_000_i128,
            10_u32,
            60_u64,
            Address::generate(&e),
            Address::generate(&e),
            BytesN::from_array(&e, &[0u8; 32]),
        ),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #7408)")] // InvalidConfig
fn test_constructor_rejects_duration_above_max() {
    let e = Env::default();
    e.register(
        DaoAuctionContract,
        (
            Address::generate(&e),
            Address::generate(&e),
            Address::generate(&e),
            2_592_001_u64, // MAX_AUCTION_DURATION + 1
            10_000_000_i128,
            10_u32,
            60_u64,
            Address::generate(&e),
            Address::generate(&e),
            BytesN::from_array(&e, &[0u8; 32]),
        ),
    );
}

#[test]
fn test_set_duration_max_boundary_and_above() {
    let e = Env::default();
    e.mock_all_auths();
    let (auction, _, _, _, _, _) = setup_auction_contract(&e);
    auction.set_duration(&2_592_000);
    assert_eq!(auction.get_config().duration, 2_592_000);
    let r = auction.try_set_duration(&2_592_001);
    assert_eq!(
        r.err().unwrap().unwrap(),
        AuctionError::InvalidConfig.into()
    );
}

fn try_register_with_time_buffer(e: &Env, time_buffer: u64) -> bool {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        e.register(
            DaoAuctionContract,
            (
                Address::generate(e),
                Address::generate(e),
                Address::generate(e),
                300_u64,
                10_000_000_i128,
                10_u32,
                time_buffer,
                sac(e),
                Address::generate(e),
                BytesN::from_array(e, &[0u8; 32]),
            ),
        )
    }))
    .is_ok()
}

#[test]
fn test_constructor_validates_time_buffer() {
    let e = Env::default();
    assert!(!try_register_with_time_buffer(&e, 0));
    assert!(!try_register_with_time_buffer(&e, 1));
    assert!(!try_register_with_time_buffer(
        &e,
        common::MIN_AUCTION_TIME_BUFFER - 1
    ));
    assert!(!try_register_with_time_buffer(&e, 86_401));
    assert!(!try_register_with_time_buffer(&e, u64::MAX));
    assert!(try_register_with_time_buffer(
        &e,
        common::MIN_AUCTION_TIME_BUFFER
    ));
    assert!(try_register_with_time_buffer(&e, 86_400));
}

#[test]
#[should_panic(expected = "Error(Contract, #7408)")] // InvalidConfig
fn test_constructor_rejects_zero_min_bid_increment() {
    let e = Env::default();
    let owner = Address::generate(&e);
    let treasury = Address::generate(&e);
    let token_contract = Address::generate(&e);

    e.register(
        DaoAuctionContract,
        (
            owner,
            token_contract,
            treasury,
            100_u64,
            10_000_000_i128,
            0_u32, // Invalid
            60_u64,
            Address::generate(&e),
            Address::generate(&e),
            BytesN::from_array(&e, &[0u8; 32]),
        ),
    );
}

// ============================================================================
// Pausable Tests
// ============================================================================

#[test]
fn test_pause_unpause() {
    let e = Env::default();
    e.ledger().set_sequence_number(100);

    let (auction, _, _, _, _, _) = setup_auction_contract(&e);

    // Initially paused
    assert!(auction.paused());

    // Note: Cannot test unpause/pause in unit tests due to owner auth requirements
    // These are tested in e2e tests with proper contract setup
}

// Note: pause/unpause authorization tests are in e2e tests
// Unit tests cannot properly test Ownable auth with mock_all_auths()
// due to manual owner checking in the implementation

// ============================================================================
// Config Setter Tests (only work when paused)
// ============================================================================

#[test]
fn test_set_duration_when_paused() {
    let e = Env::default();
    e.mock_all_auths();

    let (auction, _, _, _, _, _) = setup_auction_contract(&e);

    auction.set_duration(&1000);
    assert_eq!(auction.get_config().duration, 1000);
}

#[test]
#[should_panic(expected = "Error(Contract, #7408)")] // InvalidConfig
fn test_set_duration_rejects_zero() {
    let e = Env::default();
    e.mock_all_auths();

    let (auction, _, _, _, _, _) = setup_auction_contract(&e);
    auction.set_duration(&0);
}

#[test]
fn test_set_reserve_price_when_paused() {
    let e = Env::default();
    e.mock_all_auths();

    let (auction, _, _, _, _, _) = setup_auction_contract(&e);

    auction.set_reserve_price(&50_000_000);
    assert_eq!(auction.get_config().reserve_price, 50_000_000);
}

#[test]
fn test_set_min_bid_increment_when_paused() {
    let e = Env::default();
    e.mock_all_auths();

    let (auction, _, _, _, _, _) = setup_auction_contract(&e);

    auction.set_min_bid_increment(&15);
    assert_eq!(auction.get_config().min_bid_increment_percent, 15);
}

#[test]
#[should_panic(expected = "Error(Contract, #7408)")] // InvalidConfig
fn test_set_min_bid_increment_rejects_zero() {
    let e = Env::default();
    e.mock_all_auths();

    let (auction, _, _, _, _, _) = setup_auction_contract(&e);
    auction.set_min_bid_increment(&0);
}

#[test]
fn test_set_time_buffer_when_paused() {
    let e = Env::default();
    e.mock_all_auths();

    let (auction, _, _, _, _, _) = setup_auction_contract(&e);

    auction.set_time_buffer(&100);
    assert_eq!(auction.get_config().time_buffer, 100);
}

#[test]
fn test_set_time_buffer_bounds() {
    let e = Env::default();
    e.mock_all_auths();
    let (auction, _, _, _, _, _) = setup_auction_contract(&e);
    auction.set_time_buffer(&common::MIN_AUCTION_TIME_BUFFER);
    assert_eq!(auction.get_config().time_buffer, 60);
    auction.set_time_buffer(&86_400);
    assert_eq!(auction.get_config().time_buffer, 86_400);
    for bad in [0, 1, common::MIN_AUCTION_TIME_BUFFER - 1, 86_401] {
        assert_eq!(
            auction.try_set_time_buffer(&bad).err().unwrap().unwrap(),
            AuctionError::InvalidTimeBuffer.into()
        );
    }
    assert_eq!(auction.get_config().time_buffer, 86_400);
}

#[test]
#[should_panic(expected = "Error(Contract, #7417)")] // InvalidTimeBuffer
fn test_set_time_buffer_zero_rejected() {
    let e = Env::default();
    e.mock_all_auths();
    let (auction, _, _, _, _, _) = setup_auction_contract(&e);
    auction.set_time_buffer(&0);
}

#[test]
fn test_set_payment_token_when_paused() {
    let e = Env::default();
    e.mock_all_auths();

    let (auction, _, _, _, _, _) = setup_with_payment_token(&e);
    let new_payment_token = sac(&e);

    auction.set_payment_token(&new_payment_token);
    assert_eq!(auction.get_config().payment_token, new_payment_token);
}

#[test]
fn unpause_before_launch_is_not_live() {
    let e = Env::default();
    e.mock_all_auths();
    let (auction, owner, _, _, _, _) = setup_with_payment_token(&e);
    let r = auction.try_unpause(&owner);
    assert_eq!(
        r.err().unwrap().unwrap(),
        common::CommonError::NotLive.into()
    );
    assert!(auction.paused());
}

#[test]
fn launch_without_start_is_one_shot_and_hands_admin_to_treasury() {
    let e = Env::default();
    e.mock_all_auths();
    let owner = Address::generate(&e);
    let treasury = Address::generate(&e);
    let attacker = Address::generate(&e);
    let payment_token = sac(&e);
    let id = e.register(
        DaoAuctionContract,
        (
            owner.clone(),
            Address::generate(&e),
            treasury.clone(),
            300_u64,
            10_000_000_i128,
            10_u32,
            60_u64,
            payment_token.clone(),
            Address::generate(&e),
            BytesN::from_array(&e, &[0u8; 32]),
        ),
    );
    let auction = DaoAuctionContractClient::new(&e, &id);

    assert_eq!(auction.admin(), owner);
    auction.launch(&treasury, &false);
    assert_eq!(auction.admin(), treasury.clone());
    assert!(auction.paused());
    let _ = attacker;
    let r = auction.try_launch(&treasury, &true);
    assert_eq!(
        r.err().unwrap().unwrap(),
        common::CommonError::AlreadyLive.into()
    );
}

// ============================================================================
// Admin Tests
// ============================================================================

#[test]
fn test_admin() {
    let e = Env::default();

    let (auction, owner, _, _, _, _) = setup_auction_contract(&e);

    // The setup-phase admin is set on initialization; there is no transfer
    // or renounce (the launch handoff is the only change).
    assert_eq!(auction.admin(), owner);
}

// ============================================================================
// Getter Tests
// ============================================================================

#[test]
fn test_get_config() {
    let e = Env::default();
    let (auction, _, treasury, token_contract, _, payment_token) = setup_with_payment_token(&e);

    let config = auction.get_config();
    assert_eq!(config.token_contract, token_contract);
    assert_eq!(config.treasury, treasury);
    assert_eq!(config.duration, 500);
    assert_eq!(config.reserve_price, 10_000_000);
    assert_eq!(config.min_bid_increment_percent, 10);
    assert_eq!(config.time_buffer, 60);
    assert_eq!(config.payment_token, payment_token);
}

#[test]
#[should_panic(expected = "Error(Contract, #7409)")] // NotLaunched
fn test_get_auction_fails_before_launch() {
    let e = Env::default();
    let (auction, _, _, _, _, _) = setup_auction_contract(&e);

    // Should panic because auction hasn't been launched yet
    auction.get_auction();
}

// ============================================================================
// Auction State Tests (Testing state, not actual token operations)
// ============================================================================

// Note: Auction creation on unpause and SAC currency tests
// are in e2e tests due to unpause requiring owner authorization

// ============================================================================
// Edge Cases
// ============================================================================

#[test]
fn test_paused_state_prevents_operations() {
    let e = Env::default();
    e.mock_all_auths();

    let (auction, _, _, _, _, _) = setup_auction_contract(&e);

    // Auction is paused, so settle should fail
    assert!(auction.try_settle_auction().is_err());
}

#[test]
fn test_multiple_config_updates() {
    let e = Env::default();
    e.mock_all_auths();

    let (auction, _, _, _, _, _) = setup_auction_contract(&e);

    // Update multiple configs
    auction.set_duration(&750);
    auction.set_reserve_price(&20_000_000);
    auction.set_min_bid_increment(&20);
    auction.set_time_buffer(&75);

    let config = auction.get_config();
    assert_eq!(config.duration, 750);
    assert_eq!(config.reserve_price, 20_000_000);
    assert_eq!(config.min_bid_increment_percent, 20);
    assert_eq!(config.time_buffer, 75);
}

#[test]
fn test_config_setters_work_when_paused() {
    let e = Env::default();
    e.mock_all_auths();

    let (auction, _, _, _, _, _) = setup_auction_contract(&e);

    // Config setters should work when paused
    auction.set_duration(&1000);
    auction.set_reserve_price(&30_000_000);
    auction.set_time_buffer(&125);

    let config = auction.get_config();
    assert_eq!(config.duration, 1000);
    assert_eq!(config.reserve_price, 30_000_000);
    assert_eq!(config.time_buffer, 125);
}

// ============================================================================
// Security Tests - Added from audit
// ============================================================================

#[test]
#[should_panic(expected = "#7412")]
fn test_constructor_rejects_low_reserve_price() {
    let e = Env::default();
    let owner = Address::generate(&e);
    let treasury = Address::generate(&e);
    let token_contract = Address::generate(&e);
    let payment_token = Address::generate(&e);

    // SECURITY: Reserve price must be >= 1000
    e.register(
        DaoAuctionContract,
        (
            owner,
            token_contract,
            treasury,
            300_u64,  // Must meet MIN_AUCTION_DURATION
            999_i128, // Too low
            10_u32,
            60_u64,
            Some(payment_token),
            Address::generate(&e),
            BytesN::from_array(&e, &[0u8; 32]),
        ),
    );
}

#[test]
#[should_panic(expected = "#7408")]
fn test_constructor_rejects_high_min_increment() {
    let e = Env::default();
    let owner = Address::generate(&e);
    let treasury = Address::generate(&e);
    let token_contract = Address::generate(&e);
    let payment_token = Address::generate(&e);

    // SECURITY: Min increment must be <= 100%
    e.register(
        DaoAuctionContract,
        (
            owner,
            token_contract,
            treasury,
            100_u64,
            10_000_000_i128,
            101_u32, // Too high
            60_u64,
            Some(payment_token),
            Address::generate(&e),
            BytesN::from_array(&e, &[0u8; 32]),
        ),
    );
}

#[test]
#[should_panic(expected = "#7412")]
fn test_set_reserve_price_rejects_low_value() {
    let e = Env::default();
    e.mock_all_auths();

    let (auction, _, _, _, _, _) = setup_auction_contract(&e);

    // SECURITY: Reserve price must be >= 1000
    auction.set_reserve_price(&999);
}

#[test]
#[should_panic(expected = "#7408")]
fn test_set_min_increment_rejects_high_value() {
    let e = Env::default();
    e.mock_all_auths();

    let (auction, _, _, _, _, _) = setup_auction_contract(&e);

    // SECURITY: Min increment must be <= 100%
    auction.set_min_bid_increment(&101);
}

// Bidding, extension and pause flows run against a mock NFT and a real SAC in
// the `refunds` module below (for example `late_bids_keep_extending_past_ten`
// and the `unpause_*` tests). The e2e tests cover the same flows with the
// real Token and Treasury, plus payment-currency locking and the
// owner-only authorization checks.

mod upgrade_via_common {
    use super::*;
    use common::testutils::{empty_wasm, MockManager, MockManagerClient};

    #[test]
    fn upgrade_goes_through_common_apply() {
        let e = Env::default();
        e.mock_all_auths();
        let mgr = MockManagerClient::new(&e, &e.register(MockManager, ()));
        let from = BytesN::from_array(&e, &[1u8; 32]);
        let to = empty_wasm(&e);
        let id = e.register(
            DaoAuctionContract,
            (
                Address::generate(&e),
                Address::generate(&e),
                Address::generate(&e),
                300_u64,
                10_000_000_i128,
                10_u32,
                60_u64,
                sac(&e),
                mgr.address.clone(),
                from.clone(),
            ),
        );
        let client = DaoAuctionContractClient::new(&e, &id);
        mgr.approve(&from, &to);
        mgr.register(&to, &String::from_str(&e, "0.2.0"));
        client.upgrade(&from, &to);

        // Contract code is swapped to an empty module; read the stored keys directly.
        e.as_contract(&id, || {
            assert_eq!(common::upgrade::current_hash(&e), to);
            assert_eq!(
                common::upgrade::version(&e, &mgr.address),
                String::from_str(&e, "0.2.0")
            );
        });
    }

    #[test]
    fn upgrade_rejected_when_not_approved() {
        let e = Env::default();
        e.mock_all_auths();
        let mgr = MockManagerClient::new(&e, &e.register(MockManager, ()));
        let from = BytesN::from_array(&e, &[1u8; 32]);
        let to = empty_wasm(&e);
        let id = e.register(
            DaoAuctionContract,
            (
                Address::generate(&e),
                Address::generate(&e),
                Address::generate(&e),
                300_u64,
                10_000_000_i128,
                10_u32,
                60_u64,
                sac(&e),
                mgr.address.clone(),
                from.clone(),
            ),
        );
        let client = DaoAuctionContractClient::new(&e, &id);
        mgr.register(&to, &String::from_str(&e, "0.2.0"));
        let r = client.try_upgrade(&from, &to);
        assert_eq!(
            r.err().unwrap().unwrap(),
            common::CommonError::UpgradeNotApproved.into()
        );
    }

    #[test]
    fn upgrade_rejects_unauthorized_caller() {
        let e = Env::default();
        e.mock_all_auths();
        let mgr = MockManagerClient::new(&e, &e.register(MockManager, ()));
        let from = BytesN::from_array(&e, &[1u8; 32]);
        let to = empty_wasm(&e);
        let id = e.register(
            DaoAuctionContract,
            (
                Address::generate(&e),
                Address::generate(&e),
                Address::generate(&e),
                300_u64,
                10_000_000_i128,
                10_u32,
                60_u64,
                sac(&e),
                mgr.address.clone(),
                from.clone(),
            ),
        );
        let client = DaoAuctionContractClient::new(&e, &id);
        mgr.approve(&from, &to);
        mgr.register(&to, &String::from_str(&e, "0.2.0"));
        mgr.register(&from, &String::from_str(&e, "0.1.1"));
        // The module's own version() reads its Manager (D6).
        assert_eq!(client.version(), String::from_str(&e, "0.1.1"));
        // Drop mock_all_auths: no authorization is provided for any address.
        e.set_auths(&[]);
        assert!(client.try_upgrade(&from, &to).is_err());
        e.mock_all_auths();
        e.as_contract(&id, || {
            assert_eq!(common::upgrade::current_hash(&e), from);
            assert_eq!(
                common::upgrade::version(&e, &mgr.address),
                String::from_str(&e, "0.1.1")
            );
        });
    }

    #[test]
    fn upgrade_hash_mismatch_leaves_state_unchanged() {
        let e = Env::default();
        e.mock_all_auths();
        let mgr = MockManagerClient::new(&e, &e.register(MockManager, ()));
        let from = BytesN::from_array(&e, &[1u8; 32]);
        let to = empty_wasm(&e);
        let id = e.register(
            DaoAuctionContract,
            (
                Address::generate(&e),
                Address::generate(&e),
                Address::generate(&e),
                300_u64,
                10_000_000_i128,
                10_u32,
                60_u64,
                sac(&e),
                mgr.address.clone(),
                from.clone(),
            ),
        );
        let client = DaoAuctionContractClient::new(&e, &id);
        mgr.register(&from, &String::from_str(&e, "0.1.0"));
        let wrong = BytesN::from_array(&e, &[9u8; 32]);
        mgr.approve(&wrong, &to);
        mgr.register(&to, &String::from_str(&e, "0.2.0"));
        let r = client.try_upgrade(&wrong, &to);
        assert_eq!(
            r.err().unwrap().unwrap(),
            common::CommonError::HashMismatch.into()
        );
        e.as_contract(&id, || {
            assert_eq!(common::upgrade::current_hash(&e), from);
            assert_eq!(
                common::upgrade::version(&e, &mgr.address),
                String::from_str(&e, "0.1.0")
            );
        });
    }
}

#[test]
fn payment_asset_reports_the_configured_token() {
    // The Manager compares this with the token recorded at create_dao.
    let e = Env::default();
    e.mock_all_auths();
    let (auction, _owner, treasury, _token, _id, original) = setup_with_payment_token(&e);
    assert_eq!(auction.payment_asset(), original);
    let other = sac(&e);
    auction.set_payment_token(&other);
    assert_eq!(auction.payment_asset(), other);
    auction.launch(&treasury, &false);
}

#[test]
fn handoff_moves_the_admin_and_stays_in_setup() {
    let e = Env::default();
    e.mock_all_auths();
    let (auction, owner, treasury, _token, _id, _payment) = setup_with_payment_token(&e);
    assert_eq!(auction.admin(), owner);
    auction.handoff(&treasury);
    assert_eq!(auction.admin(), treasury);
    // Still in Setup: launch works, and does not hand off again.
    auction.launch(&treasury, &false);
    assert_eq!(auction.admin(), treasury);
    assert_eq!(
        auction.try_handoff(&treasury).err().unwrap().unwrap(),
        common::CommonError::AlreadyLive.into()
    );
}

#[test]
fn handoff_requires_manager_auth_and_the_wired_treasury() {
    let e = Env::default();
    e.mock_all_auths();
    let (auction, owner, treasury, _token, id, _payment) = setup_with_payment_token(&e);
    assert_eq!(
        auction
            .try_handoff(&Address::generate(&e))
            .err()
            .unwrap()
            .unwrap(),
        AuctionError::TreasuryMismatch.into()
    );
    e.mock_auths(&[MockAuth {
        address: &owner,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "handoff",
            args: (&treasury,).into_val(&e),
            sub_invokes: &[],
        },
    }]);
    assert!(auction.try_handoff(&treasury).is_err());
    assert_eq!(auction.admin(), owner);
}

#[test]
fn renewal_keys_lists_the_held_balances() {
    let e = Env::default();
    e.mock_all_auths();
    let (auction, _owner, _treasury, token, _id, payment) = setup_with_payment_token(&e);
    let page = auction.renewal_keys(&0, &50);
    assert!(page.keys.is_empty());
    assert_eq!(page.assets, soroban_sdk::vec![&e, token, payment]);
    assert_eq!(page.next_cursor, None);
}

#[test]
fn launch_requires_manager_auth() {
    let e = Env::default();
    e.mock_all_auths();
    let (auction, owner, treasury, _token, id, _payment) = setup_with_payment_token(&e);
    e.mock_auths(&[MockAuth {
        address: &owner,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "launch",
            args: (&treasury, false).into_val(&e),
            sub_invokes: &[],
        },
    }]);
    assert!(auction.try_launch(&treasury, &false).is_err());
    assert!(auction.paused());
}

// ============================================================================
// Refund tests (deferred refund / withdraw_refund)
// ============================================================================

mod refunds {
    use super::*;
    use crate::events::{BidRefunded, RefundDeferred, RefundWithdrawn};
    use soroban_sdk::{
        contract, contractimpl,
        testutils::{Events, IssuerFlags},
        token::{StellarAssetClient, TokenClient},
    };

    /// Minimal NFT: `mint` returns sequential ids while the minter has an
    /// allowance (unlimited unless a test sets one), `transfer` records the
    /// holder.
    #[contract]
    struct MockNft;

    #[contractimpl]
    impl MockNft {
        pub fn mint(e: Env, auth: Address, _to: Address) -> u32 {
            assert!(
                Self::mint_allowance(e.clone(), auth) > 0,
                "allowance exceeded"
            );
            let id: u32 = e.storage().instance().get(&1u32).unwrap_or(0) + 1;
            e.storage().instance().set(&1u32, &id);
            id
        }
        pub fn mint_allowance(e: Env, _module: Address) -> u32 {
            e.storage().instance().get(&3u32).unwrap_or(u32::MAX)
        }
        pub fn set_allowance(e: Env, allowance: u32) {
            e.storage().instance().set(&3u32, &allowance);
        }
        pub fn transfer(e: Env, _from: Address, to: Address, id: u32) {
            e.storage().instance().set(&(2u32, id), &to);
        }
        pub fn holder(e: Env, id: u32) -> Option<Address> {
            e.storage().instance().get(&(2u32, id))
        }
        pub fn balance(e: Env, account: Address) -> u32 {
            e.storage().instance().get(&(4u32, account)).unwrap_or(0)
        }
        pub fn set_balance(e: Env, account: Address, n: u32) {
            e.storage().instance().set(&(4u32, account), &n);
        }
    }

    const T0: u64 = 1_000;

    struct Ctx {
        e: Env,
        auction: DaoAuctionContractClient<'static>,
        nft: MockNftClient<'static>,
        addr: Address,
        treasury: Address,
        sac: StellarAssetClient<'static>,
        token: TokenClient<'static>,
        /// Bidders whose PendingRefund we expect the contract to hold.
        bidders: std::vec::Vec<Address>,
    }

    fn setup() -> Ctx {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().with_mut(|l| l.timestamp = T0);
        let admin = Address::generate(&e);
        let sac_reg = e.register_stellar_asset_contract_v2(admin);
        // Allow set_authorized(false) to simulate a recipient that cannot receive.
        sac_reg.issuer().set_flag(IssuerFlags::RevocableFlag);
        let sac_addr = sac_reg.address();
        let nft = e.register(MockNft, ());
        let treasury = Address::generate(&e);
        let addr = e.register(
            DaoAuctionContract,
            (
                Address::generate(&e),
                nft.clone(),
                treasury.clone(),
                300_u64,
                10_000_000_i128,
                10_u32,
                60_u64,
                sac_addr.clone(),
                Address::generate(&e),
                BytesN::from_array(&e, &[0u8; 32]),
            ),
        );
        let auction = DaoAuctionContractClient::new(&e, &addr);
        auction.launch(&treasury, &true);
        let sac = StellarAssetClient::new(&e, &sac_addr);
        let token = TokenClient::new(&e, &sac_addr);
        let nft = MockNftClient::new(&e, &nft);
        Ctx {
            e,
            auction,
            nft,
            addr,
            treasury,
            sac,
            token,
            bidders: std::vec::Vec::new(),
        }
    }

    impl Ctx {
        fn funded(&mut self, amount: i128) -> Address {
            let a = Address::generate(&self.e);
            self.sac.mint(&a, &amount);
            self.bidders.push(a.clone());
            a
        }
        fn bid(&self, who: &Address, amount: i128) {
            let id = self.auction.get_auction().token_id;
            self.auction.create_bid(
                who,
                &id,
                &amount,
                &String::from_str(&self.e, ""),
                &soroban_sdk::vec![&self.e],
            );
        }
        /// contract balance == live highest bid + sum(PendingRefund)
        fn assert_invariant(&self) {
            let a = self.auction.get_auction();
            let live = if !a.settled && a.highest_bidder.is_some() {
                a.highest_bid
            } else {
                0
            };
            let pending: i128 = self
                .bidders
                .iter()
                .map(|b| self.auction.pending_refund(b))
                .sum();
            assert_eq!(self.token.balance(&self.addr), live + pending);
        }
        /// True if the last invocation emitted exactly this event (topics + data).
        fn emitted<E: soroban_sdk::events::Event>(&self, ev: &E) -> bool {
            let x = ev.to_xdr(&self.e, &self.addr);
            self.e.events().all().events().contains(&x)
        }
        fn pause(&self) {
            let admin = self.auction.admin();
            self.auction.pause(&admin);
        }
    }

    #[test]
    fn happy_path_no_pending_refund_and_invariant() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let b = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.assert_invariant();
        c.bid(&b, 12_000_000);
        // existing refund event preserved, no deferral event
        let tid = 1u128; // first auction; read before the last invocation would clear events
        assert!(c.emitted(&BidRefunded {
            token_id: tid,
            bidder: a.clone(),
            amount: 10_000_000
        }));
        assert!(!c.emitted(&RefundDeferred {
            token_id: tid,
            bidder: a.clone(),
            amount: 10_000_000
        }));
        assert_eq!(c.token.balance(&a), 100_000_000);
        assert_eq!(c.auction.pending_refund(&a), 0);
        assert_eq!(c.auction.pending_refund(&b), 0);
        c.assert_invariant();
    }

    #[test]
    fn deferred_refund_then_withdraw() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let b = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.sac.set_authorized(&a, &false);

        // B's higher bid succeeds despite A being unable to receive.
        c.bid(&b, 12_000_000);
        let tid = 1u128; // first auction; read before the last invocation would clear events
        assert!(c.emitted(&RefundDeferred {
            token_id: tid,
            bidder: a.clone(),
            amount: 10_000_000
        }));
        assert!(!c.emitted(&BidRefunded {
            token_id: tid,
            bidder: a.clone(),
            amount: 10_000_000
        }));
        assert_eq!(c.auction.pending_refund(&a), 10_000_000);
        assert_eq!(c.auction.get_auction().highest_bidder, Some(b.clone()));
        c.assert_invariant();

        // Withdraw while still unauthorized reverts and keeps the balance.
        assert!(c.auction.try_withdraw_refund(&a).is_err());
        assert_eq!(c.auction.pending_refund(&a), 10_000_000);
        c.assert_invariant();

        c.sac.set_authorized(&a, &true);
        c.auction.withdraw_refund(&a);
        assert_eq!(c.token.balance(&a), 100_000_000);
        assert_eq!(c.auction.pending_refund(&a), 0);
        c.assert_invariant();

        assert_eq!(
            c.auction.try_withdraw_refund(&a).err(),
            Some(Ok(AuctionError::NoPendingRefund.into()))
        );
    }

    #[test]
    fn consecutive_deferred_refunds_accumulate() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let b = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.sac.set_authorized(&a, &false);
        c.bid(&b, 12_000_000);
        assert_eq!(c.auction.pending_refund(&a), 10_000_000);
        // A (still unauthorized) cannot bid, so re-authorize, rebid, revoke again.
        c.sac.set_authorized(&a, &true);
        c.bid(&a, 20_000_000);
        c.sac.set_authorized(&a, &false);
        c.bid(&b, 30_000_000);
        assert_eq!(c.auction.pending_refund(&a), 30_000_000);
        c.assert_invariant();
    }

    #[test]
    fn settle_with_pending_refund_keeps_invariant() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let b = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.sac.set_authorized(&a, &false);
        c.bid(&b, 12_000_000);
        c.assert_invariant();

        c.e.ledger().with_mut(|l| l.timestamp = T0 + 10_000);
        c.auction.settle_and_create_new();
        assert_eq!(c.token.balance(&c.treasury), 12_000_000);
        c.assert_invariant();

        c.sac.set_authorized(&a, &true);
        c.auction.withdraw_refund(&a);
        c.assert_invariant();
    }

    #[test]
    fn cancel_with_deferred_refund_credits_pending() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.sac.set_authorized(&a, &false);
        c.pause();
        c.auction.cancel_auction();
        assert!(c.auction.get_auction().settled);
        assert_eq!(c.auction.pending_refund(&a), 10_000_000);
        c.assert_invariant();
        c.sac.set_authorized(&a, &true);
        c.auction.withdraw_refund(&a);
        c.assert_invariant();
    }

    fn nft_holder(c: &Ctx, id: u32) -> Option<Address> {
        let nft = c.auction.get_config().token_contract;
        MockNftClient::new(&c.e, &nft).holder(&id)
    }

    #[test]
    fn cancel_without_bidder_sends_nft_to_treasury() {
        let c = setup();
        let id = c.auction.get_auction().token_id as u32;
        assert_eq!(nft_holder(&c, id), None);
        c.pause();
        c.auction.cancel_auction();
        assert!(c.auction.get_auction().settled);
        assert_eq!(nft_holder(&c, id), Some(c.treasury.clone()));
    }

    /// Ended × no bids × cancel: the unsold token goes to the Treasury, the
    /// auction is settled, and no payment moves (there is no one to refund).
    #[test]
    fn cancel_an_ended_auction_with_no_bids() {
        let c = setup();
        let state = c.auction.get_auction();
        assert!(state.highest_bidder.is_none());
        c.e.ledger().with_mut(|l| l.timestamp = state.end_time + 1);
        let treasury_before = c.token.balance(&c.treasury);
        c.pause();
        c.auction.cancel_auction();
        let after = c.auction.get_auction();
        assert!(after.settled);
        assert!(after.highest_bidder.is_none());
        assert_eq!(
            nft_holder(&c, state.token_id as u32),
            Some(c.treasury.clone())
        );
        assert_eq!(c.token.balance(&c.auction.address), 0);
        assert_eq!(c.token.balance(&c.treasury), treasury_before);
        c.assert_invariant();
        assert_eq!(
            c.auction.try_cancel_auction().err().unwrap().unwrap(),
            AuctionError::AuctionSettled.into()
        );
    }

    #[test]
    fn cancel_with_bidder_refunds_and_sends_nft_to_treasury() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        let id = c.auction.get_auction().token_id as u32;
        c.pause();
        c.auction.cancel_auction();
        assert_eq!(c.token.balance(&a), 100_000_000);
        assert_eq!(nft_holder(&c, id), Some(c.treasury.clone()));
        c.assert_invariant();
    }

    #[test]
    fn cancel_deferred_refund_still_sends_nft_to_treasury() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        let id = c.auction.get_auction().token_id as u32;
        c.sac.set_authorized(&a, &false);
        c.pause();
        c.auction.cancel_auction();
        assert_eq!(nft_holder(&c, id), Some(c.treasury.clone()));
        assert_eq!(c.auction.pending_refund(&a), 10_000_000);
    }

    #[test]
    fn cancel_normal_refund_keeps_invariant() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.pause();
        c.auction.cancel_auction();
        assert_eq!(c.auction.pending_refund(&a), 0);
        assert_eq!(c.token.balance(&a), 100_000_000);
        c.assert_invariant();
    }

    #[test]
    fn withdraw_requires_bidder_auth() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let b = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.sac.set_authorized(&a, &false);
        c.bid(&b, 12_000_000);
        c.sac.set_authorized(&a, &true);

        // Drop blanket mocking; supply no auth at all.
        c.e.set_auths(&[]);
        let r = c.auction.try_withdraw_refund(&a);
        assert!(r.is_err());
        assert_eq!(c.auction.pending_refund(&a), 10_000_000);

        // Auth from a different address is not enough.
        c.e.mock_auths(&[MockAuth {
            address: &b,
            invoke: &MockAuthInvoke {
                contract: &c.addr,
                fn_name: "withdraw_refund",
                args: (a.clone(),).into_val(&c.e),
                sub_invokes: &[],
            },
        }]);
        assert!(c.auction.try_withdraw_refund(&a).is_err());
    }

    /// Only the bidder's own auth is mocked; the contract's refund sub-call
    /// auth must come from authorize_as_current_contract.
    fn bid_real_auth(c: &Ctx, who: &Address, amount: i128) {
        let id = c.auction.get_auction().token_id;
        c.e.mock_auths(&[MockAuth {
            address: who,
            invoke: &MockAuthInvoke {
                contract: &c.addr,
                fn_name: "create_bid",
                args: (
                    who.clone(),
                    id,
                    amount,
                    String::from_str(&c.e, ""),
                    soroban_sdk::Vec::<BytesN<32>>::new(&c.e),
                )
                    .into_val(&c.e),
                sub_invokes: &[MockAuthInvoke {
                    contract: &c.token.address,
                    fn_name: "transfer",
                    args: (who.clone(), c.addr.clone(), amount).into_val(&c.e),
                    sub_invokes: &[],
                }],
            },
        }]);
        c.auction.create_bid(
            who,
            &id,
            &amount,
            &String::from_str(&c.e, ""),
            &soroban_sdk::vec![&c.e],
        );
    }

    #[test]
    fn real_auth_refund_is_pushed_not_deferred() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let b = c.funded(100_000_000);
        bid_real_auth(&c, &a, 10_000_000);
        bid_real_auth(&c, &b, 12_000_000);
        let tid = 1u128; // first auction; read before the last invocation would clear events
        assert!(c.emitted(&BidRefunded {
            token_id: tid,
            bidder: a.clone(),
            amount: 10_000_000
        }));
        assert!(!c.emitted(&RefundDeferred {
            token_id: tid,
            bidder: a.clone(),
            amount: 10_000_000
        }));
        assert_eq!(c.token.balance(&a), 100_000_000);
        assert_eq!(c.auction.pending_refund(&a), 0);
        c.assert_invariant();
    }

    #[test]
    fn real_auth_withdraw_transfer_succeeds() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let b = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.sac.set_authorized(&a, &false);
        c.bid(&b, 12_000_000);
        c.sac.set_authorized(&a, &true);

        c.e.mock_auths(&[MockAuth {
            address: &a,
            invoke: &MockAuthInvoke {
                contract: &c.addr,
                fn_name: "withdraw_refund",
                args: (a.clone(),).into_val(&c.e),
                sub_invokes: &[],
            },
        }]);
        c.auction.withdraw_refund(&a);
        assert!(c.emitted(&RefundWithdrawn {
            bidder: a.clone(),
            amount: 10_000_000
        }));
        assert_eq!(c.token.balance(&a), 100_000_000);
        assert_eq!(c.auction.pending_refund(&a), 0);
        c.assert_invariant();
    }

    #[test]
    fn self_outbid_while_deferral_pending() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let b = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.sac.set_authorized(&a, &false);
        c.bid(&b, 12_000_000);
        c.sac.set_authorized(&a, &true);
        c.bid(&a, 20_000_000);
        c.bid(&a, 30_000_000); // A outbids A; push of 20M to A succeeds
        assert_eq!(c.auction.pending_refund(&a), 10_000_000);
        assert_eq!(c.token.balance(&c.addr), 40_000_000);
        c.assert_invariant();
        c.auction.withdraw_refund(&a);
        c.assert_invariant();
    }

    #[test]
    fn pending_survives_rollover_to_next_auction() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let b = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.sac.set_authorized(&a, &false);
        c.bid(&b, 12_000_000);
        let first = c.auction.get_auction().token_id;
        c.e.ledger().with_mut(|l| l.timestamp = T0 + 10_000);
        c.auction.settle_and_create_new();
        assert_eq!(c.auction.get_auction().token_id, first + 1);
        c.assert_invariant();

        let d = c.funded(100_000_000);
        c.bid(&d, 10_000_000);
        c.assert_invariant();
        c.sac.set_authorized(&a, &true);
        c.auction.withdraw_refund(&a);
        assert_eq!(c.token.balance(&a), 100_000_000);
        c.assert_invariant();
    }

    #[test]
    fn cancel_after_multiple_deferrals() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let b = c.funded(100_000_000);
        let d = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.sac.set_authorized(&a, &false);
        c.bid(&b, 12_000_000);
        c.sac.set_authorized(&b, &false);
        c.bid(&d, 15_000_000);
        c.assert_invariant();
        c.sac.set_authorized(&d, &false);
        c.pause();
        c.auction.cancel_auction();
        assert_eq!(c.auction.pending_refund(&a), 10_000_000);
        assert_eq!(c.auction.pending_refund(&b), 12_000_000);
        assert_eq!(c.auction.pending_refund(&d), 15_000_000);
        assert_eq!(c.token.balance(&c.addr), 37_000_000);
        c.assert_invariant();
        for x in [&a, &b, &d] {
            c.sac.set_authorized(x, &true);
            c.auction.withdraw_refund(x);
            c.assert_invariant();
        }
        assert_eq!(c.token.balance(&c.addr), 0);
    }

    /// A pause (required for every config change) must not let the current
    /// leader settle a running auction early (M1).
    #[test]
    fn paused_settle_before_end_time_is_rejected() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.pause();
        assert_eq!(
            c.auction.try_settle_auction().err().unwrap().unwrap(),
            AuctionError::AuctionActive.into()
        );
        let end = c.auction.get_auction().end_time;
        c.e.ledger().with_mut(|l| l.timestamp = end - 1);
        assert_eq!(
            c.auction.try_settle_auction().err().unwrap().unwrap(),
            AuctionError::AuctionActive.into()
        );
        assert!(!c.auction.get_auction().settled);
    }

    #[test]
    fn paused_settle_after_end_time_settles_to_the_winner() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.pause();
        let end = c.auction.get_auction().end_time;
        c.e.ledger().with_mut(|l| l.timestamp = end);
        c.auction.settle_auction();
        let state = c.auction.get_auction();
        assert!(state.settled);
        assert_eq!(c.token.balance(&c.treasury), 10_000_000);
        c.assert_invariant();
    }

    #[test]
    fn admin_cancel_remains_the_exit_for_a_running_auction() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.pause();
        c.auction.cancel_auction();
        assert!(c.auction.get_auction().settled);
        assert_eq!(c.token.balance(&a), 100_000_000);
        c.assert_invariant();
    }

    #[test]
    fn settle_and_create_new_still_rejects_a_running_auction() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        assert_eq!(
            c.auction
                .try_settle_and_create_new()
                .err()
                .unwrap()
                .unwrap(),
            AuctionError::AuctionActive.into()
        );
    }

    /// A proposal cut the Auction's allowance while an auction ran: the
    /// settlement still completes, and the Auction pauses instead of minting
    /// the next token. Restoring an allowance and unpausing resumes it.
    #[test]
    fn settle_completes_and_pauses_when_the_mint_allowance_is_cut_mid_auction() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        let first = c.auction.get_auction().token_id;
        c.nft.set_allowance(&0);
        let end = c.auction.get_auction().end_time;
        c.e.ledger().with_mut(|l| l.timestamp = end);

        c.auction.settle_and_create_new();
        let state = c.auction.get_auction();
        assert!(state.settled);
        assert_eq!(state.token_id, first);
        assert_eq!(nft_holder(&c, first as u32), Some(a.clone()));
        assert_eq!(c.token.balance(&c.treasury), 10_000_000);
        assert!(c.auction.paused());
        c.assert_invariant();
        // No allowance, no next auction: unpausing fails at the mint.
        let admin = c.auction.admin();
        assert!(c.auction.try_unpause(&admin).is_err());
        assert!(c.auction.paused());

        c.nft.set_allowance(&5);
        c.auction.unpause(&admin);
        assert_eq!(c.auction.get_auction().token_id, first + 1);
        assert!(!c.auction.get_auction().settled);
    }

    /// A token no auction records (sent before the Token refused direct
    /// sends) can go to the Treasury, so it cannot keep the Auction
    /// registered; the running auction's token cannot.
    #[test]
    fn recover_token_sends_a_stray_token_to_the_treasury_but_never_the_lot() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        let lot = c.auction.get_auction().token_id as u32;
        let stray = 99u32;
        c.nft.transfer(&a, &c.addr, &stray);
        // Only while paused.
        assert!(c.auction.try_recover_token(&stray).is_err());
        c.pause();
        assert_eq!(
            c.auction.try_recover_token(&lot).err().unwrap().unwrap(),
            AuctionError::TokenInAuction.into()
        );
        c.auction.recover_token(&stray);
        assert_eq!(nft_holder(&c, stray), Some(c.treasury.clone()));
        // The lot is unaffected and the bid still held.
        assert!(!c.auction.get_auction().settled);
        c.assert_invariant();
        // Only the admin.
        c.e.set_auths(&[]);
        assert!(c.auction.try_recover_token(&stray).is_err());
    }

    /// With an allowance left, settling starts the next auction as before.
    #[test]
    fn settle_with_an_allowance_left_starts_the_next_auction() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        c.nft.set_allowance(&1);
        let end = c.auction.get_auction().end_time;
        c.e.ledger().with_mut(|l| l.timestamp = end);
        c.auction.settle_and_create_new();
        assert!(!c.auction.paused());
        assert_eq!(c.auction.get_auction().token_id, 2);
    }

    /// The smallest bid `bid` accepts after `last` (10% increment).
    fn next_min(last: i128) -> i128 {
        last + last * 10 / 100
    }

    /// MED-5: there is no extension cap. Every bid with less than the time
    /// buffer left moves the end to `now + time_buffer`, well past ten, and
    /// `extension_count` keeps counting.
    #[test]
    fn late_bids_keep_extending_past_ten() {
        let mut c = setup();
        let a = c.funded(1_000_000_000_000);
        let b = c.funded(1_000_000_000_000);
        let buffer = c.auction.get_config().time_buffer;
        let original_end = c.auction.get_auction().end_time;
        let mut amount = 10_000_000;
        for i in 0..15u32 {
            let end = c.auction.get_auction().end_time;
            let now = end - buffer / 2;
            c.e.ledger().with_mut(|l| l.timestamp = now);
            c.bid(if i % 2 == 0 { &a } else { &b }, amount);
            let state = c.auction.get_auction();
            assert_eq!(state.end_time, now + buffer, "bid {i} extends the end");
            assert_eq!(state.extension_count, i + 1);
            amount = next_min(amount);
        }
        // Each late bid, half a buffer before the end, pushed it half a
        // buffer further: fifteen times, well past the old cap of ten.
        assert_eq!(
            c.auction.get_auction().end_time,
            original_end + 15 * (buffer - buffer / 2)
        );
        // The leader cannot settle while the last bid can still be answered.
        assert_eq!(
            c.auction
                .try_settle_and_create_new()
                .err()
                .unwrap()
                .unwrap(),
            AuctionError::AuctionActive.into()
        );
        c.assert_invariant();
    }

    /// A bid with at least the buffer left leaves the end alone.
    #[test]
    fn an_early_bid_does_not_extend() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let state = c.auction.get_auction();
        let buffer = c.auction.get_config().time_buffer;
        c.e.ledger()
            .with_mut(|l| l.timestamp = state.end_time - buffer);
        c.bid(&a, 10_000_000);
        let after = c.auction.get_auction();
        assert_eq!(after.end_time, state.end_time);
        assert_eq!(after.extension_count, 0);
    }

    /// A pause closes bidding but not the clock: `unpause` keeps the end, so
    /// an auction whose end passed during the pause settles to its leader.
    #[test]
    fn unpause_keeps_the_end_so_a_pause_spanning_it_hands_the_lot_to_the_leader() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        let before = c.auction.get_auction();
        c.pause();
        c.e.ledger()
            .with_mut(|l| l.timestamp = before.end_time + 1_000);
        let admin = c.auction.admin();
        c.auction.unpause(&admin);
        assert_eq!(c.auction.get_auction().end_time, before.end_time);
        c.auction.settle_and_create_new();
        assert_eq!(nft_holder(&c, before.token_id as u32), Some(a.clone()));
    }

    /// AUC-05: after the end and before anyone settles, the admin (by
    /// proposal, while paused) can still cancel and refund the winner. It is
    /// the exit when settlement can never succeed. Settling first closes it.
    #[test]
    fn cancel_after_the_end_refunds_the_winner_until_someone_settles() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        let state = c.auction.get_auction();
        c.e.ledger().with_mut(|l| l.timestamp = state.end_time + 1);
        c.pause();
        c.auction.cancel_auction();
        assert!(c.auction.get_auction().settled);
        assert_eq!(c.token.balance(&a), 100_000_000);
        assert_eq!(
            nft_holder(&c, state.token_id as u32),
            Some(c.treasury.clone())
        );
        c.assert_invariant();

        // Once settled, the winner keeps the token: cancel is refused.
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 10_000_000);
        let state = c.auction.get_auction();
        c.e.ledger().with_mut(|l| l.timestamp = state.end_time + 1);
        c.pause();
        c.auction.settle_auction();
        assert_eq!(
            c.auction.try_cancel_auction().err().unwrap().unwrap(),
            AuctionError::AuctionSettled.into()
        );
        assert_eq!(nft_holder(&c, state.token_id as u32), Some(a.clone()));
    }

    #[test]
    fn migrate_needs_admin_and_a_newer_layout() {
        let c = setup();
        assert_eq!(c.auction.storage_version(), crate::storage::STORAGE_VERSION);
        assert_eq!(
            c.auction.try_migrate().err().unwrap().unwrap(),
            common::CommonError::NothingToMigrate.into()
        );
        c.e.set_auths(&[]);
        assert!(c.auction.try_migrate().is_err());
    }

    #[test]
    fn bid_comment_is_emitted_in_bid_placed() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let auction = c.auction.get_auction();
        let (id, end) = (auction.token_id, auction.end_time);
        let comment = String::from_str(&c.e, &"a".repeat(common::MAX_COMMENT_LENGTH as usize));
        c.auction
            .create_bid(&a, &id, &20_000_000, &comment, &soroban_sdk::vec![&c.e]);
        assert!(c.emitted(&crate::events::BidPlaced {
            token_id: id,
            bidder: a,
            amount: 20_000_000,
            extended: false,
            new_end_time: end,
            comment,
        }));
    }

    #[test]
    fn bid_comment_over_cap_is_rejected_before_payment() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let id = c.auction.get_auction().token_id;
        let comment = String::from_str(&c.e, &"a".repeat(common::MAX_COMMENT_LENGTH as usize + 1));
        assert_eq!(
            c.auction
                .try_create_bid(&a, &id, &20_000_000, &comment, &soroban_sdk::vec![&c.e])
                .err()
                .unwrap()
                .unwrap(),
            AuctionError::CommentTooLong.into()
        );
        assert_eq!(c.token.balance(&a), 100_000_000);
    }

    // ---- Sale gates (docs/designs/private-sales.md) ----

    use common::gate::{AllowlistGate, SaleGate};

    /// A two-leaf allowlist of `a` and `b` (leaves `(address, 1)`); returns
    /// the gate and each member's proof.
    fn allowlist(
        c: &Ctx,
        a: &Address,
        b: &Address,
    ) -> (
        SaleGate,
        soroban_sdk::Vec<BytesN<32>>,
        soroban_sdk::Vec<BytesN<32>>,
    ) {
        let la = common::merkle::leaf_hash(&c.e, a, 1);
        let lb = common::merkle::leaf_hash(&c.e, b, 1);
        let root = common::merkle::node_hash(&c.e, &la, &lb);
        let gate = SaleGate::Allowlist(AllowlistGate {
            root,
            tree_uri: String::from_str(&c.e, "ipfs://bafyallowlist"),
        });
        (
            gate,
            soroban_sdk::vec![&c.e, lb],
            soroban_sdk::vec![&c.e, la],
        )
    }

    fn gate(c: &Ctx, gate: &SaleGate) {
        c.pause();
        c.auction.set_gate(gate);
        let admin = c.auction.admin();
        c.auction.unpause(&admin);
    }

    fn try_bid(
        c: &Ctx,
        who: &Address,
        amount: i128,
        proof: &soroban_sdk::Vec<BytesN<32>>,
    ) -> Option<soroban_sdk::Error> {
        let id = c.auction.get_auction().token_id;
        c.auction
            .try_create_bid(who, &id, &amount, &String::from_str(&c.e, ""), proof)
            .err()
            .map(|e| e.unwrap())
    }

    #[test]
    fn the_gate_is_open_until_set() {
        let mut c = setup();
        assert_eq!(c.auction.gate(), SaleGate::Open);
        let a = c.funded(100_000_000);
        c.bid(&a, 20_000_000);
        assert_eq!(c.auction.get_auction().highest_bidder, Some(a));
    }

    #[test]
    fn members_only_refuses_a_wallet_without_a_token_before_payment() {
        let mut c = setup();
        gate(&c, &SaleGate::Holders);
        let outsider = c.funded(100_000_000);
        let member = c.funded(100_000_000);
        c.nft.set_balance(&member, &1);
        let none = soroban_sdk::vec![&c.e];
        assert_eq!(
            try_bid(&c, &outsider, 20_000_000, &none),
            Some(AuctionError::NotAHolder.into())
        );
        assert_eq!(c.token.balance(&outsider), 100_000_000);
        assert_eq!(try_bid(&c, &member, 20_000_000, &none), None);
        assert_eq!(c.auction.get_auction().highest_bidder, Some(member));
        c.assert_invariant();
    }

    #[test]
    fn an_allowlist_admits_only_wallets_with_a_proof() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let b = c.funded(100_000_000);
        let outsider = c.funded(100_000_000);
        let (g, proof_a, proof_b) = allowlist(&c, &a, &b);
        gate(&c, &g);
        assert_eq!(c.auction.gate(), g);

        let none = soroban_sdk::vec![&c.e];
        // Off the list, with no proof or with someone else's.
        assert_eq!(
            try_bid(&c, &outsider, 20_000_000, &none),
            Some(AuctionError::NotOnAllowlist.into())
        );
        assert_eq!(
            try_bid(&c, &outsider, 20_000_000, &proof_a),
            Some(AuctionError::NotOnAllowlist.into())
        );
        // On the list but with the wrong proof.
        assert_eq!(
            try_bid(&c, &a, 20_000_000, &proof_b),
            Some(AuctionError::NotOnAllowlist.into())
        );
        // A proof longer than 32 siblings never verifies.
        let mut long = proof_a.clone();
        for _ in 0..common::merkle::MAX_PROOF_LEN {
            long.push_back(BytesN::from_array(&c.e, &[7u8; 32]));
        }
        assert_eq!(
            try_bid(&c, &a, 20_000_000, &long),
            Some(AuctionError::NotOnAllowlist.into())
        );
        assert_eq!(c.token.balance(&outsider), 100_000_000);

        assert_eq!(try_bid(&c, &a, 20_000_000, &proof_a), None);
        assert_eq!(try_bid(&c, &b, 30_000_000, &proof_b), None);
        assert_eq!(c.auction.get_auction().highest_bidder, Some(b));
        c.assert_invariant();
    }

    #[test]
    fn set_gate_needs_the_pause_the_admin_and_a_valid_allowlist() {
        let c = setup();
        // Running: setters need the pause.
        assert!(c.auction.try_set_gate(&SaleGate::Holders).is_err());
        c.pause();
        let bad = |root: [u8; 32], uri: &str| {
            SaleGate::Allowlist(AllowlistGate {
                root: BytesN::from_array(&c.e, &root),
                tree_uri: String::from_str(&c.e, uri),
            })
        };
        for g in [
            bad([0u8; 32], "ipfs://bafy"),
            bad([1u8; 32], "https://example.org/tree.json"),
            bad([1u8; 32], "ipfs://"),
            bad([1u8; 32], ""),
        ] {
            assert_eq!(
                c.auction.try_set_gate(&g).err().unwrap().unwrap(),
                AuctionError::InvalidGate.into()
            );
        }
        let admin = c.auction.admin();
        c.auction.set_gate(&SaleGate::Holders);
        assert!(c.emitted(&crate::events::BidGateChanged {
            kind: soroban_sdk::Symbol::new(&c.e, "holders"),
            root: BytesN::from_array(&c.e, &[0u8; 32]),
            tree_uri: String::from_str(&c.e, ""),
            changed_by: admin.clone(),
        }));
        // Back to Open removes the key.
        c.auction.set_gate(&SaleGate::Open);
        assert!(c.emitted(&crate::events::BidGateChanged {
            kind: soroban_sdk::Symbol::new(&c.e, "open"),
            root: BytesN::from_array(&c.e, &[0u8; 32]),
            tree_uri: String::from_str(&c.e, ""),
            changed_by: admin,
        }));
        assert_eq!(c.auction.gate(), SaleGate::Open);
        // Only the admin.
        c.e.set_auths(&[]);
        assert!(c.auction.try_set_gate(&SaleGate::Holders).is_err());
    }

    #[test]
    fn a_gate_change_keeps_the_leader_and_never_blocks_refunds_or_settlement() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        let b = c.funded(100_000_000);
        c.bid(&a, 20_000_000);
        // The tribe goes members-only while `a` leads; `a` holds no token.
        gate(&c, &SaleGate::Holders);
        assert_eq!(c.auction.get_auction().highest_bidder, Some(a.clone()));
        // `b`, a member, outbids: `a` is refunded although the gate refuses `a`.
        c.nft.set_balance(&b, &1);
        c.bid(&b, 30_000_000);
        assert_eq!(c.token.balance(&a), 100_000_000);
        // The gate changes again; the leader `b` still wins at settlement
        // though the new gate would refuse them.
        let outsider = Address::generate(&c.e);
        let (g, _, _) = allowlist(&c, &a, &outsider);
        gate(&c, &g);
        let id = c.auction.get_auction().token_id;
        let end = c.auction.get_auction().end_time;
        c.e.ledger().with_mut(|l| l.timestamp = end);
        c.auction.settle_and_create_new();
        assert_eq!(c.nft.holder(&(id as u32)), Some(b));
        assert_eq!(c.token.balance(&c.treasury), 30_000_000);
        c.assert_invariant();
    }

    #[test]
    fn cancelling_refunds_a_leader_the_new_gate_refuses() {
        let mut c = setup();
        let a = c.funded(100_000_000);
        c.bid(&a, 20_000_000);
        c.pause();
        c.auction.set_gate(&SaleGate::Holders);
        c.auction.cancel_auction();
        assert_eq!(c.token.balance(&a), 100_000_000);
        c.assert_invariant();
    }
}

/// docs/STORAGE_DIET.md D26: no auction key may encode like a
/// `common` or OpenZeppelin key the contract links.
#[test]
fn storage_keys_do_not_collide() {
    use common::testutils::{
        assert_keys_disjoint, common_key_shapes, key_shape, shapes, OZ_PAUSABLE_SHAPES,
    };
    #[allow(unused_imports)]
    use soroban_sdk::{testutils::Address as _, Address, Env, IntoVal, Val};
    let e = Env::default();
    let _a = Address::generate(&e);
    let all = |keys: std::vec::Vec<Val>| -> std::vec::Vec<(std::string::String, u32)> {
        keys.into_iter().map(|k| key_shape(&e, k)).collect()
    };
    // Every variant, checked exhaustively next to the enum.
    let module = all(crate::storage::key_samples::all(&e));
    assert_keys_disjoint(&[
        ("DataKey", module),
        ("common", common_key_shapes(&e)),
        ("PausableStorageKey", shapes(OZ_PAUSABLE_SHAPES)),
    ]);
}

/// A Wasm token contract posing as a payment asset: it reports balances and
/// accepts transfers, but its code is its author's to change (here it
/// refuses every transfer to one chosen address).
#[contract]
struct HostileAsset;

#[contractimpl]
impl HostileAsset {
    pub fn balance(_e: Env, _id: Address) -> i128 {
        i128::MAX
    }
    pub fn transfer(e: Env, _from: Address, to: Address, _amount: i128) {
        let blocked: Option<Address> = e.storage().instance().get(&0u32);
        assert!(blocked != Some(to), "refused");
    }
}

fn register_with_payment_token(e: &Env, payment_token: Address) {
    e.register(
        DaoAuctionContract,
        (
            Address::generate(e),
            Address::generate(e),
            Address::generate(e),
            300_u64,
            10_000_000_i128,
            10_u32,
            60_u64,
            payment_token,
            Address::generate(e),
            BytesN::from_array(e, &[0u8; 32]),
        ),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #7419)")] // NotStellarAsset
fn constructor_refuses_a_payment_token_that_is_not_a_stellar_asset() {
    let e = Env::default();
    let hostile = e.register(HostileAsset, ());
    register_with_payment_token(&e, hostile);
}

/// A Stellar account (`G...`): it has no contract code at all.
fn account(e: &Env) -> Address {
    Address::from_string(&String::from_str(
        e,
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    ))
}

#[test]
#[should_panic(expected = "Error(Contract, #7419)")] // NotStellarAsset
fn constructor_refuses_an_account_as_payment_token() {
    let e = Env::default();
    register_with_payment_token(&e, account(&e));
}

#[test]
#[should_panic(expected = "Error(Contract, #7419)")] // NotStellarAsset
fn constructor_refuses_an_undeployed_contract_address_as_payment_token() {
    let e = Env::default();
    register_with_payment_token(&e, Address::generate(&e));
}

#[test]
fn set_payment_token_refuses_anything_but_a_stellar_asset() {
    let e = Env::default();
    e.mock_all_auths();
    let (auction, _, _, _, _, original) = setup_with_payment_token(&e);
    let hostile = e.register(HostileAsset, ());
    for candidate in [hostile, account(&e), Address::generate(&e)] {
        assert_eq!(
            auction
                .try_set_payment_token(&candidate)
                .err()
                .unwrap()
                .unwrap(),
            AuctionError::NotStellarAsset.into()
        );
    }
    assert_eq!(auction.payment_asset(), original);
    // Another Stellar Asset Contract is accepted.
    let other = sac(&e);
    auction.set_payment_token(&other);
    assert_eq!(auction.payment_asset(), other);
}

/// After an upgrade whose `migrate` has not run, every entry point that
/// changes state refuses with the Auction's own error, paused or not; the
/// views keep answering, and `migrate` brings everything back.
#[test]
fn a_skipped_migration_halts_every_state_change_until_migrate() {
    use common::assert_fails_with;
    use stellar_contract_utils::pausable;

    let e = Env::default();
    e.mock_all_auths();
    let (auction, owner, treasury, _token, address, _payment) = setup_auction_contract(&e);
    let stored = crate::storage::STORAGE_VERSION - 1;
    common::testutils::set_stored_layout(&e, &address, stored);
    let mismatch: soroban_sdk::Error = AuctionError::StorageVersionMismatch.into();
    let bidder = Address::generate(&e);

    // Paused, as in Setup: the entry points that need the pause reach the gate.
    assert_fails_with!(mismatch, auction.try_pause(&owner));
    assert_fails_with!(mismatch, auction.try_unpause(&owner));
    assert_fails_with!(mismatch, auction.try_launch(&treasury, &false));
    assert_fails_with!(mismatch, auction.try_handoff(&treasury));
    assert_fails_with!(mismatch, auction.try_settle_auction());
    assert_fails_with!(mismatch, auction.try_cancel_auction());
    assert_fails_with!(mismatch, auction.try_recover_token(&1));
    assert_fails_with!(mismatch, auction.try_withdraw_refund(&bidder));
    assert_fails_with!(mismatch, auction.try_set_duration(&1000));
    assert_fails_with!(mismatch, auction.try_set_reserve_price(&20_000_000));
    assert_fails_with!(mismatch, auction.try_set_min_bid_increment(&5));
    assert_fails_with!(mismatch, auction.try_set_time_buffer(&60));
    assert_fails_with!(mismatch, auction.try_set_payment_token(&sac(&e)));
    assert_fails_with!(
        mismatch,
        auction.try_set_gate(&common::gate::SaleGate::Holders)
    );

    // Unpaused: bids and settlement reach it too.
    e.as_contract(&address, || pausable::unpause(&e));
    assert_fails_with!(
        mismatch,
        auction.try_create_bid(
            &bidder,
            &0,
            &20_000_000,
            &String::from_str(&e, ""),
            &soroban_sdk::vec![&e]
        )
    );
    assert_fails_with!(mismatch, auction.try_settle_and_create_new());

    // The views stay open.
    assert_eq!(auction.storage_version(), stored);
    assert_eq!(auction.get_config().duration, 300);
    assert_eq!(auction.admin(), owner);
    assert!(!auction.paused());

    // `migrate` is the way back.
    auction.migrate();
    assert_eq!(auction.storage_version(), crate::storage::STORAGE_VERSION);
    auction.pause(&owner);
    auction.set_duration(&1000);
    assert_eq!(auction.get_config().duration, 1000);
}

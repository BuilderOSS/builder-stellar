extern crate std;

use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Events as _},
    Address, BytesN, Env, Event as _, String,
};

use crate::{
    admin::{self, AdminChanged},
    lifecycle,
    testutils::{empty_wasm, MockManager, MockManagerClient},
    upgrade::{self, Migrated, Upgraded},
    CommonError,
};

#[contract]
struct Harness;

#[contractimpl]
impl Harness {
    pub fn __constructor(e: Env, hash: BytesN<32>, admin: Address) {
        upgrade::init(&e, &hash, 1);
        admin::init(&e, &admin);
    }
    pub fn migrate(e: Env, code_storage_version: u32) -> u32 {
        upgrade::migrate(&e, code_storage_version)
    }
    pub fn storage_version(e: Env) -> u32 {
        upgrade::storage_version(&e)
    }
    pub fn admin(e: Env) -> Address {
        admin::admin(&e)
    }
    pub fn admin_only(e: Env) {
        admin::require_admin(&e);
    }
    pub fn handoff(e: Env, new_admin: Address) {
        admin::handoff(&e, &new_admin);
    }
    pub fn upgrade(e: Env, manager: Address, from: BytesN<32>, to: BytesN<32>) {
        upgrade::apply(&e, &manager, &from, &to);
    }
    pub fn state(e: Env, manager: Address) -> (BytesN<32>, String) {
        (upgrade::current_hash(&e), upgrade::version(&e, &manager))
    }
    pub fn version(e: Env, manager: Address) -> String {
        upgrade::version(&e, &manager)
    }
    pub fn need_live(e: Env) {
        lifecycle::require_live(&e);
    }
    pub fn go_live(e: Env) {
        lifecycle::mark_live(&e);
    }
    pub fn need_setup(e: Env) {
        lifecycle::require_setup(&e);
    }
    pub fn layout_is_current(e: Env, code_storage_version: u32) -> bool {
        upgrade::is_current_layout(&e, code_storage_version)
    }
    pub fn migrate_from(e: Env, code_storage_version: u32, oldest: u32) -> u32 {
        let mut steps = soroban_sdk::Vec::<u32>::new(&e);
        let from =
            upgrade::migrate_steps(&e, code_storage_version, oldest, |_, v| steps.push_back(v));
        e.storage()
            .instance()
            .set(&soroban_sdk::Symbol::new(&e, "steps"), &steps);
        from
    }
    pub fn steps(e: Env) -> soroban_sdk::Vec<u32> {
        e.storage()
            .instance()
            .get(&soroban_sdk::Symbol::new(&e, "steps"))
            .unwrap()
    }
    pub fn set_delay(e: Env, ledgers: u32) {
        upgrade::set_delay(&e, ledgers);
    }
    pub fn delay(e: Env) -> u32 {
        upgrade::delay(&e)
    }
    pub fn valid_delay(e: Env, ledgers: u32) -> bool {
        upgrade::is_valid_delay(&e, ledgers)
    }
}

fn h(e: &Env, b: u8) -> BytesN<32> {
    BytesN::from_array(e, &[b; 32])
}

fn setup() -> (Env, HarnessClient<'static>, MockManagerClient<'static>) {
    let e = Env::default();
    e.mock_all_auths();
    let mgr = MockManagerClient::new(&e, &e.register(MockManager, ()));
    let admin = Address::generate(&e);
    let c = HarnessClient::new(&e, &e.register(Harness, (h(&e, 1), admin)));
    mgr.register(&h(&e, 1), &String::from_str(&e, "0.1.0"));
    (e, c, mgr)
}

fn assert_unchanged(e: &Env, c: &HarnessClient, mgr: &MockManagerClient) {
    assert_eq!(
        c.state(&mgr.address),
        (h(e, 1), String::from_str(e, "0.1.0"))
    );
}

#[test]
fn upgrade_hash_mismatch() {
    let (e, c, mgr) = setup();
    mgr.approve(&h(&e, 9), &h(&e, 2));
    mgr.register(&h(&e, 2), &String::from_str(&e, "0.2.0"));
    let r = c.try_upgrade(&mgr.address, &h(&e, 9), &h(&e, 2));
    assert_eq!(r.err().unwrap().unwrap(), CommonError::HashMismatch.into());
    assert_unchanged(&e, &c, &mgr);
}

#[test]
fn upgrade_not_approved() {
    let (e, c, mgr) = setup();
    mgr.register(&h(&e, 2), &String::from_str(&e, "0.2.0"));
    let r = c.try_upgrade(&mgr.address, &h(&e, 1), &h(&e, 2));
    assert_eq!(
        r.err().unwrap().unwrap(),
        CommonError::UpgradeNotApproved.into()
    );
    assert_unchanged(&e, &c, &mgr);
}

#[test]
fn upgrade_missing_registry_entry() {
    let (e, c, mgr) = setup();
    mgr.approve(&h(&e, 1), &h(&e, 2));
    let r = c.try_upgrade(&mgr.address, &h(&e, 1), &h(&e, 2));
    assert_eq!(
        r.err().unwrap().unwrap(),
        CommonError::ImplementationNotFound.into()
    );
    assert_unchanged(&e, &c, &mgr);
}

#[test]
fn upgrade_ok_updates_hash_and_version() {
    let (e, c, mgr) = setup();
    // Minimal valid wasm module; `apply` swaps the contract code to it.
    let to = empty_wasm(&e);
    mgr.approve(&h(&e, 1), &to);
    mgr.register(&to, &String::from_str(&e, "0.2.0"));
    c.upgrade(&mgr.address, &h(&e, 1), &to);
    assert_eq!(
        e.events().all().events().last().unwrap(),
        &Upgraded {
            from_hash: h(&e, 1),
            to_hash: to.clone(),
            version: String::from_str(&e, "0.2.0"),
        }
        .to_xdr(&e, &c.address)
    );
    // Contract code is replaced; verify the stored keys directly.
    e.as_contract(&c.address, || {
        assert_eq!(upgrade::current_hash(&e), to);
        assert_eq!(
            upgrade::version(&e, &mgr.address),
            String::from_str(&e, "0.2.0")
        );
    });
}

/// D6: nothing to sync. `version()` follows the registry record of the
/// running hash on every read, and fails loudly for an unknown hash.
#[test]
fn version_is_read_from_the_registry() {
    let (e, c, mgr) = setup();
    assert_eq!(c.version(&mgr.address), String::from_str(&e, "0.1.0"));
    mgr.register(&h(&e, 1), &String::from_str(&e, "0.1.1"));
    assert_eq!(c.version(&mgr.address), String::from_str(&e, "0.1.1"));
    let empty = MockManagerClient::new(&e, &e.register(MockManager, ()));
    assert_eq!(
        c.try_version(&empty.address).err().unwrap().unwrap(),
        CommonError::ImplementationNotFound.into()
    );
}

#[test]
fn lifecycle_flow() {
    let (_e, c, _) = setup();
    c.need_setup();
    assert_eq!(
        c.try_need_live().err().unwrap().unwrap(),
        CommonError::NotLive.into()
    );
    c.go_live();
    c.need_live();
    assert_eq!(
        c.try_go_live().err().unwrap().unwrap(),
        CommonError::AlreadyLive.into()
    );
    assert_eq!(
        c.try_need_setup().err().unwrap().unwrap(),
        CommonError::AlreadyLive.into()
    );
}

#[test]
fn migrate_advances_storage_version_once() {
    let (e, c, _) = setup();
    assert_eq!(c.storage_version(), 1);
    assert_eq!(
        c.try_migrate(&1).err().unwrap().unwrap(),
        CommonError::NothingToMigrate.into()
    );
    assert_eq!(c.migrate(&2), 1);
    assert_eq!(
        e.events().all().events().last().unwrap(),
        &Migrated {
            from_storage_version: 1,
            to_storage_version: 2,
        }
        .to_xdr(&e, &c.address)
    );
    assert_eq!(c.storage_version(), 2);
    assert_eq!(
        c.try_migrate(&2).err().unwrap().unwrap(),
        CommonError::NothingToMigrate.into()
    );
}

/// UPG-03: `migrate` moves one layout step only, so code written to migrate
/// from the previous layout never runs on data two layouts back.
#[test]
fn migrate_refuses_a_layout_more_than_one_step_back() {
    let (_e, c, _) = setup();
    assert_eq!(
        c.try_migrate(&3).err().unwrap().unwrap(),
        CommonError::MigrationUnsupported.into()
    );
    assert_eq!(c.storage_version(), 1);
    assert_eq!(c.migrate(&2), 1);
    assert_eq!(c.migrate(&3), 2);
}

/// `migrate_steps` runs one rewrite per step, from the stored layout up to the
/// code's, and refuses a layout older than the code supports.
#[test]
fn migrate_steps_runs_each_step_in_order() {
    let (e, c, _) = setup();
    assert_eq!(
        c.try_migrate_from(&4, &2).err().unwrap().unwrap(),
        CommonError::MigrationUnsupported.into()
    );
    assert_eq!(c.migrate_from(&4, &1), 1);
    assert_eq!(
        e.events().all().events().last().unwrap(),
        &Migrated {
            from_storage_version: 1,
            to_storage_version: 4,
        }
        .to_xdr(&e, &c.address)
    );
    assert_eq!(c.steps(), soroban_sdk::vec![&e, 1u32, 2, 3]);
    assert_eq!(c.storage_version(), 4);
}

/// MGR-03: the notice is capped at 30 days, and a recorded value is clamped
/// to the cap, so no reduction can be stuck behind an endless notice.
#[test]
fn upgrade_notice_is_capped() {
    let (_e, c, _) = setup();
    assert!(c.valid_delay(&0));
    assert!(c.valid_delay(&upgrade::MAX_UPGRADE_DELAY));
    assert!(!c.valid_delay(&(upgrade::MAX_UPGRADE_DELAY + 1)));
    assert!(!c.valid_delay(&u32::MAX));
    // Even an unchecked caller cannot record a notice past the cap.
    c.set_delay(&u32::MAX);
    assert_eq!(c.delay(), upgrade::MAX_UPGRADE_DELAY);
}

/// MED-1: on the public network the notice is at least seven days; test
/// networks keep short notices for quick releases.
#[test]
fn public_network_notice_has_a_seven_day_floor() {
    use soroban_sdk::testutils::Ledger as _;
    let (e, c, _) = setup();
    // A reduction from the recommended notice applies once that has passed.
    c.set_delay(&720);
    e.ledger()
        .with_mut(|l| l.sequence_number += upgrade::RECOMMENDED_UPGRADE_DELAY);
    assert_eq!(c.delay(), 720);
    let pubnet = e
        .crypto()
        .sha256(&soroban_sdk::Bytes::from_slice(
            &e,
            b"Public Global Stellar Network ; September 2015",
        ))
        .to_array();
    e.ledger().set_network_id(pubnet);
    assert_eq!(c.delay(), upgrade::RECOMMENDED_UPGRADE_DELAY);
    assert!(!c.valid_delay(&720));
    assert!(c.valid_delay(&upgrade::RECOMMENDED_UPGRADE_DELAY));
}

/// META-2: text copied into token JSON must be valid UTF-8 without quotes,
/// backslashes, control characters or bidirectional controls.
#[test]
fn safe_text_refuses_what_would_break_or_spoof_token_json() {
    assert!(crate::is_safe_text(b"Gold hat"));
    assert!(crate::is_safe_text("Café 🎩".as_bytes()));
    assert!(crate::is_safe_text(b""));
    for bad in [
        &b"a\"b"[..],
        b"a\\b",
        b"a\nb",
        b"a\x7fb",
        b"A\xff",
        b"\xc0\xa2",
        "\u{202e}dloG".as_bytes(),
        "a\u{2066}b".as_bytes(),
        "a\u{85}b".as_bytes(),
    ] {
        assert!(!crate::is_safe_text(bad), "{bad:?}");
    }
}

/// The layout check is true only when the stored version equals the code's:
/// behind (a migration is due) and ahead (older code) are both false, and a
/// migration brings the two back in step.
#[test]
fn the_layout_is_current_only_when_the_stored_version_equals_the_code_version() {
    let (_e, c, _) = setup();
    assert!(c.layout_is_current(&1));
    for code in [0, 2, u32::MAX] {
        assert!(!c.layout_is_current(&code));
    }
    c.migrate(&2);
    assert!(c.layout_is_current(&2));
    assert!(!c.layout_is_current(&1));
}

/// The execution estimate: one mint call adds its per-call bytes to the
/// per-token and per-recipient bytes `batch_mint_fits` counts, every other
/// action gets the fixed allowance, and the budget accepts the shapes its
/// documentation names, and no more.
#[test]
fn execution_event_estimate_matches_its_documented_shapes() {
    use crate::{
        execution_event_bytes as total, mint_event_bytes as mint, EXECUTION_EVENT_BUDGET,
        MAX_BATCH_MINT, MAX_BATCH_RECIPIENTS,
    };
    let fits = |actions: u32, mint_actions: u32, mints: u64| {
        total(actions, mint_actions, mints) <= EXECUTION_EVENT_BUDGET as u64
    };
    assert_eq!(mint(1, 1), 400 + 300 + 450);
    assert_eq!(total(1, 0, 0), 150 + 300 + 200);
    assert_eq!(total(1, 1, mint(1, 1)), 150 + 300 + 1_150);
    // Twenty actions without mints always fit.
    assert!(fits(20, 0, 0));
    // One maximum batch with up to two other actions.
    assert!(fits(3, 1, mint(MAX_BATCH_MINT, 1)));
    assert!(!fits(4, 1, mint(MAX_BATCH_MINT, 1)));
    // Two batches of 21, not 22.
    assert!(fits(2, 2, 2 * mint(21, 1)));
    assert!(!fits(2, 2, 2 * mint(22, 1)));
    // Ten single mints, not eleven.
    assert!(fits(10, 10, 10 * mint(1, 1)));
    assert!(!fits(11, 11, 11 * mint(1, 1)));
    // Five mints among 20 actions, not six.
    assert!(fits(20, 5, 5 * mint(1, 1)));
    assert!(!fits(20, 6, 6 * mint(1, 1)));
    // One batch to the most recipients.
    assert!(fits(1, 1, mint(MAX_BATCH_RECIPIENTS, MAX_BATCH_RECIPIENTS)));
    // No overflow at the extremes.
    assert!(!fits(u32::MAX, 0, mint(u32::MAX, u32::MAX)));
    assert!(!fits(u32::MAX, u32::MAX, u64::MAX));
}

#[test]
fn admin_handoff_moves_authority_and_emits() {
    let (e, c, _) = setup();
    let first = c.admin();
    let treasury = Address::generate(&e);
    c.handoff(&treasury);
    assert_eq!(
        e.events().all().events().last().unwrap(),
        &AdminChanged {
            old_admin: first,
            new_admin: treasury.clone(),
        }
        .to_xdr(&e, &c.address)
    );
    assert_eq!(c.admin(), treasury);
    c.admin_only();
    assert_eq!(e.auths().last().unwrap().0, treasury);
}

#[test]
fn error_codes_sit_in_the_common_block() {
    use crate::error::codes;
    for code in [
        CommonError::NotLive,
        CommonError::AlreadyLive,
        CommonError::ManagerNotSet,
        CommonError::CurrentHashNotSet,
        CommonError::HashMismatch,
        CommonError::UpgradeNotApproved,
        CommonError::ImplementationNotFound,
        CommonError::AdminNotSet,
        CommonError::VersionNotSet,
        CommonError::TreasuryNotSet,
        CommonError::GovernorNotSet,
        CommonError::NothingToMigrate,
        CommonError::StorageVersionNotSet,
        CommonError::MigrationUnsupported,
    ] {
        let c = code as u32;
        assert!(c > codes::COMMON && c < codes::COMMON + codes::BLOCK_SIZE);
    }
}

/// D30: the exact XDR of a namespaced key. apps/web/src/lib/storage-key.test.ts
/// pins the same bytes, so the off-chain readers and the contracts agree.
#[test]
fn namespaced_key_xdr_is_pinned() {
    use soroban_sdk::xdr::{Limits, ScVal, WriteXdr};
    use soroban_sdk::{contracttype, Env, IntoVal, TryFromVal, Val};
    #[contracttype]
    enum Probe {
        Admin,
        Listing(u32),
    }
    let e = Env::default();
    let hex = |v: Val| {
        let sc = ScVal::try_from_val(&e, &v).unwrap();
        let bytes = sc.to_xdr(Limits::none()).unwrap();
        bytes
            .iter()
            .map(|b| std::format!("{b:02x}"))
            .collect::<std::string::String>()
    };
    assert_eq!(
        hex(crate::ns(&e, Probe::Admin).into_val(&e)),
        "0000001000000001000000020000000f000000076275696c646572000000001000000001000000010000000f0000000541646d696e000000"
    );
    assert_eq!(
        hex(crate::ns(&e, Probe::Listing(7)).into_val(&e)),
        "0000001000000001000000020000000f000000076275696c646572000000001000000001000000020000000f000000074c697374696e67000000000300000007"
    );
}

// ---------------------------------------------------------------------------
// TTL policy (`crate::ttl`), with every starting TTL set explicitly.
// ---------------------------------------------------------------------------

mod ttl_policy {
    extern crate std;
    use crate::ttl::*;
    use soroban_sdk::{
        contract, contractimpl,
        testutils::{storage::Persistent as _, Deployer as _, Ledger as _},
        Env,
    };

    #[contract]
    struct TtlProbe;

    #[contractimpl]
    impl TtlProbe {
        /// What every module's state-changing entry point does first.
        pub fn touch(e: Env) {
            extend_instance(&e);
        }
        /// Set the instance or the code TTL to exactly `to` (test setup).
        pub fn set_instance_ttl(e: Env, to: u32) {
            e.deployer()
                .extend_ttl_for_contract_instance(e.current_contract_address(), to, to);
        }
        pub fn set_code_ttl(e: Env, to: u32) {
            e.deployer()
                .extend_ttl_for_code(e.current_contract_address(), to, to);
        }
        pub fn put(e: Env, key: u32) {
            e.storage().persistent().set(&key, &key);
        }
        pub fn renew(e: Env, key: u32) {
            extend_persistent(&e, &key);
        }
        pub fn renew_for(e: Env, key: u32, threshold: u32, extend_to: u32) {
            extend_persistent_for(&e, &key, threshold, extend_to);
        }
    }

    const MAX_ENTRY_TTL: u32 = 3_110_400; // testnet, 2026-10-12

    /// A probe whose instance and code are born with one day of TTL, under
    /// testnet's maximum entry TTL.
    fn probe() -> (Env, TtlProbeClient<'static>) {
        let e = Env::default();
        e.ledger().with_mut(|l| {
            l.sequence_number = 1_000;
            l.min_persistent_entry_ttl = DAY_IN_LEDGERS;
            l.max_entry_ttl = MAX_ENTRY_TTL;
        });
        let id = e.register(TtlProbe, ());
        let client = TtlProbeClient::new(&e, &id);
        (e, client)
    }

    fn ttls(e: &Env, c: &TtlProbeClient) -> (u32, u32) {
        (
            e.deployer().get_contract_instance_ttl(&c.address),
            e.deployer().get_contract_code_ttl(&c.address),
        )
    }

    fn persistent_ttl(e: &Env, c: &TtlProbeClient, key: u32) -> u32 {
        e.as_contract(&c.address, || e.storage().persistent().get_ttl(&key))
    }

    #[test]
    fn code_below_its_threshold_gets_four_days_and_the_instance_is_untouched() {
        let (e, c) = probe();
        c.set_instance_ttl(&(100 * DAY_IN_LEDGERS));
        let (instance, code) = ttls(&e, &c);
        assert_eq!(instance, 100 * DAY_IN_LEDGERS);
        assert!(code < CODE_TTL_THRESHOLD, "{code}");
        c.touch();
        assert_eq!(ttls(&e, &c), (100 * DAY_IN_LEDGERS, CODE_TTL_EXTEND_TO));
    }

    #[test]
    fn instance_below_its_threshold_gets_170_days_and_the_code_is_untouched() {
        let (e, c) = probe();
        c.set_code_ttl(&(30 * DAY_IN_LEDGERS));
        let (instance, code) = ttls(&e, &c);
        assert!(instance < INSTANCE_TTL_THRESHOLD, "{instance}");
        assert_eq!(code, 30 * DAY_IN_LEDGERS);
        c.touch();
        assert_eq!(ttls(&e, &c), (INSTANCE_TTL_EXTEND_TO, 30 * DAY_IN_LEDGERS));
    }

    /// The original bug (docs/STORAGE_DIET.md D27): with both low, the
    /// old `instance().extend_ttl` pushed code to 170 days at the caller's cost.
    #[test]
    fn both_below_never_push_code_past_four_days() {
        let (e, c) = probe();
        c.touch();
        assert_eq!(ttls(&e, &c), (INSTANCE_TTL_EXTEND_TO, CODE_TTL_EXTEND_TO));
    }

    #[test]
    fn both_above_their_thresholds_change_nothing() {
        let (e, c) = probe();
        c.set_instance_ttl(&(61 * DAY_IN_LEDGERS));
        c.set_code_ttl(&(30 * DAY_IN_LEDGERS));
        c.touch();
        assert_eq!(ttls(&e, &c), (61 * DAY_IN_LEDGERS, 30 * DAY_IN_LEDGERS));
    }

    /// The host extends when the TTL is at or below the threshold.
    #[test]
    fn thresholds_include_their_bound() {
        // One ledger above each threshold: untouched.
        let (e, c) = probe();
        c.set_instance_ttl(&(INSTANCE_TTL_THRESHOLD + 1));
        c.set_code_ttl(&(CODE_TTL_THRESHOLD + 1));
        c.touch();
        assert_eq!(
            ttls(&e, &c),
            (INSTANCE_TTL_THRESHOLD + 1, CODE_TTL_THRESHOLD + 1)
        );
        // One ledger later both sit exactly at their thresholds: renewed.
        e.ledger().with_mut(|l| l.sequence_number += 1);
        assert_eq!(ttls(&e, &c), (INSTANCE_TTL_THRESHOLD, CODE_TTL_THRESHOLD));
        c.touch();
        assert_eq!(ttls(&e, &c), (INSTANCE_TTL_EXTEND_TO, CODE_TTL_EXTEND_TO));
    }

    #[test]
    fn code_ages_out_of_four_days_and_is_bumped_again_on_the_next_touch() {
        let (e, c) = probe();
        c.touch();
        assert_eq!(ttls(&e, &c).1, CODE_TTL_EXTEND_TO);
        // Two days later code is at its threshold; a bit later it is below.
        e.ledger()
            .with_mut(|l| l.sequence_number += CODE_TTL_EXTEND_TO - CODE_TTL_THRESHOLD + 10);
        assert!(ttls(&e, &c).1 < CODE_TTL_THRESHOLD);
        c.touch();
        assert_eq!(ttls(&e, &c).1, CODE_TTL_EXTEND_TO);
        // The instance (170 days, minus 2 days) was not renewed.
        assert_eq!(
            ttls(&e, &c).0,
            INSTANCE_TTL_EXTEND_TO - (CODE_TTL_EXTEND_TO - CODE_TTL_THRESHOLD + 10)
        );
    }

    #[test]
    fn long_lived_entries_renew_to_the_network_cap_only_under_30_days() {
        let (e, c) = probe();
        c.put(&7);
        assert!(persistent_ttl(&e, &c, 7) < PERSISTENT_TTL_THRESHOLD);
        c.renew(&7);
        // One year requested; the host clamps it to the network maximum.
        let renewed = persistent_ttl(&e, &c, 7);
        assert_eq!(renewed, MAX_ENTRY_TTL - 1);
        // 31 days left: a read does not renew (and pays no rent).
        e.ledger()
            .with_mut(|l| l.sequence_number += renewed - 31 * DAY_IN_LEDGERS);
        c.renew(&7);
        assert_eq!(persistent_ttl(&e, &c, 7), 31 * DAY_IN_LEDGERS);
        // 29 days left: it does.
        e.ledger()
            .with_mut(|l| l.sequence_number += 2 * DAY_IN_LEDGERS);
        c.renew(&7);
        assert_eq!(persistent_ttl(&e, &c, 7), renewed);
    }

    #[test]
    fn bounded_entries_use_their_own_values() {
        // The Governor's proposal policy: 30 -> 120 days.
        let (e, c) = probe();
        c.put(&1);
        c.renew_for(&1, &(30 * DAY_IN_LEDGERS), &(120 * DAY_IN_LEDGERS));
        assert_eq!(persistent_ttl(&e, &c, 1), 120 * DAY_IN_LEDGERS);
        e.ledger()
            .with_mut(|l| l.sequence_number += 80 * DAY_IN_LEDGERS);
        c.renew_for(&1, &(30 * DAY_IN_LEDGERS), &(120 * DAY_IN_LEDGERS));
        assert_eq!(persistent_ttl(&e, &c, 1), 40 * DAY_IN_LEDGERS);
        e.ledger()
            .with_mut(|l| l.sequence_number += 11 * DAY_IN_LEDGERS);
        c.renew_for(&1, &(30 * DAY_IN_LEDGERS), &(120 * DAY_IN_LEDGERS));
        assert_eq!(persistent_ttl(&e, &c, 1), 120 * DAY_IN_LEDGERS);
    }
}

#[test]
#[should_panic(expected = "sample every variant")]
fn a_storage_variant_missing_from_the_samples_fails_the_guard() {
    crate::testutils::assert_every_variant_sampled("Example", &[0, 2], 3);
}

// ---- set_delay state machine: a pending reduction meets a later change ----

/// Move the ledger sequence forward by `ledgers`.
fn advance(e: &Env, ledgers: u32) {
    use soroban_sdk::testutils::Ledger as _;
    e.ledger().with_mut(|l| l.sequence_number += ledgers);
}

/// The last event emitted (each test's last call is the `set_delay` under test).
fn last_delay_change(e: &Env) -> soroban_sdk::xdr::ContractEvent {
    e.events().all().events().last().unwrap().clone()
}

fn delay_change(
    e: &Env,
    c: &HarnessClient,
    from: u32,
    to: u32,
    at: u32,
) -> soroban_sdk::xdr::ContractEvent {
    upgrade::UpgradeDelayChanged {
        from_ledgers: from,
        to_ledgers: to,
        effective_ledger: at,
    }
    .to_xdr(e, &c.address)
}

/// Pending reduction × raise: the raise applies at once and drops the
/// pending reduction, which never takes effect.
#[test]
fn set_delay_raise_drops_a_pending_reduction() {
    let (e, c, _) = setup();
    let notice = upgrade::RECOMMENDED_UPGRADE_DELAY;
    let start = e.ledger().sequence();
    c.set_delay(&1_000);
    assert_eq!(c.delay(), notice);
    advance(&e, 10);
    c.set_delay(&(notice + 100));
    assert_eq!(
        last_delay_change(&e),
        delay_change(&e, &c, notice, notice + 100, start + 10)
    );
    assert_eq!(c.delay(), notice + 100);
    // Past the dropped reduction's ledger the raise still holds.
    advance(&e, notice);
    assert_eq!(c.delay(), notice + 100);
}

/// Pending reduction × reduction: the second replaces the first, and its wait
/// is measured from the notice in force (the first never took effect).
#[test]
fn set_delay_reduction_replaces_a_pending_reduction() {
    let (e, c, _) = setup();
    let notice = upgrade::RECOMMENDED_UPGRADE_DELAY;
    c.set_delay(&1_000);
    let first_effective = e.ledger().sequence() + notice;
    advance(&e, 10);
    let seq = e.ledger().sequence();
    c.set_delay(&500);
    assert_eq!(
        last_delay_change(&e),
        delay_change(&e, &c, notice, 500, seq + notice)
    );
    // The replaced reduction's ledger comes and goes: nothing changes.
    advance(&e, first_effective - seq);
    assert_eq!(c.delay(), notice);
    advance(&e, seq + notice - first_effective - 1);
    assert_eq!(c.delay(), notice);
    advance(&e, 1);
    assert_eq!(c.delay(), 500);
}

/// Reduction due × raise: the due reduction is committed, then the raise
/// (measured from it) applies at once.
#[test]
fn set_delay_raise_after_a_due_reduction_applies_at_once() {
    let (e, c, _) = setup();
    let notice = upgrade::RECOMMENDED_UPGRADE_DELAY;
    c.set_delay(&1_000);
    advance(&e, notice);
    assert_eq!(c.delay(), 1_000);
    let seq = e.ledger().sequence();
    c.set_delay(&2_000);
    assert_eq!(
        last_delay_change(&e),
        delay_change(&e, &c, 1_000, 2_000, seq)
    );
    assert_eq!(c.delay(), 2_000);
    advance(&e, notice * 2);
    assert_eq!(c.delay(), 2_000);
}

/// Reduction due × reduction: the due value is committed as the new base, so
/// the next reduction waits that notice, not the one before it.
#[test]
fn set_delay_reduction_after_a_due_reduction_waits_the_committed_notice() {
    let (e, c, _) = setup();
    let notice = upgrade::RECOMMENDED_UPGRADE_DELAY;
    c.set_delay(&1_000);
    advance(&e, notice);
    let seq = e.ledger().sequence();
    c.set_delay(&500);
    assert_eq!(
        last_delay_change(&e),
        delay_change(&e, &c, 1_000, 500, seq + 1_000)
    );
    // The committed 1,000 is in force until the new reduction is due.
    assert_eq!(c.delay(), 1_000);
    advance(&e, 999);
    assert_eq!(c.delay(), 1_000);
    advance(&e, 1);
    assert_eq!(c.delay(), 500);
}

/// `fast_track::check` and the sale gates, at every bound (the contract-test
/// pass of 2026-12: these are shared code, checked here rather than only
/// through the Governor, Manager, and sale modules that call them).
mod fast_track_and_gate {
    use crate::fast_track::{
        check, FastTrack, FastTrackFault, FAST_QUEUE_DELAY_MIN, FAST_TRACK_MIN_BPS,
    };
    use crate::gate::{AllowlistGate, GateRefusal, SaleGate};
    use crate::{merkle, BPS_DENOMINATOR, MAX_GOVERNANCE_DELAY, MIN_GOVERNANCE_DELAY};
    use soroban_sdk::{
        contract, contractimpl, symbol_short, testutils::Address as _, vec, Address, BytesN, Env,
        String, Vec,
    };

    fn valid() -> FastTrack {
        FastTrack {
            threshold_bps: FAST_TRACK_MIN_BPS,
            voting_delay: MIN_GOVERNANCE_DELAY,
            voting_period: MIN_GOVERNANCE_DELAY,
            queue_delay: FAST_QUEUE_DELAY_MIN,
            early_decision: false,
        }
    }

    fn with(f: impl Fn(&mut FastTrack)) -> Result<(), FastTrackFault> {
        let mut c = valid();
        f(&mut c);
        check(&c)
    }

    #[test]
    fn fast_track_bounds_are_inclusive_and_exact() {
        assert_eq!(check(&valid()), Ok(()));
        // Threshold: 5,001..=10,000.
        assert_eq!(
            with(|c| c.threshold_bps = FAST_TRACK_MIN_BPS - 1),
            Err(FastTrackFault::Threshold)
        );
        assert_eq!(
            with(|c| c.threshold_bps = 0),
            Err(FastTrackFault::Threshold)
        );
        assert_eq!(with(|c| c.threshold_bps = BPS_DENOMINATOR), Ok(()));
        assert_eq!(
            with(|c| c.threshold_bps = BPS_DENOMINATOR + 1),
            Err(FastTrackFault::Threshold)
        );
        // A bad threshold is reported before a bad timing.
        assert_eq!(
            with(|c| {
                c.threshold_bps = 1;
                c.voting_delay = 0;
            }),
            Err(FastTrackFault::Threshold)
        );
        // Each timing on its own, at and past each end.
        for field in 0..3 {
            let set = |c: &mut FastTrack, v: u32| match field {
                0 => c.voting_delay = v,
                1 => c.voting_period = v,
                _ => c.queue_delay = v,
            };
            let floor = if field == 2 {
                FAST_QUEUE_DELAY_MIN
            } else {
                MIN_GOVERNANCE_DELAY
            };
            assert_eq!(with(|c| set(c, floor)), Ok(()), "field {field}");
            assert_eq!(
                with(|c| set(c, floor - 1)),
                Err(FastTrackFault::Timing),
                "field {field}"
            );
            assert_eq!(
                with(|c| set(c, MAX_GOVERNANCE_DELAY)),
                Ok(()),
                "field {field}"
            );
            assert_eq!(
                with(|c| set(c, MAX_GOVERNANCE_DELAY + 1)),
                Err(FastTrackFault::Timing),
                "field {field}"
            );
        }
        // The queue delay's floor is the hour, not the governance minimum.
        assert_eq!(
            with(|c| c.queue_delay = MIN_GOVERNANCE_DELAY),
            Err(FastTrackFault::Timing)
        );
    }

    /// A stand-in for the Token: `balance` is 1 for the one holder it knows.
    #[contract]
    struct Nft;

    #[contractimpl]
    impl Nft {
        pub fn set_holder(e: Env, holder: Address) {
            e.storage()
                .instance()
                .set(&symbol_short!("holder"), &holder);
        }
        pub fn balance(e: Env, account: Address) -> u32 {
            let holder: Option<Address> = e.storage().instance().get(&symbol_short!("holder"));
            u32::from(holder == Some(account))
        }
    }

    fn uri(e: &Env, s: &str) -> String {
        String::from_str(e, s)
    }

    #[test]
    fn gates_validate_admit_and_describe() {
        let e = Env::default();
        let nft = NftClient::new(&e, &e.register(Nft, ()));
        let (holder, other) = (Address::generate(&e), Address::generate(&e));
        nft.set_holder(&holder);
        let none: Vec<BytesN<32>> = Vec::new(&e);

        // Open admits anyone; Holders only a holder.
        assert!(SaleGate::Open.is_open());
        assert!(!SaleGate::Holders.is_open());
        assert_eq!(
            SaleGate::Open.check(&e, &nft.address, &other, &none),
            Ok(())
        );
        assert_eq!(
            SaleGate::Holders.check(&e, &nft.address, &holder, &none),
            Ok(())
        );
        assert_eq!(
            SaleGate::Holders.check(&e, &nft.address, &other, &none),
            Err(GateRefusal::NotAHolder)
        );

        // An allowlist of `holder` and `other`.
        let a = merkle::leaf_hash(&e, &holder, merkle::ALLOWLIST_LEAF_AMOUNT);
        let b = merkle::leaf_hash(&e, &other, merkle::ALLOWLIST_LEAF_AMOUNT);
        let root = merkle::node_hash(&e, &a, &b);
        let list = SaleGate::Allowlist(AllowlistGate {
            root: root.clone(),
            tree_uri: uri(&e, "ipfs://bafy/tree.json"),
        });
        assert!(!list.is_open());
        assert!(list.is_valid());
        assert_eq!(
            list.check(&e, &nft.address, &other, &vec![&e, a.clone()]),
            Ok(())
        );
        assert_eq!(
            list.check(&e, &nft.address, &other, &vec![&e, b.clone()]),
            Err(GateRefusal::NotOnAllowlist)
        );
        let stranger = Address::generate(&e);
        assert_eq!(
            list.check(&e, &nft.address, &stranger, &vec![&e, a]),
            Err(GateRefusal::NotOnAllowlist)
        );
        assert_eq!(list.root(&e), root);
        assert_eq!(list.tree_uri(&e), uri(&e, "ipfs://bafy/tree.json"));
        assert_eq!(list.kind(&e), soroban_sdk::Symbol::new(&e, "allowlist"));

        // Validity: a zero root, or a URI that is not ipfs://, is refused.
        let zero = BytesN::from_array(&e, &[0u8; 32]);
        for (r, u, ok) in [
            (zero.clone(), "ipfs://bafy/tree.json", false),
            (root.clone(), "https://example.com/tree.json", false),
            (root.clone(), "ipfs://", false),
            (root.clone(), "ipfs://x", true),
        ] {
            let gate = SaleGate::Allowlist(AllowlistGate {
                root: r,
                tree_uri: uri(&e, u),
            });
            assert_eq!(gate.is_valid(), ok, "{u}");
        }
        for gate in [SaleGate::Open, SaleGate::Holders] {
            assert!(gate.is_valid());
            assert_eq!(gate.root(&e), zero);
            assert_eq!(gate.tree_uri(&e), uri(&e, ""));
        }
        assert_eq!(
            SaleGate::Open.kind(&e),
            soroban_sdk::Symbol::new(&e, "open")
        );
        assert_eq!(
            SaleGate::Holders.kind(&e),
            soroban_sdk::Symbol::new(&e, "holders")
        );
    }
}

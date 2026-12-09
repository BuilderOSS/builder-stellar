extern crate std;

use soroban_sdk::{
    contract, contractimpl, symbol_short, testutils::Address as _, vec, Address, BytesN, Env,
    IntoVal, String, Symbol, Val, Vec,
};

use crate::{DaoTreasuryContract, DaoTreasuryContractClient};

#[contract]
pub struct TargetContract;

#[contractimpl]
impl TargetContract {
    pub fn set_value(e: &Env, value: u32) -> u32 {
        e.storage().instance().set(&symbol_short!("value"), &value);
        value
    }

    pub fn get_value(e: &Env) -> u32 {
        e.storage()
            .instance()
            .get(&symbol_short!("value"))
            .unwrap_or(0)
    }
}

/// Stand-in for the Governor: `consume` returns a fixed id, or panics when the
/// `fail` flag is set (models "proposal not queued / already executed").
#[contract]
pub struct MockGovernor;

#[contractimpl]
impl MockGovernor {
    pub fn set_fail(e: &Env, fail: bool) {
        e.storage().instance().set(&symbol_short!("fail"), &fail);
    }

    pub fn consume(
        e: &Env,
        _targets: Vec<Address>,
        _functions: Vec<Symbol>,
        _args: Vec<Vec<Val>>,
        _description_hash: BytesN<32>,
    ) -> BytesN<32> {
        if e.storage()
            .instance()
            .get(&symbol_short!("fail"))
            .unwrap_or(false)
        {
            panic!("not queued");
        }
        BytesN::from_array(e, &[9u8; 32])
    }

    /// Recovery-proposal target: records that it ran.
    pub fn migrate(e: &Env) {
        e.storage()
            .instance()
            .set(&symbol_short!("migrated"), &true);
    }

    pub fn migrated(e: &Env) -> bool {
        e.storage()
            .instance()
            .get(&symbol_short!("migrated"))
            .unwrap_or(false)
    }
}

fn setup_live(
    e: &Env,
    manager: Address,
) -> (
    DaoTreasuryContractClient<'static>,
    MockGovernorClient<'static>,
) {
    e.mock_all_auths();
    let governor = MockGovernorClient::new(e, &e.register(MockGovernor, ()));
    let treasury_id = e.register(
        DaoTreasuryContract,
        (
            Address::generate(e),
            governor.address.clone(),
            manager,
            BytesN::from_array(e, &[1u8; 32]),
        ),
    );
    let treasury = DaoTreasuryContractClient::new(e, &treasury_id);
    treasury.launch(&treasury_id);
    (treasury, governor)
}

fn desc(e: &Env) -> BytesN<32> {
    BytesN::from_array(e, &[3u8; 32])
}

#[test]
fn treasury_executes_arbitrary_call_after_consume() {
    let e = Env::default();
    let (treasury, _gov) = setup_live(&e, Address::generate(&e));
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));

    let id = treasury.execute(
        &vec![&e, target.address.clone()],
        &vec![&e, symbol_short!("set_value")],
        &vec![&e, vec![&e, 7_u32.into_val(&e)]],
        &desc(&e),
    );
    assert_eq!(id, BytesN::from_array(&e, &[9u8; 32]));
    assert_eq!(target.get_value(), 7);
}

#[test]
fn governor_rejection_reverts_everything() {
    let e = Env::default();
    let (treasury, gov) = setup_live(&e, Address::generate(&e));
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
    gov.set_fail(&true);
    let r = treasury.try_execute(
        &vec![&e, target.address.clone()],
        &vec![&e, symbol_short!("set_value")],
        &vec![&e, vec![&e, 7_u32.into_val(&e)]],
        &desc(&e),
    );
    assert!(r.is_err());
    assert_eq!(target.get_value(), 0);
}

#[test]
fn self_call_outside_allowlist_is_rejected() {
    let e = Env::default();
    let (treasury, _gov) = setup_live(&e, Address::generate(&e));
    for name in ["transfer_ownership", "execute", "launch", "nope"] {
        let r = treasury.try_execute(
            &vec![&e, treasury.address.clone()],
            &vec![&e, Symbol::new(&e, name)],
            &vec![&e, Vec::<Val>::new(&e)],
            &desc(&e),
        );
        assert_eq!(
            r.err().unwrap().unwrap(),
            crate::error::TreasuryError::UnknownSelfCall.into()
        );
        let checked = treasury.try_check_actions(
            &vec![&e, treasury.address.clone()],
            &vec![&e, Symbol::new(&e, name)],
            &vec![&e, Vec::<Val>::new(&e)],
        );
        assert_eq!(
            checked.err().unwrap().unwrap(),
            crate::error::TreasuryError::UnknownSelfCall.into()
        );
    }
}

#[test]
fn self_call_with_bad_args_is_rejected() {
    let e = Env::default();
    let (treasury, _gov) = setup_live(&e, Address::generate(&e));
    let hash: Val = BytesN::from_array(&e, &[1u8; 32]).into_val(&e);
    for (function, args) in [
        ("upgrade", vec![&e, 1_u32.into_val(&e)]),
        ("upgrade", vec![&e, hash, 1_u32.into_val(&e)]),
        ("upgrade", vec![&e, hash, hash, hash]),
        ("migrate", vec![&e, hash]),
    ] {
        let targets = vec![&e, treasury.address.clone()];
        let functions = vec![&e, Symbol::new(&e, function)];
        let args = vec![&e, args];
        let r = treasury.try_execute(&targets, &functions, &args, &desc(&e));
        assert_eq!(
            r.err().unwrap().unwrap(),
            crate::error::TreasuryError::InvalidSelfCallArgs.into()
        );
        let checked = treasury.try_check_actions(&targets, &functions, &args);
        assert_eq!(
            checked.err().unwrap().unwrap(),
            crate::error::TreasuryError::InvalidSelfCallArgs.into()
        );
    }
}

/// `check_actions` accepts what `execute` would run, runs none of it, and
/// refuses vectors of different lengths.
#[test]
fn check_actions_accepts_runnable_actions_without_running_them() {
    let e = Env::default();
    let (treasury, _gov) = setup_live(&e, Address::generate(&e));
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
    let hash: Val = BytesN::from_array(&e, &[1u8; 32]).into_val(&e);
    let targets = vec![
        &e,
        target.address.clone(),
        treasury.address.clone(),
        treasury.address.clone(),
    ];
    let functions = vec![
        &e,
        symbol_short!("set_value"),
        Symbol::new(&e, "upgrade"),
        Symbol::new(&e, "migrate"),
    ];
    let args = vec![
        &e,
        vec![&e, 7_u32.into_val(&e)],
        vec![&e, hash, hash],
        Vec::<Val>::new(&e),
    ];
    treasury.check_actions(&targets, &functions, &args);
    assert_eq!(target.get_value(), 0);

    let mut short = args.clone();
    short.pop_back();
    assert_eq!(
        treasury
            .try_check_actions(&targets, &functions, &short)
            .err()
            .unwrap()
            .unwrap(),
        crate::error::TreasuryError::InvalidProposalLength.into()
    );
}

#[test]
fn self_dispatch_upgrade_and_no_sync_version() {
    use common::testutils::{empty_wasm, MockManager, MockManagerClient};
    let e = Env::default();
    e.mock_all_auths();
    let mgr = MockManagerClient::new(&e, &e.register(MockManager, ()));
    let (treasury, _gov) = setup_live(&e, mgr.address.clone());
    let from = BytesN::from_array(&e, &[1u8; 32]);
    let to = empty_wasm(&e);
    mgr.approve(&from, &to);
    mgr.register(&from, &String::from_str(&e, "0.1.5"));
    mgr.register(&to, &String::from_str(&e, "0.2.0"));

    // version() follows the registry (D6); `sync_version` is no longer a
    // self call a proposal can reach.
    assert_eq!(treasury.version(), String::from_str(&e, "0.1.5"));
    let r = treasury.try_execute(
        &vec![&e, treasury.address.clone()],
        &vec![&e, Symbol::new(&e, "sync_version")],
        &vec![&e, Vec::<Val>::new(&e)],
        &desc(&e),
    );
    assert_eq!(
        r.err().unwrap().unwrap(),
        crate::error::TreasuryError::UnknownSelfCall.into()
    );

    treasury.execute(
        &vec![&e, treasury.address.clone()],
        &vec![&e, Symbol::new(&e, "upgrade")],
        &vec![&e, vec![&e, from.into_val(&e), to.clone().into_val(&e)]],
        &desc(&e),
    );
    e.as_contract(&treasury.address, || {
        assert_eq!(common::upgrade::current_hash(&e), to);
        assert_eq!(
            common::upgrade::version(&e, &mgr.address),
            String::from_str(&e, "0.2.0")
        );
    });
}

#[test]
fn admin_is_treasury_after_launch_so_admin_fns_need_self_auth() {
    // Real auth (no mock): the launch admin / strangers cannot administer the
    // Treasury after launch because admin == the Treasury itself.
    let e = Env::default();
    let (treasury, _gov) = setup_live(&e, Address::generate(&e));
    assert_eq!(treasury.admin(), treasury.address.clone());
    e.set_auths(&[]);
    let from = BytesN::from_array(&e, &[1u8; 32]);
    assert!(treasury.try_upgrade(&from, &from).is_err());
    assert!(treasury.try_migrate().is_err());
}

#[test]
fn launch_is_one_shot_and_hands_admin_to_self() {
    let e = Env::default();
    e.mock_all_auths();
    let owner = Address::generate(&e);
    let manager = Address::generate(&e);
    let attacker = Address::generate(&e);
    let treasury_id = e.register(
        DaoTreasuryContract,
        (
            owner.clone(),
            Address::generate(&e),
            manager,
            soroban_sdk::BytesN::from_array(&e, &[0u8; 32]),
        ),
    );
    let treasury = DaoTreasuryContractClient::new(&e, &treasury_id);
    let new_treasury = treasury_id.clone();

    assert_eq!(treasury.admin(), owner);
    treasury.launch(&new_treasury);
    assert_eq!(treasury.admin(), new_treasury.clone());
    let r = treasury.try_launch(&attacker);
    assert_eq!(
        r.err().unwrap().unwrap(),
        common::CommonError::AlreadyLive.into()
    );
}

/// docs/designs/membership-models.md §2: `manager.open_assurance` hands the
/// admin over early; only the Manager may, only in Setup.
#[test]
fn handoff_is_the_managers_and_stays_in_setup() {
    let e = Env::default();
    e.mock_all_auths();
    let owner = Address::generate(&e);
    let id = e.register(
        DaoTreasuryContract,
        (
            owner.clone(),
            Address::generate(&e),
            Address::generate(&e),
            soroban_sdk::BytesN::from_array(&e, &[0u8; 32]),
        ),
    );
    let treasury = DaoTreasuryContractClient::new(&e, &id);
    e.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &owner,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &id,
            fn_name: "handoff",
            args: soroban_sdk::IntoVal::into_val(&(id.clone(),), &e),
            sub_invokes: &[],
        },
    }]);
    assert!(treasury.try_handoff(&id).is_err());
    e.mock_all_auths();
    assert_eq!(
        treasury
            .try_handoff(&Address::generate(&e))
            .err()
            .unwrap()
            .unwrap(),
        crate::TreasuryError::TreasuryMismatch.into()
    );
    treasury.handoff(&id);
    assert_eq!(treasury.admin(), id);
    treasury.launch(&id);
    assert_eq!(treasury.admin(), id);
    assert_eq!(
        treasury.try_handoff(&id).err().unwrap().unwrap(),
        common::CommonError::AlreadyLive.into()
    );
}

#[test]
fn launch_rejects_treasury_other_than_self() {
    let e = Env::default();
    e.mock_all_auths();
    let id = e.register(
        DaoTreasuryContract,
        (
            Address::generate(&e),
            Address::generate(&e),
            Address::generate(&e),
            soroban_sdk::BytesN::from_array(&e, &[0u8; 32]),
        ),
    );
    let treasury = DaoTreasuryContractClient::new(&e, &id);
    let r = treasury.try_launch(&Address::generate(&e));
    assert_eq!(
        r.err().unwrap().unwrap(),
        crate::error::TreasuryError::TreasuryMismatch.into()
    );
}

#[test]
fn execute_before_launch_is_not_live() {
    let e = Env::default();
    e.mock_all_auths();
    let governor = Address::generate(&e);
    let id = e.register(
        DaoTreasuryContract,
        (
            Address::generate(&e),
            governor,
            Address::generate(&e),
            soroban_sdk::BytesN::from_array(&e, &[0u8; 32]),
        ),
    );
    let treasury = DaoTreasuryContractClient::new(&e, &id);
    let target = e.register(TargetContract, ());
    let r = treasury.try_execute(
        &vec![&e, target],
        &vec![&e, symbol_short!("set_value")],
        &vec![&e, vec![&e, 1_u32.into_val(&e)]],
        &BytesN::from_array(&e, &[3u8; 32]),
    );
    assert_eq!(
        r.err().unwrap().unwrap(),
        common::CommonError::NotLive.into()
    );
}

mod upgrade_via_common {
    use super::*;
    use common::testutils::{empty_wasm, MockManager, MockManagerClient};
    use soroban_sdk::BytesN;

    #[test]
    fn upgrade_goes_through_common_apply() {
        let e = Env::default();
        e.mock_all_auths();
        let mgr = MockManagerClient::new(&e, &e.register(MockManager, ()));
        let from = BytesN::from_array(&e, &[1u8; 32]);
        let to = empty_wasm(&e);
        let id = e.register(
            DaoTreasuryContract,
            (
                Address::generate(&e),
                Address::generate(&e),
                mgr.address.clone(),
                from.clone(),
            ),
        );
        let client = DaoTreasuryContractClient::new(&e, &id);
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
            DaoTreasuryContract,
            (
                Address::generate(&e),
                Address::generate(&e),
                mgr.address.clone(),
                from.clone(),
            ),
        );
        let client = DaoTreasuryContractClient::new(&e, &id);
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
            DaoTreasuryContract,
            (
                Address::generate(&e),
                Address::generate(&e),
                mgr.address.clone(),
                from.clone(),
            ),
        );
        let client = DaoTreasuryContractClient::new(&e, &id);
        mgr.approve(&from, &to);
        mgr.register(&to, &String::from_str(&e, "0.2.0"));
        mgr.register(&from, &String::from_str(&e, "0.1.1"));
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
            DaoTreasuryContract,
            (
                Address::generate(&e),
                Address::generate(&e),
                mgr.address.clone(),
                from.clone(),
            ),
        );
        let client = DaoTreasuryContractClient::new(&e, &id);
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

// Retired: sync_version_extends_instance_ttl.
// Value: protects=(none now) that the admin-gated `sync_version` renewed the
// Treasury instance; retired_because=`sync_version` is removed by
// docs/STORAGE_DIET.md (D6): `version()` reads the Manager registry on every
// call, so there is nothing to sync; replacement=the common
// `version_is_read_from_the_registry` test and every state-changing entry
// point's own `extend_instance` coverage.

#[test]
fn self_dispatch_migrate_requires_a_newer_layout() {
    let e = Env::default();
    let (treasury, _gov) = setup_live(&e, Address::generate(&e));
    assert_eq!(treasury.storage_version(), crate::storage::STORAGE_VERSION);
    let r = treasury.try_execute(
        &vec![&e, treasury.address.clone()],
        &vec![&e, Symbol::new(&e, "migrate")],
        &vec![&e, Vec::<Val>::new(&e)],
        &desc(&e),
    );
    assert_eq!(
        r.err().unwrap().unwrap(),
        common::CommonError::NothingToMigrate.into()
    );
}

fn set_stored_layout(e: &Env, treasury: &Address, version: u32) {
    e.as_contract(treasury, || {
        e.storage().instance().set(
            &common::ns(e, common::upgrade::UpgradeKey::StorageVersion),
            &version,
        );
    });
}

fn consume_call_args(e: &Env) -> Vec<Val> {
    vec![
        e,
        Vec::<Address>::new(e).into_val(e),
        Vec::<Symbol>::new(e).into_val(e),
        Vec::<Vec<Val>>::new(e).into_val(e),
        BytesN::from_array(e, &[4u8; 32]).into_val(e),
    ]
}

/// An action aimed at the Governor's `consume` is refused even for a
/// proposal the Governor consumed (one made before the Governor refused such
/// actions at `propose`): with the Treasury as invoker it would mark another
/// queued proposal Executed. A `consume` on any other contract is dispatched
/// as usual.
#[test]
fn execute_refuses_an_action_that_calls_the_governors_consume() {
    let e = Env::default();
    let (treasury, governor) = setup_live(&e, Address::generate(&e));
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
    let r = treasury.try_execute(
        &vec![&e, target.address.clone(), governor.address.clone()],
        &vec![&e, symbol_short!("set_value"), Symbol::new(&e, "consume")],
        &vec![&e, vec![&e, 7_u32.into_val(&e)], consume_call_args(&e)],
        &desc(&e),
    );
    assert_eq!(
        r.err().unwrap().unwrap(),
        crate::error::TreasuryError::CannotConsume.into()
    );
    assert_eq!(target.get_value(), 0);
    let checked = treasury.try_check_actions(
        &vec![&e, governor.address.clone()],
        &vec![&e, Symbol::new(&e, "consume")],
        &vec![&e, consume_call_args(&e)],
    );
    assert_eq!(
        checked.err().unwrap().unwrap(),
        crate::error::TreasuryError::CannotConsume.into()
    );

    let elsewhere = e.register(MockGovernor, ());
    treasury.check_actions(
        &vec![&e, elsewhere.clone()],
        &vec![&e, Symbol::new(&e, "consume")],
        &vec![&e, consume_call_args(&e)],
    );
    treasury.execute(
        &vec![&e, elsewhere],
        &vec![&e, Symbol::new(&e, "consume")],
        &vec![&e, consume_call_args(&e)],
        &desc(&e),
    );
}

/// While the stored layout differs from the code's, `execute` refuses to
/// run. A layout behind the code (the second step of a Treasury upgrade)
/// is brought in step by anyone, with no authorization; a layout ahead of
/// the code cannot be migrated back.
#[test]
fn execute_refuses_while_the_layout_is_out_of_step() {
    let e = Env::default();
    let (treasury, _gov) = setup_live(&e, Address::generate(&e));
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
    let run = || {
        treasury.try_execute(
            &vec![&e, target.address.clone()],
            &vec![&e, symbol_short!("set_value")],
            &vec![&e, vec![&e, 7_u32.into_val(&e)]],
            &desc(&e),
        )
    };
    let mismatch: soroban_sdk::Error = crate::error::TreasuryError::StorageVersionMismatch.into();
    let code = crate::storage::STORAGE_VERSION;

    set_stored_layout(&e, &treasury.address, code - 1);
    assert_eq!(run().err().unwrap().unwrap(), mismatch);
    assert_eq!(target.get_value(), 0);
    e.set_auths(&[]);
    treasury.migrate();
    assert_eq!(treasury.storage_version(), code);
    assert!(run().is_ok());
    assert_eq!(target.get_value(), 7);

    set_stored_layout(&e, &treasury.address, code + 1);
    assert_eq!(run().err().unwrap().unwrap(), mismatch);
    assert_eq!(
        treasury.try_migrate().err().unwrap().unwrap(),
        common::CommonError::NothingToMigrate.into()
    );
}

/// While a migration is due, `execute` still runs a recovery proposal (only
/// `upgrade` and `migrate` calls on this Treasury or its Governor), so a
/// Treasury whose migration fails can upgrade to fixed code; a proposal with
/// any other action is refused.
#[test]
fn a_recovery_proposal_executes_while_a_migration_is_due() {
    use common::testutils::{empty_wasm, MockManager, MockManagerClient};
    let e = Env::default();
    e.mock_all_auths();
    let mgr = MockManagerClient::new(&e, &e.register(MockManager, ()));
    let (treasury, _gov) = setup_live(&e, mgr.address.clone());
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
    let from = BytesN::from_array(&e, &[1u8; 32]);
    let to = empty_wasm(&e);
    mgr.approve(&from, &to);
    mgr.register(&to, &String::from_str(&e, "0.6.1"));
    set_stored_layout(&e, &treasury.address, crate::storage::STORAGE_VERSION + 1);
    let mismatch: soroban_sdk::Error = crate::error::TreasuryError::StorageVersionMismatch.into();
    let upgrade_args = vec![&e, from.clone().into_val(&e), to.clone().into_val(&e)];

    // An ordinary action, alone or beside a recovery action, is refused.
    let r = treasury.try_execute(
        &vec![&e, treasury.address.clone(), target.address.clone()],
        &vec![&e, Symbol::new(&e, "upgrade"), symbol_short!("set_value")],
        &vec![&e, upgrade_args.clone(), vec![&e, 7_u32.into_val(&e)]],
        &desc(&e),
    );
    assert_eq!(r.err().unwrap().unwrap(), mismatch);
    assert_eq!(target.get_value(), 0);

    // The upgrade alone runs.
    treasury.execute(
        &vec![&e, treasury.address.clone()],
        &vec![&e, Symbol::new(&e, "upgrade")],
        &vec![&e, upgrade_args],
        &desc(&e),
    );
    e.as_contract(&treasury.address, || {
        assert_eq!(common::upgrade::current_hash(&e), to);
    });
}

/// `launch` and `handoff` are behind the gate too.
#[test]
fn launch_and_handoff_refuse_while_the_layout_is_out_of_step() {
    let e = Env::default();
    e.mock_all_auths();
    let treasury_id = e.register(
        DaoTreasuryContract,
        (
            Address::generate(&e),
            Address::generate(&e),
            Address::generate(&e),
            BytesN::from_array(&e, &[1u8; 32]),
        ),
    );
    let treasury = DaoTreasuryContractClient::new(&e, &treasury_id);
    set_stored_layout(&e, &treasury_id, crate::storage::STORAGE_VERSION - 1);
    let mismatch: soroban_sdk::Error = crate::error::TreasuryError::StorageVersionMismatch.into();
    assert_eq!(
        treasury.try_handoff(&treasury_id).err().unwrap().unwrap(),
        mismatch
    );
    assert_eq!(
        treasury.try_launch(&treasury_id).err().unwrap().unwrap(),
        mismatch
    );
}

mod nested_authorization {
    use super::*;
    use crate::{error::TreasuryError, AuthNode, MAX_AUTH_DEPTH, MAX_AUTH_NODES};

    /// Ledger that debits `from` only with `from`'s authorization.
    #[contract]
    pub struct Ledger;

    #[contractimpl]
    impl Ledger {
        pub fn debit(e: &Env, from: Address, amount: u32) {
            from.require_auth();
            let total: u32 = e
                .storage()
                .instance()
                .get(&symbol_short!("debited"))
                .unwrap_or(0);
            e.storage()
                .instance()
                .set(&symbol_short!("debited"), &(total + amount));
        }
        pub fn debited(e: &Env) -> u32 {
            e.storage()
                .instance()
                .get(&symbol_short!("debited"))
                .unwrap_or(0)
        }
    }

    /// Calls `ledger.debit(from, amount)`: `from`'s auth is needed one level
    /// below the Treasury's direct call, like a marketplace pulling payment.
    #[contract]
    pub struct Vault;

    #[contractimpl]
    impl Vault {
        pub fn pull(e: &Env, ledger: Address, from: Address, amount: u32) {
            LedgerClient::new(e, &ledger).debit(&from, &amount);
        }
    }

    struct World {
        e: Env,
        treasury: DaoTreasuryContractClient<'static>,
        ledger: LedgerClient<'static>,
        vault: Address,
    }

    fn world() -> World {
        let e = Env::default();
        let (treasury, _gov) = setup_live(&e, Address::generate(&e));
        let ledger = LedgerClient::new(&e, &e.register(Ledger, ()));
        let vault = e.register(Vault, ());
        // Real auth from here on: only the Treasury's own entries count.
        e.set_auths(&[]);
        World {
            e,
            treasury,
            ledger,
            vault,
        }
    }

    fn debit_node(w: &World, amount: u32) -> AuthNode {
        AuthNode {
            contract: w.ledger.address.clone(),
            fn_name: Symbol::new(&w.e, "debit"),
            args: vec![
                &w.e,
                w.treasury.address.clone().into_val(&w.e),
                amount.into_val(&w.e),
            ],
            sub: Vec::new(&w.e),
        }
    }

    fn pull_args(w: &World, amount: u32) -> Vec<Val> {
        vec![
            &w.e,
            w.ledger.address.clone().into_val(&w.e),
            w.treasury.address.clone().into_val(&w.e),
            amount.into_val(&w.e),
        ]
    }

    fn authorize_args(w: &World, nodes: Vec<AuthNode>) -> Vec<Val> {
        vec![&w.e, nodes.into_val(&w.e)]
    }

    #[test]
    fn deep_auth_fails_without_authorize_action() {
        let w = world();
        let r = w.treasury.try_execute(
            &vec![&w.e, w.vault.clone()],
            &vec![&w.e, Symbol::new(&w.e, "pull")],
            &vec![&w.e, pull_args(&w, 5)],
            &desc(&w.e),
        );
        assert!(r.is_err());
        assert_eq!(w.ledger.debited(), 0);
    }

    #[test]
    fn authorize_action_covers_the_next_call() {
        let w = world();
        let nodes = vec![&w.e, debit_node(&w, 5)];
        assert_eq!(w.treasury.check_authorization(&nodes), 1);
        w.treasury.check_actions(
            &vec![&w.e, w.treasury.address.clone(), w.vault.clone()],
            &vec![
                &w.e,
                Symbol::new(&w.e, "authorize"),
                Symbol::new(&w.e, "pull"),
            ],
            &vec![&w.e, authorize_args(&w, nodes.clone()), pull_args(&w, 5)],
        );
        assert_eq!(w.ledger.debited(), 0);
        w.treasury.execute(
            &vec![&w.e, w.treasury.address.clone(), w.vault.clone()],
            &vec![
                &w.e,
                Symbol::new(&w.e, "authorize"),
                Symbol::new(&w.e, "pull"),
            ],
            &vec![&w.e, authorize_args(&w, nodes), pull_args(&w, 5)],
            &desc(&w.e),
        );
        assert_eq!(w.ledger.debited(), 5);
    }

    #[test]
    fn authorization_is_exact_and_single_use() {
        let w = world();
        // Wrong amount in the tree: the deeper call is not covered.
        let r = w.treasury.try_execute(
            &vec![&w.e, w.treasury.address.clone(), w.vault.clone()],
            &vec![
                &w.e,
                Symbol::new(&w.e, "authorize"),
                Symbol::new(&w.e, "pull"),
            ],
            &vec![
                &w.e,
                authorize_args(&w, vec![&w.e, debit_node(&w, 4)]),
                pull_args(&w, 5),
            ],
            &desc(&w.e),
        );
        assert!(r.is_err());
        // The trees apply to the next call only, not a later one.
        let r = w.treasury.try_execute(
            &vec![
                &w.e,
                w.treasury.address.clone(),
                w.vault.clone(),
                w.vault.clone(),
            ],
            &vec![
                &w.e,
                Symbol::new(&w.e, "authorize"),
                Symbol::new(&w.e, "pull"),
                Symbol::new(&w.e, "pull"),
            ],
            &vec![
                &w.e,
                authorize_args(&w, vec![&w.e, debit_node(&w, 5)]),
                pull_args(&w, 5),
                pull_args(&w, 5),
            ],
            &desc(&w.e),
        );
        assert!(r.is_err());
        assert_eq!(w.ledger.debited(), 0);
    }

    fn assert_invalid(
        w: &World,
        targets: Vec<Address>,
        functions: Vec<Symbol>,
        args: Vec<Vec<Val>>,
    ) {
        let r = w
            .treasury
            .try_execute(&targets, &functions, &args, &desc(&w.e));
        assert_eq!(
            r.err().unwrap().unwrap(),
            TreasuryError::InvalidAuthorization.into()
        );
        // `check_actions` refuses the same proposal the same way.
        let checked = w.treasury.try_check_actions(&targets, &functions, &args);
        assert_eq!(
            checked.err().unwrap().unwrap(),
            TreasuryError::InvalidAuthorization.into()
        );
    }

    /// The Treasury's own call to a target needs no authorization entry: the
    /// direct invoker is authorized, with real (not mocked) auth.
    #[test]
    fn a_direct_call_needs_no_entry() {
        let w = world();
        w.treasury.execute(
            &vec![&w.e, w.ledger.address.clone()],
            &vec![&w.e, Symbol::new(&w.e, "debit")],
            &vec![
                &w.e,
                vec![
                    &w.e,
                    w.treasury.address.clone().into_val(&w.e),
                    3_u32.into_val(&w.e),
                ],
            ],
            &desc(&w.e),
        );
        assert_eq!(w.ledger.debited(), 3);
    }

    /// An `authorize` tree may not hold a node for the Governor's `consume`,
    /// at any depth: it would let a contract the proposal calls consume
    /// another proposal with the Treasury's authority. `check_authorization`
    /// refuses it the same way.
    #[test]
    fn an_authorization_tree_for_consume_is_refused() {
        let w = world();
        let consume = AuthNode {
            contract: w.treasury.governor(),
            fn_name: Symbol::new(&w.e, "consume"),
            args: consume_call_args(&w.e),
            sub: Vec::new(&w.e),
        };
        let mut nested = debit_node(&w, 5);
        nested.sub = vec![&w.e, consume.clone()];
        for nodes in [vec![&w.e, consume], vec![&w.e, nested]] {
            let cannot: soroban_sdk::Error = TreasuryError::CannotConsume.into();
            assert_eq!(
                w.treasury
                    .try_check_authorization(&nodes)
                    .err()
                    .unwrap()
                    .unwrap(),
                cannot
            );
            let targets = vec![&w.e, w.treasury.address.clone(), w.vault.clone()];
            let functions = vec![
                &w.e,
                Symbol::new(&w.e, "authorize"),
                Symbol::new(&w.e, "pull"),
            ];
            let args = vec![&w.e, authorize_args(&w, nodes), pull_args(&w, 5)];
            let r = w
                .treasury
                .try_execute(&targets, &functions, &args, &desc(&w.e));
            assert_eq!(r.err().unwrap().unwrap(), cannot);
            let checked = w.treasury.try_check_actions(&targets, &functions, &args);
            assert_eq!(checked.err().unwrap().unwrap(), cannot);
        }
        assert_eq!(w.ledger.debited(), 0);
    }

    #[test]
    fn malformed_authorize_actions_are_rejected() {
        let w = world();
        let t = w.treasury.address.clone();
        let auth = Symbol::new(&w.e, "authorize");
        let one = authorize_args(&w, vec![&w.e, debit_node(&w, 1)]);
        // Dangling: nothing follows.
        assert_invalid(
            &w,
            vec![&w.e, t.clone()],
            vec![&w.e, auth.clone()],
            vec![&w.e, one.clone()],
        );
        // Two in a row.
        assert_invalid(
            &w,
            vec![&w.e, t.clone(), t.clone(), w.vault.clone()],
            vec![&w.e, auth.clone(), auth.clone(), Symbol::new(&w.e, "pull")],
            vec![&w.e, one.clone(), one.clone(), pull_args(&w, 1)],
        );
        // Followed by a self call.
        assert_invalid(
            &w,
            vec![&w.e, t.clone(), t.clone()],
            vec![&w.e, auth.clone(), Symbol::new(&w.e, "sync_version")],
            vec![&w.e, one.clone(), Vec::<Val>::new(&w.e)],
        );
        // Empty tree list and wrong argument shapes.
        for bad in [
            authorize_args(&w, Vec::new(&w.e)),
            Vec::<Val>::new(&w.e),
            vec![&w.e, 7_u32.into_val(&w.e)],
        ] {
            assert_invalid(
                &w,
                vec![&w.e, t.clone(), w.vault.clone()],
                vec![&w.e, auth.clone(), Symbol::new(&w.e, "pull")],
                vec![&w.e, bad, pull_args(&w, 1)],
            );
        }
    }

    #[test]
    fn tree_size_and_depth_are_bounded() {
        let w = world();
        let wide: Vec<AuthNode> = {
            let mut v = Vec::new(&w.e);
            for _ in 0..=MAX_AUTH_NODES {
                v.push_back(debit_node(&w, 1));
            }
            v
        };
        assert_eq!(
            w.treasury
                .try_check_authorization(&wide)
                .err()
                .unwrap()
                .unwrap(),
            TreasuryError::InvalidAuthorization.into()
        );
        let mut deep = debit_node(&w, 1);
        for _ in 0..MAX_AUTH_DEPTH {
            let mut parent = debit_node(&w, 1);
            parent.sub = vec![&w.e, deep];
            deep = parent;
        }
        assert_eq!(
            w.treasury
                .try_check_authorization(&vec![&w.e, deep.clone()])
                .err()
                .unwrap()
                .unwrap(),
            TreasuryError::InvalidAuthorization.into()
        );
        // One level shallower fits.
        assert_eq!(
            w.treasury
                .check_authorization(&vec![&w.e, deep.sub.get(0).unwrap()]),
            MAX_AUTH_DEPTH
        );
    }
}

/// docs/STORAGE_DIET.md D26: no treasury key may encode like a
/// `common` or OpenZeppelin key the contract links.
#[test]
fn storage_keys_do_not_collide() {
    use common::testutils::{assert_keys_disjoint, common_key_shapes, key_shape};
    #[allow(unused_imports)]
    use soroban_sdk::{testutils::Address as _, Address, Env, IntoVal, Val};
    let e = Env::default();
    let _a = Address::generate(&e);
    let all = |keys: std::vec::Vec<Val>| -> std::vec::Vec<(std::string::String, u32)> {
        keys.into_iter().map(|k| key_shape(&e, k)).collect()
    };
    // Every variant, checked exhaustively next to the enum.
    let module = all(crate::storage::key_samples::all(&e));
    assert_keys_disjoint(&[("TreasuryKey", module), ("common", common_key_shapes(&e))]);
}

#[test]
fn wasm_hash_is_the_constructor_hash() {
    let e = Env::default();
    let (treasury, _gov) = setup_live(&e, Address::generate(&e));
    assert_eq!(treasury.wasm_hash(), BytesN::from_array(&e, &[1u8; 32]));
}

/// The Governor's `consume` checks the lengths before `execute` reaches its
/// action loop; the loop checks them again, so a Governor that did not (the
/// mock here) still cannot make `execute` read past the end of a vector.
#[test]
fn execute_refuses_mismatched_lengths_even_if_the_governor_does_not() {
    let e = Env::default();
    let (treasury, _gov) = setup_live(&e, Address::generate(&e));
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
    let r = treasury.try_execute(
        &vec![&e, target.address.clone(), target.address.clone()],
        &vec![&e, symbol_short!("set_value")],
        &vec![&e, vec![&e, 7_u32.into_val(&e)]],
        &desc(&e),
    );
    assert_eq!(
        r.err().unwrap().unwrap(),
        crate::error::TreasuryError::InvalidProposalLength.into()
    );
    assert_eq!(target.get_value(), 0);
}

/// While a migration is due, an empty proposal, or one whose targets and
/// functions differ in length, is not a recovery proposal: without the
/// length check, `zip` would judge only the shorter list.
#[test]
fn empty_or_mismatched_proposals_are_not_recovery_proposals() {
    let e = Env::default();
    let (treasury, _gov) = setup_live(&e, Address::generate(&e));
    set_stored_layout(&e, &treasury.address, crate::storage::STORAGE_VERSION + 1);
    let mismatch: soroban_sdk::Error = crate::error::TreasuryError::StorageVersionMismatch.into();
    let r = treasury.try_execute(&Vec::new(&e), &Vec::new(&e), &Vec::new(&e), &desc(&e));
    assert_eq!(r.err().unwrap().unwrap(), mismatch);
    let r = treasury.try_execute(
        &vec![&e, treasury.address.clone(), treasury.address.clone()],
        &vec![&e, Symbol::new(&e, "migrate")],
        &vec![&e, Vec::new(&e)],
        &desc(&e),
    );
    assert_eq!(r.err().unwrap().unwrap(), mismatch);
}

// ---------------------------------------------------------------------------
// The contract-test pass of 2026-12: tests that kill the mutants the suite
// above let survive (docs/qa/contract-test-pass-2026-12.md).
// ---------------------------------------------------------------------------

/// While a migration is due, a recovery proposal is `upgrade` or `migrate`
/// on this Treasury or its Governor, every action of it: `migrate` on the
/// Treasury runs and brings the layout in step, `migrate` on the Governor
/// runs, and `upgrade` on any other contract is refused.
#[test]
fn recovery_proposals_are_upgrade_or_migrate_on_the_treasury_or_governor_only() {
    let e = Env::default();
    let (treasury, governor) = setup_live(&e, Address::generate(&e));
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
    let mismatch: soroban_sdk::Error = crate::error::TreasuryError::StorageVersionMismatch.into();
    let code = crate::storage::STORAGE_VERSION;
    set_stored_layout(&e, &treasury.address, code - 1);
    assert_eq!(treasury.storage_version(), code - 1);

    let upgrade_args = vec![
        &e,
        BytesN::from_array(&e, &[1u8; 32]).into_val(&e),
        BytesN::from_array(&e, &[2u8; 32]).into_val(&e),
    ];
    let r = treasury.try_execute(
        &vec![&e, target.address.clone()],
        &vec![&e, Symbol::new(&e, "upgrade")],
        &vec![&e, upgrade_args],
        &desc(&e),
    );
    assert_eq!(r.err().unwrap().unwrap(), mismatch);
    // `set_value` on the Treasury itself is not a recovery action either.
    let r = treasury.try_execute(
        &vec![&e, treasury.address.clone()],
        &vec![&e, symbol_short!("set_value")],
        &vec![&e, vec![&e, 1_u32.into_val(&e)]],
        &desc(&e),
    );
    assert_eq!(r.err().unwrap().unwrap(), mismatch);

    treasury.execute(
        &vec![&e, governor.address.clone()],
        &vec![&e, Symbol::new(&e, "migrate")],
        &vec![&e, Vec::<Val>::new(&e)],
        &desc(&e),
    );
    assert!(governor.migrated());
    assert_eq!(treasury.storage_version(), code - 1);
    treasury.execute(
        &vec![&e, treasury.address.clone()],
        &vec![&e, Symbol::new(&e, "migrate")],
        &vec![&e, Vec::<Val>::new(&e)],
        &desc(&e),
    );
    assert_eq!(treasury.storage_version(), code);
}

/// `check_actions` refuses any length mismatch, whichever vector is short.
#[test]
fn check_actions_refuses_each_length_mismatch() {
    let e = Env::default();
    let (treasury, _gov) = setup_live(&e, Address::generate(&e));
    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
    let two_targets = vec![&e, target.address.clone(), target.address.clone()];
    let one_fn = vec![&e, symbol_short!("set_value")];
    let two_fns = vec![&e, symbol_short!("set_value"), symbol_short!("set_value")];
    let one_arg = vec![&e, vec![&e, 1_u32.into_val(&e)]];
    let two_args = vec![
        &e,
        vec![&e, 1_u32.into_val(&e)],
        vec![&e, 2_u32.into_val(&e)],
    ];
    let length: soroban_sdk::Error = crate::error::TreasuryError::InvalidProposalLength.into();
    // More arguments than targets: the extra one would never run.
    let three_args = vec![
        &e,
        vec![&e, 1_u32.into_val(&e)],
        vec![&e, 2_u32.into_val(&e)],
        vec![&e, 3_u32.into_val(&e)],
    ];
    for (f, a) in [
        (&one_fn, &two_args),
        (&two_fns, &one_arg),
        (&two_fns, &three_args),
    ] {
        let r = treasury.try_check_actions(&two_targets, f, a);
        assert_eq!(r.err().unwrap().unwrap(), length);
    }
    treasury.check_actions(&two_targets, &two_fns, &two_args);
    assert_eq!(target.get_value(), 0);
}

/// An authorization tree is refused only for the Governor's own `consume`: a
/// `consume` on another contract, and another function on the Governor, are
/// authorized.
#[test]
fn only_the_governors_consume_is_refused_in_an_authorization_tree() {
    let e = Env::default();
    let (treasury, governor) = setup_live(&e, Address::generate(&e));
    let elsewhere = e.register(MockGovernor, ());
    let node = |contract: &Address, name: &str| crate::storage::AuthNode {
        contract: contract.clone(),
        fn_name: Symbol::new(&e, name),
        args: Vec::new(&e),
        sub: Vec::new(&e),
    };
    assert_eq!(
        treasury.check_authorization(&vec![&e, node(&elsewhere, "consume")]),
        1
    );
    assert_eq!(
        treasury.check_authorization(&vec![&e, node(&governor.address, "migrate")]),
        1
    );
    assert_eq!(
        treasury
            .try_check_authorization(&vec![&e, node(&governor.address, "consume")])
            .err()
            .unwrap()
            .unwrap(),
        crate::error::TreasuryError::CannotConsume.into()
    );
}

/// The constructor emits `TreasuryInitialized`, `launch` emits
/// `TreasuryLaunched`, and `execute` emits one `Execute` per action with its
/// position, after the action ran.
#[test]
fn treasury_events_name_each_step() {
    use soroban_sdk::{testutils::Events as _, Event as _};
    let e = Env::default();
    e.mock_all_auths();
    let admin = Address::generate(&e);
    let governor = MockGovernorClient::new(&e, &e.register(MockGovernor, ()));
    let treasury_id = e.register(
        DaoTreasuryContract,
        (
            admin.clone(),
            governor.address.clone(),
            Address::generate(&e),
            BytesN::from_array(&e, &[1u8; 32]),
        ),
    );
    let has = |ev: soroban_sdk::xdr::ContractEvent| e.events().all().events().contains(&ev);
    assert!(has(crate::events::TreasuryInitialized {
        admin: admin.clone(),
        governor: governor.address.clone(),
    }
    .to_xdr(&e, &treasury_id)));
    let treasury = DaoTreasuryContractClient::new(&e, &treasury_id);
    treasury.launch(&treasury_id);
    assert!(has(crate::events::TreasuryLaunched {
        treasury: treasury_id.clone(),
    }
    .to_xdr(&e, &treasury_id)));

    let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
    let id = treasury.execute(
        &vec![&e, target.address.clone(), target.address.clone()],
        &vec![&e, symbol_short!("set_value"), symbol_short!("set_value")],
        &vec![
            &e,
            vec![&e, 1_u32.into_val(&e)],
            vec![&e, 2_u32.into_val(&e)],
        ],
        &desc(&e),
    );
    for index in 0..2 {
        assert!(has(crate::events::Execute {
            governor: governor.address.clone(),
            target: target.address.clone(),
            proposal_id: id.clone(),
            function: symbol_short!("set_value"),
            index,
        }
        .to_xdr(&e, &treasury_id)));
    }
    assert_eq!(target.get_value(), 2);
}

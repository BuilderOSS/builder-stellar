//! Test doubles (feature `testutils`; never in a deployable build).
//!
//! `NqgSourceMock` mirrors the part of SCF's NQG governance contract
//! (`stellar-community-fund-contracts` `main` at `c9db8e8`,
//! `contracts/governance/src/lib.rs`) the adapter reads: an admin-set
//! current round, and voting powers stored per round that
//! `get_voting_powers` returns for the current round only, with
//! `VotingPowersNotSet` when that round has none. `set_voting_powers` stands
//! in for `set_neuron_result` + `calculate_voting_powers`, which may run
//! again and overwrite the round.
//!
//! `MembershipTokenMock` answers the three Token reads the adapter makes
//! (`transfers_locked`, `balance`, and `is_live`).

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Env, Map, I256};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum NqgSourceMockError {
    VotingPowersNotSet = 1,
}

#[contracttype]
#[derive(Clone)]
enum SourceKey {
    Admin,
    CurrentRound,
    VotingPowers(u32),
}

#[contract]
pub struct NqgSourceMock;

#[contractimpl]
impl NqgSourceMock {
    pub fn __constructor(e: &Env, admin: Address, current_round: u32) {
        e.storage().instance().set(&SourceKey::Admin, &admin);
        e.storage()
            .instance()
            .set(&SourceKey::CurrentRound, &current_round);
    }

    pub fn get_current_round(e: &Env) -> u32 {
        e.storage()
            .instance()
            .get(&SourceKey::CurrentRound)
            .unwrap()
    }

    pub fn set_current_round(e: &Env, round: u32) {
        Self::admin(e).require_auth();
        e.storage().instance().set(&SourceKey::CurrentRound, &round);
    }

    /// Writes the current round's final voting powers (18 decimals).
    pub fn set_voting_powers(e: &Env, powers: Map<Address, I256>) {
        Self::admin(e).require_auth();
        let round = Self::get_current_round(e);
        e.storage()
            .persistent()
            .set(&SourceKey::VotingPowers(round), &powers);
    }

    pub fn get_voting_powers(e: &Env) -> Result<Map<Address, I256>, NqgSourceMockError> {
        let round = Self::get_current_round(e);
        e.storage()
            .persistent()
            .get(&SourceKey::VotingPowers(round))
            .ok_or(NqgSourceMockError::VotingPowersNotSet)
    }

    fn admin(e: &Env) -> Address {
        e.storage().instance().get(&SourceKey::Admin).unwrap()
    }
}

#[contracttype]
#[derive(Clone)]
enum TokenKey {
    Locked,
    Balance(Address),
    Live,
}

#[contract]
pub struct MembershipTokenMock;

#[contractimpl]
impl MembershipTokenMock {
    pub fn __constructor(e: &Env, locked: bool) {
        e.storage().instance().set(&TokenKey::Locked, &locked);
    }

    pub fn set_locked(e: &Env, locked: bool) {
        e.storage().instance().set(&TokenKey::Locked, &locked);
    }

    pub fn set_live(e: &Env, live: bool) {
        e.storage().instance().set(&TokenKey::Live, &live);
    }

    pub fn set_balance(e: &Env, account: Address, balance: u32) {
        e.storage()
            .persistent()
            .set(&TokenKey::Balance(account), &balance);
    }

    pub fn transfers_locked(e: &Env) -> bool {
        e.storage().instance().get(&TokenKey::Locked).unwrap()
    }

    /// False until `set_live(true)`.
    pub fn is_live(e: &Env) -> bool {
        e.storage().instance().get(&TokenKey::Live).unwrap_or(false)
    }

    pub fn balance(e: &Env, account: Address) -> u32 {
        e.storage()
            .persistent()
            .get(&TokenKey::Balance(account))
            .unwrap_or(0)
    }
}

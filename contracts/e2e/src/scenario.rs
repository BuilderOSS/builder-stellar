//! A small harness for the governance scenario tests (`veto.rs`, `fast_track.rs`,
//! `vote_weight.rs`, `governance_invariant.rs`): a launched tribe on the real Token,
//! Governor, and Treasury (the `setup` fixture), with members, the fast track, and
//! helpers that build, pass, and run proposals. Every proposal runs through
//! `treasury.execute` with no mocked auth, so only the Treasury's own authority
//! reaches its targets.

use super::*;
use common::fast_track::{FastTrack, FAST_QUEUE_DELAY_MIN};
use governor::CustomGovernorError;
use stellar_governance::governor::ProposalVoteCounts;

pub(super) type CallResult<T> = Result<T, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>;

/// A Governor error as a failed call returns it.
pub(super) fn gov_err(
    code: CustomGovernorError,
) -> Result<soroban_sdk::Error, soroban_sdk::InvokeError> {
    Ok(code.into())
}

/// An OpenZeppelin Governor error as a failed call returns it.
pub(super) fn oz_err(
    code: stellar_governance::governor::GovernorError,
) -> Result<soroban_sdk::Error, soroban_sdk::InvokeError> {
    Ok(code.into())
}

/// A fast track with the fixture's minimum timings: 300 s notice, 300 s vote,
/// and the one-hour fast queue delay (capped at the fixture's 300 s queue delay).
pub(super) fn fast(threshold_bps: u32, early_decision: bool) -> FastTrack {
    FastTrack {
        threshold_bps,
        voting_delay: 300,
        voting_period: 300,
        queue_delay: FAST_QUEUE_DELAY_MIN,
        early_decision,
    }
}

/// `text` with the `#proposer=` suffix naming `proposer`.
pub(super) fn with_suffix(e: &Env, text: &str, proposer: &Address) -> String {
    let mut strkey = [0u8; 56];
    proposer.to_string().copy_into_slice(&mut strkey);
    String::from_str(
        e,
        &std::format!("{text}#proposer={}", core::str::from_utf8(&strkey).unwrap()),
    )
}

/// One proposal's actions and description.
#[derive(Clone)]
pub(super) struct Actions {
    pub targets: Vec<Address>,
    pub functions: Vec<Symbol>,
    pub args: Vec<Vec<Val>>,
    pub description: String,
}

impl Actions {
    pub fn new(e: &Env, description: String) -> Self {
        Actions {
            targets: Vec::new(e),
            functions: Vec::new(e),
            args: Vec::new(e),
            description,
        }
    }

    /// Adds one action.
    pub fn call(mut self, e: &Env, target: &Address, function: &str, args: Vec<Val>) -> Self {
        self.targets.push_back(target.clone());
        self.functions.push_back(Symbol::new(e, function));
        self.args.push_back(args);
        self
    }

    pub fn hash(&self, e: &Env) -> BytesN<32> {
        description_hash(e, &self.description)
    }
}

/// A launched tribe on the `setup` fixture with `members`, each holding one
/// token from the ledger after they were minted.
pub(super) struct Tribe {
    pub e: Env,
    pub token: DaoTokenContractClient<'static>,
    pub treasury: DaoTreasuryContractClient<'static>,
    pub governor: DaoGovernorContractClient<'static>,
    pub target: TargetContractClient<'static>,
    pub minter: Address,
    pub members: std::vec::Vec<Address>,
    /// `ids[i]`: the token member `i` was minted.
    pub ids: std::vec::Vec<u32>,
    descriptions: core::cell::Cell<u32>,
}

impl Tribe {
    /// A tribe with `members` one-token members and the fast track off.
    pub fn new(members: usize) -> Self {
        let (e, token, treasury, governor, target, minter) = setup();
        e.cost_estimate().budget().reset_unlimited();
        let (members, ids) = (0..members)
            .map(|_| {
                let m = Address::generate(&e);
                let id = token.mint(&minter, &m);
                (m, id)
            })
            .unzip();
        let tribe = Tribe {
            e,
            token,
            treasury,
            governor,
            target,
            minter,
            members,
            ids,
            descriptions: core::cell::Cell::new(0),
        };
        tribe.next_ledger(1);
        tribe
    }

    /// A tribe with `members` and the fast track `config` on, set by the
    /// Treasury (the admin) as a passed proposal would.
    pub fn with_fast(members: usize, config: FastTrack) -> Self {
        let tribe = Self::new(members);
        tribe.governor.set_fast_track(&Some(config));
        tribe.next_ledger(1);
        tribe
    }

    /// A launched tribe whose Governor runs `governor_wasm`, an earlier
    /// release's code (its constructor takes no fast track), with `quorum_bps`
    /// as that release allowed it. Its upgrades are approved by a mock Manager:
    /// returns the tribe and the hash its Governor runs.
    pub fn on_release(
        governor_wasm: &[u8],
        quorum_bps: u32,
        members: usize,
    ) -> (
        Self,
        common::testutils::MockManagerClient<'static>,
        BytesN<32>,
    ) {
        use common::testutils::{MockManager, MockManagerClient};
        let e = Env::default();
        e.mock_all_auths();
        e.cost_estimate().budget().reset_unlimited();
        e.ledger().set_sequence_number(100);
        e.ledger().set_timestamp(1_000);
        let mgr = MockManagerClient::new(&e, &e.register(MockManager, ()));
        let old_hash = e.deployer().upload_contract_wasm(governor_wasm);
        mgr.register(&old_hash, &String::from_str(&e, "0.6.0"));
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
            governor_wasm,
            (
                owner.clone(),
                token_id.clone(),
                treasury_id.clone(),
                300_u32,
                300_u32,
                300_u32,
                1_u128,
                quorum_bps,
                mgr.address.clone(),
                old_hash.clone(),
            ),
        );
        let governor = DaoGovernorContractClient::new(&e, &governor_id);
        let (members, ids): (std::vec::Vec<Address>, std::vec::Vec<u32>) = (0..members)
            .map(|_| {
                let m = Address::generate(&e);
                let id = token.mint(&owner, &m);
                (m, id)
            })
            .unzip();
        token.launch(&treasury_id, &Vec::new(&e));
        governor.launch(&treasury_id);
        treasury.launch(&treasury_id);
        let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
        let tribe = Tribe {
            e,
            token,
            treasury,
            governor,
            target,
            minter: owner,
            members,
            ids,
            descriptions: core::cell::Cell::new(0),
        };
        tribe.next_ledger(1);
        (tribe, mgr, old_hash)
    }

    /// A tribe from contracts deployed elsewhere (a Manager-created tribe).
    pub fn from_parts(
        e: Env,
        token: DaoTokenContractClient<'static>,
        treasury: DaoTreasuryContractClient<'static>,
        governor: DaoGovernorContractClient<'static>,
        minter: Address,
        members: std::vec::Vec<Address>,
        ids: std::vec::Vec<u32>,
    ) -> Self {
        let target = TargetContractClient::new(&e, &e.register(TargetContract, ()));
        Tribe {
            e,
            token,
            treasury,
            governor,
            target,
            minter,
            members,
            ids,
            descriptions: core::cell::Cell::new(0),
        }
    }

    pub fn m(&self, i: usize) -> &Address {
        &self.members[i]
    }

    /// The next ledger, `seconds` later.
    pub fn next_ledger(&self, seconds: u64) {
        let l = self.e.ledger();
        l.set_sequence_number(l.sequence() + 1);
        l.set_timestamp(l.timestamp() + seconds);
    }

    /// The next ledger, at `timestamp`.
    pub fn at(&self, timestamp: u64) {
        let l = self.e.ledger();
        l.set_sequence_number(l.sequence() + 1);
        l.set_timestamp(timestamp);
    }

    /// A unique description, so two proposals with the same actions differ.
    pub fn text(&self, base: &str, proposer: &Address) -> String {
        let n = self.descriptions.get();
        self.descriptions.set(n + 1);
        with_suffix(&self.e, &std::format!("{base} {n}"), proposer)
    }

    /// `target.set_value(value)`.
    pub fn set_value(&self, value: u32, proposer: &Address) -> Actions {
        Actions::new(&self.e, self.text("Set the value", proposer)).call(
            &self.e,
            &self.target.address,
            "set_value",
            vec![&self.e, value.into_val(&self.e)],
        )
    }

    /// `governor.veto(id, treasury)` appended to `a`: the members' veto.
    pub fn and_veto(&self, a: Actions, id: &BytesN<32>) -> Actions {
        a.call(
            &self.e,
            &self.governor.address,
            "veto",
            vec![
                &self.e,
                id.into_val(&self.e),
                self.treasury.address.clone().into_val(&self.e),
            ],
        )
    }

    /// A proposal whose one action vetoes `id`.
    pub fn veto_of(&self, id: &BytesN<32>, proposer: &Address) -> Actions {
        self.and_veto(Actions::new(&self.e, self.text("Veto", proposer)), id)
    }

    /// `governor.set_fast_track(config)` appended to `a`.
    pub fn and_set_fast(&self, a: Actions, config: Option<FastTrack>) -> Actions {
        a.call(
            &self.e,
            &self.governor.address,
            "set_fast_track",
            vec![&self.e, config.into_val(&self.e)],
        )
    }

    /// `governor.set_vetoer(vetoer, until)` appended to `a`.
    pub fn and_set_vetoer(
        &self,
        a: Actions,
        vetoer: Option<Address>,
        until: Option<u64>,
    ) -> Actions {
        a.call(
            &self.e,
            &self.governor.address,
            "set_vetoer",
            vec![&self.e, vetoer.into_val(&self.e), until.into_val(&self.e)],
        )
    }

    /// An empty proposal to add actions to.
    pub fn blank(&self, base: &str, proposer: &Address) -> Actions {
        Actions::new(&self.e, self.text(base, proposer))
    }

    pub fn propose(&self, a: &Actions, proposer: &Address) -> BytesN<32> {
        self.governor
            .propose(&a.targets, &a.functions, &a.args, &a.description, proposer)
    }

    pub fn try_propose(&self, a: &Actions, proposer: &Address) -> CallResult<BytesN<32>> {
        self.governor
            .try_propose(&a.targets, &a.functions, &a.args, &a.description, proposer)
            .map(|ok| ok.unwrap())
    }

    pub fn propose_urgent(&self, a: &Actions, proposer: &Address) -> BytesN<32> {
        self.governor
            .propose_urgent(&a.targets, &a.functions, &a.args, &a.description, proposer)
    }

    pub fn try_propose_urgent(&self, a: &Actions, proposer: &Address) -> CallResult<BytesN<32>> {
        self.governor
            .try_propose_urgent(&a.targets, &a.functions, &a.args, &a.description, proposer)
            .map(|ok| ok.unwrap())
    }

    /// Moves to the start of `id`'s vote (in the next ledger).
    pub fn open(&self, id: &BytesN<32>) {
        let start = self.governor.proposal(id).vote_start;
        let now = self.e.ledger().timestamp();
        self.at(start.max(now));
    }

    /// Moves to the end of `id`'s vote (in the next ledger).
    pub fn close(&self, id: &BytesN<32>) {
        let end = self.governor.proposal(id).vote_end;
        let now = self.e.ledger().timestamp();
        self.at(end.max(now));
    }

    /// Each of `voters` (member indexes) votes `support` on `id`.
    pub fn vote(&self, id: &BytesN<32>, support: u32, voters: &[usize]) {
        for &i in voters {
            self.governor.cast_vote(
                id,
                &support,
                &String::from_str(&self.e, ""),
                &self.members[i],
            );
        }
    }

    pub fn try_vote(&self, id: &BytesN<32>, support: u32, voter: &Address) -> CallResult<u128> {
        self.governor
            .try_cast_vote(id, &support, &String::from_str(&self.e, ""), voter)
            .map(|ok| ok.unwrap())
    }

    pub fn state(&self, id: &BytesN<32>) -> ProposalState {
        self.governor.proposal_state(id)
    }

    pub fn counts(&self, id: &BytesN<32>) -> ProposalVoteCounts {
        self.e.as_contract(&self.governor.address, || {
            stellar_governance::governor::get_proposal_vote_counts(&self.e, id)
        })
    }

    pub fn queue(&self, a: &Actions) {
        self.governor.queue(
            &a.targets,
            &a.functions,
            &a.args,
            &a.hash(&self.e),
            &0,
            &self.members[0],
        );
    }

    pub fn try_queue(&self, a: &Actions) -> CallResult<BytesN<32>> {
        self.governor
            .try_queue(
                &a.targets,
                &a.functions,
                &a.args,
                &a.hash(&self.e),
                &0,
                &self.members[0],
            )
            .map(|ok| ok.unwrap())
    }

    /// Moves to `id`'s ETA (in the next ledger).
    pub fn ready(&self, id: &BytesN<32>) {
        let eta = self.governor.proposal(id).eta;
        let now = self.e.ledger().timestamp();
        self.at(eta.max(now));
    }

    /// `treasury.execute(a)` with no mocked auth.
    pub fn execute(&self, a: &Actions) -> CallResult<BytesN<32>> {
        self.e.set_auths(&[]);
        let r = self
            .treasury
            .try_execute(&a.targets, &a.functions, &a.args, &a.hash(&self.e))
            .map(|ok| ok.unwrap());
        self.e.mock_all_auths();
        r
    }

    /// Opens the vote, has `voters` vote For, closes it, queues, and waits
    /// out the queue delay.
    pub fn pass_to_queue(&self, a: &Actions, id: &BytesN<32>, voters: &[usize]) {
        self.open(id);
        for &i in voters {
            // An early decision closes the vote.
            if self.state(id) != ProposalState::Active {
                break;
            }
            self.vote(id, 1, &[i]);
        }
        if self.state(id) == ProposalState::Active {
            self.close(id);
        }
        assert_eq!(self.state(id), ProposalState::Succeeded);
        self.queue(a);
        self.ready(id);
    }

    /// Sets the Governor's stored layout to `version`: below
    /// `governor::STORAGE_VERSION` is how an upgrade whose `migrate` has not
    /// run yet leaves it (a migration is due).
    pub fn set_layout(&self, version: u32) {
        self.e.as_contract(&self.governor.address, || {
            self.e.storage().instance().set(
                &common::ns(&self.e, common::upgrade::UpgradeKey::StorageVersion),
                &version,
            );
        });
    }

    /// Proposes `a` (normal), passes it with every member's For, and runs it.
    pub fn pass(&self, a: &Actions) -> BytesN<32> {
        let id = self.propose(a, &self.members[0]);
        let all: std::vec::Vec<usize> = (0..self.members.len()).collect();
        self.pass_to_queue(a, &id, &all);
        assert_eq!(self.execute(a), Ok(id.clone()));
        id
    }
}

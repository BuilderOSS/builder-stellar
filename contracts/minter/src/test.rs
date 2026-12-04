#![cfg(test)]
extern crate std;

use soroban_sdk::{
    contract, contractimpl,
    testutils::{
        Address as _, Events, IssuerFlags, Ledger, MockAuth, MockAuthInvoke, StellarAssetContract,
    },
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, Event, IntoVal, MuxedAddress, String, Symbol, TryFromVal, Val,
    Vec,
};
use token::{DaoTokenContract, DaoTokenContractClient};

use crate::{
    AssuranceState, AssuranceTerms, ClaimMinter, ClaimMinterClient, ClaimMinterError as E,
    ClaimRecord, Claimed, EscrowReleased, ListClosed, ListOpened, Refunded,
};
use common::testutils::{MockManager, MockManagerClient};

/// Artwork stand-in: the ClaimMinter asks it for `properties_count`; the
/// Token's mint hooks call it and ignore failures.
#[contract]
struct MockMetadata;

#[contractimpl]
impl MockMetadata {
    pub fn set_properties(e: Env, count: u32) {
        e.storage().instance().set(&1u32, &count);
    }
    pub fn properties_count(e: Env) -> u32 {
        e.storage().instance().get(&1u32).unwrap_or(1)
    }
}

const NOW: u64 = 1_000;
const DAY: u64 = 86_400;

struct Dao {
    env: Env,
    token: DaoTokenContractClient<'static>,
    cm: ClaimMinterClient<'static>,
    mgr: MockManagerClient<'static>,
    metadata: Address,
    launch_admin: Address,
    treasury: Address,
    asset: Address,
    /// The payment asset's Stellar Asset Contract, for its issuer flags.
    sac: StellarAssetContract,
}

impl Dao {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(NOW);
        env.ledger().set_sequence_number(100);
        let launch_admin = Address::generate(&env);
        let treasury = Address::generate(&env);
        let metadata = env.register(MockMetadata, ());
        let mgr = MockManagerClient::new(&env, &env.register(MockManager, ()));
        mgr.register(&hash(&env), &String::from_str(&env, "0.1.0"));
        let token_id = env.register(
            DaoTokenContract,
            (
                launch_admin.clone(),
                treasury.clone(),
                String::from_str(&env, "Claims"),
                String::from_str(&env, "CLM"),
                metadata.clone(),
                mgr.address.clone(),
                BytesN::from_array(&env, &[0u8; 32]),
                common::modules::TokenSettings::default(),
            ),
        );
        let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let asset = sac.address();
        let cm_id = env.register(
            ClaimMinter,
            (
                launch_admin.clone(),
                token_id.clone(),
                treasury.clone(),
                mgr.address.clone(),
                asset.clone(),
                hash(&env),
            ),
        );
        let token = DaoTokenContractClient::new(&env, &token_id);
        token.register_module(&Symbol::new(&env, "claims"), &cm_id, &false);
        token.increase_mint_allowance(&cm_id, &1_000);
        Dao {
            token,
            cm: ClaimMinterClient::new(&env, &cm_id),
            mgr,
            metadata,
            launch_admin,
            treasury,
            asset,
            sac,
            env,
        }
    }

    /// The Manager's launch: the Token first, then this module.
    fn launch(&self) {
        self.token.launch(&self.treasury, &Vec::new(&self.env));
        self.cm.launch(&self.treasury, &false);
    }

    fn fund(&self, who: &Address, amount: i128) {
        StellarAssetClient::new(&self.env, &self.asset).mint(who, &amount);
    }

    fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.asset).balance(who)
    }

    /// Open a list over `leaves` in Setup or Live (whoever the admin is).
    fn open(
        &self,
        leaves: &[(&Address, u128)],
        price: i128,
        assurance: Option<AssuranceTerms>,
    ) -> (u32, Tree) {
        let tree = Tree::new(&self.env, leaves);
        let id = self.cm.open_list(
            &tree.root,
            &uri(&self.env),
            &self.asset,
            &price,
            &(NOW + 30 * DAY),
            &100,
            &assurance,
        );
        (id, tree)
    }
}

fn hash(env: &Env) -> BytesN<32> {
    BytesN::from_array(env, &[0x31; 32])
}

fn uri(env: &Env) -> String {
    String::from_str(env, "ipfs://bafytree")
}

fn terms(threshold: u32) -> Option<AssuranceTerms> {
    Some(AssuranceTerms {
        threshold_claimers: threshold,
        deadline: NOW + 10 * DAY,
    })
}

// ============================================================================
// The merkle tree (same leaf and node rules as the web's lib/minter/tree.ts)
// ============================================================================

fn leaf(env: &Env, claimer: &Address, amount: u128) -> BytesN<32> {
    let mut data = Bytes::new(env);
    data.append(&claimer.clone().to_xdr(env));
    data.extend_from_array(&amount.to_be_bytes());
    env.crypto().sha256(&data).into()
}

fn hash_pair(env: &Env, x: &BytesN<32>, y: &BytesN<32>) -> BytesN<32> {
    let (a, b) = if x.to_array() <= y.to_array() {
        (x, y)
    } else {
        (y, x)
    };
    let mut data = Bytes::new(env);
    data.extend_from_array(&a.to_array());
    data.extend_from_array(&b.to_array());
    env.crypto().sha256(&data).into()
}

/// A sorted-pair tree over up to four leaves (padded by duplicating).
struct Tree {
    root: BytesN<32>,
    proofs: std::vec::Vec<Vec<BytesN<32>>>,
}

impl Tree {
    fn new(env: &Env, leaves: &[(&Address, u128)]) -> Self {
        assert!(!leaves.is_empty() && leaves.len() <= 4);
        let mut level: std::vec::Vec<BytesN<32>> =
            leaves.iter().map(|(a, n)| leaf(env, a, *n)).collect();
        let count = leaves.len();
        if count == 1 {
            return Tree {
                root: level[0].clone(),
                proofs: std::vec![Vec::new(env)],
            };
        }
        while level.len() < 4 {
            level.push(level[level.len() - 1].clone());
        }
        let l1 = [
            hash_pair(env, &level[0], &level[1]),
            hash_pair(env, &level[2], &level[3]),
        ];
        let root = hash_pair(env, &l1[0], &l1[1]);
        let proofs = (0..count)
            .map(|i| {
                let sibling = level[i ^ 1].clone();
                let uncle = l1[1 - i / 2].clone();
                Vec::from_array(env, [sibling, uncle])
            })
            .collect();
        Tree { root, proofs }
    }
}

// ============================================================================
// Free lists before launch
// ============================================================================

#[test]
fn a_free_setup_list_is_claimed_in_parts() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let bob = Address::generate(&d.env);
    let (id, tree) = d.open(&[(&alice, 5), (&bob, 1)], 0, None);

    let ids = d.cm.claim(&id, &alice, &5, &2, &tree.proofs[0], &0);
    assert_eq!(ids, vec![&d.env, 0, 1]);
    d.cm.claim(&id, &alice, &5, &3, &tree.proofs[0], &0);
    assert_eq!(d.token.balance(&alice), 5);
    assert_eq!(
        d.cm.get_claim(&id, &alice),
        ClaimRecord {
            claimed: 5,
            escrowed: 0
        }
    );
    // The leaf is used up.
    assert_eq!(
        d.cm.try_claim(&id, &alice, &5, &1, &tree.proofs[0], &0)
            .err()
            .unwrap()
            .unwrap(),
        E::AlreadyClaimed
    );
    d.cm.claim(&id, &bob, &1, &1, &tree.proofs[1], &0);
    let list = d.cm.get_list(&id).unwrap();
    assert_eq!((list.minted, list.claimers), (6, 2));
    // Five of the module's allowance of 1,000 are left after six mints.
    assert_eq!(d.token.mint_allowance(&d.cm.address), 994);
}

#[test]
fn claims_emit_the_claim_and_the_list_its_terms() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let (id, tree) = d.open(&[(&alice, 2)], 0, None);
    let opened = d.env.events().all();
    assert_eq!(
        opened.events().last().unwrap(),
        &ListOpened {
            list_id: id,
            root: tree.root.clone(),
            tree_uri: uri(&d.env),
            asset: d.asset.clone(),
            price: 0,
            expires_at: NOW + 30 * DAY,
            total: 100,
            assurance: None,
        }
        .to_xdr(&d.env, &d.cm.address)
    );
    d.cm.claim(&id, &alice, &2, &2, &tree.proofs[0], &0);
    let events = d.env.events().all();
    assert_eq!(
        events.events().last().unwrap(),
        &Claimed {
            list_id: id,
            claimer: alice,
            amount: 2,
            first_token_id: 0,
            paid: 0,
            escrowed: false,
            claimed: 2,
        }
        .to_xdr(&d.env, &d.cm.address)
    );
}

/// `Claimed.escrowed` says a payment went into escrow, so a claim that pays
/// nothing never reports it, even on the drive.
#[test]
fn a_free_claim_on_the_drive_reports_no_escrow() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let (id, tree) = d.open(&[(&alice, 1)], 0, terms(1));
    d.cm.claim(&id, &alice, &1, &1, &tree.proofs[0], &0);
    let events = d.env.events().all();
    assert_eq!(
        events.events().last().unwrap(),
        &Claimed {
            list_id: id,
            claimer: alice.clone(),
            amount: 1,
            first_token_id: 0,
            paid: 0,
            escrowed: false,
            claimed: 1,
        }
        .to_xdr(&d.env, &d.cm.address)
    );
    assert_eq!(d.cm.get_claim(&id, &alice).escrowed, 0);
}

#[test]
fn setup_lists_need_artwork_and_the_configured_asset() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let tree = Tree::new(&d.env, &[(&alice, 1)]);
    let other = Address::generate(&d.env);
    let open = |asset: &Address| {
        d.cm.try_open_list(
            &tree.root,
            &uri(&d.env),
            asset,
            &0,
            &(NOW + DAY),
            &10,
            &None,
        )
    };
    assert_eq!(
        open(&other).err().unwrap().unwrap(),
        E::PaymentAssetMismatch
    );
    MockMetadataClient::new(&d.env, &d.metadata).set_properties(&0);
    assert_eq!(open(&d.asset).err().unwrap().unwrap(), E::ArtworkMissing);
    MockMetadataClient::new(&d.env, &d.metadata).set_properties(&3);
    assert_eq!(open(&d.asset).unwrap().unwrap(), 0);
}

#[test]
fn a_setup_list_with_a_price_or_assurance_needs_the_manager() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let tree = Tree::new(&d.env, &[(&alice, 1)]);
    let expires = NOW + 30 * DAY;
    // Only the launch admin signs: a priced list and an assurance list fail.
    for (price, assurance) in [(5i128, None), (0i128, terms(1))] {
        let args: Vec<Val> = (
            tree.root.clone(),
            uri(&d.env),
            d.asset.clone(),
            price,
            expires,
            10u32,
            assurance.clone(),
        )
            .into_val(&d.env);
        d.env.mock_auths(&[MockAuth {
            address: &d.launch_admin,
            invoke: &MockAuthInvoke {
                contract: &d.cm.address,
                fn_name: "open_list",
                args,
                sub_invokes: &[],
            },
        }]);
        assert!(d
            .cm
            .try_open_list(
                &tree.root,
                &uri(&d.env),
                &d.asset,
                &price,
                &expires,
                &10,
                &assurance
            )
            .is_err());
    }
    assert_eq!(d.cm.next_list_id(), 0);
}

// ============================================================================
// Lists after launch
// ============================================================================

#[test]
fn a_live_list_pays_the_treasury_in_any_asset() {
    let d = Dao::new();
    d.launch();
    assert_eq!(d.cm.admin(), d.treasury);
    let alice = Address::generate(&d.env);
    let tree = Tree::new(&d.env, &[(&alice, 3)]);
    let usd = d
        .env
        .register_stellar_asset_contract_v2(Address::generate(&d.env))
        .address();
    let id =
        d.cm.open_list(&tree.root, &uri(&d.env), &usd, &7, &(NOW + DAY), &10, &None);
    StellarAssetClient::new(&d.env, &usd).mint(&alice, &100);
    assert_eq!(
        d.cm.try_claim(&id, &alice, &3, &3, &tree.proofs[0], &6)
            .err()
            .unwrap()
            .unwrap(),
        E::PriceAboveMax
    );
    d.cm.claim(&id, &alice, &3, &3, &tree.proofs[0], &7);
    assert_eq!(TokenClient::new(&d.env, &usd).balance(&d.treasury), 21);
    assert_eq!(d.cm.get_list(&id).unwrap().escrow, 0);
}

/// A priced list opened after launch must use a Stellar Asset Contract, whose
/// `transfer` is the host's; a free list moves no asset, so any will do.
#[test]
fn a_priced_live_list_needs_a_stellar_asset() {
    let d = Dao::new();
    d.launch();
    let alice = Address::generate(&d.env);
    let tree = Tree::new(&d.env, &[(&alice, 1)]);
    // The DAO's own Token: a contract, not a Stellar Asset Contract.
    let lookalike = d.token.address.clone();
    let open = |price: i128| {
        d.cm.try_open_list(
            &tree.root,
            &uri(&d.env),
            &lookalike,
            &price,
            &(NOW + DAY),
            &10,
            &None,
        )
    };
    assert_eq!(open(5).err().unwrap().unwrap(), E::NotStellarAsset);
    assert!(open(0).is_ok());
}

/// `open_list` and `claim` read Setup and Live from the same place, the
/// Token: a ClaimMinter whose own flag never moved (one a DAO registered
/// itself, never launched by the Manager) still opens Live lists once the
/// Token is Live.
#[test]
fn open_list_reads_the_tokens_lifecycle() {
    let d = Dao::new();
    d.token.launch(&d.treasury, &Vec::new(&d.env));
    let alice = Address::generate(&d.env);
    let tree = Tree::new(&d.env, &[(&alice, 1)]);
    let usd = d
        .env
        .register_stellar_asset_contract_v2(Address::generate(&d.env))
        .address();
    // Any asset and a price, without the Manager: the Live rules.
    let args: Vec<Val> = (
        tree.root.clone(),
        uri(&d.env),
        usd.clone(),
        7i128,
        NOW + DAY,
        10u32,
        Option::<AssuranceTerms>::None,
    )
        .into_val(&d.env);
    d.env.mock_auths(&[MockAuth {
        address: &d.launch_admin,
        invoke: &MockAuthInvoke {
            contract: &d.cm.address,
            fn_name: "open_list",
            args,
            sub_invokes: &[],
        },
    }]);
    d.cm.open_list(&tree.root, &uri(&d.env), &usd, &7, &(NOW + DAY), &10, &None);
    d.env.mock_all_auths();
    assert_eq!(
        d.cm.try_open_list(
            &tree.root,
            &uri(&d.env),
            &d.asset,
            &0,
            &(NOW + 30 * DAY),
            &10,
            &terms(1)
        )
        .err()
        .unwrap()
        .unwrap(),
        E::AssuranceNotAllowed
    );
}

#[test]
fn assurance_terms_are_only_for_setup() {
    let d = Dao::new();
    d.launch();
    let alice = Address::generate(&d.env);
    let tree = Tree::new(&d.env, &[(&alice, 1)]);
    assert_eq!(
        d.cm.try_open_list(
            &tree.root,
            &uri(&d.env),
            &d.asset,
            &0,
            &(NOW + 30 * DAY),
            &10,
            &terms(1)
        )
        .err()
        .unwrap()
        .unwrap(),
        E::AssuranceNotAllowed
    );
}

#[test]
fn open_list_validates_its_terms() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let tree = Tree::new(&d.env, &[(&alice, 1)]);
    let open = |uri: &str, price: i128, expires_at: u64, total: u32, a: Option<AssuranceTerms>| {
        d.cm.try_open_list(
            &tree.root,
            &String::from_str(&d.env, uri),
            &d.asset,
            &price,
            &expires_at,
            &total,
            &a,
        )
        .err()
        .unwrap()
        .unwrap()
    };
    let later = NOW + 30 * DAY;
    assert_eq!(open("ipfs://x", -1, later, 10, None), E::InvalidPrice);
    assert_eq!(open("ipfs://x", 0, later, 0, None), E::InvalidAmount);
    assert_eq!(open("ipfs://x", 0, NOW, 10, None), E::InvalidExpiry);
    assert_eq!(open("https://x", 0, later, 10, None), E::InvalidTreeUri);
    assert_eq!(open("ipfs://", 0, later, 10, None), E::InvalidTreeUri);
    let bad = |threshold, deadline| {
        Some(AssuranceTerms {
            threshold_claimers: threshold,
            deadline,
        })
    };
    assert_eq!(
        open("ipfs://x", 1, later, 10, bad(0, NOW + DAY)),
        E::InvalidAssurance
    );
    assert_eq!(
        open("ipfs://x", 1, later, 10, bad(1, NOW)),
        E::InvalidAssurance
    );
    assert_eq!(
        open("ipfs://x", 1, later, 10, bad(1, later + 1)),
        E::InvalidAssurance
    );
    // The all-zero root is the unset value, which no proof reaches.
    assert_eq!(
        d.cm.try_open_list(
            &BytesN::from_array(&d.env, &[0u8; 32]),
            &uri(&d.env),
            &d.asset,
            &0,
            &later,
            &10,
            &None
        )
        .err()
        .unwrap()
        .unwrap(),
        E::InvalidRoot
    );
}

#[test]
fn an_assurance_threshold_above_the_list_total_is_refused() {
    // Each distinct claimer mints at least one token, so more claimers than
    // tokens can never claim: such a drive could only fail.
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let tree = Tree::new(&d.env, &[(&alice, 1)]);
    let open = |total: u32, threshold: u32| {
        d.cm.try_open_list(
            &tree.root,
            &uri(&d.env),
            &d.asset,
            &10,
            &(NOW + 30 * DAY),
            &total,
            &terms(threshold),
        )
    };
    assert_eq!(open(10, 11).err().unwrap().unwrap(), E::InvalidAssurance);
    assert_eq!(
        open(1, u32::MAX).err().unwrap().unwrap(),
        E::InvalidAssurance
    );
    assert_eq!(d.cm.next_list_id(), 0);
    // A threshold equal to the total is the largest that can be met.
    let id = open(10, 10).unwrap().unwrap();
    assert_eq!(d.cm.get_list(&id).unwrap().threshold_claimers, 10);
}

#[test]
fn claims_check_the_proof_the_list_and_the_batch_size() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let bob = Address::generate(&d.env);
    let tree = Tree::new(&d.env, &[(&alice, 50), (&bob, 60)]);
    let id = d.cm.open_list(
        &tree.root,
        &uri(&d.env),
        &d.asset,
        &0,
        &(NOW + DAY),
        &60,
        &None,
    );
    let err = |who: &Address, leaf: u128, n: u32, proof: &Vec<BytesN<32>>| {
        d.cm.try_claim(&id, who, &leaf, &n, proof, &0)
            .err()
            .unwrap()
            .unwrap()
    };
    // Someone else's proof, or a different amount, does not verify.
    assert_eq!(err(&bob, 50, 1, &tree.proofs[0]), E::MerkleProofInvalid);
    assert_eq!(err(&alice, 51, 1, &tree.proofs[0]), E::MerkleProofInvalid);
    assert_eq!(err(&alice, 50, 0, &tree.proofs[0]), E::InvalidAmount);
    assert_eq!(
        err(&alice, 50, common::MAX_BATCH_MINT + 1, &tree.proofs[0]),
        E::BatchTooLarge
    );
    assert_eq!(err(&alice, 50, 1, &Vec::new(&d.env)), E::MerkleProofInvalid);
    let deep: Vec<BytesN<32>> = (0..33).fold(Vec::new(&d.env), |mut v, _| {
        v.push_back(BytesN::from_array(&d.env, &[0; 32]));
        v
    });
    assert_eq!(err(&alice, 50, 1, &deep), E::MerkleProofInvalid);
    // The list total caps all claimers together.
    d.cm.claim(&id, &alice, &50, &40, &tree.proofs[0], &0);
    assert_eq!(err(&bob, 60, 21, &tree.proofs[1]), E::ListSoldOut);
    d.cm.claim(&id, &bob, &60, &20, &tree.proofs[1], &0);
    // And claims stop at the expiry.
    d.env.ledger().set_timestamp(NOW + DAY);
    assert_eq!(err(&alice, 50, 1, &tree.proofs[0]), E::ListExpired);
    assert_eq!(err(&alice, 50, 1, &tree.proofs[0]), E::ListExpired);
    assert_eq!(
        d.cm.try_claim(&9, &alice, &50, &1, &tree.proofs[0], &0)
            .err()
            .unwrap()
            .unwrap(),
        E::ListNotFound
    );
}

#[test]
fn claims_spend_the_token_allowance() {
    let d = Dao::new();
    d.token.decrease_mint_allowance(&d.cm.address, &998);
    let alice = Address::generate(&d.env);
    let (id, tree) = d.open(&[(&alice, 5)], 0, None);
    d.cm.claim(&id, &alice, &5, &2, &tree.proofs[0], &0);
    // The Token's AllowanceExceeded (7215) propagates.
    assert!(d
        .cm
        .try_claim(&id, &alice, &5, &1, &tree.proofs[0], &0)
        .is_err());
    assert_eq!(d.token.balance(&alice), 2);
}

#[test]
fn claims_need_the_claimer() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let (id, tree) = d.open(&[(&alice, 1)], 0, None);
    let stranger = Address::generate(&d.env);
    let args: Vec<Val> = (
        id,
        alice.clone(),
        1u128,
        1u32,
        tree.proofs[0].clone(),
        0i128,
    )
        .into_val(&d.env);
    d.env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &d.cm.address,
            fn_name: "claim",
            args,
            sub_invokes: &[],
        },
    }]);
    assert!(d
        .cm
        .try_claim(&id, &alice, &1, &1, &tree.proofs[0], &0)
        .is_err());
}

#[test]
fn the_dao_closes_a_setup_list_after_launch() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    // A free list the launch admin opens in Setup stays claimable after launch.
    let (id, tree) = d.open(&[(&alice, 5)], 0, None);
    d.launch();
    d.cm.claim(&id, &alice, &5, &1, &tree.proofs[0], &0);

    // The admin is now the Treasury: a proposal closes the list.
    d.env.ledger().set_timestamp(NOW + DAY);
    d.cm.close_list(&id);
    assert!(d.env.events().all().events().contains(
        &ListClosed {
            list_id: id,
            minted: 1,
            total: 100,
        }
        .to_xdr(&d.env, &d.cm.address)
    ));
    assert_eq!(d.env.auths()[0].0, d.treasury);
    assert_eq!(d.cm.get_list(&id).unwrap().expires_at, NOW + DAY);
    assert_eq!(
        d.cm.try_claim(&id, &alice, &5, &1, &tree.proofs[0], &0)
            .err()
            .unwrap()
            .unwrap(),
        E::ListExpired
    );
    assert_eq!(d.token.balance(&alice), 1);
    // Closing twice fails like any expired list.
    assert_eq!(
        d.cm.try_close_list(&id).err().unwrap().unwrap(),
        E::ListExpired
    );
}

#[test]
fn close_list_is_the_admins_and_spares_an_open_drive() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    assert_eq!(
        d.cm.try_close_list(&7).err().unwrap().unwrap(),
        E::ListNotFound
    );
    let (free, _) = d.open(&[(&alice, 1)], 0, None);
    let (drive, drive_tree) = d.open(&[(&alice, 1)], 10, terms(1));
    // The drive's refunds and release depend on it until launch.
    assert_eq!(
        d.cm.try_close_list(&drive).err().unwrap().unwrap(),
        E::AssuranceNotAllowed
    );

    // Only the admin (the launch admin in Setup) can close a list.
    let stranger = Address::generate(&d.env);
    let args: Vec<Val> = (free,).into_val(&d.env);
    d.env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &d.cm.address,
            fn_name: "close_list",
            args,
            sub_invokes: &[],
        },
    }]);
    assert!(d.cm.try_close_list(&free).is_err());
    d.env.mock_all_auths();
    d.cm.close_list(&free);
    assert_eq!(d.env.auths()[0].0, d.launch_admin);

    // After launch the drive's list can be closed like any other.
    d.fund(&alice, 10);
    d.cm.claim(&drive, &alice, &1, &1, &drive_tree.proofs[0], &10);
    d.launch();
    d.cm.close_list(&drive);
}

// ============================================================================
// The assurance list
// ============================================================================

#[test]
fn a_met_drive_launches_and_the_escrow_moves_to_the_treasury() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let bob = Address::generate(&d.env);
    let carol = Address::generate(&d.env);
    for who in [&alice, &bob, &carol] {
        d.fund(who, 1_000);
    }
    let (id, tree) = d.open(&[(&alice, 2), (&bob, 1), (&carol, 1)], 10, terms(2));
    assert_eq!(d.cm.assurance_list(), Some(id));
    assert_eq!(d.cm.assurance_state(&id), AssuranceState::Open);

    d.cm.claim(&id, &alice, &2, &1, &tree.proofs[0], &10);
    d.cm.claim(&id, &alice, &2, &1, &tree.proofs[0], &10);
    // A partial claimer counts once.
    assert_eq!(d.cm.assurance_state(&id), AssuranceState::Open);
    d.cm.claim(&id, &bob, &1, &1, &tree.proofs[1], &10);
    assert_eq!(d.cm.assurance_state(&id), AssuranceState::Met);
    assert_eq!(d.balance(&d.cm.address), 30);
    assert_eq!(d.cm.get_claim(&id, &alice).escrowed, 20);
    assert_eq!(
        d.cm.try_refund(&id, &alice).err().unwrap().unwrap(),
        E::NotFailed
    );
    assert_eq!(
        d.cm.try_release(&id).err().unwrap().unwrap(),
        E::TokenNotLive
    );

    d.launch();
    // Events of the last call: the ClaimMinter's launch.
    let released = d.env.events().all();
    assert!(released.events().contains(
        &crate::ClaimMinterLaunched {
            treasury: d.treasury.clone(),
        }
        .to_xdr(&d.env, &d.cm.address)
    ));
    assert_eq!(d.balance(&d.treasury), 30);
    assert_eq!(d.balance(&d.cm.address), 0);
    assert!(released.events().contains(
        &EscrowReleased {
            list_id: id,
            treasury: d.treasury.clone(),
            amount: 30,
        }
        .to_xdr(&d.env, &d.cm.address)
    ));
    // Live past the deadline is never Failed; later claims pay the Treasury.
    d.env.ledger().set_timestamp(NOW + 20 * DAY);
    assert_eq!(d.cm.assurance_state(&id), AssuranceState::Met);
    d.cm.claim(&id, &carol, &1, &1, &tree.proofs[2], &10);
    assert_eq!(d.balance(&d.treasury), 40);
    assert_eq!(d.cm.release(&id), 0);
    assert_eq!(
        d.cm.try_refund(&id, &alice).err().unwrap().unwrap(),
        E::NotFailed
    );
}

#[test]
fn a_missed_deadline_fails_the_drive_and_refunds_pay_out() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let bob = Address::generate(&d.env);
    d.fund(&alice, 100);
    let (id, tree) = d.open(&[(&alice, 3), (&bob, 1)], 10, terms(2));
    d.cm.claim(&id, &alice, &3, &3, &tree.proofs[0], &10);
    assert_eq!(d.balance(&alice), 70);

    d.env.ledger().set_timestamp(NOW + 10 * DAY + 1);
    assert_eq!(d.cm.assurance_state(&id), AssuranceState::Failed);
    assert_eq!(
        d.cm.try_claim(&id, &bob, &1, &1, &tree.proofs[1], &10)
            .err()
            .unwrap()
            .unwrap(),
        E::AssuranceFailed
    );
    // Anyone may trigger a refund; it pays the claimer.
    assert_eq!(d.cm.refund(&id, &alice), 30);
    let refunded = d.env.events().all();
    assert_eq!(d.balance(&alice), 100);
    assert_eq!(
        refunded.events().last().unwrap(),
        &Refunded {
            list_id: id,
            claimer: alice.clone(),
            amount: 30,
        }
        .to_xdr(&d.env, &d.cm.address)
    );
    assert_eq!(
        d.cm.try_refund(&id, &alice).err().unwrap().unwrap(),
        E::NothingToRefund
    );
    assert_eq!(d.cm.get_list(&id).unwrap().escrow, 0);
}

#[test]
fn a_met_drive_that_misses_its_deadline_also_fails() {
    // Eng review R1: a launch blocked by a taken slug, a paused factory or a
    // revoked hash still ends in refunds.
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    d.fund(&alice, 100);
    let (id, tree) = d.open(&[(&alice, 1)], 10, terms(1));
    d.cm.claim(&id, &alice, &1, &1, &tree.proofs[0], &10);
    assert_eq!(d.cm.assurance_state(&id), AssuranceState::Met);
    d.env.ledger().set_timestamp(NOW + 10 * DAY + 1);
    assert_eq!(d.cm.assurance_state(&id), AssuranceState::Failed);
    assert_eq!(d.cm.refund(&id, &alice), 10);
}

/// `launch` releases the escrow only for a Met drive before its deadline,
/// whatever the Manager decided (MED-1): an Open drive and a Met drive past
/// its deadline are refused with `AssuranceNotMet`, and nothing moves.
#[test]
fn launch_releases_escrow_only_for_a_met_drive() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let bob = Address::generate(&d.env);
    d.fund(&alice, 100);
    d.fund(&bob, 100);
    let (id, tree) = d.open(&[(&alice, 1), (&bob, 1)], 10, terms(2));
    d.cm.claim(&id, &alice, &1, &1, &tree.proofs[0], &10);
    // Open: one claimer of two.
    d.token.launch(&d.treasury, &Vec::new(&d.env));
    assert_eq!(
        d.cm.try_launch(&d.treasury, &false).err().unwrap().unwrap(),
        E::AssuranceNotMet
    );
    assert_eq!(d.balance(&d.cm.address), 10);
    assert_eq!(d.cm.admin(), d.launch_admin);

    // Met, but past the deadline.
    let late = Dao::new();
    let alice = Address::generate(&late.env);
    late.fund(&alice, 100);
    let (late_id, late_tree) = late.open(&[(&alice, 1)], 10, terms(1));
    late.cm
        .claim(&late_id, &alice, &1, &1, &late_tree.proofs[0], &10);
    late.env.ledger().set_timestamp(NOW + 10 * DAY + 1);
    late.token.launch(&late.treasury, &Vec::new(&late.env));
    assert_eq!(
        late.cm
            .try_launch(&late.treasury, &false)
            .err()
            .unwrap()
            .unwrap(),
        E::AssuranceNotMet
    );
    assert_eq!(late.balance(&late.cm.address), 10);

    // Met at the deadline itself: the launch releases the escrow.
    let met = Dao::new();
    let alice = Address::generate(&met.env);
    met.fund(&alice, 100);
    let (met_id, met_tree) = met.open(&[(&alice, 1)], 10, terms(1));
    met.cm
        .claim(&met_id, &alice, &1, &1, &met_tree.proofs[0], &10);
    met.env.ledger().set_timestamp(NOW + 10 * DAY);
    met.launch();
    assert_eq!(met.balance(&met.treasury), 10);
    assert_eq!(met.cm.admin(), met.treasury);
}

#[test]
fn one_assurance_list_per_claim_minter() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    d.open(&[(&alice, 1)], 10, terms(1));
    let tree = Tree::new(&d.env, &[(&alice, 1)]);
    assert_eq!(
        d.cm.try_open_list(
            &tree.root,
            &uri(&d.env),
            &d.asset,
            &10,
            &(NOW + 30 * DAY),
            &10,
            &terms(1)
        )
        .err()
        .unwrap()
        .unwrap(),
        E::AssuranceExists
    );
    // A free list beside it is fine.
    d.open(&[(&alice, 1)], 0, None);
    assert_eq!(
        d.cm.try_assurance_state(&1).err().unwrap().unwrap(),
        E::NotAssurance
    );
}

// ============================================================================
// DaoModule: launch, handoff, payment asset, renewal keys
// ============================================================================

/// After the handoff, in Setup, nobody can open or close a list, and lists
/// without assurance terms take no claims (`ListsFrozen`, MED-2) until
/// launch; before the handoff the launch admin's free lists work.
#[test]
fn handoff_freezes_the_lists_until_launch() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let (free, free_tree) = d.open(&[(&alice, 2)], 0, None);
    d.cm.claim(&free, &alice, &2, &1, &free_tree.proofs[0], &0);
    d.cm.handoff(&d.treasury);
    assert_eq!(d.cm.admin(), d.treasury);
    assert_eq!(
        d.cm.try_claim(&free, &alice, &2, &1, &free_tree.proofs[0], &0)
            .err()
            .unwrap()
            .unwrap(),
        E::ListsFrozen
    );
    let tree = Tree::new(&d.env, &[(&alice, 1)]);
    let args: Vec<Val> = (
        tree.root.clone(),
        uri(&d.env),
        d.asset.clone(),
        0i128,
        NOW + DAY,
        10u32,
        Option::<AssuranceTerms>::None,
    )
        .into_val(&d.env);
    d.env.mock_auths(&[MockAuth {
        address: &d.launch_admin,
        invoke: &MockAuthInvoke {
            contract: &d.cm.address,
            fn_name: "open_list",
            args,
            sub_invokes: &[],
        },
    }]);
    assert!(d
        .cm
        .try_open_list(
            &tree.root,
            &uri(&d.env),
            &d.asset,
            &0,
            &(NOW + DAY),
            &10,
            &None
        )
        .is_err());
    d.env.mock_all_auths();
    assert_eq!(
        d.cm.try_handoff(&Address::generate(&d.env))
            .err()
            .unwrap()
            .unwrap(),
        E::TreasuryMismatch
    );
    d.launch();
    assert_eq!(d.cm.admin(), d.treasury);
    assert!(d.cm.try_handoff(&d.treasury).is_err());
    assert!(d.cm.try_launch(&d.treasury, &false).is_err());
    // Live: the free list claims again, until its own expiry.
    d.cm.claim(&free, &alice, &2, &1, &free_tree.proofs[0], &0);
    assert_eq!(d.cm.get_claim(&free, &alice).claimed, 2);
}

#[test]
fn launch_and_handoff_need_the_manager() {
    let d = Dao::new();
    for name in ["launch", "handoff"] {
        let args: Vec<Val> = if name == "launch" {
            (d.treasury.clone(), false).into_val(&d.env)
        } else {
            (d.treasury.clone(),).into_val(&d.env)
        };
        d.env.mock_auths(&[MockAuth {
            address: &d.launch_admin,
            invoke: &MockAuthInvoke {
                contract: &d.cm.address,
                fn_name: name,
                args,
                sub_invokes: &[],
            },
        }]);
        let r = if name == "launch" {
            d.cm.try_launch(&d.treasury, &false).is_err()
        } else {
            d.cm.try_handoff(&d.treasury).is_err()
        };
        assert!(r, "{name} must need the Manager");
    }
    assert_eq!(d.cm.admin(), d.launch_admin);
}

#[test]
fn payment_asset_and_renewal_keys() {
    let d = Dao::new();
    assert_eq!(d.cm.payment_asset(), d.asset);
    let alice = Address::generate(&d.env);
    for _ in 0..3 {
        d.open(&[(&alice, 1)], 0, None);
    }
    let first = d.cm.renewal_keys(&0, &2);
    assert_eq!(first.next_cursor, Some(2));
    assert_eq!(first.assets, vec![&d.env, d.asset.clone()]);
    let last = d.cm.renewal_keys(&2, &2);
    assert_eq!(last.next_cursor, None);
    let encoded = |page: &common::modules::RenewalPage| {
        let mut vals: Vec<Val> = Vec::new(&d.env);
        for (key, persistent) in page.keys.iter() {
            assert!(persistent);
            vals.push_back(key);
        }
        vals.to_xdr(&d.env)
    };
    let expect = |ids: &[u32]| {
        let mut vals: Vec<Val> = Vec::new(&d.env);
        for id in ids {
            vals.push_back(common::ns(&d.env, crate::ClaimsKey::List(*id)).into_val(&d.env));
        }
        vals.to_xdr(&d.env)
    };
    assert_eq!(encoded(&first), expect(&[0, 1]));
    assert_eq!(encoded(&last), expect(&[2]));
    // The listed keys are the entries the lists live in.
    d.env.as_contract(&d.cm.address, || {
        assert!(d
            .env
            .storage()
            .persistent()
            .has(&common::ns(&d.env, crate::ClaimsKey::List(2))));
    });
}

/// The sweep stops paying for a list once it has expired or been closed
/// (S-05), except the assurance list, which may hold escrow that refunds
/// need. `renewal_keys` reads only instance storage; lists opened before
/// expiries were tracked are always listed.
#[test]
fn renewal_keys_skip_dead_lists_but_keep_the_drive() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    d.fund(&alice, 100);
    let ids = |page: common::modules::RenewalPage| {
        let mut out = std::vec::Vec::new();
        for (key, _) in page.keys.iter() {
            for id in 0..10u32 {
                let k: Val = common::ns(&d.env, crate::ClaimsKey::List(id)).into_val(&d.env);
                if k.to_xdr(&d.env) == key.to_xdr(&d.env) {
                    out.push(id);
                }
            }
        }
        out
    };
    let (closed, _) = d.open(&[(&alice, 1)], 0, None); // 0
    let (_short, _) = d.open(&[(&alice, 1)], 0, None); // 1, expires in 30 days
    let (drive, tree) = d.open(&[(&alice, 1)], 10, terms(2)); // 2
    d.cm.claim(&drive, &alice, &1, &1, &tree.proofs[0], &10);
    assert_eq!(ids(d.cm.renewal_keys(&0, &200)), std::vec![0, 1, 2]);

    // A closed list is dead at once.
    d.cm.close_list(&closed);
    assert_eq!(ids(d.cm.renewal_keys(&0, &200)), std::vec![1, 2]);

    // Past every expiry: the free list is dead; the failed drive still holds
    // escrow for its refund, so it stays.
    d.env.ledger().set_timestamp(NOW + 30 * DAY);
    assert_eq!(d.cm.assurance_state(&drive), AssuranceState::Failed);
    assert_eq!(d.cm.get_list(&drive).unwrap().escrow, 10);
    assert_eq!(ids(d.cm.renewal_keys(&0, &200)), std::vec![2]);

    // A new list is listed, and opening it forgets the expired ones.
    let fresh = d.cm.open_list(
        &Tree::new(&d.env, &[(&alice, 1)]).root,
        &uri(&d.env),
        &d.asset,
        &0,
        &(NOW + 60 * DAY),
        &10,
        &None,
    ); // 3
    assert_eq!(ids(d.cm.renewal_keys(&0, &200)), std::vec![2, fresh]);
    d.env.as_contract(&d.cm.address, || {
        let open = crate::storage::open_list_expiries(&d.env);
        assert_eq!(open.len(), 1);
        assert_eq!(open.get(fresh), Some(NOW + 60 * DAY));
    });
    // Pages still cover the id space, whatever they leave out.
    let first = d.cm.renewal_keys(&0, &2);
    assert_eq!(first.next_cursor, Some(2));
    assert!(first.keys.is_empty());

    // Lists opened before this code tracked expiries are always listed.
    d.env.as_contract(&d.cm.address, || {
        d.env.storage().instance().set(
            &common::ns(&d.env, crate::ClaimsKey::ExpiryTrackedFrom),
            &2u32,
        );
    });
    assert_eq!(ids(d.cm.renewal_keys(&0, &200)), std::vec![0, 1, 2, 3]);
}

/// The tracked expiries are capped at `MAX_TRACKED_OPEN_LISTS` open lists. A
/// list opened while that many are open is not tracked, and it and every
/// later list are always swept, so no open list is left out; tracked lists
/// that are closed or have expired are still left out, and the assurance list
/// is always kept.
#[test]
fn renewal_keys_keep_every_open_list_once_tracking_is_full() {
    use crate::MAX_TRACKED_OPEN_LISTS;
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let ids = |page: common::modules::RenewalPage| {
        let mut out = std::vec::Vec::new();
        for (key, _) in page.keys.iter() {
            for id in 0..40u32 {
                let k: Val = common::ns(&d.env, crate::ClaimsKey::List(id)).into_val(&d.env);
                if k.to_xdr(&d.env) == key.to_xdr(&d.env) {
                    out.push(id);
                }
            }
        }
        out
    };
    let root = Tree::new(&d.env, &[(&alice, 1)]).root;
    let long = || {
        d.cm.open_list(
            &root,
            &uri(&d.env),
            &d.asset,
            &0,
            &(NOW + 60 * DAY),
            &10,
            &None,
        )
    };
    let tracking = || {
        d.env.as_contract(&d.cm.address, || {
            (
                crate::storage::open_list_expiries(&d.env).len(),
                crate::storage::untracked_from(&d.env),
            )
        })
    };
    let (drive, _) = d.open(&[(&alice, 1)], 10, terms(2)); // 0
    let (closed, _) = d.open(&[(&alice, 1)], 0, None); // 1
    d.cm.close_list(&closed);
    let (short, _) = d.open(&[(&alice, 1)], 0, None); // 2, expires in 30 days
                                                      // The drive, the short list and 30 long ones fill the map.
    for _ in 0..30 {
        long();
    }
    assert_eq!(MAX_TRACKED_OPEN_LISTS, 32);
    assert_eq!(tracking(), (MAX_TRACKED_OPEN_LISTS, None));
    // The 33rd and 34th open lists are not tracked.
    let over = long(); // 33
    let after = long(); // 34
    assert_eq!(tracking(), (MAX_TRACKED_OPEN_LISTS, Some(over)));
    let open: std::vec::Vec<u32> = (0..=after).filter(|id| *id != closed).collect();
    assert_eq!(ids(d.cm.renewal_keys(&0, &200)), open);

    // Past the short list's expiry: it is left out, the failed drive is kept
    // for its refunds, and the untracked lists stay.
    d.env.ledger().set_timestamp(NOW + 30 * DAY);
    let kept: std::vec::Vec<u32> = open.iter().copied().filter(|id| *id != short).collect();
    assert!(kept.contains(&drive) && kept.contains(&over) && kept.contains(&after));
    assert_eq!(ids(d.cm.renewal_keys(&0, &200)), kept);

    // A list opened after the map filled is always swept, even once there is
    // room again (the drive and the short list have expired), and even
    // after it is closed.
    let later = long(); // 35
    assert_eq!(tracking(), (MAX_TRACKED_OPEN_LISTS - 2, Some(over)));
    d.cm.close_list(&later);
    assert!(ids(d.cm.renewal_keys(&0, &200)).contains(&later));
}

// ============================================================================
// Upgrades
// ============================================================================

#[test]
fn the_dao_admin_upgrades_to_an_approved_hash() {
    use common::testutils::empty_wasm;
    let d = Dao::new();
    assert_eq!(d.cm.version(), String::from_str(&d.env, "0.1.0"));
    assert_eq!(d.cm.wasm_hash(), hash(&d.env));
    assert_eq!(d.cm.storage_version(), crate::STORAGE_VERSION);
    let to = empty_wasm(&d.env);
    assert_eq!(
        d.cm.try_upgrade(&hash(&d.env), &to).err().unwrap().unwrap(),
        common::CommonError::UpgradeNotApproved.into()
    );
    d.mgr.approve(&hash(&d.env), &to);
    d.mgr.register(&to, &String::from_str(&d.env, "0.2.0"));
    let args: Vec<Val> = (hash(&d.env), to.clone()).into_val(&d.env);
    let stranger = Address::generate(&d.env);
    d.env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &d.cm.address,
            fn_name: "upgrade",
            args,
            sub_invokes: &[],
        },
    }]);
    assert!(d.cm.try_upgrade(&hash(&d.env), &to).is_err());
    d.env.mock_all_auths();
    d.cm.upgrade(&hash(&d.env), &to);
    d.env.as_contract(&d.cm.address, || {
        assert_eq!(common::upgrade::current_hash(&d.env), to);
    });
}

/// `recovery_upgrade` checks the failed-drive rule itself (MED-1), so even a
/// hostile Manager cannot use it under an open or Met drive, a Live Token,
/// or before members have had `MIN_RECOVERY_REFUND_WINDOW` to refund.
#[test]
fn recovery_upgrade_is_the_managers_and_only_after_a_failed_drive() {
    use common::testutils::empty_wasm;
    let d = Dao::new();
    let to = empty_wasm(&d.env);
    d.mgr.approve(&hash(&d.env), &to);
    d.mgr.register(&to, &String::from_str(&d.env, "0.2.0"));
    let v2 = String::from_str(&d.env, "0.2.0");
    let refused = |dao: &Dao, error: soroban_sdk::Error| {
        let to = empty_wasm(&dao.env);
        let v2 = String::from_str(&dao.env, "0.2.0");
        assert_eq!(
            dao.cm
                .try_recovery_upgrade(&hash(&dao.env), &to, &v2)
                .err()
                .unwrap()
                .unwrap(),
            error
        );
        dao.env.as_contract(&dao.cm.address, || {
            assert_eq!(common::upgrade::current_hash(&dao.env), hash(&dao.env));
        });
    };

    // No drive, nothing to recover.
    refused(&d, E::NotAssurance.into());

    let alice = Address::generate(&d.env);
    let bob = Address::generate(&d.env);
    d.fund(&alice, 100);
    d.fund(&bob, 100);
    let (id, tree) = d.open(&[(&alice, 1), (&bob, 1)], 10, terms(2));
    d.cm.handoff(&d.treasury); // frozen, as `open_assurance` leaves it
    let deadline = NOW + 10 * DAY;

    // An open drive, then a Met one: either can still launch.
    refused(&d, E::NotFailed.into());
    d.cm.claim(&id, &alice, &1, &1, &tree.proofs[0], &10);
    d.cm.claim(&id, &bob, &1, &1, &tree.proofs[1], &10);
    assert_eq!(d.cm.assurance_state(&id), AssuranceState::Met);
    refused(&d, E::NotFailed.into());
    d.env.ledger().set_timestamp(deadline);
    refused(&d, E::NotFailed.into());

    // Failed, but members still have their week to refund.
    d.env.ledger().set_timestamp(deadline + 1);
    assert_eq!(d.cm.assurance_state(&id), AssuranceState::Failed);
    refused(&d, E::RecoveryTooEarly.into());
    d.env
        .ledger()
        .set_timestamp(deadline + crate::MIN_RECOVERY_REFUND_WINDOW);
    refused(&d, E::RecoveryTooEarly.into());
    d.env
        .ledger()
        .set_timestamp(deadline + crate::MIN_RECOVERY_REFUND_WINDOW + 1);

    // The launch admin cannot use it.
    let args: Vec<Val> = (hash(&d.env), to.clone(), v2.clone()).into_val(&d.env);
    d.env.mock_auths(&[MockAuth {
        address: &d.launch_admin,
        invoke: &MockAuthInvoke {
            contract: &d.cm.address,
            fn_name: "recovery_upgrade",
            args,
            sub_invokes: &[],
        },
    }]);
    assert!(d.cm.try_recovery_upgrade(&hash(&d.env), &to, &v2).is_err());
    d.env.mock_all_auths();
    // A stale `from` is refused; the Manager vouches for the target.
    assert_eq!(
        d.cm.try_recovery_upgrade(&to, &to, &v2)
            .err()
            .unwrap()
            .unwrap(),
        common::CommonError::HashMismatch.into()
    );
    d.cm.recovery_upgrade(&hash(&d.env), &to, &v2);
    d.env.as_contract(&d.cm.address, || {
        assert_eq!(common::upgrade::current_hash(&d.env), to);
    });

    // A Live Token: the drive cannot have failed, even if this module never
    // went Live with it.
    let launched = Dao::new();
    let to = empty_wasm(&launched.env);
    launched.mgr.approve(&hash(&launched.env), &to);
    let alice = Address::generate(&launched.env);
    launched.fund(&alice, 100);
    let (lid, ltree) = launched.open(&[(&alice, 1)], 10, terms(1));
    launched
        .cm
        .claim(&lid, &alice, &1, &1, &ltree.proofs[0], &10);
    launched.cm.handoff(&launched.treasury);
    launched
        .token
        .launch(&launched.treasury, &Vec::new(&launched.env));
    launched
        .env
        .ledger()
        .set_timestamp(deadline + crate::MIN_RECOVERY_REFUND_WINDOW + 1);
    refused(&launched, E::NotFailed.into());

    // Live modules never take it.
    let live = Dao::new();
    live.launch();
    let to = empty_wasm(&live.env);
    live.mgr.approve(&hash(&live.env), &to);
    refused(&live, common::CommonError::AlreadyLive.into());
}

/// The Manager has its own key (UPG-04): upgrades and `version` never decode
/// the config, so a release that changes the config layout can still
/// upgrade. A ClaimMinter built before the key existed falls back to the
/// config.
#[test]
fn upgrades_find_the_manager_without_the_config() {
    use common::testutils::empty_wasm;
    let d = Dao::new();
    let to = empty_wasm(&d.env);
    d.mgr.approve(&hash(&d.env), &to);
    d.mgr.register(&to, &String::from_str(&d.env, "0.2.0"));
    let config_key = common::ns(&d.env, crate::ClaimsKey::Config);
    let manager_key = common::ns(&d.env, crate::ClaimsKey::Manager);
    d.env.as_contract(&d.cm.address, || {
        let stored: Address = d.env.storage().instance().get(&manager_key).unwrap();
        assert_eq!(stored, d.mgr.address);
        // Without the key, the config answers.
        d.env.storage().instance().remove(&manager_key);
    });
    assert_eq!(d.cm.version(), String::from_str(&d.env, "0.1.0"));
    d.env.as_contract(&d.cm.address, || {
        d.env.storage().instance().set(&manager_key, &d.mgr.address);
        // A config this code cannot decode.
        d.env.storage().instance().set(&config_key, &7u32);
    });
    assert!(d.cm.try_get_config().is_err());
    assert_eq!(d.cm.version(), String::from_str(&d.env, "0.1.0"));
    d.cm.upgrade(&hash(&d.env), &to);
    d.env.as_contract(&d.cm.address, || {
        assert_eq!(common::upgrade::current_hash(&d.env), to);
    });
}

/// A drive opened before the `AssuranceDeadline` key existed is still
/// guarded: `recovery_upgrade` falls back to the list's own deadline.
#[test]
fn recovery_reads_the_deadline_from_an_older_drives_list() {
    use common::testutils::empty_wasm;
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    d.open(&[(&alice, 1)], 10, terms(1));
    d.cm.handoff(&d.treasury);
    d.env.as_contract(&d.cm.address, || {
        d.env
            .storage()
            .instance()
            .remove(&common::ns(&d.env, crate::ClaimsKey::AssuranceDeadline));
    });
    let to = empty_wasm(&d.env);
    d.mgr.approve(&hash(&d.env), &to);
    let v2 = String::from_str(&d.env, "0.2.0");
    let deadline = NOW + 10 * DAY;
    d.env.ledger().set_timestamp(deadline + 1);
    assert_eq!(
        d.cm.try_recovery_upgrade(&hash(&d.env), &to, &v2)
            .err()
            .unwrap()
            .unwrap(),
        E::RecoveryTooEarly.into()
    );
    d.env
        .ledger()
        .set_timestamp(deadline + crate::MIN_RECOVERY_REFUND_WINDOW + 1);
    d.cm.recovery_upgrade(&hash(&d.env), &to, &v2);
    d.env.as_contract(&d.cm.address, || {
        assert_eq!(common::upgrade::current_hash(&d.env), to);
    });
}

/// After an upgrade whose `migrate` has not run, every entry point that
/// changes state refuses with the ClaimMinter's own error, `refund` included,
/// while the reads keep answering.
#[test]
fn a_skipped_migration_halts_every_state_change() {
    use common::assert_fails_with;
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let (id, tree) = d.open(&[(&alice, 2)], 0, None);
    let stored = crate::STORAGE_VERSION - 1;
    common::testutils::set_stored_layout(&d.env, &d.cm.address, stored);
    let mismatch = E::StorageVersionMismatch;

    assert_fails_with!(mismatch, d.cm.try_launch(&d.treasury, &false));
    assert_fails_with!(mismatch, d.cm.try_handoff(&d.treasury));
    assert_fails_with!(
        mismatch,
        d.cm.try_open_list(
            &tree.root,
            &uri(&d.env),
            &d.asset,
            &0,
            &(NOW + 30 * DAY),
            &10,
            &None
        )
    );
    assert_fails_with!(mismatch, d.cm.try_close_list(&id));
    assert_fails_with!(
        mismatch,
        d.cm.try_claim(&id, &alice, &2, &1, &tree.proofs[0], &0)
    );
    assert_fails_with!(mismatch, d.cm.try_release(&id));
    assert_fails_with!(mismatch, d.cm.try_refund(&id, &alice));

    // The reads stay open.
    assert_eq!(d.cm.storage_version(), stored);
    assert!(d.cm.get_list(&id).is_some());
    assert_eq!(d.cm.next_list_id(), id + 1);
    assert_eq!(d.cm.admin(), d.launch_admin);
}

/// During a drive the admin is the Treasury, which cannot act before launch.
/// After a recovery upgrade to code with a newer layout, refunds wait only
/// for `migrate`, which anyone may call without authorization.
#[test]
fn after_a_failed_drive_anyone_migrates_and_refunds_pay_out() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    d.fund(&alice, 100);
    let (id, tree) = d.open(&[(&alice, 3)], 10, terms(1));
    d.cm.claim(&id, &alice, &3, &3, &tree.proofs[0], &10);
    d.cm.handoff(&d.treasury); // frozen, as `open_assurance` leaves it
    d.env.ledger().set_timestamp(NOW + 10 * DAY + 1);
    assert_eq!(d.cm.assurance_state(&id), AssuranceState::Failed);

    // The installed code expects a newer layout than the stored data.
    common::testutils::set_stored_layout(&d.env, &d.cm.address, crate::STORAGE_VERSION - 1);
    assert_eq!(
        d.cm.try_refund(&id, &alice).err().unwrap().unwrap(),
        E::StorageVersionMismatch
    );
    // No authorization at all: not the Treasury's, not the launch admin's.
    d.env.set_auths(&[]);
    d.cm.migrate();
    assert_eq!(d.cm.storage_version(), crate::STORAGE_VERSION);
    assert_eq!(d.cm.refund(&id, &alice), 30);
    assert_eq!(d.balance(&alice), 100);
}

#[test]
fn migrate_needs_a_newer_layout() {
    let d = Dao::new();
    assert_eq!(
        d.cm.try_migrate().err().unwrap().unwrap(),
        common::CommonError::NothingToMigrate.into()
    );
}

#[test]
fn entry_points_renew_the_instance() {
    use common::testutils::{advance_ledgers, instance_ttl};
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    let (id, tree) = d.open(&[(&alice, 2)], 0, None);
    d.cm.claim(&id, &alice, &2, &1, &tree.proofs[0], &0);
    let fresh = instance_ttl(&d.env, &d.cm.address);
    assert!(fresh >= common::ttl::INSTANCE_TTL_THRESHOLD);
    // Age it below the threshold; the next call renews it.
    advance_ledgers(&d.env, fresh - common::ttl::INSTANCE_TTL_THRESHOLD + 1);
    let aged = instance_ttl(&d.env, &d.cm.address);
    d.cm.handoff(&d.treasury);
    assert!(instance_ttl(&d.env, &d.cm.address) > aged);
}

#[test]
fn storage_keys_do_not_collide() {
    use common::testutils::{assert_keys_disjoint, common_key_shapes, key_shapes};
    let e = Env::default();
    // The ClaimMinter writes `common` keys beside its own.
    assert_keys_disjoint(&[
        (
            "ClaimsKey",
            key_shapes(&e, crate::storage::key_samples::all(&e)),
        ),
        ("common", common_key_shapes(&e)),
    ]);
}

// ============================================================================
// Shared merkle vectors (test-vectors/merkle-v1.json). The web's tree builder
// checks the same file in apps/web/src/lib/minter/tree.test.ts.
// ============================================================================

const VECTORS: &str = include_str!("../test-vectors/merkle-v1.json");

fn vectors() -> serde_json::Value {
    serde_json::from_str(VECTORS).unwrap()
}

fn text(value: &serde_json::Value) -> &str {
    value.as_str().unwrap()
}

fn unhex(hex: &str) -> std::vec::Vec<u8> {
    assert_eq!(hex.len() % 2, 0);
    (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
        .collect()
}

fn hash32(env: &Env, hex: &str) -> BytesN<32> {
    BytesN::from_array(env, &unhex(hex).try_into().unwrap())
}

fn amount(value: &serde_json::Value) -> u128 {
    text(value).parse().unwrap()
}

#[test]
fn the_contract_hashes_the_shared_leaf_vectors() {
    let env = Env::default();
    let v = vectors();
    assert_eq!(text(&v["format"]), "builder-stellar-merkle-v1");
    let leaves = v["leaves"].as_array().unwrap();
    for vector in leaves.iter().filter(|l| l["claimable"] == true) {
        let claimer = Address::from_str(&env, text(&vector["address"]));
        let xdr = claimer.clone().to_xdr(&env);
        let expected = unhex(text(&vector["scvalXdr"]));
        assert_eq!(
            xdr,
            Bytes::from_slice(&env, &expected),
            "{}",
            vector["name"]
        );
        assert_eq!(
            u64::from(xdr.len()) + 16,
            vector["preimageBytes"].as_u64().unwrap()
        );
        let n = amount(&vector["amount"]);
        let want = hash32(&env, text(&vector["leaf"]));
        assert_eq!(common::merkle::leaf_hash(&env, &claimer, n), want);
        // The test's own copy of the rule agrees.
        assert_eq!(leaf(&env, &claimer, n), want);
    }
    // Both claimer kinds and the largest amount are covered.
    assert!(leaves.iter().any(|l| text(&l["address"]).starts_with('G')));
    assert!(leaves.iter().any(|l| text(&l["address"]).starts_with('C')));
    assert!(leaves
        .iter()
        .any(|l| amount(&l["amount"]) == u128::MAX && l["claimable"] == true));
}

#[test]
fn the_contract_accepts_the_web_builders_proofs() {
    // The tree in the vectors was built by the web's `buildClaimTree` (sorted
    // leaves, an odd node carried up a level), with G and C claimers.
    let d = Dao::new();
    let v = vectors();
    let tree = &v["tree"];
    let claims = tree["claims"].as_array().unwrap();
    let root = hash32(&d.env, text(&tree["merkleRoot"]));
    let total: u128 = claims.iter().map(|c| amount(&c["amount"])).sum();
    let id = d.cm.open_list(
        &root,
        &uri(&d.env),
        &d.asset,
        &0,
        &(NOW + DAY),
        &(total as u32),
        &None,
    );
    for c in claims {
        let address = text(&c["address"]);
        let claimer = Address::from_str(&d.env, address);
        let n = amount(&c["amount"]);
        let mut proof: Vec<BytesN<32>> = Vec::new(&d.env);
        for sibling in tree["proofs"][address].as_array().unwrap() {
            proof.push_back(hash32(&d.env, text(sibling)));
        }
        // Another amount does not verify; the leaf's own amount does.
        assert_eq!(
            d.cm.try_claim(&id, &claimer, &(n + 1), &1, &proof, &0)
                .err()
                .unwrap()
                .unwrap(),
            E::MerkleProofInvalid
        );
        d.cm.claim(&id, &claimer, &n, &1, &proof, &0);
        assert_eq!(d.cm.get_claim(&id, &claimer).claimed, 1);
    }
    assert_eq!(d.cm.get_list(&id).unwrap().claimers, claims.len() as u32);
}

/// A muxed address gives a 64-byte leaf preimage, the length of a node's.
/// The contract never hashes one: `claim` takes an `Address`, and a muxed
/// address does not convert to one, so the call fails before the function
/// body runs. Account and contract leaves hash 60 and 56 bytes.
#[test]
fn a_muxed_address_leaf_is_node_sized_but_can_never_be_claimed() {
    let d = Dao::new();
    let env = &d.env;
    let v = vectors();
    let vector = v["leaves"]
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["claimable"] == false)
        .unwrap();
    let muxed = MuxedAddress::from_str(env, text(&vector["address"]));
    assert_eq!(muxed.id(), Some(1234));

    // The muxed leaf: 48 bytes of address XDR plus the amount is 64 bytes.
    let xdr = muxed.to_val().to_xdr(env);
    assert_eq!(
        xdr,
        Bytes::from_slice(env, &unhex(text(&vector["scvalXdr"])))
    );
    let mut preimage = xdr.clone();
    preimage.extend_from_array(&amount(&vector["amount"]).to_be_bytes());
    assert_eq!(preimage.len(), 64);
    let muxed_leaf: BytesN<32> = env.crypto().sha256(&preimage).into();
    assert_eq!(muxed_leaf, hash32(env, text(&vector["leaf"])));
    // An account or contract leaf is never node-sized.
    let account = muxed.address();
    let contract = Address::generate(env);
    assert_eq!(account.clone().to_xdr(env).len() + 16, 60);
    assert_eq!(contract.to_xdr(env).len() + 16, 56);

    // A list whose root is the muxed leaf: the proof is empty.
    let id = d.cm.open_list(
        &muxed_leaf,
        &uri(env),
        &d.asset,
        &0,
        &(NOW + DAY),
        &10,
        &None,
    );
    // The same raw call, once with the account's `Address` and once with the
    // muxed address as the claimer.
    let raw_claim = |claimer: Val| {
        let args: Vec<Val> = vec![
            env,
            id.into_val(env),
            claimer,
            1u128.into_val(env),
            1u32.into_val(env),
            Vec::<BytesN<32>>::new(env).into_val(env),
            0i128.into_val(env),
        ];
        env.try_invoke_contract::<Vec<u32>, soroban_sdk::Error>(
            &d.cm.address,
            &Symbol::new(env, "claim"),
            args,
        )
    };
    // The account reaches the proof check: its 60-byte leaf is not the root.
    assert_eq!(
        raw_claim(account.to_val()).err().unwrap().unwrap(),
        soroban_sdk::Error::from_contract_error(E::MerkleProofInvalid as u32)
    );
    // A muxed address does not convert to an `Address` at all ...
    assert!(Address::try_from_val(env, &muxed.to_val()).is_err());
    // ... so the call with it fails at that conversion, before the function
    // body (and its contract errors) can run, and no leaf is hashed.
    let refused = raw_claim(muxed.to_val()).err().unwrap().unwrap();
    assert!(!refused.is_type(soroban_sdk::xdr::ScErrorType::Contract));
}

// ============================================================================
// Known behaviour, documented in docs/SECURITY_MODEL.md
// ============================================================================

/// One allowance serves every list, but during a drive only the drive draws
/// on it (MED-2): a free Setup list is claimable before the drive opens,
/// paused (`ListsFrozen`) while the admin is the Treasury in Setup, and open
/// again after launch. Nobody can add allowance until launch.
#[test]
fn free_lists_pause_during_a_drive_and_keep_its_allowance() {
    let d = Dao::new();
    d.token.decrease_mint_allowance(&d.cm.address, &1_000);
    d.token.increase_mint_allowance(&d.cm.address, &1);
    let alice = Address::generate(&d.env);
    let bob = Address::generate(&d.env);
    d.fund(&bob, 100);
    // A free list: founders claim from it before the drive opens.
    let (free, free_tree) = d.open(&[(&alice, 3)], 0, None);
    d.cm.claim(&free, &alice, &3, &1, &free_tree.proofs[0], &0);
    assert_eq!(d.token.mint_allowance(&d.cm.address), 0);
    // The drive, as `open_assurance` opens it: the list, an allowance of its
    // total, and the freeze.
    let tree = Tree::new(&d.env, &[(&bob, 3)]);
    let drive = d.cm.open_list(
        &tree.root,
        &uri(&d.env),
        &d.asset,
        &10,
        &(NOW + 30 * DAY),
        &3,
        &terms(1),
    );
    d.token.increase_mint_allowance(&d.cm.address, &3);
    d.cm.handoff(&d.treasury);

    // The free list is paused; the drive's allowance is the drive's.
    assert_eq!(
        d.cm.try_claim(&free, &alice, &3, &2, &free_tree.proofs[0], &0)
            .err()
            .unwrap()
            .unwrap(),
        E::ListsFrozen
    );
    d.cm.claim(&drive, &bob, &3, &3, &tree.proofs[0], &10);
    assert_eq!(d.cm.get_list(&drive).unwrap().minted, 3);
    assert_eq!(d.token.mint_allowance(&d.cm.address), 0);

    // After launch the free list reopens, within whatever allowance the DAO
    // grants it.
    d.launch();
    d.token.increase_mint_allowance(&d.cm.address, &2);
    d.cm.claim(&free, &alice, &3, &2, &free_tree.proofs[0], &0);
    assert_eq!(d.cm.get_claim(&free, &alice).claimed, 3);
}

/// A refund goes only to the address that paid. While that address can't
/// receive the asset (here the asset's issuer deauthorized it), the refund
/// fails and the payment stays in escrow; no call sends it elsewhere.
#[test]
fn a_refund_waits_for_the_claimer_who_paid() {
    let d = Dao::new();
    let alice = Address::generate(&d.env);
    d.fund(&alice, 100);
    let (id, tree) = d.open(&[(&alice, 3)], 10, terms(2));
    d.cm.claim(&id, &alice, &3, &3, &tree.proofs[0], &10);
    d.env.ledger().set_timestamp(NOW + 10 * DAY + 1);
    assert_eq!(d.cm.assurance_state(&id), AssuranceState::Failed);

    d.sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    let admin = StellarAssetClient::new(&d.env, &d.asset);
    admin.set_authorized(&alice, &false);
    assert!(d.cm.try_refund(&id, &alice).is_err());
    assert_eq!(d.cm.get_claim(&id, &alice).escrowed, 30);
    assert_eq!(d.cm.get_list(&id).unwrap().escrow, 30);
    assert_eq!(d.balance(&d.cm.address), 30);

    admin.set_authorized(&alice, &true);
    assert_eq!(d.cm.refund(&id, &alice), 30);
    assert_eq!(d.balance(&alice), 100);
}

/// Assets sent to the ClaimMinter outside `claim` are in no list's escrow:
/// `release` and `refund` move only recorded escrow, and no other function
/// moves assets, so such transfers stay here.
#[test]
fn assets_sent_directly_stay_in_the_claim_minter() {
    let launched = Dao::new();
    let failed = Dao::new();
    for d in [&launched, &failed] {
        let alice = Address::generate(&d.env);
        let stranger = Address::generate(&d.env);
        d.fund(&alice, 100);
        d.fund(&stranger, 7);
        let (id, tree) = d.open(&[(&alice, 1)], 10, terms(1));
        d.cm.claim(&id, &alice, &1, &1, &tree.proofs[0], &10);
        TokenClient::new(&d.env, &d.asset).transfer(&stranger, &d.cm.address, &7);
        assert_eq!(d.balance(&d.cm.address), 17);
        if core::ptr::eq(d, &launched) {
            d.launch();
            assert_eq!(d.balance(&d.treasury), 10);
            assert_eq!(d.cm.release(&id), 0);
        } else {
            d.env.ledger().set_timestamp(NOW + 10 * DAY + 1);
            assert_eq!(d.cm.refund(&id, &alice), 10);
            assert_eq!(
                d.cm.try_refund(&id, &stranger).err().unwrap().unwrap(),
                E::NothingToRefund
            );
        }
        assert_eq!(d.balance(&d.cm.address), 7);
        assert_eq!(d.cm.get_list(&id).unwrap().escrow, 0);
    }
}

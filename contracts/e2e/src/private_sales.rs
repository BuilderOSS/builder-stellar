//! Private sales end to end on the real contracts
//! (docs/designs/private-sales.md, Success Criteria): a locked tribe whose
//! Marketplace is a transfer agent, with an invite list on its Auction and
//! resales and a members-only pool. Only approved wallets bid and buy;
//! members resell to invited wallets without approving anyone; an Open
//! resale gate stops new listings again.

use super::locked::{locked, locked_factory};
use super::*;
use common::gate::{AllowlistGate, SaleGate};
use common::modules::TokenSettings;

const LOCKED_ONLY: TokenSettings = TokenSettings {
    transfers_locked: true,
    members_only_delegation: false,
    dao_recovery: false,
};

type Proof = Vec<BytesN<32>>;

/// An allowlist of `a` and `b` (leaves `(address, 1)`) and each one's proof.
fn invite_list(e: &Env, a: &Address, b: &Address) -> (SaleGate, Proof, Proof) {
    let la = common::merkle::leaf_hash(e, a, 1);
    let lb = common::merkle::leaf_hash(e, b, 1);
    let gate = SaleGate::Allowlist(AllowlistGate {
        root: common::merkle::node_hash(e, &la, &lb),
        tree_uri: String::from_str(e, "ipfs://bafyinvited"),
    });
    (gate, vec![e, lb], vec![e, la])
}

#[test]
fn a_private_tribe_admits_only_approved_wallets() {
    let f = locked_factory(LOCKED_ONLY, &["marketplace"]);
    let e = &f.e;
    let token = DaoTokenContractClient::new(e, &f.dao.token);
    let auction = DaoAuctionContractClient::new(e, &f.auction());
    let market = MarketplaceContractClient::new(e, &f.marketplace());
    let sac = StellarAssetClient::new(e, &f.payment.address());
    let invited_a = Address::generate(e);
    let invited_b = Address::generate(e);
    let outsider = Address::generate(e);
    for who in [&invited_a, &invited_b, &outsider] {
        sac.mint(who, &1_000_000_000);
    }
    let (gate, proof_a, proof_b) = invite_list(e, &invited_a, &invited_b);
    let none: Proof = vec![e];

    // Setup: the launch admin gates bids and resales before launch.
    auction.set_gate(&gate);
    market.set_resale_gate(&gate);
    f.manager.launch_dao(
        &f.dao.token,
        &manager::LaunchConfig {
            launch_auction: true,
            launch_marketplace: true,
        },
    );
    assert_eq!(auction.gate(), gate);

    // Auction: the outsider is refused before paying; an invited wallet wins.
    let lot = auction.get_auction();
    let blank = String::from_str(e, "");
    assert_eq!(
        auction.try_create_bid(&outsider, &lot.token_id, &10_000_000, &blank, &none),
        Err(Ok(auction::AuctionError::NotOnAllowlist.into()))
    );
    assert_eq!(sac.balance(&outsider), 1_000_000_000);
    auction.create_bid(&invited_a, &lot.token_id, &10_000_000, &blank, &proof_a);
    e.ledger().with_mut(|l| {
        l.timestamp += 400;
        l.sequence_number += 10;
    });
    auction.settle_and_create_new();
    let won = u32::try_from(lot.token_id).unwrap();
    assert_eq!(token.owner_of(&won), invited_a);

    // A members-only pool: the outsider is refused, the new member buys.
    token.increase_mint_allowance(&market.address, &2);
    let pool = market.open_pool(
        &1_000,
        &f.payment.address(),
        &(e.ledger().timestamp() + 86_400),
        &2,
        &1,
        &2,
        &3_600,
        &SaleGate::Holders,
    );
    market.restock(&pool);
    let picked = market.pool_stock(&pool, &0).get(0).unwrap();
    assert_eq!(
        market.try_buy_from_pool(&pool, &0, &picked, &outsider, &1_000, &none),
        Err(Ok(marketplace::MarketplaceError::NotAHolder.into()))
    );
    market.buy_from_pool(&pool, &0, &picked, &invited_a, &1_000, &none);
    assert_eq!(token.owner_of(&picked), invited_a);

    // Resale on a locked tribe: the member lists with their own signature
    // alone (no approval), through the Marketplace's agent path.
    let expires = e.ledger().timestamp() + 5_000;
    e.mock_auths(&[MockAuth {
        address: &invited_a,
        invoke: &MockAuthInvoke {
            contract: &market.address,
            fn_name: "list",
            args: vec![
                e,
                won.into_val(e),
                invited_a.into_val(e),
                500_i128.into_val(e),
                expires.into_val(e),
                250_u32.into_val(e),
                f.payment.address().into_val(e),
            ],
            sub_invokes: &[MockAuthInvoke {
                contract: &f.dao.token,
                fn_name: "agent_transfer",
                args: vec![
                    e,
                    market.address.into_val(e),
                    invited_a.into_val(e),
                    market.address.into_val(e),
                    won.into_val(e),
                ],
                sub_invokes: &[],
            }],
        },
    }]);
    market.list(&won, &invited_a, &500, &expires, &250, &f.payment.address());
    e.mock_all_auths();
    assert_eq!(token.owner_of(&won), market.address);
    assert_eq!(token.get_votes(&invited_a), 1);

    // Only an invited wallet buys it; its vote moves with it.
    assert_eq!(
        market.try_buy(&won, &outsider, &500, &none),
        Err(Ok(marketplace::MarketplaceError::NotOnAllowlist.into()))
    );
    market.buy(&won, &invited_b, &500, &proof_b);
    assert_eq!(token.owner_of(&won), invited_b);
    assert_eq!(token.get_votes(&invited_b), 1);

    // Holder-to-holder transfers stay locked.
    assert_eq!(
        token
            .try_transfer(&invited_b, &outsider, &won)
            .err()
            .unwrap()
            .unwrap(),
        locked()
    );

    // An Open resale gate stops new listings on a locked tribe: the Token
    // refuses the approval path.
    market.set_resale_gate(&SaleGate::Open);
    assert!(market
        .try_list(
            &won,
            &invited_b,
            &500,
            &(e.ledger().timestamp() + 5_000),
            &250,
            &f.payment.address()
        )
        .is_err());
    assert_eq!(token.owner_of(&won), invited_b);
}

/// A Marketplace that is not a transfer agent cannot list on a locked tribe,
/// gate or not: the gate never grants a power the DAO did not vote for.
#[test]
fn a_gate_alone_does_not_open_resales_on_a_locked_tribe() {
    let f = locked_factory(LOCKED_ONLY, &[]);
    let e = &f.e;
    let market = MarketplaceContractClient::new(e, &f.marketplace());
    let token = DaoTokenContractClient::new(e, &f.dao.token);
    market.set_resale_gate(&SaleGate::Holders);
    f.manager.launch_dao(
        &f.dao.token,
        &manager::LaunchConfig {
            launch_auction: false,
            launch_marketplace: true,
        },
    );
    let founder_token = 0u32;
    assert!(market
        .try_list(
            &founder_token,
            &f.deployer,
            &500,
            &(e.ledger().timestamp() + 5_000),
            &250,
            &f.payment.address()
        )
        .is_err());
    assert_eq!(token.owner_of(&founder_token), f.deployer);
}

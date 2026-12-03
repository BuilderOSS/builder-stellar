//! Sale gates: who may bid in an Auction, buy from a quick-buy pool, or buy
//! a resale (docs/designs/private-sales.md).
//!
//! A gate is checked only on the way in (`create_bid`, `buy_from_pool`,
//! `buy`). No exit (a refund, settlement, cancellation, expiry, sweep)
//! reads it, so changing a gate never traps anyone's money or token.

use soroban_sdk::{contracttype, Address, BytesN, Env, String, Symbol, Vec};

use crate::clients::NftClient;

/// Who may acquire a membership through a module.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum SaleGate {
    /// Anyone (the default; an absent gate key reads as this).
    Open,
    /// Only a wallet that already holds at least one token.
    Holders,
    /// Only a wallet in the published allowlist tree.
    Allowlist(AllowlistGate),
}

/// An allowlist: the root of a `merkle-v1` tree whose leaves are
/// `(address, 1)`, and the `ipfs://` URI of the published tree.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AllowlistGate {
    pub root: BytesN<32>,
    pub tree_uri: String,
}

/// Why a gate refused a wallet.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum GateRefusal {
    /// `Holders`: the wallet holds no token.
    NotAHolder,
    /// `Allowlist`: the proof does not lead from the wallet's leaf to the root.
    NotOnAllowlist,
}

impl SaleGate {
    /// Whether the gate's settings are well formed: an allowlist needs a
    /// non-zero root and a valid `ipfs://` tree URI.
    pub fn is_valid(&self) -> bool {
        match self {
            SaleGate::Open | SaleGate::Holders => true,
            SaleGate::Allowlist(list) => {
                list.root.to_array() != [0u8; 32]
                    && crate::merkle::is_valid_tree_uri(&list.tree_uri)
            }
        }
    }

    /// Whether `buyer` passes the gate. `proof` is read only for an
    /// allowlist (pass an empty vector otherwise). `token` is the DAO's
    /// Token, read only for `Holders`.
    pub fn check(
        &self,
        e: &Env,
        token: &Address,
        buyer: &Address,
        proof: &Vec<BytesN<32>>,
    ) -> Result<(), GateRefusal> {
        match self {
            SaleGate::Open => Ok(()),
            SaleGate::Holders => {
                if NftClient::new(e, token).balance(buyer) > 0 {
                    Ok(())
                } else {
                    Err(GateRefusal::NotAHolder)
                }
            }
            SaleGate::Allowlist(list) => {
                if crate::merkle::verify(
                    e,
                    buyer,
                    crate::merkle::ALLOWLIST_LEAF_AMOUNT,
                    proof,
                    &list.root,
                ) {
                    Ok(())
                } else {
                    Err(GateRefusal::NotOnAllowlist)
                }
            }
        }
    }

    /// `open`, `holders` or `allowlist`, for events.
    pub fn kind(&self, e: &Env) -> Symbol {
        Symbol::new(
            e,
            match self {
                SaleGate::Open => "open",
                SaleGate::Holders => "holders",
                SaleGate::Allowlist(_) => "allowlist",
            },
        )
    }

    /// Whether the gate admits anyone.
    pub fn is_open(&self) -> bool {
        matches!(self, SaleGate::Open)
    }

    /// The allowlist root, or 32 zero bytes for the other kinds (events).
    pub fn root(&self, e: &Env) -> BytesN<32> {
        match self {
            SaleGate::Allowlist(list) => list.root.clone(),
            _ => BytesN::from_array(e, &[0u8; 32]),
        }
    }

    /// The allowlist tree URI, or an empty string for the other kinds (events).
    pub fn tree_uri(&self, e: &Env) -> String {
        match self {
            SaleGate::Allowlist(list) => list.tree_uri.clone(),
            _ => String::from_str(e, ""),
        }
    }
}

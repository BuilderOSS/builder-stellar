//! The `builder-stellar-merkle-v1` format, shared by the ClaimMinter's claim
//! lists and the sale gates of the Auction and Marketplace
//! (docs/designs/private-sales.md § 1).
//!
//! A leaf is `sha256(xdr(address) || amount)`, where `xdr(address)` is the
//! `ScVal::Address` XDR and `amount` a 16-byte big-endian u128. An internal
//! node is `sha256(min(a, b) || max(a, b))`, so proofs carry no direction
//! bits. Leaves and nodes carry no tag; they are told apart by length (a node
//! hashes 64 bytes, an account leaf 60 and a contract leaf 56; a muxed
//! address would make 64, but entry points take an `Address`, which the host
//! never builds from a muxed address). `contracts/minter/test-vectors/merkle-v1.json`
//! pins the format for the contracts and the web's tree builder.
//!
//! An allowlist (a sale gate) is a tree whose every leaf has amount 1.

use soroban_sdk::{xdr::ToXdr, Address, Bytes, BytesN, Env, String, Vec};

/// Most siblings a proof may have: 32 levels cover 2^32 leaves and bound the
/// hashing work per check.
pub const MAX_PROOF_LEN: u32 = 32;

/// The leaf amount of every allowlist entry (decision D1).
pub const ALLOWLIST_LEAF_AMOUNT: u128 = 1;

/// The leaf of `(address, amount)`.
pub fn leaf_hash(e: &Env, address: &Address, amount: u128) -> BytesN<32> {
    let mut leaf = Bytes::new(e);
    leaf.append(&address.clone().to_xdr(e));
    leaf.extend_from_array(&amount.to_be_bytes());
    e.crypto().sha256(&leaf).into()
}

/// An internal node: `sha256(min(a, b) || max(a, b))`.
pub fn node_hash(e: &Env, a: &BytesN<32>, b: &BytesN<32>) -> BytesN<32> {
    let (low, high) = if a.to_array() <= b.to_array() {
        (a, b)
    } else {
        (b, a)
    };
    let mut pair = Bytes::new(e);
    pair.extend_from_array(&low.to_array());
    pair.extend_from_array(&high.to_array());
    e.crypto().sha256(&pair).into()
}

/// Whether `proof` leads from the leaf `(address, amount)` to `root`. A proof
/// longer than `MAX_PROOF_LEN` never does.
pub fn verify(
    e: &Env,
    address: &Address,
    amount: u128,
    proof: &Vec<BytesN<32>>,
    root: &BytesN<32>,
) -> bool {
    if proof.len() > MAX_PROOF_LEN {
        return false;
    }
    let mut node = leaf_hash(e, address, amount);
    for sibling in proof.iter() {
        node = node_hash(e, &node, &sibling);
    }
    node == *root
}

/// Whether `tree_uri` is an `ipfs://` URI with a non-empty path, at most
/// `MAX_STRING_LENGTH` bytes.
pub fn is_valid_tree_uri(tree_uri: &String) -> bool {
    const PREFIX: &[u8; 7] = b"ipfs://";
    let len = tree_uri.len();
    if len <= PREFIX.len() as u32 || len > crate::MAX_STRING_LENGTH {
        return false;
    }
    let mut head = [0u8; 7];
    tree_uri
        .to_bytes()
        .slice(0..PREFIX.len() as u32)
        .copy_into_slice(&mut head);
    head == *PREFIX
}

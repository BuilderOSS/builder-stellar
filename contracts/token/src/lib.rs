//! # DAO Token Contract
//!
//! A non-fungible governance token (NFT) that integrates voting power delegation
//! with checkpoint-based vote tracking. Built on OpenZeppelin's Stellar NFT
//! implementation with the Votes trait for on-chain governance.
//!
//! ## Key Features
//!
//! - **Sequential NFT Minting**: Tokens are minted with sequential IDs starting from 0
//! - **Voting Power**: Each token represents voting power that can be delegated
//! - **Voting supply**: Tokens held by the DAO's Treasury, Auction and Marketplace
//!   carry no votes and are excluded from the voting supply the Governor's
//!   quorum is computed from
//! - **Auto-Delegation**: New token holders are automatically self-delegated for better UX
//! - **Checkpoint System**: Voting power is tracked via historical checkpoints for proposals
//! - **Mint Authority**: The admin mints without limit; registered modules mint
//!   against a mint allowance the admin raises and lowers
//! - **Batch Minting**: Up to `common::MAX_BATCH_MINT` (43) tokens per call, fewer
//!   when spread over several recipients (`common::batch_mint_fits`)
//!
//! ## Usage
//!
//! The Manager deploys the token with the launch admin as admin and registers
//! the DAO's modules (Auction, Marketplace, ClaimMinter). During setup the
//! admin mints (founder allocation) and only the ClaimMinter may use its
//! allowance. `launch` hands the admin to the Treasury, which as admin mints
//! without an allowance, and grants the Auction an unlimited allowance when it
//! opens. Other modules mint against allowances the admin raises: the launch
//! admin in Setup, a proposal once live. There is no platform Minter.

#![no_std]

mod contract;
mod error;
mod events;
mod storage;

pub use contract::*;
pub use error::TokenError;

#[cfg(test)]
mod test;

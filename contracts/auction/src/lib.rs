//! # DAO Auction Contract
//!
//! A continuous auction system for minting and distributing governance NFTs,
//! inspired by Nouns DAO. Each auction mints a new token and the winning bidder
//! receives it, with proceeds going to the treasury. Once an auction settles,
//! a new one immediately begins, creating a perpetual NFT distribution mechanism.
//!
//! ## Key Features
//!
//! - **Continuous Auctions**: New auctions start immediately after the previous one settles
//! - **SAC Payment**: The payment token must be a Stellar Asset Contract, checked at
//!   construction and on every change; it locks at the first bid
//! - **Time Extension**: Anti-sniping mechanism extends auction if bids come near the end
//! - **Pausable**: The admin pauses for emergencies or configuration changes
//!   (all setters require a pause; a change reaches the running auction, see
//!   `AuctionConfig`)
//! - **Reserve Price**: Minimum bid requirement prevents low-value sales
//! - **Bid Increment**: Ensures meaningful competition between bidders
//! - **Refund System**: Outbid participants automatically receive their funds back
//!
//! ## Auction Lifecycle
//!
//! 1. **Launch**: The Manager's `launch` (or a later admin `unpause`) creates the
//!    first auction, minting the next token id to the auction contract
//! 2. **Bidding**: Users place bids (the first at least the reserve price, each
//!    later one at least the last bid plus the increment). Payment type locks
//!    on first bid (all subsequent bids must use same currency)
//! 3. **Time Extension**: A bid with less than `time_buffer` left moves the end
//!    to the time of the bid plus `time_buffer`, every time, so a last-moment
//!    bid can always be answered. A pause closes bidding but not the clock: an
//!    end that passes during a pause hands the lot to the leader
//! 4. **Settlement**: Anyone can settle once time expires (also while paused, but
//!    never before the end time). The token goes to the winner and the proceeds to
//!    the treasury; with no bids the token goes to the treasury
//! 5. **New Auction**: Next token ID auction begins immediately. If the Token no
//!    longer lets the Auction mint (its allowance was cut or used up),
//!    the settlement still completes and the Auction pauses itself instead
//! 6. **Cancellation**: The admin (by proposal, while paused) can cancel an
//!    auction that is not settled, running or ended: the leader is refunded
//!    and the token goes to the Treasury. Once the end has passed this is
//!    the exit when settlement can never succeed (for example, a frozen
//!    Treasury trustline), and it stays open until someone settles
//!
//! ## Security Features
//!
//! - CEI pattern (Checks-Effects-Interactions) prevents reentrancy
//! - Each extension costs the bidder a higher bid (at least the increment),
//!   so an auction runs long only while people keep outbidding each other
//! - Reserve price prevents dust/spam auctions
//! - Pausable for emergency response
//! - Payment type locking prevents confusion/errors
//! - Storage-layout gate: while the stored layout differs from the code's
//!   (`common::upgrade::is_current_layout`), every entry point that changes
//!   state fails `StorageVersionMismatch`; `upgrade`, `migrate` and the views
//!   stay open, so the Treasury can still finish or undo an upgrade by
//!   proposal

#![no_std]

mod contract;
mod error;
mod events;
mod helpers;
mod storage;

#[cfg(test)]
mod test;

pub use contract::*;
pub use error::AuctionError;

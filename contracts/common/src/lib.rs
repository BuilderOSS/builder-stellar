//! Shared helpers for the DAO module contracts (token, governor, treasury,
//! auction, marketplace, metadata, the ClaimMinter, the NQG vote adapter) and
//! the Manager.
//!
//! Library only: this crate exports no `#[contract]`.
//!
//! - [`admin`]: the single admin model (launch admin in setup, Treasury once live).
//! - [`lifecycle`]: the `Live` instance flag (setup vs. live phase).
//! - [`upgrade`]: manager-approved WASM upgrade, `CurrentHash`, the registry-derived `version`,
//!   and the `StorageVersion` / `migrate` convention.
//! - [`ttl`]: the shared instance and persistent TTL policy.
//! - [`modules`]: the Token's module registry types (`ModuleEntry`, `MintGrant`, kinds).
//! - [`clients`]: typed `#[contractclient]` traits for cross-contract calls (no linked exports).
//! - [`merkle`]: the `merkle-v1` leaf, node and proof rules (claim lists and allowlists).
//! - [`gate`]: [`gate::SaleGate`], who may bid or buy (docs/designs/private-sales.md).
//! - [`error`]: typed errors and the error-code block of every crate
//!   ([`error::codes`]); codes are unique across all project contracts.

#![no_std]

pub mod admin;
pub mod clients;
pub mod error;
pub mod fast_track;
pub mod gate;
pub mod lifecycle;
pub mod merkle;
pub mod modules;
pub mod ttl;
pub mod upgrade;

pub use error::CommonError;

/// Whether `bytes` may be copied verbatim into on-chain token JSON or shown
/// as a name in a wallet: valid UTF-8 with no `"` or `\`, no control
/// character (C0, DEL or C1), and no bidirectional override or isolate
/// (U+202A to U+202E, U+2066 to U+2069), which could make a trait or a
/// collection name display as something else.
pub fn is_safe_text(bytes: &[u8]) -> bool {
    let Ok(text) = core::str::from_utf8(bytes) else {
        return false;
    };
    !text.chars().any(|c| {
        matches!(
            c,
            '"' | '\\'
                | '\u{0}'..='\u{1f}'
                | '\u{7f}'..='\u{9f}'
                | '\u{202a}'..='\u{202e}'
                | '\u{2066}'..='\u{2069}'
        )
    })
}

/// Every storage key this protocol owns is wrapped as `("builder", key)`:
/// `[Symbol("builder"), [Symbol(variant), args...]]`. A `#[contracttype]`
/// key encodes only its variant name and arguments, so without the wrapper a
/// module key can address the same slot as an OpenZeppelin key with the same
/// variant (docs/STORAGE_DIET.md D26). OpenZeppelin's own keys
/// (owners, balances, votes, approvals) are not ours and stay unwrapped.
///
/// Nine characters or fewer: the host keeps such a symbol inline in a `Val`
/// (no object allocation on every key build), and its XDR is 4 bytes shorter
/// than a 10-character one (D37). Lowercase, so no PascalCase OpenZeppelin
/// variant can ever equal it.
pub const STORAGE_NAMESPACE: &str = "builder";
const _: () = assert!(STORAGE_NAMESPACE.len() <= 9);

/// Namespace `key` for storage (see `STORAGE_NAMESPACE`).
pub fn ns<K>(e: &soroban_sdk::Env, key: K) -> (soroban_sdk::Symbol, K) {
    (soroban_sdk::Symbol::new(e, STORAGE_NAMESPACE), key)
}

// Parameter bounds shared by the Manager (validated once at `create_dao`) and
// the module that owns each parameter (validated again by its constructor and
// setters). Keeping one definition here means the two can never disagree.

/// Lower bound for every governance timing value: voting delay, voting period
/// and queue delay (five minutes, seconds).
pub const MIN_GOVERNANCE_DELAY: u32 = 300;
/// Upper bound for every governance timing value (30 days, seconds).
pub const MAX_GOVERNANCE_DELAY: u32 = 2_592_000;

/// Lower bound for the auction `duration` (five minutes, seconds).
pub const MIN_AUCTION_DURATION: u64 = 300;
/// Upper bound for the auction `duration` (30 days, seconds). There is no
/// reserve-price cap by design (see docs/SECURITY_MODEL.md).
pub const MAX_AUCTION_DURATION: u64 = 2_592_000;
/// Lower bound for the auction anti-snipe `time_buffer` (one minute,
/// seconds). A bid extends the auction only while less than the buffer
/// remains, so a buffer of a few seconds (shorter than a ledger) would end
/// auctions before anyone could answer a last bid.
pub const MIN_AUCTION_TIME_BUFFER: u64 = 60;
/// Upper bound for the auction anti-snipe `time_buffer` (one day, seconds).
pub const MAX_AUCTION_TIME_BUFFER: u64 = 86_400;
/// Minimum auction reserve price, in the payment asset's smallest unit.
pub const MIN_RESERVE_PRICE: i128 = 1_000;

/// Basis-point denominator (10,000 = 100%).
pub const BPS_DENOMINATOR: u32 = 10_000;
/// Upper bound for the Governor's `quorum_bps` (50%). Only For and Abstain
/// votes count toward quorum, so a quorum near 100% lets members who never
/// vote (a lost key is enough) block every proposal, including the one that
/// would lower it, with no way out.
pub const MAX_QUORUM_BPS: u32 = 5_000;
/// Upper bound for the marketplace secondary-sale fee (25%).
pub const MAX_FEE_BPS: u32 = 2_500;

/// Shortest time members have after a failed drive's deadline to take their
/// refunds before a recovery upgrade can replace the ClaimMinter's code (7
/// days, in seconds). The Manager's `recover_claims` and the ClaimMinter's
/// `recovery_upgrade` both enforce it (each re-exports it as
/// `MIN_RECOVERY_REFUND_WINDOW`), so neither relies on the other's code. A
/// lowered upgrade notice takes effect only after the old one, but before
/// the deadline members cannot act on that warning, so the refund time has
/// its own floor.
pub const MIN_RECOVERY_REFUND_WINDOW: u64 = 7 * 86_400;

/// Maximum length of a configurable string (names, URIs, descriptions).
pub const MAX_STRING_LENGTH: u32 = 256;

/// Maximum length in bytes of an artwork property or item name. Names are
/// written verbatim into the on-chain token JSON, so they also exclude `"`,
/// `\` and control characters (checked by the Metadata contract).
pub const MAX_ARTWORK_NAME_LENGTH: u32 = 64;
/// Maximum length in bytes of an artwork IPFS group file extension.
pub const MAX_EXTENSION_LENGTH: u32 = 16;

/// Maximum length in bytes of a DAO profile (serialized JSON: description,
/// links, image). The profile is event-only; the chain keeps its hash.
pub const MAX_PROFILE_LENGTH: u32 = 4_096;

/// Maximum length in bytes of a proposal comment or vote reason (~1,350
/// English words). Comments are event-only, and a transaction may publish at
/// most 16 KiB of contract events, so this leaves room for the event envelope.
pub const MAX_PROPOSAL_COMMENT_LENGTH: u32 = 8_192;

/// NQG scores are fixed point with 18 decimals (`DECIMALS` in SCF's
/// governance contract); an NQG adapter's `decimals` is at most this.
pub const NQG_DECIMALS: u32 = 18;
/// The shortest NQG adapter `activation_delay` (one day, seconds): members
/// get at least a day to read a staged epoch before it can take effect. At
/// `create_dao` the Manager also requires the delay to cover the Governor's
/// whole cycle (voting delay, voting period and queue delay) plus this day,
/// so a proposal to abandon a bad epoch can pass in time.
pub const MIN_NQG_ACTIVATION_DELAY: u64 = 86_400;
/// The longest NQG adapter `activation_delay` (30 days, seconds): short
/// enough that rounds still land.
pub const MAX_NQG_ACTIVATION_DELAY: u64 = 2_592_000;
/// Maximum length in bytes of a bid or listing comment. Bids also emit token
/// transfer and refund events in the same transaction, so this stays small.
pub const MAX_COMMENT_LENGTH: u32 = 1_024;

/// Contract-event budget for one `batch_mint` call, in estimated bytes.
///
/// A transaction may publish at most 16 KiB of contract events. A batch emits
/// OpenZeppelin `Mint` per token, one `MintBatchWithMinter` and one metadata
/// `SeedsGenerated`, plus OpenZeppelin delegation events for each recipient
/// that has no delegate yet. Measured worst case (16-trait artwork, every
/// recipient new): ~376 bytes per call, ~288 per token, ~436 per recipient.
/// The per-unit estimates below round those up, and the budget leaves ~15%
/// of the limit spare. The e2e suite mints batches at the edge of the budget
/// against real metadata; re-measure there if events change.
pub const BATCH_MINT_EVENT_BUDGET: u32 = 13_500;
/// Estimated event bytes per minted token (see `BATCH_MINT_EVENT_BUDGET`).
pub const BATCH_MINT_BYTES_PER_TOKEN: u32 = 300;
/// Estimated event bytes per recipient entry (see `BATCH_MINT_EVENT_BUDGET`).
pub const BATCH_MINT_BYTES_PER_RECIPIENT: u32 = 450;

/// Most tokens one `batch_mint` call can create (all to one recipient): 43.
pub const MAX_BATCH_MINT: u32 =
    (BATCH_MINT_EVENT_BUDGET - BATCH_MINT_BYTES_PER_RECIPIENT) / BATCH_MINT_BYTES_PER_TOKEN;
/// Most recipient entries one `batch_mint` call can take (one token each): 18.
pub const MAX_BATCH_RECIPIENTS: u32 =
    BATCH_MINT_EVENT_BUDGET / (BATCH_MINT_BYTES_PER_TOKEN + BATCH_MINT_BYTES_PER_RECIPIENT);

/// Event bytes a pool `restock` adds beside its `batch_mint` (the
/// `PoolRestocked` event; rounded up).
pub const RESTOCK_EVENT_BYTES: u32 = 300;
/// Most tokens one Marketplace `restock` mints into custody: one recipient
/// (the Marketplace) plus the restock event within `BATCH_MINT_EVENT_BUDGET`
/// (42). The e2e suite restocks at the edge against 16-trait metadata.
pub const MAX_RESTOCK: u32 =
    (BATCH_MINT_EVENT_BUDGET - BATCH_MINT_BYTES_PER_RECIPIENT - RESTOCK_EVENT_BYTES)
        / BATCH_MINT_BYTES_PER_TOKEN;

/// Whether a batch of `tokens` tokens over `recipients` recipient entries fits
/// `BATCH_MINT_EVENT_BUDGET`. Entries are counted as new recipients even when
/// an address repeats or already has a delegate (conservative).
pub fn batch_mint_fits(tokens: u32, recipients: u32) -> bool {
    let cost = (tokens as u64) * (BATCH_MINT_BYTES_PER_TOKEN as u64)
        + (recipients as u64) * (BATCH_MINT_BYTES_PER_RECIPIENT as u64);
    cost <= BATCH_MINT_EVENT_BUDGET as u64
}

/// Contract-event budget for one `treasury.execute`, in estimated bytes.
///
/// `batch_mint_fits` bounds one mint call, but a proposal can hold several,
/// and `treasury.execute` runs them all in one transaction under the same
/// 16 KiB event limit, beside its own `ProposalExecuted` and one `Execute`
/// per action. The Governor's `propose` estimates the whole execution with
/// [`execution_event_bytes`] and refuses a proposal above this budget, so a
/// proposal that could never execute is refused before anyone votes on it.
///
/// About 95% of the limit; every per-unit estimate rounds a measured size
/// up. Actions other than mints get a fixed allowance
/// ([`OTHER_ACTION_EVENT_BYTES`]) for their own events, which the Governor
/// cannot know, so an action with larger events can still fail at
/// execution. The budget accepts one `MAX_BATCH_MINT` batch with up to two
/// other actions, two batches of 21 tokens, ten single mints, or five mints
/// among 20 actions; the e2e suite executes each against 16-trait artwork
/// (`contracts/e2e/src/governance.rs`).
pub const EXECUTION_EVENT_BUDGET: u32 = 15_500;
/// Estimated event bytes `treasury.execute` publishes once per proposal
/// (the Governor's `ProposalExecuted`; measured ~132, rounded up).
pub const PROPOSAL_EXECUTED_EVENT_BYTES: u32 = 150;
/// Estimated event bytes `treasury.execute` publishes per action (its
/// `Execute` event: measured ~260 with a 9-character function name; a
/// 32-character name, the longest, adds ~24).
pub const EXECUTE_EVENT_BYTES: u32 = 300;
/// Event bytes allowed for the own events of each action that is not a
/// counted mint (a Governor setter emits ~170, a renderer change ~194).
pub const OTHER_ACTION_EVENT_BYTES: u32 = 200;
/// Estimated event bytes of one mint call beside its tokens and recipient
/// entries (`MintWithMinter` or `MintBatchWithMinter` and the metadata
/// `SeedsGenerated` envelope; measured ~376, rounded up).
pub const MINT_CALL_EVENT_BYTES: u32 = 400;

/// Estimated event bytes of one Token `mint` or `batch_mint` call of
/// `tokens` tokens over `recipients` recipient entries, counted as in
/// [`batch_mint_fits`] plus [`MINT_CALL_EVENT_BYTES`].
pub fn mint_event_bytes(tokens: u32, recipients: u32) -> u64 {
    MINT_CALL_EVENT_BYTES as u64
        + (tokens as u64) * (BATCH_MINT_BYTES_PER_TOKEN as u64)
        + (recipients as u64) * (BATCH_MINT_BYTES_PER_RECIPIENT as u64)
}

/// Estimated event bytes `treasury.execute` publishes for a proposal of
/// `actions` actions, of which `mint_actions` are mint calls adding
/// `mint_bytes` (the sum of [`mint_event_bytes`] over them) and the rest get
/// [`OTHER_ACTION_EVENT_BYTES`] each. Compare with [`EXECUTION_EVENT_BUDGET`].
pub fn execution_event_bytes(actions: u32, mint_actions: u32, mint_bytes: u64) -> u64 {
    let other_actions = actions.saturating_sub(mint_actions) as u64;
    (PROPOSAL_EXECUTED_EVENT_BYTES as u64)
        .saturating_add((actions as u64) * (EXECUTE_EVENT_BYTES as u64))
        .saturating_add(other_actions * (OTHER_ACTION_EVENT_BYTES as u64))
        .saturating_add(mint_bytes)
}

/// WARNING: exports `MockManager` as a `#[contract]`. Enable the `testutils`
/// feature only through `[dev-dependencies]`. See README.md.
#[cfg(any(test, feature = "testutils"))]
pub mod testutils;

#[cfg(test)]
mod test;

use soroban_sdk::contracterror;

/// Marketplace errors (block `common::error::codes::MARKETPLACE`).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MarketplaceError {
    /// Contract configuration missing
    NotInitialized = 7701,
    /// Price is not positive
    InvalidPrice = 7702,
    /// Expiry is not in the future, or (for a listing) more than
    /// `MAX_LISTING_DURATION` (180 days) after the ledger time
    InvalidExpiry = 7703,
    /// The token is already listed (or, for `recover_token`, is listed)
    ListingExists = 7704,
    /// No such listing
    ListingNotFound = 7705,
    /// The listing has expired
    ListingExpired = 7706,
    /// The listing has not expired yet
    ListingActive = 7707,
    /// The caller is not the token owner / listing seller
    NotSeller = 7708,
    /// Fee above `common::MAX_FEE_BPS`
    InvalidFee = 7709,
    /// Arithmetic overflow in fee calculations
    ArithmeticOverflow = 7710,
    /// `launch` treasury differs from the treasury wired at construction
    TreasuryMismatch = 7711,
    /// The payment asset differs from the one the caller expected
    PaymentAssetMismatch = 7712,
    /// The marketplace is paused (new listings and purchases are rejected)
    Paused = 7713,
    /// The current fee exceeds the seller's `max_fee_bps`
    FeeAboveMax = 7714,
    /// The listing price exceeds the buyer's `max_price`
    PriceAboveMax = 7715,
    /// Comment body is empty
    CommentEmpty = 7716,
    /// Comment body exceeds `MAX_COMMENT_LENGTH`
    CommentTooLong = 7717,
    /// The Marketplace's allowance not reserved by open pools is below the
    /// pool size (grant the allowance first)
    AllowanceNotReserved = 7718,
    /// No such pool
    PoolNotFound = 7719,
    /// The pool is closed or past its expiry
    PoolClosed = 7720,
    /// The buyer reached the pool's `max_per_buyer`
    BuyerLimitReached = 7721,
    /// The pool sold `max_sold_per_period` this period
    PoolRateLimited = 7722,
    /// The token is not in that pool stock page (sold, or another page)
    NotInPool = 7723,
    /// `MAX_OPEN_POOLS` pools are open (close and sweep one first)
    TooManyPools = 7724,
    /// `sweep_pool` on a pool that is still open, or `recover_token` while
    /// any pool is not yet swept empty
    PoolOpen = 7725,
    /// A pool size, buyer cap, sales rate or period of zero
    InvalidPool = 7726,
    /// The pool has stocked its whole size
    PoolFullyStocked = 7727,
    /// The payment asset is not a Stellar Asset Contract
    NotStellarAsset = 7728,
    /// `return_listing` or `recover_token` while the marketplace is open
    /// (pause it first)
    NotPaused = 7729,
    /// The stored data layout is not the one this code expects: an upgrade
    /// whose `migrate` has not run yet, or an upgrade to code with an older
    /// layout. Every entry point that changes state refuses until `migrate`
    /// (or, for an older layout, another `upgrade`) brings the two back in
    /// step
    StorageVersionMismatch = 7730,
    /// `buy_from_pool` or `buy` under a Members-only gate by a wallet that
    /// holds no token
    NotAHolder = 7731,
    /// `buy_from_pool` or `buy` under an allowlist gate whose proof does not
    /// lead from the buyer's leaf to the root (or has more than 32 siblings)
    NotOnAllowlist = 7732,
    /// `open_pool`, `set_pool_gate` or `set_resale_gate` with an allowlist
    /// whose root is zero or whose `tree_uri` is empty, longer than
    /// `common::MAX_STRING_LENGTH`, or not `ipfs://`
    InvalidGate = 7733,
}

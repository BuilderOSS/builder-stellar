use soroban_sdk::contracterror;

/// Auction errors (block `common::error::codes::AUCTION`).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AuctionError {
    /// Bid placed for a token id other than the one being auctioned
    InvalidTokenId = 7401,
    /// Bid placed at or after the auction end time
    AuctionOver = 7402,
    /// The auction has no start time
    AuctionNotStarted = 7403,
    /// Settlement attempted before the auction end time
    AuctionActive = 7404,
    /// The auction is already settled (or cancelled)
    AuctionSettled = 7405,
    /// First bid below the reserve price
    ReservePriceNotMet = 7406,
    /// Bid below the previous bid plus the minimum increment
    MinBidNotMet = 7407,
    /// Configuration out of bounds (duration outside 5 minutes ..= 30 days,
    /// increment outside 1..=100%, or payment token locked)
    InvalidConfig = 7408,
    /// No auction has been created yet
    NotLaunched = 7409,
    /// Caller is not the admin
    Unauthorized = 7410,
    /// Arithmetic overflow in bid or time calculations
    ArithmeticOverflow = 7411,
    /// Bid amount not positive, or a reserve price (constructor or
    /// `set_reserve_price`) below `common::MIN_RESERVE_PRICE`
    InvalidBid = 7412,
    /// Contract configuration missing
    NotInitialized = 7413,
    /// `launch` treasury differs from the treasury wired at construction
    TreasuryMismatch = 7414,
    // 7415 (PaymentTokenMismatch) is retired: the Manager compares the
    // payment token with the one recorded at create_dao before launch.
    /// `withdraw_refund` called with no pending refund balance
    NoPendingRefund = 7416,
    /// `time_buffer` outside 60..=86400 seconds (one minute to one day,
    /// `common::MIN_AUCTION_TIME_BUFFER` to `common::MAX_AUCTION_TIME_BUFFER`),
    /// in the constructor or `set_time_buffer`
    InvalidTimeBuffer = 7417,
    /// Bid comment exceeds `MAX_COMMENT_LENGTH`
    CommentTooLong = 7418,
    /// The payment token is not a Stellar Asset Contract
    NotStellarAsset = 7419,
    /// `recover_token` for the token of the auction in progress (settle or
    /// cancel it first)
    TokenInAuction = 7420,
    /// The stored data layout is not the one this code expects: an upgrade
    /// whose `migrate` has not run yet, or an upgrade to code with an older
    /// layout. Every entry point that changes state refuses until `migrate`
    /// (or, for an older layout, another `upgrade`) brings the two back in
    /// step
    StorageVersionMismatch = 7421,
    /// `create_bid` under a Members-only gate by a wallet that holds no token
    NotAHolder = 7422,
    /// `create_bid` under an allowlist gate whose proof does not lead from
    /// the bidder's leaf to the root (or has more than 32 siblings)
    NotOnAllowlist = 7423,
    /// `set_gate` with an allowlist whose root is zero or whose `tree_uri`
    /// is empty, longer than `common::MAX_STRING_LENGTH`, or not `ipfs://`
    InvalidGate = 7424,
}

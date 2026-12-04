import {Address, xdr} from '@stellar/stellar-sdk';

    /**
 * Auction errors (block `common::error::codes::AUCTION`).
 */
export const AuctionError = {
  /**
   * Bid placed for a token id other than the one being auctioned
   */
  7401 : { message: "InvalidTokenId" },
  /**
   * Bid placed at or after the auction end time
   */
  7402 : { message: "AuctionOver" },
  /**
   * The auction has no start time
   */
  7403 : { message: "AuctionNotStarted" },
  /**
   * Settlement attempted before the auction end time
   */
  7404 : { message: "AuctionActive" },
  /**
   * The auction is already settled (or cancelled)
   */
  7405 : { message: "AuctionSettled" },
  /**
   * First bid below the reserve price
   */
  7406 : { message: "ReservePriceNotMet" },
  /**
   * Bid below the previous bid plus the minimum increment
   */
  7407 : { message: "MinBidNotMet" },
  /**
   * Configuration out of bounds (duration outside 5 minutes ..= 30 days,
   * increment outside 1..=100%, or payment token locked)
   */
  7408 : { message: "InvalidConfig" },
  /**
   * No auction has been created yet
   */
  7409 : { message: "NotLaunched" },
  /**
   * Caller is not the admin
   */
  7410 : { message: "Unauthorized" },
  /**
   * Arithmetic overflow in bid or time calculations
   */
  7411 : { message: "ArithmeticOverflow" },
  /**
   * Bid amount not positive, or a reserve price (constructor or
   * `set_reserve_price`) below `common::MIN_RESERVE_PRICE`
   */
  7412 : { message: "InvalidBid" },
  /**
   * Contract configuration missing
   */
  7413 : { message: "NotInitialized" },
  /**
   * `launch` treasury differs from the treasury wired at construction
   */
  7414 : { message: "TreasuryMismatch" },
  /**
   * `withdraw_refund` called with no pending refund balance
   */
  7416 : { message: "NoPendingRefund" },
  /**
   * `time_buffer` outside 60..=86400 seconds (one minute to one day,
   * `common::MIN_AUCTION_TIME_BUFFER` to `common::MAX_AUCTION_TIME_BUFFER`),
   * in the constructor or `set_time_buffer`
   */
  7417 : { message: "InvalidTimeBuffer" },
  /**
   * Bid comment exceeds `MAX_COMMENT_LENGTH`
   */
  7418 : { message: "CommentTooLong" },
  /**
   * The payment token is not a Stellar Asset Contract
   */
  7419 : { message: "NotStellarAsset" },
  /**
   * `recover_token` for the token of the auction in progress (settle or
   * cancel it first)
   */
  7420 : { message: "TokenInAuction" },
  /**
   * The stored data layout is not the one this code expects: an upgrade
   * whose `migrate` has not run yet, or an upgrade to code with an older
   * layout. Every entry point that changes state refuses until `migrate`
   * (or, for an older layout, another `upgrade`) brings the two back in
   * step
   */
  7421 : { message: "StorageVersionMismatch" },
  /**
   * `create_bid` under a Members-only gate by a wallet that holds no token
   */
  7422 : { message: "NotAHolder" },
  /**
   * `create_bid` under an allowlist gate whose proof does not lead from
   * the bidder's leaf to the root (or has more than 32 siblings)
   */
  7423 : { message: "NotOnAllowlist" },
  /**
   * `set_gate` with an allowlist whose root is zero or whose `tree_uri`
   * is empty, longer than `common::MAX_STRING_LENGTH`, or not `ipfs://`
   */
  7424 : { message: "InvalidGate" }
}

/**
 * A bid became the highest. `extended` is true when it moved the end time
 * to `new_end_time`.
 */
export interface BidPlacedEvent {
  name: "BidPlaced";
  data: {
    token_id: bigint;
    bidder: string;
    amount?: bigint;
    extended?: boolean;
    new_end_time?: bigint;
    /**
     * Optional bidder comment (empty if none). Event-only, never stored.
     */
    comment?: string;
  };
}

/**
 * An outbid or cancelled bid was pushed back to `bidder`.
 */
export interface BidRefundedEvent {
  name: "BidRefunded";
  data: {
    token_id: bigint;
    bidder: string;
    amount?: bigint;
  };
}

/**
 * A new auction opened for `token_id`, minted into the Auction's custody.
 */
export interface AuctionCreatedEvent {
  name: "AuctionCreated";
  data: {
    token_id: bigint;
    start_time?: bigint;
    end_time?: bigint;
    reserve_price?: bigint;
    payment_token?: string;
  };
}

/**
 * An auction settled: the token went to `winner` and `amount` to the
 * Treasury, or the token went to the Treasury when `winner` is `None`.
 */
export interface AuctionSettledEvent {
  name: "AuctionSettled";
  data: {
    token_id: bigint;
    winner?: string | null;
    amount?: bigint;
  };
}

/**
 * `set_gate`: who may bid from now on (docs/designs/private-sales.md).
 * `kind` is `open`, `holders` or `allowlist`; `root` is 32 zero bytes and
 * `tree_uri` empty unless it is `allowlist`.
 */
export interface BidGateChangedEvent {
  name: "BidGateChanged";
  data: {
    kind?: string;
    root?: Uint8Array;
    tree_uri?: string;
    changed_by?: string;
  };
}

/**
 * Emitted when a push refund failed and was credited to `PendingRefund`.
 * `amount` is the amount added by this event, not the running total.
 */
export interface RefundDeferredEvent {
  name: "RefundDeferred";
  data: {
    token_id: bigint;
    bidder: string;
    amount?: bigint;
  };
}

/**
 * Emitted once when the Manager launches the auction (Setup -> Live).
 */
export interface AuctionLaunchedEvent {
  name: "AuctionLaunched";
  data: {
    treasury: string;
    /**
     * Whether the auction was unpaused and the first auction created.
     */
    started?: boolean;
  };
}

/**
 * `set_duration`: later auctions last `duration` seconds.
 */
export interface DurationUpdatedEvent {
  name: "DurationUpdated";
  data: {
    duration?: bigint;
    changed_by?: string;
  };
}

/**
 * Emitted when a bidder pulls their deferred refund via `withdraw_refund`.
 */
export interface RefundWithdrawnEvent {
  name: "RefundWithdrawn";
  data: {
    bidder: string;
    amount?: bigint;
  };
}

/**
 * `cancel_auction`: the admin ended a running auction. The token went to
 * the Treasury. `reason` is 0 (cancelled by the admin).
 */
export interface AuctionCancelledEvent {
  name: "AuctionCancelled";
  data: {
    token_id: bigint;
    reason?: number;
    cancelled_by?: string;
  };
}

/**
 * `set_time_buffer`: the window in which a bid extends the end time.
 */
export interface TimeBufferUpdatedEvent {
  name: "TimeBufferUpdated";
  data: {
    time_buffer?: bigint;
    changed_by?: string;
  };
}

/**
 * Emitted once by the constructor, with the starting configuration.
 */
export interface AuctionInitializedEvent {
  name: "AuctionInitialized";
  data: {
    admin: string;
    token_contract?: string;
    treasury?: string;
    duration?: bigint;
    reserve_price?: bigint;
    min_bid_increment_percent?: number;
    time_buffer?: bigint;
    payment_token?: string;
  };
}

/**
 * `set_payment_token`: bids are now paid in `payment_token`, a Stellar
 * Asset Contract.
 */
export interface PaymentTokenUpdatedEvent {
  name: "PaymentTokenUpdated";
  data: {
    payment_token?: string;
    changed_by?: string;
  };
}

/**
 * `set_reserve_price`: the smallest first bid of later auctions.
 */
export interface ReservePriceUpdatedEvent {
  name: "ReservePriceUpdated";
  data: {
    reserve_price?: bigint;
    changed_by?: string;
  };
}

/**
 * `set_min_bid_increment`: the percentage a new bid must add.
 */
export interface MinBidIncrementUpdatedEvent {
  name: "MinBidIncrementUpdated";
  data: {
    min_bid_increment_percent?: number;
    changed_by?: string;
  };
}

/**
 * Current state of an active auction.
 *
 * Tracks all dynamic auction data: the lot, the leader, and the timing.
 * Updated on every bid; settlement or cancellation marks it `settled`, and
 * the next auction replaces it.
 */
export interface AuctionState {
  /**
   * Unix timestamp when auction ends.
   *
   * Moves to `now + time_buffer` whenever a bid arrives with less than the
   * time buffer left. A pause does not move it.
   */
  end_time: bigint;
  /**
   * Number of times a late bid extended this auction (informational).
   *
   * Increments (saturating) each time a bid extends the end time. There is
   * no cap: every bid with less than the time buffer left extends the
   * auction, so a last-moment bid can always be answered.
   */
  extension_count: number;
  /**
   * Current highest bid amount.
   *
   * Initialized to 0 (no bids). The first bid must be at least the reserve
   * price.
   */
  highest_bid: bigint;
  /**
   * Current highest bidder address.
   *
   * `None` if no bids yet. The winner receives the minted token upon settlement.
   */
  highest_bidder: string | null;
  /**
   * Whether auction has been settled.
   *
   * `true` after `settle_auction()` or `settle_and_create_new()` completes.
   * Prevents double-settlement.
   */
  settled: boolean;
  /**
   * Unix timestamp when auction started.
   *
   * Set when auction is created (launch or post-settlement).
   */
  start_time: bigint;
  /**
   * The token ID being auctioned.
   *
   * The token is minted to the auction contract when the auction is created
   * and transferred to the winner (or the Treasury, if nobody bid) on
   * settlement. Ids follow the token's sequence, so they need not be
   * consecutive across auctions.
   */
  token_id: bigint;
}

/**
 * Auction configuration parameters.
 *
 * These settings control the behavior of all auctions. The admin can modify
 * them only while the contract is paused, and a change reaches the running
 * auction too: the reserve price applies from its next first bid (so only
 * while nobody has bid), the increment and the time buffer from its next
 * bid, the duration from the next auction, and the payment token only
 * before any bid was ever placed. A pause that spans the end time gives the
 * admin the same reach, so the terms are not snapshotted per auction.
 */
export interface AuctionConfig {
  /**
   * Duration of each auction in seconds.
   *
   * Standard auction window before time extensions. For example, 86400 = 24 hours.
   */
  duration: bigint;
  /**
   * Minimum bid increment as percentage (e.g., 10 = 10%).
   *
   * Each new bid must be at least `current_bid + (current_bid * increment / 100)`.
   * Must be <= [`MAX_BID_INCREMENT_PERCENT`].
   */
  min_bid_increment_percent: number;
  /**
   * The Stellar Asset Contract bids are paid in (for XLM, its native
   * asset contract). Any other contract is refused (`NotStellarAsset`).
   */
  payment_token: string;
  /**
   * Minimum first bid amount: the first bid must be at least this.
   *
   * Must be >= [`MIN_RESERVE_PRICE`] (`InvalidBid` otherwise). Protects
   * against dust auctions.
   */
  reserve_price: bigint;
  /**
   * Time buffer in seconds, [`MIN_TIME_BUFFER`] to [`MAX_TIME_BUFFER`].
   *
   * If a bid arrives with less than this left before the auction end, the
   * end time moves to the time of the bid plus the buffer, as many times as
   * late bids keep coming.
   */
  time_buffer: bigint;
  /**
   * The governance token contract to mint NFTs from.
   *
   * Must have granted mint authority to this auction contract.
   */
  token_contract: string;
  /**
   * The treasury address to receive auction proceeds.
   *
   * All winning bids are transferred to this address upon settlement.
   */
  treasury: string;
}

/**
 * Who may acquire a membership through a module.
 */
 export type SaleGate =
  /**
   * Anyone (the default; an absent gate key reads as this).
   */
  { tag: "Open"; values: void } |
  /**
   * Only a wallet that already holds at least one token.
   */
  { tag: "Holders"; values: void } |
  /**
   * Only a wallet in the published allowlist tree.
   */
  { tag: "Allowlist"; values: readonly [AllowlistGate] };

/**
 * An allowlist: the root of a `merkle-v1` tree whose leaves are
 * `(address, 1)`, and the `ipfs://` URI of the published tree.
 */
export interface AllowlistGate {
  root: Uint8Array;
  tree_uri: string;
}

/**
 * Emitted by [`handoff`]. The emitting contract address is the event's contract id.
 *
 * Same shape as the Manager's own `AdminChanged`, so indexers decode both
 * with one schema.
 */
export interface AdminChangedEvent {
  name: "AdminChanged";
  data: {
    /**
     * The admin before the handoff (the launch admin).
     */
    old_admin: string;
    /**
     * The admin after it (the Treasury).
     */
    new_admin: string;
  };
}

/**
 * Errors shared by all module contracts (block `codes::COMMON`).
 */
export const CommonError = {
  /**
   * Operation requires the module to be live (launched).
   */
  7001 : { message: "NotLive" },
  /**
   * Operation is only valid during setup; the module is already live.
   */
  7002 : { message: "AlreadyLive" },
  /**
   * Manager address missing from storage.
   */
  7003 : { message: "ManagerNotSet" },
  /**
   * `CurrentHash` missing from storage.
   */
  7004 : { message: "CurrentHashNotSet" },
  /**
   * `from_hash` does not equal the stored `CurrentHash`.
   */
  7005 : { message: "HashMismatch" },
  /**
   * Manager did not approve this upgrade path.
   */
  7006 : { message: "UpgradeNotApproved" },
  /**
   * Manager has no registry entry for the requested hash.
   */
  7007 : { message: "ImplementationNotFound" },
  /**
   * Module admin missing from storage.
   */
  7008 : { message: "AdminNotSet" },
  /**
   * The Manager's own `CurrentManagerVersion` missing from storage.
   */
  7009 : { message: "VersionNotSet" },
  /**
   * Treasury address missing from storage.
   */
  7010 : { message: "TreasuryNotSet" },
  /**
   * Governor address missing from storage.
   */
  7011 : { message: "GovernorNotSet" },
  /**
   * `migrate` called while the stored layout is already current.
   */
  7012 : { message: "NothingToMigrate" },
  /**
   * `StorageVersion` missing from storage.
   */
  7013 : { message: "StorageVersionNotSet" },
  /**
   * `migrate` called on a stored layout older than the running code can
   * migrate from (more than one step back for `upgrade::migrate`).
   */
  7014 : { message: "MigrationUnsupported" }
}

/**
 * One page of `DaoModule::renewal_keys`.
 */
export interface RenewalPage {
  /**
   * Asset contracts (the DAO token included) whose `Balance(module)` entry
   * the module holds. Reported on the first page; later pages may repeat
   * or omit them.
   */
  assets: Array<string>;
  /**
   * `(key, persistent)` for each storage entry the module asks the sweep
   * to keep alive. `key` is the exact `Val` the module stores under,
   * already namespaced (`crate::ns`), so the sweep builds
   * `LedgerKey::ContractData { contract: module, key, durability }` from it
   * directly; `persistent` is false for temporary entries. Instance entries
   * are not listed: the sweep renews every module's instance. A key may name
   * an entry that does not exist (a listing slot nobody used); the sweep
   * renews only what it finds.
   */
  keys: Array<[any, boolean]>;
  /**
   * Cursor of the next page, `None` on the last one.
   */
  next_cursor: number | null;
}

/**
 * Emitted by [`migrate`] when the stored layout moves forward. The emitting
 * contract address is the event's contract id.
 */
export interface MigratedEvent {
  name: "Migrated";
  data: {
    /**
     * The layout version before the migration.
     */
    from_storage_version?: number;
    /**
     * The layout version after it (the code's `STORAGE_VERSION`).
     */
    to_storage_version?: number;
  };
}

/**
 * Emitted by `apply`. The emitting contract address is the event's contract id.
 */
export interface UpgradedEvent {
  name: "Upgraded";
  data: {
    /**
     * The code hash before the upgrade.
     */
    from_hash: Uint8Array;
    /**
     * The code hash after it.
     */
    to_hash: Uint8Array;
    /**
     * The registry's release version for `to_hash`.
     */
    version?: string;
  };
}

/**
 * Event emitted when the contract is paused.
 */
export interface PausedEvent {
  name: "Paused";
  data: {

  };
}

/**
 * Event emitted when the contract is unpaused.
 */
export interface UnpausedEvent {
  name: "Unpaused";
  data: {

  };
}

/**
 * Error Enum: PausableError
 */
export const PausableError = {
  /**
   * The operation failed because the contract is paused.
   */
  1000 : { message: "EnforcedPause" },
  /**
   * The operation failed because the contract is not paused.
   */
  1001 : { message: "ExpectedPause" }
}
    export type ContractEvent = BidPlacedEvent | BidRefundedEvent | AuctionCreatedEvent | AuctionSettledEvent | BidGateChangedEvent | RefundDeferredEvent | AuctionLaunchedEvent | DurationUpdatedEvent | RefundWithdrawnEvent | AuctionCancelledEvent | TimeBufferUpdatedEvent | AuctionInitializedEvent | PaymentTokenUpdatedEvent | ReservePriceUpdatedEvent | MinBidIncrementUpdatedEvent | AdminChangedEvent | MigratedEvent | UpgradedEvent | PausedEvent | UnpausedEvent;
    
import {Address, xdr} from '@stellar/stellar-sdk';

    /**
 * ClaimMinter errors (block `common::error::codes::MINTER`). Errors raised by
 * the token during a mint (`AllowanceExceeded`, the batch budget) propagate
 * unchanged with the token's code. Codes of the retired shared Minter (7802,
 * 7804, 7805, 7806, 7811, 7813, 7814) are not reused.
 */
export const ClaimMinterError = {
  /**
   * `open_list` with a `total` of zero, or `claim` with a `leaf_amount` or
   * `mint_now` of zero
   */
  7801 : { message: "InvalidAmount" },
  /**
   * `claim` with `mint_now` above `common::MAX_BATCH_MINT` (claim the rest
   * in another call)
   */
  7803 : { message: "BatchTooLarge" },
  /**
   * `claim` with `mint_now` above what is left of the claimer's leaf
   */
  7807 : { message: "AlreadyClaimed" },
  /**
   * `claim` whose proof doesn't lead from the claimer's leaf to the list's
   * root, or has more than 32 siblings
   */
  7808 : { message: "MerkleProofInvalid" },
  /**
   * `claim` whose cost, `price × mint_now`, overflows
   */
  7809 : { message: "InvalidInput" },
  /**
   * `release` before the DAO is Live
   */
  7810 : { message: "TokenNotLive" },
  /**
   * `open_list` with a `tree_uri` that is empty, longer than
   * `common::MAX_STRING_LENGTH`, or not an `ipfs://` URI
   */
  7812 : { message: "InvalidTreeUri" },
  /**
   * No list with this id
   */
  7815 : { message: "ListNotFound" },
  /**
   * `claim` or `close_list` at or after the list's `expires_at`
   */
  7816 : { message: "ListExpired" },
  /**
   * `claim` that would mint past the list's `total`
   */
  7817 : { message: "ListSoldOut" },
  /**
   * `claim` on a list whose price is above the claimer's `max_price`
   */
  7818 : { message: "PriceAboveMax" },
  /**
   * `claim` on an assurance list that failed: refunds only
   */
  7819 : { message: "AssuranceFailed" },
  /**
   * `assurance_state` or `refund` on a list with no assurance terms, or
   * `recovery_upgrade` on a ClaimMinter that has no assurance list
   */
  7820 : { message: "NotAssurance" },
  /**
   * `open_list` with assurance terms once Live, or `close_list` on the
   * assurance list before launch
   */
  7821 : { message: "AssuranceNotAllowed" },
  /**
   * `open_list` with assurance terms when this ClaimMinter already has its
   * assurance list
   */
  7822 : { message: "AssuranceExists" },
  /**
   * `refund` on a list that has not failed, or `recovery_upgrade` while
   * the drive has not failed (its deadline has not passed, or the Token
   * is Live)
   */
  7823 : { message: "NotFailed" },
  /**
   * `refund` for a claimer with nothing in escrow
   */
  7824 : { message: "NothingToRefund" },
  /**
   * `open_list` with assurance terms whose threshold is zero or above
   * `total`, or whose deadline is not after now or is after `expires_at`
   */
  7825 : { message: "InvalidAssurance" },
  /**
   * `open_list` before launch while the artwork has no properties
   */
  7826 : { message: "ArtworkMissing" },
  /**
   * `open_list` before launch in an asset other than the configured one
   */
  7827 : { message: "PaymentAssetMismatch" },
  /**
   * `open_list` with a negative price
   */
  7828 : { message: "InvalidPrice" },
  /**
   * `open_list` with an `expires_at` not in the future
   */
  7829 : { message: "InvalidExpiry" },
  /**
   * `launch` / `handoff` treasury differs from the one wired at construction
   */
  7830 : { message: "TreasuryMismatch" },
  /**
   * The stored data layout is not the one this code expects: an upgrade
   * (or a recovery upgrade) whose `migrate` has not run yet, or an upgrade
   * to code with an older layout. Every entry point that changes state,
   * `refund` included, refuses until `migrate` (anyone may call it) or,
   * for an older layout, another upgrade brings the two back in step
   */
  7831 : { message: "StorageVersionMismatch" },
  /**
   * `recovery_upgrade` on a failed drive before
   * `MIN_RECOVERY_REFUND_WINDOW` (7 days) has passed since its deadline:
   * members still have time to refund with the code in place
   */
  7832 : { message: "RecoveryTooEarly" },
  /**
   * `launch` while the assurance list has fewer distinct claimers than
   * its threshold, or after its deadline: only a Met drive releases escrow
   */
  7833 : { message: "AssuranceNotMet" },
  /**
   * `claim` on a list without assurance terms during an assurance drive
   * (in Setup, once the admin is the Treasury). Free lists open again at
   * launch; founders claim theirs before opening a drive
   */
  7834 : { message: "ListsFrozen" },
  /**
   * `open_list` with an all-zero root, which no proof can reach
   */
  7835 : { message: "InvalidRoot" },
  /**
   * `open_list` after launch with a price, in an asset that is not a
   * Stellar Asset Contract
   */
  7836 : { message: "NotStellarAsset" }
}

/**
 * A claim (`claim`): `amount` tokens minted to `claimer`, with consecutive
 * ids from `first_token_id`, in the same transaction as the payment.
 */
export interface ClaimedEvent {
  name: "Claimed";
  data: {
    list_id: number;
    claimer: string;
    amount?: number;
    first_token_id?: number;
    /**
     * Paid for this claim, in the list's asset.
     */
    paid?: bigint;
    /**
     * Whether the payment went to escrow (assurance list before launch)
     * rather than the Treasury. False when the claim paid nothing.
     */
    escrowed?: boolean;
    /**
     * The claimer's total on this list after this claim.
     */
    claimed?: number;
  };
}

/**
 * A failed list's escrow returned to the claimer who paid it (`refund`).
 * The claimer's escrow on this list is now zero.
 */
export interface RefundedEvent {
  name: "Refunded";
  data: {
    list_id: number;
    claimer: string;
    amount?: bigint;
  };
}

/**
 * A list closed early by the admin (`close_list`): no claims after this.
 * `minted` of `total` were claimed; the rest can no longer be minted from it.
 */
export interface ListClosedEvent {
  name: "ListClosed";
  data: {
    list_id: number;
    minted?: number;
    total?: number;
  };
}

/**
 * A list opened (`open_list`): its root, where the full tree is published,
 * and its terms. The terms never change afterwards, except that
 * `close_list` can move `expires_at` earlier (`ListClosed`). `assurance` is
 * set only on the assurance list.
 */
export interface ListOpenedEvent {
  name: "ListOpened";
  data: {
    list_id: number;
    root?: Uint8Array;
    tree_uri?: string;
    asset?: string;
    price?: bigint;
    expires_at?: bigint;
    total?: number;
    assurance?: AssuranceTerms | null;
  };
}

/**
 * A list's escrow moved to the Treasury (`release`, also from `launch`).
 * Emitted only when `amount` is above zero; the list's escrow is now zero.
 */
export interface EscrowReleasedEvent {
  name: "EscrowReleased";
  data: {
    list_id: number;
    treasury?: string;
    amount?: bigint;
  };
}

/**
 * `<Module>Launched`: the ClaimMinter went Live with the DAO (`launch`).
 * The Treasury is now its admin.
 */
export interface ClaimMinterLaunchedEvent {
  name: "ClaimMinterLaunched";
  data: {
    treasury: string;
  };
}

/**
 * One claim list: a merkle root of `(claimer, amount)` leaves, its terms and
 * its running totals. The terms are fixed at `open_list`; only `close_list`
 * moves `expires_at` earlier.
 */
export interface ClaimList {
  /**
   * The asset claims pay in (the configured payment asset for Setup lists).
   */
  asset: string;
  /**
   * Distinct addresses that claimed at least once.
   */
  claimers: number;
  /**
   * The assurance deadline (ledger timestamp), or 0 for no assurance.
   */
  deadline: bigint;
  /**
   * Payments held until launch (assurance list in Setup only). Before
   * `release`, the sum of its claimers' `ClaimRecord::escrowed`;
   * `release` sets it to zero and leaves the records. Only this amount is
   * released or refunded.
   */
  escrow: bigint;
  /**
   * Claims stop at this ledger timestamp.
   */
  expires_at: bigint;
  /**
   * Tokens minted from this list so far, at most `total`.
   */
  minted: number;
  /**
   * Price per token in `asset`, 0 for a free list.
   */
  price: bigint;
  /**
   * Root of the `(claimer, amount)` tree (see the hashing notes in
   * `contract.rs`).
   */
  root: Uint8Array;
  /**
   * Assurance terms, flattened: a threshold of 0 means none (see
   * [`ClaimList::assurance`]).
   */
  threshold_claimers: number;
  /**
   * Most tokens this list mints across all claimers.
   */
  total: number;
  /**
   * `ipfs://<cid>` of the full tree (`builder-stellar-merkle-v1`). A hint:
   * consumers recompute the root from it before offering a claim.
   */
  tree_uri: string;
}

/**
 * A claimer's progress on one list (zero before their first claim).
 */
export interface ClaimRecord {
  /**
   * Tokens claimed so far, at most the leaf amount.
   */
  claimed: number;
  /**
   * Payments in escrow for this claimer (refundable while `Failed`).
   */
  escrowed: bigint;
}

/**
 * Wiring fixed at construction; no function changes it.
 */
export interface ClaimsConfig {
  /**
   * The Manager: the only caller of `launch`, `handoff` and
   * `recovery_upgrade`, and the authorizer of a list opened in Setup with
   * a price or assurance terms. The registry for `version()` and upgrade
   * approvals is read from the `Manager` key (the same address, written
   * at construction), falling back to this field for a ClaimMinter built
   * before that key existed.
   */
  manager: string;
  /**
   * The asset every list opened in Setup is priced in (`ClaimsConfig` at
   * `create_dao` / `create_module`). Lists opened after launch may use any
   * asset.
   */
  payment_asset: string;
  /**
   * The DAO's Token: mints every claim and says whether the DAO is Live.
   */
  token: string;
  /**
   * Receives every payment once the DAO is Live, and the assurance escrow
   * at launch. Fixed here, so nobody can redirect the escrow.
   */
  treasury: string;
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
 * `assurance_state` of a ClaimMinter assurance list.
 */
 export type AssuranceState =
  /**
   * Fewer distinct claimers than the threshold, deadline not passed.
   */
  { tag: "Open"; values: void } |
  /**
   * The threshold is reached; the DAO may launch until the deadline.
   */
  { tag: "Met"; values: void } |
  /**
   * The deadline passed and the DAO is not Live: refunds only.
   */
  { tag: "Failed"; values: void };

/**
 * What a ClaimMinter assurance list must reach, and by when (design §3).
 */
export interface AssuranceTerms {
  /**
   * Ledger timestamp after which an unlaunched DAO's list is `Failed`.
   */
  deadline: bigint;
  /**
   * Distinct claimers needed for `Met`.
   */
  threshold_claimers: number;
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
    export type ContractEvent = ClaimedEvent | RefundedEvent | ListClosedEvent | ListOpenedEvent | EscrowReleasedEvent | ClaimMinterLaunchedEvent | AdminChangedEvent | MigratedEvent | UpgradedEvent;
    
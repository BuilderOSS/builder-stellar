# Marketplace contract

Per-DAO fixed-price sales. Quick-buy pools sell stock minted into the Marketplace's custody; secondary listings escrow an existing NFT. Tribe Builder takes no protocol fee.

## Quick-buy pools ([design §4](../../docs/designs/membership-models.md))

```text
open_pool(price, asset, expires_at, size, max_per_buyer, max_sold_per_period, period_secs, gate) -> u32
restock(pool_id) -> u32
buy_from_pool(pool_id, page, token_id, buyer, max_price, proof)
set_pool_gate(pool_id, gate); pool_gate(pool_id)
close_pool(pool_id); sweep_pool(pool_id) -> u32 (pages left)
get_pool(pool_id); pool_stock(pool_id, page) -> Vec<u32>; pool_purchases(pool_id, buyer); open_pools(); next_pool_id()
```

A proposal grants the Marketplace a mint allowance (`token.increase_mint_allowance`) and opens a pool (admin, Live, unpaused). The pool's asset must be a Stellar Asset Contract (`NotStellarAsset`, 7728). Each pool reserves `size` of the allowance for itself: the allowance not reserved by other open pools must cover it (`AllowanceNotReserved`), so closing one pool never starves another. At most `MAX_OPEN_POOLS` (8) pools are open at once (`TooManyPools`); price, size, buyer cap, sales rate, and period must be positive (`InvalidPrice`, `InvalidPool`).

Anyone calls `restock`, which mints up to `common::MAX_RESTOCK` (42) tokens into custody per call and appends the ids to stock pages of up to 64 (`PoolStock(pool, page)`), until the pool has stocked its size (`PoolFullyStocked`). Custody holds no votes. A buyer picks a specific id with `buy_from_pool` (buyer auth, unpaused). It pays the pool price to the Treasury and sends the token. It refuses when the pool is closed or expired (`PoolClosed`), past `max_per_buyer` (`BuyerLimitReached`), past `max_sold_per_period` in the current period (`PoolRateLimited`), above `max_price` (`PriceAboveMax`), or for an id not on that page (`NotInPool`).

`close_pool` needs the Treasury before expiry and anyone after it. It releases the pool's unstocked reservation back to the Token (`release_mint_allowance`). Anyone then calls `sweep_pool` until it returns 0: each call moves up to `MAX_SWEEP` (25) unsold tokens back to the Treasury and empties their pages, visiting at most `MAX_SWEEP_PAGES` (25) pages, so a pool sold out on many pages takes a few more calls rather than one that could exceed a transaction's limits.

## Secondary sales

```text
list(token_id: u32, seller: Address, price: i128, expires_at: u64,
     max_fee_bps: u32, payment_asset: Address)
buy(token_id: u32, buyer: Address, max_price: i128, proof: Vec<BytesN<32>>)
set_resale_gate(gate: SaleGate); resale_gate()
cancel(token_id: u32, seller: Address)
expire(token_id: u32)
return_listing(token_id: u32)       // admin, while paused
recover_token(token_id: u32)        // admin, while paused
get_listing(token_id: u32) -> Option<Listing>
comment_listing(token_id: u32, body: String, author: Address)   // event-only
get_config()
```

The seller approves the Marketplace (`Token.approve`), then lists with seller auth. `max_fee_bps` and `payment_asset` are the terms the seller signed for: the listing fails with `FeeAboveMax` or `PaymentAssetMismatch` if the current config is worse, so a fee or asset change between signing and inclusion cannot apply. Listing escrows the token (its vote leaves the seller's delegate until it returns or is bought) and snapshots the fee and asset. `buy` fails with `PriceAboveMax` above `max_price`, splits payment between seller and Treasury, and delivers the token. Seller cancellation and permissionless expiry return the token to the seller.

The DAO can empty the escrow without the sellers, which it must do before unregistering the Marketplace (the Token refuses while it holds tokens, `ModuleHoldsTokens`). Both calls need the admin and a paused marketplace (`NotPaused`, 7729), and no payment moves. `return_listing` sends a listing's token back to its seller and emits `ListingCancelled`; it skips a token with no listing, so a seller who cancels during the vote cannot make the removal fail. `recover_token` sends a token that no listing or pool records to the Treasury; it refuses a listed token (`ListingExists`) and any token while a pool is not yet swept empty (`PoolOpen`). The Token refuses a token sent here by anyone but this contract (`ModuleCustodyClosed`, 7224), so such a token is one sent before that rule. Tokens enter only through `list` and `restock`: a removal proposal drafted while the market is open can still be undone by a listing made before its `pause` runs, so pause the market in an earlier proposal when members may still list.

## Who may buy ([private sales](../../docs/designs/private-sales.md))

Each pool has a gate, chosen in `open_pool` and changed by `set_pool_gate` while the pool is open (`PoolClosed` once closed or expired); resales share one gate, `set_resale_gate`. Both need the admin. A gate is `Open` (the default: no key), `Holders` (the buyer holds a token, `NotAHolder` 7731), or `Allowlist { root, tree_uri }` (a `merkle-v1` tree of `(address, 1)` leaves; `NotOnAllowlist` 7732; a zero root or a bad URI is `InvalidGate` 7733). `buy_from_pool` and `buy` take the buyer's proof (empty unless the gate is an allowlist) and check it after the price and before any payment. Listings follow the gate in force when they are bought. Nothing else reads a gate: `cancel`, `expire`, `return_listing`, `close_pool`, and `sweep_pool` work whatever it says. Events: `PoolGateChanged { pool_id, kind, root, tree_uri, changed_by }` (also right after `PoolOpened` for a gated pool) and `ResaleGateChanged`.

**Resales on a locked DAO.** When the Token's transfers are locked, this Marketplace is one of its transfer agents, and the resale gate is not Open, `list` moves the seller's token into escrow with `token.agent_transfer` on the seller's signature, with no approval. Otherwise it uses `transfer_from` after the seller's approval, which a locked Token refuses. The gate is read first, so an open market adds no Token reads to `list`.

## State and administration

Price must be positive; a listing's expiry must be in the future and at most `MAX_LISTING_DURATION` (180 days) away (`InvalidExpiry`, 7703; a pool's expiry has no maximum). The fee is 0–2,500 bps (25%, `common::MAX_FEE_BPS`; `InvalidFee`). It is `price * fee_bps / 10_000` rounded down, so it is zero on a very small price (below 40 base units at 250 bps) and the seller receives the whole price. The buyer pays the seller and the Treasury directly in the listing's asset, so a seller who removes their trustline (or loses authorisation) makes their own listing unbuyable until they restore it or cancel.

The constructor receives Token, the admin (launch admin), Treasury, payment asset, Manager, current hash, and default secondary fee. The payment asset must be a Stellar Asset Contract (`NotStellarAsset`), here and in `set_payment_asset`. It implements the Manager's `DaoModule` interface (`common::clients::DaoModuleApi`): Manager-only `launch(treasury, open)` checks the wiring, hands the admin to the Treasury (`AdminChanged`, unless `handoff` already did), sets open/paused state and emits `MarketplaceLaunched`; Manager-only `handoff(treasury)` hands the admin over early and stays in Setup; `payment_asset()` is compared by the Manager with the asset recorded at `create_dao` before launch; `renewal_keys(cursor, limit)` pages `Listing(0..minted)`, then each open pool's `Pool(id)` and `PoolStock(id, 0..pages)`, and `PoolGate(id)` (absent for an ungated pool), with bounds from instance storage only. It lists every listing slot in the window, expired or not, and never reads a listing entry, as the `DaoModule` contract requires. A listing runs at most 180 days (`MAX_LISTING_DURATION`); once it has expired, anyone's `expire` or the seller's `cancel` deletes it, and the sweep then finds nothing in its slot. It reports the token balance (escrow and stock) and the payment asset, though no payment ever rests here: buyers pay the Treasury and the seller directly. `PoolBuyer(pool, buyer)` counts belong to buyers (holder class).

While the stored layout differs from the code's `STORAGE_VERSION`, every entry point that changes state fails `StorageVersionMismatch` (7730); `upgrade`, `migrate` and the views (`version()`, `wasm_hash()`, `storage_version()`) stay open ([upgrade path](../../docs/SECURITY_MODEL.md#upgrade-path-and-migrations)).

Admin functions (`pause`, `unpause`, `set_payment_asset`, `set_secondary_fee_bps`, `upgrade`, `migrate`) require the launch admin in setup and the Treasury after launch; their events carry the admin as `changed_by`. Pausing blocks new listings, purchases, and pools, not cancellation, expiry, restocking, closing, or sweeping. `pause` on a paused market and `unpause` on an open one succeed and do nothing (no event), so a proposal that pauses first never fails on the current state. The Manager is also stored under its own instance key (`DataKey::Manager`, written by the constructor; older contracts fall back to the config): `upgrade`, `migrate` and `version` read it and the admin directly and never decode the config, so a later config layout cannot lock the upgrade path. Terminal listings are deleted; history lives in events/indexed views. Listing TTL is extended to 30 days when fewer than 7 remain.

Errors: block 7700. [Events](src/events.rs), [implementation](src/contract.rs), [storage](src/storage.rs). `cargo test -p marketplace`; cross-contract sales tests live in [dao-e2e](../e2e/README.md).

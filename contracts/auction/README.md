# Auction contract

Continuous English auctions for one governance NFT at a time. Payment uses a configured Stellar Asset Contract (SAC); native XLM is used through its native SAC address. Any other payment token is refused at construction and by `set_payment_token` (`NotStellarAsset`, 7419): a custom token could fake payments, refuse chosen refunds, or use up the budget inside the refund's `try_transfer`, which cannot be caught.

## Constructor and launch

The constructor receives the admin (launch admin), Token, Treasury, duration, reserve price, bid increment, time buffer, payment SAC, Manager and current hash. `version()` is read from the Manager registry. All wiring is fixed at construction.

The module starts paused in Setup. It implements the Manager's `DaoModule` interface (`common::clients::DaoModuleApi`):

- Manager-only `launch(treasury, start)` sets Live, checks the wiring, hands the admin to the Treasury (`AdminChanged`, unless `handoff` already did) and emits `AuctionLaunched`. `start=true` unpauses and creates the first auction; otherwise governance grants the Auction an allowance and unpauses later.
- Manager-only `handoff(treasury)` hands the admin over early and stays in Setup, which freezes the setters until launch.
- `payment_asset()` returns the configured payment token. The Manager compares it with the one recorded at `create_dao` before launching (`PaymentAssetMismatch`, 7132); error 7415 is retired.
- `renewal_keys(cursor, limit)` lists no keys (auction state is instance storage, refunds belong to bidders) and reports the token and payment balances the Auction holds.

## Interface and bounds

- `create_bid(bidder, token_id: u128, amount: i128, comment, proof: Vec<BytesN<32>>)` requires bidder auth; the amount must meet the reserve (first bid) or the previous bid plus the increment, and the bidder must pass the gate, all validated before any payment moves. `proof` is the bidder's allowlist proof under an Allowlist gate, empty otherwise.
- `settle_and_create_new()` settles and starts the next auction; `settle_auction()` settles while paused without a next auction. **Both require `now >= end_time`** (`AuctionActive`), so a pause cannot end a running auction early. No-bid auctions send the token to the Treasury (where it carries no votes). If the Token will not let the Auction mint the next token (its allowance is 0, for example after a proposal cut it), `settle_and_create_new` still settles and then pauses the Auction instead of starting another; `unpause` resumes once an allowance is granted.
- `recover_token(token_id)` is admin-only while paused: it sends a token no auction records to the Treasury. The token of an auction that has not settled is refused (`TokenInAuction`, 7420). The Token refuses to unregister the Auction while it holds tokens, and refuses a token sent to it by anyone but the Auction itself (`ModuleCustodyClosed`, 7224), so such a token is one sent before that rule. The Auction gains tokens only by minting its own lots.
- `cancel_auction()` is admin-only while paused: the only way to end a running auction. It refunds the leader and sends the token to the Treasury. It also works after the end time, until someone settles: the DAO, by proposal, can cancel an ended auction and refund the winner. That is the only exit when settlement can never succeed (for example, a frozen Treasury trustline for the payment asset); anyone can close the window by settling first.
- `pause(caller)` / `unpause(caller)` require the caller to be the admin; unpause requires Live state and starts an auction if none is running. Bids are refused while paused, but a running auction keeps its end time, so a pause that spans the end lets the current leader win; resume before the end, or cancel, if others should get a chance to bid.
- `get_auction()` (fails `NotLaunched` before the first auction) / `get_config()`.
- `pending_refund(bidder)`; `withdraw_refund(bidder)` requires bidder auth.
- Paused admin setters: `set_duration`, `set_reserve_price`, `set_min_bid_increment`, `set_time_buffer`, `set_payment_token`, `set_gate`. A change reaches the running auction: the reserve applies from its next first bid, the increment and the time buffer from its next bid, the duration from the next auction, and the payment token only before any bid was ever placed. A reserve below the minimum fails `InvalidBid` (7412).
- **Who may bid** ([private sales](../../docs/designs/private-sales.md)): `set_gate(gate: SaleGate)` (admin, paused) and `gate()`. `Open` (the default; no `Gate` key), `Holders` (the bidder holds a token, `NotAHolder` 7422), or `Allowlist { root, tree_uri }` (a `merkle-v1` tree of `(address, 1)` leaves published at `ipfs://`; `NotOnAllowlist` 7423; a zero root or bad URI is `InvalidGate` 7424). Emits `BidGateChanged { kind, root, tree_uri, changed_by }`. The gate is read only in `create_bid`: a leader keeps their place when it changes, and refunds, settlement, and `cancel_auction` never read it.
- `admin()`, `upgrade(from_hash, to_hash)`, `migrate()` (admin), `version()`, `wasm_hash()`, `storage_version()`. While the stored layout differs from the code's `STORAGE_VERSION`, every entry point that changes state fails `StorageVersionMismatch` (7421); `upgrade`, `migrate` and the views stay open ([upgrade path](../../docs/SECURITY_MODEL.md#upgrade-path-and-migrations)).

Duration is 300–2,592,000 seconds, reserve at least 1,000 base units, increment 1–100%, and time buffer 60–86,400 seconds (`InvalidTimeBuffer`, 7417). A bid with less than `time_buffer` left always moves the end to `now + time_buffer`; there is no cap, and `extension_count` only counts the extensions. The payment token locks after the first bid.

Outbid refunds push best-effort. A failed push credits a persistent pending refund and emits `RefundDeferred`; withdrawal emits `RefundWithdrawn`. `BidRefunded` means a successful push. See [TTL maintenance](../../docs/TTL_ECONOMICS.md).

Errors: block 7400.

## Tests

`cargo test -p auction`; `cargo test -p dao-e2e`. [Implementation](src/contract.rs), [helpers](src/helpers.rs), [events](src/events.rs), and [storage](src/storage.rs) define the exact behaviour.

Paused settlement (`settle_auction`) is permissionless but, like
`settle_and_create_new`, requires `now >= end_time`; it never starts a next
auction. The web rechecks the settlement mode so it cannot silently mint a next
auction instead, and never offers settlement before the end time.

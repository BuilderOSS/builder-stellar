# Design: private sales (who may bid and buy)

Status: built (contracts 0.6.0; migration 0017). The owner accepted every recommendation in § 13 (D1 to D7) on
2026-12-02. Implementation notes at the end record where the build differs.
Builds on: [membership-models](membership-models.md) (pools, allowances, `create_module`, the ClaimMinter's Merkle
format), [locked-tokens](locked-tokens.md) (`transfers_locked`, transfer agents), [STORAGE_DIET](../STORAGE_DIET.md),
[TTL_ECONOMICS](../TTL_ECONOMICS.md), [SECURITY_MODEL](../SECURITY_MODEL.md).

Where it came from: white-label sites for tribe customers, with presets such as "marketplace only, private" and
"auctions only, private".

## Summary

**Private means not everyone can join.** Only approved wallets may acquire a membership. It does not mean hidden
data: everything on chain stays public. Encrypted descriptions are a later idea and out of scope.

Today anyone can bid in the Auction, buy from a quick-buy pool, or buy a member's resale. The ClaimMinter already
covers private *primary* sales without a contract change: a paid claim list is an allowlist with a price. This
design adds one optional **gate** on each of the three remaining ways in:

| Way in | Contract | Gate lives on | Checked in |
|---|---|---|---|
| Auction bid | Auction | the Auction (one auction runs at a time) | `create_bid` |
| Quick-buy pool | Marketplace | each pool | `buy_from_pool` |
| Resale | Marketplace | the Marketplace (one resale gate) | `buy` |
| Claim list | ClaimMinter | each list (its Merkle root, as today) | `claim` (unchanged) |

A gate is one of three kinds:

- **Open** (the default, today's behaviour);
- **Members only:** the buyer already holds at least one token;
- **Invited wallets:** a Merkle root of approved addresses plus its published `tree_uri`, in the ClaimMinter's
  `merkle-v1` format.

Gates are checked only on the way in. Every way out (outbid refunds, `withdraw_refund`, settlement, `cancel`,
`expire`, `close_pool`, `sweep_pool`, `return_listing`, `recover_token`) ignores them, so a gate change can never
trap anyone's money or token.

Nothing changes in the Token, the Manager, or the ClaimMinter. No stored layout changes either, so a live tribe
gets gates with an `upgrade` proposal and no `migrate`.

## Constraints

- **Chain-only rule.** A buyer with public RPC must be able to find the gate and build a proof. The root and
  `tree_uri` are on chain, as for claim lists.
- **No layout change if avoidable.** A new field in `AuctionConfig`, `MarketplaceConfig`, or `Pool` changes how
  the stored entry decodes, so it would need a `STORAGE_VERSION` bump and a `migrate`. New keys whose absence means
  "Open" need neither.
- **Event budget.** A pool buy or a bid already publishes a fixed set of events. A gate adds no event to those
  calls.
- **Pre-mainnet.** Interfaces may break. Testnet tribes are upgraded by proposal or redeployed.

## 1. The gate type

In `common` (both contracts and the web bindings share it):

```rust
#[contracttype]
pub enum SaleGate {
    Open,
    Holders,
    Allowlist(AllowlistGate),
}

#[contracttype]
pub struct AllowlistGate {
    pub root: BytesN<32>,
    pub tree_uri: String, // ipfs://…, at most MAX_STRING_LENGTH (256)
}
```

`common::merkle` takes over the ClaimMinter's `leaf_hash`, `node_hash`, `verify_merkle_proof`, `check_tree_uri`,
and `MAX_PROOF_LEN` (32). The ClaimMinter calls the shared code. Its behaviour and `test-vectors/merkle-v1.json` stay
the same.

**Allowlist leaves (decision D1).** Recommended: a leaf is the `merkle-v1` leaf `(address, 1)`. The amount is fixed
at 1, so `create_bid`, `buy_from_pool`, and `buy` take only a proof, and a tree built for an allowlist is a
`merkle-v1` tree whose every amount is 1. The tree file says `"kind": "allowlist"` so the web never confuses it
with a claim tree. The alternative is to let the amount be a per-wallet cap on pool purchases (§ 13).

**Checks.**

- `Holders`: `token.balance(buyer) > 0`. A member whose only token sits in Marketplace escrow is not a holder until
  it returns, the same rule as members-only delegation.
- `Allowlist`: `verify_merkle_proof(buyer, 1, proof, root)`; a proof longer than 32 siblings fails.
- Setting a gate validates `tree_uri` (`ipfs://`, non-empty, at most 256 bytes) and refuses an all-zero root.

## 2. Interface changes

**Auction** (errors from 7422):

```text
create_bid(bidder, token_id, amount, comment, proof: Vec<BytesN<32>>)   // proof empty unless Allowlist
set_gate(gate: SaleGate)                                                 // admin, while paused (like every setter)
gate() -> SaleGate
```

**Marketplace** (errors from 7731):

```text
open_pool(price, asset, expires_at, size, max_per_buyer, max_sold_per_period, period_secs, gate: SaleGate) -> u32
buy_from_pool(pool_id, page, token_id, buyer, max_price, proof: Vec<BytesN<32>>)
buy(token_id, buyer, max_price, proof: Vec<BytesN<32>>)
set_pool_gate(pool_id, gate)            // admin; open pools only (PoolClosed otherwise)
set_resale_gate(gate)                   // admin
pool_gate(pool_id) -> SaleGate;  resale_gate() -> SaleGate
```

The admin is the launch admin in Setup and the Treasury, by proposal, once Live, as for every other setter. An
early `handoff` (an assurance drive) freezes the gates with the other settings.

**Why the buyer passes the proof each time, and the contract records nothing.** The other choice is an `admit(buyer,
proof)` call that writes an `Admitted(buyer)` entry. That costs one persistent entry per buyer and a second
transaction before the first bid, and it needs rules for what happens to admissions when the root changes. A proof
argument is at most 32 hashes of 32 bytes, costs a few `sha256` calls, and always checks the current root.

## 3. Per contract or per pool

- **Auction: per contract.** One auction runs at a time and the next one starts in the settlement call, so a
  per-auction gate would have to be set inside settlement. The gate applies to every auction until it is changed.
- **Pools: per pool.** Pools are independent sales with their own price, size, and caps; a tribe may run a public
  pool and an invite-only pool side by side. The gate is chosen in `open_pool` and can be changed while the pool is
  open.
- **Resales: one gate for the Marketplace.** Resales are listed by members, not by the tribe, so there is no
  per-sale proposal to carry a gate. A listing does not snapshot the gate: the gate protects the tribe, not the
  seller, and `buy` reads the current one. A seller whose buyer is no longer admitted can cancel at any time.

Decision D3 asks the owner to confirm this split.

## 4. Setting gates at creation and changing them later

**Recommended (D2): setters in Setup, no Manager change.** `create_dao` and `create_module` stay as they are.

- The web's create flow sends `auction.set_gate` and `marketplace.set_resale_gate` as Setup transactions signed by
  the launch admin, next to artwork and founder mints. Nothing can be bought or bid before launch (the Auction does
  not start and pools open only once Live), so there is no window in which a private tribe is open.
- The launch checklist shows each gate and blocks launch in the web, not on chain, when the chosen preset says
  private but a gate is still Open.
- An assurance drive freezes the gates with every other setting, so they must be set before `open_assurance`.
- **A module added after launch** is created closed (`open = false`), so the same proposal sets its gate and then
  opens it: `create_module`, `register_module`, `increase_mint_allowance`, `set_gate`, or `open_pool(…, gate)`, then
  `unpause`.
- **Pools** get their gate in `open_pool`, which is always a proposal.
- **Later changes** are proposals calling the setters. The Auction setter needs the Auction paused, as its other
  setters do, so the proposal is `pause`, `set_gate`, `unpause`.

The alternative is a `gate` field in the Manager's `AuctionConfig` and `MarketplaceConfig`, passed to each
constructor. It sets the gate in the creation transaction, but needs a Manager release, new constructor arguments,
and new `PendingDao` checks, for no change in what a buyer can do.

## 5. Locked tribes and resales

Today, on a tribe with `transfers_locked`, the Token refuses a holder's approval of the Marketplace, so members cannot
list at all. Only the Treasury (DAO custody, path 1) can list. A private tribe with locked transfers has no resale
market.

On an unlocked tribe, a gate on the Marketplace does not stop a member transferring a token straight to anyone,
outside the Marketplace. **A gate controls the doors the tribe runs. Only `transfers_locked` controls the Token.** A
private tribe that means it should lock transfers, and the private presets do (D7).

**Recommended (D4): gated resales on locked tribes through the transfer-agent path.** When the Marketplace is a
transfer agent (`transfer_agents: [marketplace]` at `create_dao`, or `set_transfer_agent` by proposal) and its resale
gate is not Open, `list` moves the seller's token into escrow with `token.agent_transfer(marketplace, seller,
marketplace, id)` instead of `transfer_from`. The seller signs `list` as today, and no approval is needed. `buy`
moves the token out of custody (path 1), so the Token needs no change.

- On a locked tribe with an Open resale gate, `list` keeps today's path and the Token refuses it
  (`TransfersLocked`). A locked tribe never gets an open resale market by accident.
- On an unlocked tribe `list` keeps today's approval path; the gate still applies to `buy`.
- Making the Marketplace a transfer agent is already a flagged power (locked-tokens). The web explains it here as
  "Members can resell, but only to wallets the tribe has approved".
- Changing the resale gate to Open by proposal on a locked tribe stops new listings. Listings already in escrow
  stay buyable by anyone, as the vote chose. The web flags such a proposal.

The alternative is to keep resales impossible on locked tribes. Members then leave only by giving the token back to
the Treasury or by a DAO-approved transfer.

## 6. A gate change during an auction

`set_gate` needs the Auction paused, and a paused Auction refuses bids. The running auction keeps its end time
(pausing never ends an auction early).

**Recommended (D5): the gate is checked when a bid is placed, never at settlement.** After a gate change the current
leader keeps their place. Later bids must pass the new gate. If the tribe must remove the leader, the same proposal
calls `cancel_auction` (admin, paused), which refunds the leader and sends the token to the Treasury: the existing
refund path.

Checking again at settlement would let a winner who passed the gate lose the token over a change made after they
bid, and a Members-only check at settlement could fail because the winner listed their only token meanwhile. It also
puts a refund inside settlement, which today never refunds.

## 7. Refund paths

Gates add no new refund path, and no exit checks a gate:

- **Auction.** An outbid leader is refunded by push, or credited to `PendingRefund` and withdrawn later, whatever
  the gate says about them now. `cancel_auction` refunds the leader. A refused bid moves no money: the gate is
  checked after `require_auth` and before the payment transfer, with the other bid checks.
- **Pools.** A refused buy moves nothing. `close_pool` and `sweep_pool` are unchanged.
- **Resales.** A refused buy moves nothing. `cancel`, `expire`, and `return_listing` return the token to its seller
  as today, whatever the gate.
- **Claim lists.** Unchanged, including assurance refunds.

## 8. Storage and TTL

No stored struct changes shape, so `STORAGE_VERSION` stays 1 in both contracts.

| Key | Contract | Class | Contents | Renewal |
|---|---|---|---|---|
| `Gate` | Auction | instance | `SaleGate`; absent = Open | with the instance |
| `ResaleGate` | Marketplace | instance | `SaleGate`; absent = Open | with the instance |
| `PoolGate(id)` | Marketplace | persistent | `SaleGate`; absent = Open; written only for a gated pool | `renewal_keys` lists it with each open pool's `Pool(id)` (absent keys are skipped, as for listings); kept with `Pool(id)` after the pool closes |

Cost: an Allowlist gate is about 32 bytes of root, up to 256 bytes of `tree_uri`, and the enum and namespace
overhead, so about 350 bytes at most. Members only and Open store nothing or a few bytes. The two instance gates add
at most about 0.7 KB to instances every call already reads. A pool gate is read only by `buy_from_pool`, which is why
it is a separate persistent key rather than a field of the instance `OpenPools` list. At most 8 pools are open, so at
most 8 more entries in the sweep.

The `tree_uri` is stored, not left to an event, for the same reason the ClaimMinter stores it: a buyer must be able
to find the tree from chain state alone (STORAGE_DIET, chain-only rule).

Per call: a Members-only check is one cross-contract `balance` read. An Allowlist check is at most 33 `sha256`
hashes. The proof argument adds at most 1 KB to the transaction.

TTL_ECONOMICS and the `renewal_keys` e2e (listed keys against a ledger scan) gain `PoolGate(id)`.

## 9. Errors

| Contract | Code | Name | When |
|---|---|---|---|
| Auction | 7422 | `NotAHolder` | `create_bid` under Members only by a wallet with no token |
| Auction | 7423 | `NotOnAllowlist` | `create_bid` whose proof does not reach the root (or is longer than 32) |
| Auction | 7424 | `InvalidGate` | `set_gate` with a zero root or a bad `tree_uri` |
| Marketplace | 7731 | `NotAHolder` | `buy_from_pool` / `buy` under Members only by a wallet with no token |
| Marketplace | 7732 | `NotOnAllowlist` | `buy_from_pool` / `buy` whose proof does not reach the root |
| Marketplace | 7733 | `InvalidGate` | `open_pool` / `set_pool_gate` / `set_resale_gate` with a zero root or a bad `tree_uri` |

Separate codes for "not a holder" and "not on the list" let the web say which door was closed.

## 10. Upgrade path for live tribes

1. The platform registers the new Auction and Marketplace hashes and approves `old → new` (as for any release).
2. A tribe that wants gates passes a proposal: `auction.upgrade(old, new)` and/or `marketplace.upgrade(old, new)`,
   then the gate setters (`pause`, `set_gate`, `unpause` for the Auction). No `migrate`: the stored layout is
   unchanged, and absent gate keys read as Open.
3. A tribe that does nothing keeps its old code and stays open. Its web pages call the old signatures (the web
   picks the bindings by the module's `version()`, as it does for other version differences).

The interface does change (`create_bid`, `buy_from_pool`, `buy`, and `open_pool` take one more argument), so the web
must support both until every testnet tribe has upgraded or been redeployed. The module-versions surface in Manage
already shows when a module is behind.

## 11. Indexer and read model

**Events (new):**

- Auction `BidGateChanged { kind, root, tree_uri, changed_by }`, where `kind` is `open`, `holders`, or `allowlist`
  and `root` / `tree_uri` are empty unless it is `allowlist`.
- Marketplace `ResaleGateChanged { kind, root, tree_uri, changed_by }` and `PoolGateChanged { pool_id, kind, root,
  tree_uri, changed_by }`. `open_pool` with a gate other than Open emits `PoolGateChanged` after `PoolOpened`, so
  `PoolOpened` keeps its shape.
- `SecondaryListingCreated` keeps its shape; whether a listing went through the agent path is
  visible from the Token's `AgentTransfer`.

**Goldsky:** decode the three events, one fixture each in `test/every-event.test.mjs`.

**Database:** a new migration (`0017_sale_gates.sql`) adds the current gate per Auction, per pool, and for resales
(latest event wins), and joins them into the auction and marketplace views the web reads.

**Feed:** "Bidding is now open to invited wallets only" / "to members only" / "to everyone"; the same for a pool
and for resales. Every change to a gate is a public feed row.

## 12. Web

- **Create flow presets.** "Auctions only, private" and "Marketplace only, private" (the white-label presets) set the
  module, `transfers_locked` on, the gate kind, and, for the marketplace preset, the Marketplace as a transfer agent
  if D4 is accepted. The Advanced section shows "Who can join" per module: Everyone, Members only, or Invited
  wallets.
- **Invited wallets.** The same tree builder and IPFS pinning as claim lists (`apps/web/src/lib/minter/tree.ts`),
  with every amount 1 and `"kind": "allowlist"`; CSV upload of addresses; the built root and `tree_uri` go into the
  setter.
- **Manage → Membership.** Each module row shows its gate. Changing it drafts a proposal with registered governance
  actions (for the Auction: `pause`, `set_gate`, `unpause`). Each pool row shows its own gate.
- **Bid and buy preflight.** Read the live gate. For Invited wallets fetch the tree from `tree_uri`, check it against
  the root (as the claims page does), and find the wallet's proof. If the wallet is not on the list, or holds no
  token under Members only, the action is disabled with one plain line ("Bidding is open to invited wallets. This
  wallet is not on the list.") and no transaction is prepared. `apps/web/src/lib/contract-errors.ts` maps the new
  codes.
- **Public pages** show a small "Invited wallets" or "Members only" label next to the price, with a link to the
  published list for Invited wallets. Everything stays visible to everyone; only acting is gated.

## 13. Decisions

All seven were accepted as recommended on 2026-12-02.

| ID | Question | Decided | Rejected alternative |
|---|---|---|---|
| D1 | What does an allowlist leaf hold? | `(address, 1)`: a plain list of approved wallets; interfaces take only a proof | `(address, n)`: `n` is a per-wallet cap on pool purchases (min with the pool's `max_per_buyer`); interfaces also take `n` |
| D2 | How is a gate set when a tribe is created? | Setup setters signed by the launch admin; no Manager change (§ 4) | A `gate` field in the Manager's module configs and constructors (Manager release) |
| D3 | Where do gates live? | Auction: one per contract; pools: one per pool; resales: one per Marketplace (§ 3) | One gate for the whole Marketplace, pools and resales together |
| D4 | Resales on locked tribes | The Marketplace, as a transfer agent with a gated resale gate, escrows listings via `agent_transfer` (§ 5) | No resales on locked tribes, as today |
| D5 | A gate change while an auction runs | Checked at bid time only; the leader keeps their place; `cancel_auction` if the tribe must remove them (§ 6) | Re-check the winner at settlement and refund on failure |
| D6 | A combined "members or invited wallets" gate | Not now: put current members in the tree | A fourth kind, `HoldersOrAllowlist` |
| D7 | Do the private presets turn on `transfers_locked`? | Yes, and the web warns when a gated tribe is unlocked | Leave it to the Advanced section |

## Success Criteria

- With each gate kind, the right wallets can bid, buy from a pool, and buy a resale, and the others fail with
  `NotAHolder` or `NotOnAllowlist` with no payment moved.
- Open gates (and absent keys) behave exactly as today: the existing Auction and Marketplace suites pass with an
  empty proof.
- A gate change never blocks an exit: an outbid refund, `withdraw_refund`, settlement, `cancel_auction`, `cancel`,
  `expire`, `return_listing`, `close_pool`, and `sweep_pool` all succeed for a wallet the new gate refuses.
- After a gate change mid-auction the leader still wins at settlement; a new bid must pass the new gate.
- The shared `common::merkle` passes `merkle-v1.json`, and the ClaimMinter suite passes unchanged.
- An upgrade from the current release to the gated release needs no `migrate`; gates read Open until set.
- `renewal_keys` lists `PoolGate(id)` for gated open pools, checked against a ledger scan in e2e.
- If D4 is accepted: on a locked tribe whose Marketplace is a transfer agent with a gated resale gate, a member lists
  without approving anyone and an admitted wallet buys; with an Open resale gate the listing is refused
  (`TransfersLocked`); the voting-units invariant stays green with agent listings in its sequences.
- Goldsky decodes the three new events; the web disables bid and buy for a wallet the gate refuses.

## Implementation notes (2026-12-02)

Choices made while building. Each refines the design without changing what it guarantees.

- **Event names.** The Auction emits `BidGateChanged` and the Marketplace `PoolGateChanged` and `ResaleGateChanged`, so no two contracts share a gate event name in the decoder. Gate changes are public feed rows ("Bidding is now open to members only"), like the membership switches; nothing is marked prominent.
- **`PoolGate(id)` stays with its pool.** It is kept after the pool closes, like `Pool(id)`, and is renewed only while the pool is open: `renewal_keys` lists it after the pool's stock pages, present or not, as it lists empty listing slots. `sweep_pool` does not remove it.
- **Shared code in `common`.** `common::merkle` holds the leaf, node, and proof rules (the ClaimMinter calls it, and `merkle-v1.json` still pins it); `common::gate::SaleGate` carries `check`, `is_valid`, and the event fields. The Token client gained `balance`, `transfers_locked`, `transfer_agents`, and `agent_transfer`; the Token itself is unchanged.
- **The agent path authorises the seller in a nested call.** On the agent path the seller's signature on `list` also covers the Token's `agent_transfer` beneath it (e2e `a_private_tribe_admits_only_approved_wallets` checks that auth tree). The wallet sees one signature.
- **Treasury purchases carry the Treasury's proof.** Preparing `treasury-buy-listing` reads the resale gate for the Treasury (`/api/dao/[daoId]/marketplace/resale-gate`) and fixes its proof in the proposal. A gate that refuses the Treasury stops the purchase there, saying what to change, so it never passes a vote only to fail when it runs.
- **Old modules in the web.** A module whose code predates sale gates has no `gate()`, `pool_gate()`, or `resale_gate()`. The web treats it as Open and builds its `create_bid`, `buy`, and `buy_from_pool` from the contract's own on-chain spec, without a proof. `open_pool` is still encoded with a gate, so such a market is upgraded before the app opens a pool there (TODOS.md).
- **Invite lists reuse the claim-list file.** The published file is a claim tree whose every amount is `"1"`, with `"kind": "allowlist"`; the web rebuilds it and checks it against the root before giving out a proof, as for claims. Proofs are served by `/api/dao/[daoId]/auctions/gate` for bids and computed on the server inside the marketplace preparation for purchases.
- **Create flow.** "Who can join?" sets `private` on the auction and market drafts, turns on locked transfers (D7), and names the Marketplace in `transfer_agents` (D4). The gates themselves are set in Setup on the launch page, which shows "Who can bid" and "Who can buy resales". The launch block (§ 4) reads the choice from the creation record kept in the creator's browser: while a chosen gate is Open, Setup shows a blocked "Choose who can join" step and launch stays disabled. The chain has no record of the choice, so another browser sees the gates in Setup without the block.
- **Where gates show.** Not on the Modules card in Manage → Membership (§ 12). The launch page shows and sets them in Setup, the auctions page and listing cards show the current gate, and a pool's gate is chosen when the pool is opened. Changes are proposals built with the "Who can join" actions (`set-bid-gate`, `set-pool-gate`, `set-resale-gate`).
- **Voting invariant.** No new operation: the Token is unchanged and `agent_transfer` into the agent's own custody is already in the invariant's sequences; the private-sales e2e checks the votes move with an agent listing and its purchase.

### Test map

| Success Criterion | Tests |
|---|---|
| Each gate kind admits the right wallets; refusals move no payment | auction `refunds::members_only_refuses_…`, `refunds::an_allowlist_admits_only_wallets_with_a_proof`; marketplace `gates::a_members_only_pool_sells_only_to_holders`, `gates::an_allowlist_pool_needs_the_buyers_own_proof`, `gates::the_resale_gate_admits_buyers_and_never_blocks_the_seller`; e2e `private_sales::a_private_tribe_admits_only_approved_wallets` |
| Open gates behave as before | the existing Auction, Marketplace and e2e suites with an empty proof; `refunds::the_gate_is_open_until_set`, `gates::pools_and_resales_are_open_until_gated` |
| A gate change never blocks an exit | auction `refunds::a_gate_change_keeps_the_leader_and_never_blocks_refunds_or_settlement`, `refunds::cancelling_refunds_a_leader_the_new_gate_refuses`; marketplace `gates::a_closed_gated_pool_still_closes_and_sweeps`, `gates::the_resale_gate_admits_buyers_and_never_blocks_the_seller` |
| Gate validation and admin | auction `refunds::set_gate_needs_the_pause_the_admin_and_a_valid_allowlist`; marketplace `gates::gates_must_be_well_formed`, `gates::set_pool_gate_is_the_admins_and_only_for_open_pools`, `gates::the_launch_admin_sets_the_resale_gate_in_setup` |
| Shared Merkle code passes `merkle-v1.json` | minter `the_contract_hashes_the_shared_leaf_vectors`, `the_contract_accepts_the_web_builders_proofs` |
| No migration needed | `STORAGE_VERSION` unchanged; the skipped-migration tests call the new setters |
| `PoolGate(id)` in renewal | marketplace `renewal_keys_pages_listings_then_open_pools`, `gates::renewal_keys_list_the_gate_of_each_open_pool` |
| Agent listings on a locked tribe (D4) | marketplace `gates::a_locked_dao_lists_through_the_agent_path_only_behind_a_gate`; e2e `private_sales::a_private_tribe_admits_only_approved_wallets`, `private_sales::a_gate_alone_does_not_open_resales_on_a_locked_tribe` |
| Indexer and web | `packages/goldsky` `every-event`, `dao-events-transform` (sale gates), `read-model.integration` (sale gates); web `sale-gates/*.test.ts`, `marketplace/actions.test.ts`, `proposal-actions/contract-spec.test.ts` |

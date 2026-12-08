# Database schema

PostgreSQL read model for the Goldsky-indexed DAO deployment. Operational
guide, migrations and scripts: [`db/README.md`](../db/README.md). The Prisma
models in `apps/web/prisma/schema.prisma` map onto the views marked **Prisma**.

## Layers

1. **Landing tables** (written by Goldsky, append-only): `chain.raw_events`,
   `chain.decoded_events`, `app.activity_feed_events`.
2. **Views** (everything else): derive all state from `chain.decoded_events`
   through `chain.events`, which casts the text `topics`/`args` to jsonb with
   `chain.jsonb_safe` (a `\u0000` escape, which jsonb refuses, becomes
   U+FFFD; the decoder already replaces NUL in free text before the sink).
   A view that casts an event field reads only the roles the Manager deployed,
   and `manager.module_versions` also casts storage versions with
   `chain.try_int` (NULL for a value that is not a whole number in range), so
   the views ignore malformed values from outside modules instead of failing.
   A u64 field with no upper bound on chain (an expiry, a pool period, an
   assurance deadline) is cast with `chain.u64_bigint`: a value past the bigint
   range reads as 9223372036854775807, still later than any ledger time, and
   the exact value is on chain (migration 0013). A cast in a condition reads
   only the view's own rows ([Casts in conditions](#casts-in-conditions),
   migration 0016).

All rows are scoped by `deployment_id` (`manager:<MANAGER_CONTRACT>`); DAO rows
by `dao_id` (the DAO token contract address).

### Casts in conditions

PostgreSQL does not promise an order for the parts of a `WHERE`, `JOIN ... ON` or
`LATERAL` condition. A cast there could meet a row the view's role condition is
meant to exclude, such as an outside module's `refunded` with a word for
`list_id`, and the error would stop the read for every reader. What the planner
does: a condition on one relation runs at that relation's scan, before any join;
the conditions of one scan run cheapest first, and a text equality costs less
than any expression with a cast; an aggregate reads only the rows that pass its
query's `WHERE`; and a condition on columns outside a `DISTINCT ON` key, an
aggregate's output or a `LIMIT` subquery is never moved below it. So a cast can
meet another contract's row only when the relation it reads has no condition of
its own that excludes that row. Every cast of an event field in a view condition:

| View | Cast | Rows that reach it | Status |
| --- | --- | --- | --- |
| `governance.proposals` | `proposal_scheduled`'s `vote_start`, `vote_end` and `quorum_votes` (select list; a reader's filter on those columns moves to that scan) | before 0016, every `proposal_scheduled` of the deployment on a hash or merge join: the join was its only contract condition | Fixed in 0016: its own `contract_role = 'governor'`, and `chain.u64_bigint` / `chain.try_numeric` |
| `claims.claimers` | refund lookup, `list_id` in `WHERE` | the ClaimMinter's own `refunded` rows (role and contract conditions on the same scan) | 0016 reads it through `chain.u64_bigint`, so no order can raise |
| `token.approvals`, `token.operator_approvals`, `token.transfer_agents`, `manager.vote_sources` | `WHERE` on `live_until_ledger`, `enabled`, `approved` | the rows of the `DISTINCT ON` subquery: the latest event per key, of the view's own role | Safe: the condition names a column outside the `DISTINCT ON` key, so it is never moved below it |
| `token.approvals` | `NOT EXISTS (... x.token_id = (ap.t ->> 'token_id')::bigint)` | `ap`: above the `DISTINCT ON`; `x`: `token.transfers`, role `token` on its own scan | Safe |
| `governance.proposals` (tallies, `eta`), `claims.lists`, `marketplace.pools`, `token.delegate_state`, `auction.auction_state()` | aggregate arguments and `FILTER (WHERE ...)` | the rows that pass the subquery's `WHERE`: one contract of the view's role | Safe: an aggregate reads only rows that pass `WHERE` |
| `manager.daos` | the profile's `ORDER BY (t ->> 'seq')::bigint` | the Metadata contract's `profile_updated` rows | Safe: sort keys are computed for the rows the scan returns |
| `marketplace.pool_stock`, `metadata.token_seeds` | `generate_series` and `LATERAL` casts per restock or seed event | the outer event row, after its role condition | Safe: a lateral call runs once per outer row returned |
| `app.activity_feed` | `topics::jsonb` in two `JOIN` conditions | Manager rows | Safe for any row: the activity script writes `topics` only after `JSON.parse` accepts it (else `{}`), and the decoder replaces NUL in every string, so jsonb reads every row's `topics` |

A reader's filter on a cast column of the select list (`token_id = 3` on
`token.inventory`, a `pool_id`, a `list_id`) becomes a condition on the event row
the column is cast from, on the same scan as the view's role condition. Those
reads rely on the planner running a scan's cheapest condition first. PostgreSQL
does this in every release, but the manual does not promise it. The integration
test "a malformed value under another role leaves filtered reads readable on
every plan" lands outside-module events with a word for every number, under the
names and fields of the domain events. It checks those reads on the default and
sequential-scan plans, the `governance.proposals` reads on hash and merge joins
too, and every view in full.

## Event conventions

- `event_name` is the on-chain topic 0 symbol in snake_case (`dao_created`,
  `vote_cast`, `pool_purchased`).
- `topics` is a JSON object of the named topics after the name, for example
  `proposal_created` → `{"proposal_id": "<hex>", "proposer": "G…"}`.
- `args` is a JSON object of the event data fields.
- The decoder's topic names are tested against the Rust sources
  (`packages/goldsky/test/contract-alignment.test.mjs`).
- Tenant resolution: every DAO contract via `manager.event_identity`, the core
  four from `dao_created` on and each module inside its registration window
  (`manager.module_registrations`). Positions compare as `pos` =
  `[ledger, tx, op, evt]`; a window opens at `[ledger, tx, -1, -1]`, so the
  registering transaction's own events (a module's constructor) count.
- An event the decoder doesn't know (a module deployed outside the Manager) has
  positional `topic_N` / `arg_N` keys.

## Views

Every domain view reads `chain.events` (the decoded events with `t` = topics and
`a` = data as jsonb, `pos` = `chain.event_position(...)`, `closed_at`) or
`manager.module_events` (the same rows joined to their DAO through
`manager.event_identity`). "Latest" and "first" lookups order by `pos`, then
`event_id`. Views exist only for what the app reads or what a replay must be
able to answer; configuration the app reads from chain (auction and marketplace
settings, artwork definitions, the renderer, platform registry pointers) has no view.

### manager

| View | Reads | Notes |
| --- | --- | --- |
| `dao_registry` | `dao_created` | one row per DAO: deployer, launch admin, the core four contracts and what `create_dao` deployed for `auction`, `marketplace`, `claims` (NULL for a kind it didn't), each `<kind>_wasm_hash`, `created_slug` (the slug requested at creation, not unique). `manager.module_role()` maps a registry kind to its role |
| `created_modules` | registry, `module_created`, `current_implementations_updated` | every module this deployment's Manager deployed, with the DAO it deployed it for: `dao_id` (`dao_created`'s token, or `module_created`'s `token_address`), `kind`, `contract_id`, `wasm_hash` (from `dao_created`, else the current implementation when `create_module` ran) (migration 0015) |
| `manager_modules` | `created_modules` | the same rows without `dao_id` |
| `module_registrations` | `module_registered`, `module_unregistered`, `created_modules` | one row per registration window of a module on a DAO's Token: `kind` (as registered), `module_role` (the kind the Manager deployed it as when it deployed it for this DAO, else `module`; another DAO's Manager-built module is `module`, migration 0015), `module_contract`, `non_voting`, the window (`from_pos`, `until_pos`, `registered_*`, `unregistered_*`), `created_wasm_hash` (the Manager's creation hash, whichever DAO registers it; NULL: deployed outside the Manager) |
| `dao_modules` **Prisma** | registry, `module_registrations` | one row per DAO contract: the core four (live for good) and every module ever registered, at its latest registration (`registered` false once unregistered) |
| `event_identity`, `module_events` | registry, `module_registrations` | contract → DAO with the window its events belong to (a module registered by two DAOs belongs to both); every DAO contract event inside its window, with its DAO: the base of every domain view, and where an unregistered module's later events are dropped |
| `dao_launches` | `dao_launched` | per launched DAO: `launch_auction`, `launch_marketplace`, `registry` (the module entries at launch), `launched_*` |
| `assurance_drives` **Prisma** | `assurance_opened`, `dao_launched`, `slug_released` | per drive: `claim_minter`, `list_id`, `deadline`, launch flags, `opened_*`, and `outcome` (`open`, `launched`, `released`). Whether the threshold is met is chain state (`claims.lists` has the counts) |
| `dao_previous_slugs` **Prisma** | `slug_changed` | one row per slug a DAO moved away from, with its event position. Not reserved: the app redirects an old link only while no DAO holds it |
| `daos` **Prisma** | registry, `dao_modules`, `dao_launches`, `assurance_drives`, `dao_created`/`pending_slug_updated` (request), `slug_claimed`/`slug_changed`/`slug_released` (claimed), `token_initialized`/`metadata_updated`, token `admin_changed`, `profile_updated`, auction `paused`/`unpaused`, `marketplace_paused`/`unpaused` | `status` pending/operational; `slug` (claimed once launched or reserved by a drive, else requested; `slug_claimed`, `requested_slug`, `claimed_slug` disambiguate; `slug_released` frees a failed drive's); `token_name`/`token_symbol`; `profile`, `profile_hash`, `profile_seq` (highest `seq` per Metadata contract, computed inline; the app shows `profile` only after hashing it and matching Metadata's on-chain `profile_hash()`); `admin_address` (launch admin, then the Treasury); `auction_contract`, `marketplace_contract`, `claims_contract` (the registered module of each kind now, NULL without one); `assurance_outcome`; `auction_enabled`, `auction_paused`, `marketplace_enabled` from the launch flags and pause events (false/NULL without the module) |
| `module_launches` **Prisma** | each contract's `<role>_launched` | per DAO contract: `is_live`, `treasury`, `started` (auction), `opened` (marketplace), `grants` (token: `[{module, allowance}]`). A module deployed outside the Manager has no launch event the platform knows: `is_live` false (read it on chain) |
| `implementations` **Prisma** | `implementation_registered`, `implementation_revoked` | `name`, `version`, `published_ledger`, `revoked`, `revoked_ledger` |
| `vote_sources` **Prisma** | `vote_source_approved` | vote sources new tribes may choose: the latest approval event per `source`, kept while it approves (`name`, `approved_ledger`); chain truth is `is_vote_source_approved` (migration 0011, `docs/designs/governance-adapter.md`) |
| `module_versions` **Prisma** | `upgraded`, `migrated` (each contract the Manager deployed) + `dao_modules` | per DAO contract: `current_hash` (latest `to_hash`, else the creation hash), `current_version` (the registry version of `current_hash`, as the contract's `version()` reads it), `storage_version` (the latest `to_storage_version`, else 1), `upgrade_count`, `last_upgraded_*`. A module deployed outside the Manager (role `module`) has no `current_hash` or `current_version`: the view ignores its own `upgraded` and `migrated` events (migration 0012). `scripts/renew-code-ttl.mjs` reads `current_hash` |
| `settings` | `manager_initialized`, `admin_proposed`, `admin_proposal_cancelled`, `admin_changed`, `factory_paused`/`factory_unpaused` | one row per deployment: `admin`, `pending_admin` (NULL after an accept or a cancel), `factory_paused` (the contract has no getter; a pause blocks `create_dao`, `create_module`, `open_assurance`, `launch_dao`, `launch_when_ready` and `change_slug`) |

Not projected: `latest_implementation_set`, `upgrade_approved`, `upgrade_approval_revoked`,
`manager_upgraded`, `upgrade_delay_changed`, `claims_recovered`, `nqg_votes_deployed`,
`current_nqg_votes_updated` (all are feed rows; the app reads the registry pointers and the
upgrade notice from chain). `current_implementations_updated` is read
only for `created_modules`' hashes.

### token

| View | Reads | Notes |
| --- | --- | --- |
| `transfers` | `mint`, `transfer` | `transfer_type`, `from_address` NULL for mints |
| `inventory` **Prisma** | transfers | current owner per token |
| `delegate_state` | `delegate_changed`, `delegate_votes_changed` | latest delegate and voting power per address (the half of `members` that does not need the inventory) |
| `members` **Prisma** | inventory, `delegate_state` | owned count, delegate, voting power, `last_activity_ledger` (latest ledger of a held token); holders plus addresses that hold nothing but have a delegation |
| `delegates` **Prisma** | `delegate_state`, inventory, `modules` | the delegate picker's list of everyone who holds votes or is delegated to: `voting_power`, `owned_token_count`, `delegator_count`, `custody`, and `is_member` by the Token's members-only rule (holds a token and is not custody; a member whose tokens are all escrowed on the Marketplace is not one while listed) |
| `mint_allowances` | `mint_allowance_changed` | the last allowance set per module, with `changed_by` (mints spend silently, so this is an upper bound; the live amount is `mint_allowance()` on chain; `4294967295` is unlimited). The admin mints without an allowance and is never listed |
| `modules` | `module_registered`, `module_unregistered` | registered modules per Token: `kind`, `module`, `non_voting` |
| `settings` **Prisma** | `token_initialized`, `transfers_lock_changed`, `members_only_delegation_changed`, `dao_recovery_changed` | the membership switches in force: the creation settings, each overridden by its latest change |
| `transfer_agents` **Prisma** | `transfer_agent_changed` | modules whose latest change enabled them (unregistering an agent's module emits the disabling event) |
| `managed_transfers` **Prisma** | `dao_transfer`, `agent_transfer` | moves the holder didn't make alone: a DAO transfer (a proposal; recovery or recall) or an agent transfer; the ordinary transfer of the same move is in `transfers` |
| `supply` **Prisma** | inventory + `modules` | per DAO: `minted_supply`, `system_held_supply` (held by the Treasury or a registered non-voting module), `voting_supply` |
| `approvals`, `operator_approvals` | `approve`, `approve_for_all` | single-token approvals still in force (latest per token, not cleared, token not moved since) and collection-wide operator approvals (latest per owner and operator, not cleared); expiry against the current ledger is the reader's call |

Tokens held by the Treasury and non-voting modules carry no votes: they appear
in `inventory` and `members` (with `voting_power` 0) but never emit
`delegate_votes_changed` for the system holder. `mint_with_minter` /
`mint_batch_with_minter` (who performed a mint) are feed rows only, and so is
`metadata_hook_failed` (a mint whose traits were not set).

### governance

| View | Reads | Notes |
| --- | --- | --- |
| `proposal_votes` **Prisma** | `vote_cast` | `support` 0 against, 1 for, 2 abstain |
| `proposals` | `proposal_created` + `proposal_scheduled` + `proposal_queued`/`executed`/`cancelled` + votes | `vote_start_seconds`, `vote_end_seconds`, `quorum_votes` (from the Governor's own `proposal_scheduled`, read through `chain.u64_bigint` and `chain.try_numeric`, migration 0016), `eta_seconds` (kept after execution), `state` (mirrors `Governor.proposal_state` from the clock, see below), `for_votes`/`against_votes`/`abstain_votes`; with migration 0021, `fast_votes` (the For votes it needs to pass early, from `proposal_fast_tracked`; NULL without a fast-track record), `fast_track_urgent`, and `fast_track_reached_at` (unix seconds, from `fast_track_reached`) |
| `settings` **Prisma** | `governor_initialized` + the five `*_changed` setters + `admin_changed` + `fast_track_changed` | current Governor configuration per DAO: `admin`, `voting_delay_seconds`, `voting_period_seconds`, `queue_delay_seconds`, `proposal_threshold`, `quorum_bps`, `updated_ledger`, `vote_source` (the Governor's vote source from `governor_initialized.token_contract`; equals `dao_id` when token-weighted, migration 0011); with migration 0021, the fast track now from the latest `fast_track_changed`: `fast_track_bps`, `fast_voting_delay_seconds`, `fast_voting_period_seconds`, `fast_queue_delay_seconds`, `fast_track_early_decision`, `fast_track_updated_ledger` (all NULL when it is off) |
| `proposal_comments` **Prisma** | `proposal_commented` | event-only threads |

Execution: `Treasury.execute` is permissionless; it consumes the proposal on the
Governor (`proposal_executed`, same tx) and emits one `execute` per call
(`treasury.calls`). The call arguments live in the proposal's `proposal_created`
event (`app.proposal_detail.actions`), matched by `call_index`. OpenZeppelin's
`quorum_changed` is basis points and duplicates `quorum_bps_changed`; it is not read.

`snapshot_ledger` is the vote snapshot ledger; `vote_start_seconds` /
`vote_end_seconds` are unix timestamps and `quorum_votes` the For + Abstain total
needed, all from `proposal_scheduled` (quorum is fixed at proposal time). State:
`executed` and `canceled` from events; queued until `eta + 14d`, then expired; otherwise
pending before `vote_start`, active until `vote_end`, then succeeded (quorum met
and for > against) until `vote_end + 14d` and expired after, or defeated. A proposal
with a fast-track record (migration 0021) is succeeded while voting is open once For
reaches `fast_votes` and For + Abstain the quorum (the vote that does so closes voting);
an urgent one passes only that way, so after `vote_end` it is defeated below
`fast_votes` whatever its majority (`Governor.proposal_state`, docs/designs/supermajority-fast-track.md).

### auction, metadata, treasury, marketplace

| View | Reads |
| --- | --- |
| `auction.auctions` **Prisma** | `auction_created` + `auction.auction_state(...)`, a SQL function that finds the first `auction_settled`/`auction_cancelled` after the creation and the bids in between: `duration_seconds` (end - start), `highest_bidder`/`highest_bid`/`current_end_seconds`/`extension_count` (the latest bid is the highest and carries the end), `settled`/`cancelled` (booleans, never NULL: an open auction is false/false), `winner` (NULL when unsold), `settled_amount`, `closed_at`, `closed_transaction_hash` |
| `auction.current_auctions` **Prisma** | the newest `auction_created` per Auction contract with the same columns as `auctions`: one row per DAO, so the directory's "live auction" check never scans the history |
| `auction.bids` **Prisma** | `bid_placed` with its `comment` |
| `metadata.token_seeds` | `seed_generated` (single mint) and `seeds_generated` (one per batch, `selections[i]` is token `first_token_id + i`; batch rows share the event id); a token is seeded once |
| `treasury.calls` | `execute`: one row per action with `proposal_id`, `call_index` |
| `marketplace.pools` **Prisma** | `pool_opened` with running totals from `pool_restocked`, `pool_purchased`, `pool_swept`, closed by `pool_closed`; keyed by `pool_id`: terms (`price`, `asset`, `expires_at`, `size`, `max_per_buyer`, `max_sold_per_period`, `period_secs`; `expires_at` and `period_secs` past the bigint range read as its maximum), `stocked`, `sold`, `swept`, `in_stock`, `released`, `status`. An expired pool stays `open` until someone closes it: compare `expires_at`. `gate_kind` (`open` when none), `gate_root`, and `gate_tree_uri` are the pool's latest `pool_gate_changed` (migration 0017) |
| `marketplace.resale_gates` **Prisma** | `resale_gate_changed`: the latest resale gate of each Marketplace that set one: `kind`, `root`, and `tree_uri` (NULL unless `allowlist`), `changed_by`, `changed_*`; no row means Open (migration 0017) |
| `auction.bid_gates` **Prisma** | `bid_gate_changed`: the latest bid gate of each Auction that set one, same columns (migration 0017) |
| `marketplace.pool_stock` **Prisma** | `pool_restocked`, `transfers`: the tokens a pool has in stock: every id a restock minted into the Marketplace that hasn't moved since (a sale sends it to the buyer, a sweep to the Treasury; a resold token escrowed again is a secondary listing, not stock). Which stock page holds an id is chain state: read `pool_stock(pool_id, page)` before buying |
| `marketplace.secondary_listings` **Prisma** | `secondary_listing_created` closed by `listing_purchased/cancelled/expired`; keyed by `token_id`; `seller`, `expires_at` (past the bigint range it reads as its maximum), `fee_bps`, `payment_asset`, `buyer` and `closed_*` once closed |
| `marketplace.sales` **Prisma** | pool sales (`pool_id` set; no seller or fee, the price goes to the Treasury) and secondary purchases (`pool_id` NULL) |
| `marketplace.listing_comments` **Prisma** | event-only threads per token (a token's thread carries over relistings); pools carry no comments |

Auction refunds (`bid_refunded`, `refund_deferred`, `refund_withdrawn`) and the
auction/marketplace configuration setters are feed rows only; the app reads
`pending_refund` and `get_config` from chain.

### claims

The ClaimMinter's views (role `claims`, migration `0010_claims_views`; `0014_claim_list_closed`
adds the closed state and the Setup flag to `claims.lists`). The claims page reads list terms,
the claimer's progress and the assurance state from chain; these views are history, discovery
and the founder supply that Setup lists can still mint.

| View | Reads | Notes |
| --- | --- | --- |
| `claims.lists` **Prisma** | `list_opened` with running totals from `claimed`, `escrow_released`, `refunded`, and the close from `list_closed` | one row per list: `root`, `tree_uri`, `asset`, `price`, `expires_at` (as opened), `total`, `is_assurance`, `threshold_claimers`, `deadline` (`expires_at` and `deadline` past the bigint range read as its maximum), `claimed`, `claimers`, `paid`, `escrowed`, `released`, `refunded`, `opened_*`, then `closed` (closed early by `close_list`), `closed_ledger`, `closed_at`, `effective_expires_at` (unix seconds when claims stop: the close time for a closed list, otherwise `expires_at`), and `opened_in_setup` (opened before the ClaimMinter's `claim_minter_launched`) |
| `claims.claims` **Prisma** | `claimed` | every claim: claimer, `amount` (ids `first_token_id` .. + `amount` - 1), `paid`, `escrowed` (bool), `claimer_total` (the claimer's running total, the event's `claimed`) |
| `claims.claimers` **Prisma** | `claimed`, `refunded` | each claimer's position per list: `claimed`, `paid`, `escrowed`, `refunded` |

Not projected: `claim_minter_launched` (`manager.module_launches`).

### app

| View | Notes |
| --- | --- |
| `activity_feed` **Prisma** | activity rows with `dao_id` resolved, one `UNION ALL` branch per source so a per-DAO filter pushes down: DAO contract events by contract inside its window (`manager.event_identity`: the core four and every registered module, external ones included); per-DAO Manager events (`dao_created`, `dao_launched`, `slug_claimed`, `pending_slug_updated`, `slug_changed`, `slug_released`, `module_created`, `assurance_opened`, `claims_recovered`, `nqg_votes_deployed`) by their `token_address` topic; an NQG tribe's vote adapter's events (role `nqg_votes`) by the `nqg_votes_deployed` that created the adapter (0018); platform events (`upgrade_delay_changed`, `manager_upgraded`) fanned out to every DAO that existed at the time, and `implementation_revoked` to every DAO with a registered contract running that hash, with `activity_id` suffixed by the DAO; other Manager events with no DAO |
| `proposal_list` **Prisma** | `governance.proposals` with `proposal_number`; with migration 0020, `vetoed_by` (the vetoer, or the Treasury when members vetoed it by vote) and `vetoed_by_tribe` for a vetoed proposal, whose `state` stays `canceled`; with migration 0021, `fast_votes`, `fast_track_urgent` and `fast_track_reached_at` |
| `proposal_detail` **Prisma** | `proposal_list` plus `actions` (`[{action_index, target, function, args}]` from `proposal_created`), and `args_typed` (migration 0019): one array per action of the same arguments as XDR-JSON `ScVal`s with their types (`{"u32": 7}`, `{"i128": "5"}`, `{"bytes": "<hex>"}`, `"void"`; strings and symbols escape-bytes encoded), from the event's raw row, matched by event id, deployment, and contract; NULL when that row has no readable `args`. Migration 0020 adds `vetoed_by` and `vetoed_by_tribe` after it, and 0021 the three fast-track columns, as in `proposal_list`. The proposal page rebuilds every call from it and checks the proposal ID; votes come from `governance.proposal_votes` |
| `feed_status` **Prisma** | per deployment: `latest_ledger` of the feed and `last_hour_count` (feed rows in the last 720 ledgers), from the `(deployment_id, ledger_sequence)` index; the health endpoint reads this instead of the whole feed |
| `indexer_status` **Prisma** | latest ledger / event count / last ingestion, so the app never reads raw events |

## Activity kinds

`kind` is `<area>.<event>` (`governance.vote_cast`, `claims.claimed`,
`marketplace.pool_purchased`, …), defined in
`packages/goldsky/src/activity-feed.script.js`. Events without a mapping get
`contract.<event_name>` and `system` visibility; events from a module under the
catch-all `module` role are `module.<event_name>` and `admin`.

`visibility` curates the feed. **public/governance** rows are what a member acts on:
launches, proposals (created, queued, executed, cancelled, vetoed), the vetoer and
the fast track changing, a proposal getting a fast-track record or passing early,
votes and comments, real
delegation, a rename or a new link, auctions (started, bid, settled, cancelled),
marketplace listings (opened, sold, cancelled, expired) and comments, quick-buy
pools (opened, each sale, closed), claim lists and claims, launch drives, modules
joining or leaving, the membership switches and DAO transfers, profile updates
(`seq` > 0), and upgrades (DAO contracts and the Manager, the upgrade notice, a revoked
implementation, a recovered ClaimMinter). Their side effects are **admin/system**: per-token `mint` /
`mint_with_minter` / `mint_batch_with_minter` (the module's own row is the public
one), restocks, sweeps, claim refunds, transfers, `delegate_votes_changed`, seeds,
slug claims, setup and launch internals, refunds, migrations, and the automatic
self-delegation on a holder's first token (`from_delegate` empty, `to_delegate` =
the delegator). Public feeds read only public and governance rows (the web formats
them into sentences, see `apps/web/src/lib/activity-feed.ts`); `userFacing` in
`packages/goldsky/src/activity-feed.script.js` is the source.

## Application boundaries

SQL lifecycle columns are `launched_*`; the DAO DTO maps them to `finalized_*`.
DAO `indexed_at` is first registry ingestion, not a per-mutation watermark.
The Marketplace API scopes listings by deployment/DAO/module/event identity and
reads live configuration before preparing trades. Past-expiry open listings may
display `awaiting-expiry`; terminal state still comes from contract events.

Indexed proposal state mirrors `Governor.proposal_state`, with `vote_start_seconds`
and `quorum_votes` from `proposal_scheduled`; proposal detail still rechecks live
chain state before enabling submission (indexed data cannot establish eligibility).
Ordered execution receipts read `treasury.calls` through a parameterised query
binding deployment, DAO, Treasury, Governor, and proposal ID. Complete matching
actions must share one transaction and ledger. A missing receipt is not a failed
execution. See [web reference](../apps/web/README.md).

Browser-local drafts and private labels do not add writable application
tables. [Migrations](../db/migrations) define the full schema; Prisma is the app's
view subset, not a schema-migration owner.

The one writable exception is the `appdata` schema, which the pipeline never touches:
what the app writes itself, kept across resets, on its own migration track
([db/appdata](../db/appdata/migrations), [app data](../db/README.md#app-data-appdata)).
So far it holds Flag it (`appdata.feedback_reports`, `feedback_screenshots`,
`feedback_testers`) and `appdata.audit`. The app reaches it through `pg` as
`app_writer`, not through Prisma ([Flag it](FLAG_IT.md)).

Treasury history paginates execution calls (12 per page) with deployment, DAO,
Treasury and Governor filters; it is not a funding or deposit ledger. Member and owner
inventory pages include `total` and `hasMore`, and keep counts and amounts as decimal
strings where specified. Auction history joins terminal auctions to scoped settlements
and distinguishes `sold`, `unsold` and `cancelled`. Claim history does not establish
current-round eligibility; RPC allocation state and simulation do. New preparation
endpoints return unsigned transactions and do not change these views.

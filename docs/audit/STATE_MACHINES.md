# State machines

These diagrams show the main state machines in the contracts, with their transitions and guards. Each transition names the entry point, who may call it, and what it checks; error names are in brackets, with the code where the project defines it. The Rust source is authoritative: where a diagram and the code differ, the code is right and the diagram is a documentation bug.

The package [status](README.md#status) says which code the diagrams describe, including the fixes, released in contracts 0.6.1, for the internal audit of tag `contracts-0.6.0` (audit 0.6.0). Times are ledger timestamps in seconds unless a field says it holds a ledger number.

- [Module lifecycle: Setup, handoff, Live](#module-lifecycle-setup-handoff-live)
- [Proposal](#proposal)
- [Storage layout: Governor and Treasury](#storage-layout-governor-and-treasury)
- [Assurance drive and claim lists](#assurance-drive-and-claim-lists)
- [Auction](#auction)
- [Listings](#listings)
- [Quick-buy pools](#quick-buy-pools)
- [NQG epochs](#nqg-epochs)

## Module lifecycle: Setup, handoff, Live

Every DAO contract (Token, Metadata, Governor, Treasury, and each Manager-deployed module) holds two pieces of state that decide who can act on it: the `Live` flag ([`common/src/lifecycle.rs`](../../contracts/common/src/lifecycle.rs)) and the admin ([`common/src/admin.rs`](../../contracts/common/src/admin.rs)). The DAO as a whole moves through three states, which the Manager drives for every contract at once.

```mermaid
stateDiagram-v2
    [*] --> Setup: manager.create_dao
    Setup --> Setup: launch admin configures, mints founders, opens free lists, upgrades
    Setup --> Setup: manager.create_module
    Setup --> HandedOff: manager.open_assurance
    Setup --> Live: manager.launch_dao
    HandedOff --> Live: manager.launch_when_ready or launch_dao
    HandedOff --> HandedOff: drive failed, refunds, release_slug, recover_claims
    Live --> Live: Treasury acts by proposal
    Live --> Live: manager.create_module, then registration by proposal
    Live --> Live: unregister_module by proposal, once a non-voting module is empty
```

| State | `Live` flag | Admin of every contract | Who can change settings, mints, and upgrades |
| --- | --- | --- | --- |
| Setup | false | The launch admin | The launch admin, directly |
| HandedOff | false | The Treasury | Nobody: the Treasury acts only through executed proposals, and proposals need `Live`. The Token's module registry and transfer agents refuse everyone (`Frozen`, 7225), and the ClaimMinter takes claims only on the drive's list (`ListsFrozen`, 7834) |
| Live | true | The Treasury | The Treasury, by proposal |

A DAO that is never launched stays in Setup, or in HandedOff after a failed drive. There is no transition out of either other than launch.

### Transitions

| Transition | Entry point and caller | Guards |
| --- | --- | --- |
| Create | `manager.create_dao(params)`; the deployer and the launch admin both sign | Factory not paused (`FactoryPaused`, 7111); a valid initial config; every module's payment asset a Stellar Asset Contract (`InvalidPaymentAsset`, 7146); slug not held by a launched DAO or reserved by another DAO's open drive; the factory's current hash set and not revoked for every contract it deploys; an outside vote source approved, and a source that gates by membership (`membership_token`, the NQG adapter) gating by this DAO's Token with `transfers_locked` set (`VoteSourceWrongToken`, 7149; `VoteSourceNeedsLockedToken`, 7150); a quorum of 1 to 5,000 basis points (`InvalidQuorumBps`); an auction time buffer of 60 to 86,400 seconds (`InvalidTimeBuffer`); with `VoteSource::Nqg`, a locked Token, NQG settings in bounds (an activation delay of at most 30 days and at least the Governor's voting delay, voting period, and queue delay plus one day) and a source that answers (`InvalidNqgConfig`, 7151), and a current `NqgVotes` implementation, from which it also deploys the DAO's NQG adapter (`NqgVotesDeployed`). Deploys the core four and the modules named in the params, each with the launch admin as admin, and registers the modules in the Token's registry |
| Add a module | `manager.create_module(token, spec, expected_n)`; the Token's admin: the launch admin in Setup, the Treasury by proposal once Live | Factory not paused; the DAO is pending or launched (`DaoNotFound`); `expected_n` equals the number of modules of that kind created so far (`StaleModuleIndex`); a valid spec, with a payment asset that is a Stellar Asset Contract (`InvalidPaymentAsset`, 7146), on the factory's current hash. In Setup the Manager also registers the module in the Token's registry, and only the Manager can ([`token` `require_registrar`](../../contracts/token/src/contract.rs)). For a launched DAO it deploys the module with the Treasury as admin and launches it at once, closed; the Treasury registers it by a separate proposal |
| Remove a module | `token.unregister_module(address)`; the registrar: the Treasury by proposal once Live. In Setup only the Manager is the registrar, and it never calls this | Not HandedOff (`Frozen`, 7225); a registered module (`NotAModule`); a non-voting module holds no tokens (`ModuleHoldsTokens`, 7222). Sets the module's allowance to zero and removes it as a transfer agent. A voting module may leave while holding tokens, because they already count as votes. To empty the Auction first: `pause`, then `cancel_auction` (or `settle_auction` once ended) and `recover_token`. To empty the Marketplace: `pause`, then `return_listing` for each listing, `close_pool` and `sweep_pool` for each pool, and `recover_token` |
| Configure | Admin-gated setters on each contract; the admin | `common::admin::require_admin`. The same setters serve the Treasury after launch |
| Hand off | `manager.open_assurance`; the launch admin | See [Assurance drive](#assurance-drive-and-claim-lists). Runs the launch checks the freeze would make unfixable first (vote source, gate, payment assets). Calls `handoff(treasury)` on every contract: Manager authorisation, Setup only (`AlreadyLive`, 7002), `treasury` equal to the one wired at construction (`TreasuryMismatch`). The Governor's and the Treasury's `handoff` also need a current storage layout (`StorageVersionMismatch`, 7518 and 7607) |
| Launch | `manager.launch_dao(token, config)`; the launch admin. `manager.launch_when_ready(token)`; anyone, during a drive | In this order: factory not paused; the code each core contract and each registered module runs, read with `address.executable()` rather than the hash a contract reports, registered and not revoked, checked before the Manager calls into any of them (`PendingDaoUsesRevokedImplementation`, 7121); without a drive, the launch admin is still the Token admin (`LaunchAdminNotOwner`, 7126); with a drive, not failed (`AssuranceFailed`) and `Met` (`AssuranceNotMet`); slug still free unless the drive holds it (`SlugTaken`, 7123); voting supply above zero (`LaunchSupplyZero`, 7120); an outside vote source approved (or running a registered, non-revoked `NqgVotes` implementation with the Treasury as its admin) and nonzero, and a gating source still gating by this Token with transfers locked (7149, 7150); each module's payment asset equal to the one recorded at creation (`PaymentAssetMismatch`). Launch does not check again that a recorded payment asset is a Stellar Asset Contract. The Governor's and the Treasury's `launch` also need a current storage layout (7518 and 7607) |

`launch` runs on the Token, Governor, Treasury, every registered module, and then Metadata, in one transaction. Each call is Manager-only and one-shot: `common::lifecycle::mark_live` fails with `AlreadyLive` (7002) on a second call. Each also hands the admin to the Treasury unless the drive already did (`handoff_once`), so no contract leaves launch with another admin. If any step fails the whole launch reverts and every contract stays in its previous state. During a drive, `launch_dao` uses the launch config stored at `open_assurance` rather than the one passed in.

In Setup, only the admin and the ClaimMinter can mint: the Token refuses every other module until launch (`MintAuthorityNotAllowed`, [`spend_mint_authority`](../../contracts/token/src/contract.rs)). In HandedOff the admin is the Treasury, which cannot act, and the ClaimMinter mints only through the drive's list. Live-only entry points fail with `NotLive` (7001) before launch; see the table in [`docs/SECURITY_MODEL.md`](../SECURITY_MODEL.md#lifecycle-setup-window-and-launch).

After launch, the Manager holds no authority over the DAO's contracts. It still deploys a module the Treasury asks for, but only the Treasury can register it. The Treasury may also register a contract the Manager never deployed; such a module has its own lifecycle and is never launched by the Manager.

In the HandedOff state, one contract can still change: after a failed drive, the launch admin can upgrade the ClaimMinter with `manager.recover_claims`. The Manager's upgrade-notice rule applies to it: only to code registered as `ClaimMinter` and announced as latest for that name, and only once the notice has passed since the approval, since the announcement, and since the drive's deadline, with a seven-day floor. The ClaimMinter's `recovery_upgrade` checks the failed drive and the seven-day refund window again itself ([Assurance drive](#assurance-drive-and-claim-lists)).

## Proposal

The Governor ([`governor/src/contract.rs`](../../contracts/governor/src/contract.rs)) stores four states: `Pending`, `Queued`, `Executed`, and `Canceled`. `Active`, `Succeeded`, `Defeated`, and `Expired` are computed from the clock and the tally whenever the state is read (`proposal_state_internal`), so they need no transaction.

This is the 0.7.0 Governor. The Governor on `dev` after 0.7.0 adds `veto`, which cancels a Pending, Active, Succeeded, or Queued proposal, and the fast track: an early Succeeded while voting is open, an urgent proposal Defeated below its threshold, and a fast queue delay. Both are outside the 0.7.0 target ([status](README.md#contract-changes-on-dev-after-070)).

```mermaid
stateDiagram-v2
    [*] --> Pending: propose
    Pending --> Active: now >= vote_start
    Pending --> Canceled: cancel by proposer, no vote cast
    Active --> Canceled: cancel by proposer, no vote cast
    Active --> Succeeded: now >= vote_end, quorum met and for > against
    Active --> Defeated: now >= vote_end, otherwise
    Succeeded --> Queued: queue
    Succeeded --> Expired: now >= vote_end + 14 days
    Queued --> Executed: treasury.execute calls consume, now >= eta
    Queued --> Expired: now >= eta + 14 days
    Executed --> [*]
    Canceled --> [*]
    Defeated --> [*]
    Expired --> [*]
```

| Entry point | Caller | Guards and effect |
| --- | --- | --- |
| `propose(targets, functions, args, description, proposer)` | Any account that holds enough votes, except the Treasury | The storage layout current, or a recovery proposal ([below](#storage-layout-governor-and-treasury)); `Live` (`NotLive`, 7001); proposer authorisation; the proposer is not the Treasury (`InsufficientProposerVotes`); proposer's votes at the snapshot (the previous ledger) at least the threshold (`InsufficientProposerVotes`). The threshold is capped at the voting supply at the snapshot and never below 1 (`votes_needed_to_propose()`); 1 to 20 actions (`EmptyProposal`; `TooManyActions`, 7508); matching lengths; description within the OpenZeppelin limit; a description that ends with `#proposer=<address>` names the proposer (`ProposerMismatch`, 7519); no action that calls this Governor's `consume` (`CannotConsume`, 7516); the estimated contract events of the whole execution within `common::EXECUTION_EVENT_BUDGET`, 15,500 bytes (`MintsTooLarge`, 7517); the Treasury's `check_actions` accepts the actions (the Treasury's own error otherwise, such as `InvalidAuthorization`, 7605; skipped for a Treasury released before `check_actions`); id not already used (`ProposalAlreadyExists`). Sets `vote_start = now + voting_delay`, `vote_end = vote_start + voting_period`, fixes the quorum, `ceil(voting_supply × quorum_bps / 10,000)` from the supply at the snapshot, and sets the proposal's TTL to 120 days |
| `cast_vote` | Any account with votes at the snapshot | The storage layout current, or the proposal marked as a recovery proposal; `Live`; voter authorisation; state `Active` (`ProposalNotActive`); the voter is not the Treasury, and its weight at the snapshot is above zero (`ZeroVotingWeight`, 7512); one vote per account and a known vote type (OpenZeppelin `count_vote`: `AlreadyVoted`, `InvalidVoteType`). Gives the tally the proposal's TTL and the voter's `HasVoted` record 38 days |
| `queue` | Anyone | The storage layout current, or a recovery proposal; `Live`; state `Succeeded` (`ProposalNotSuccessful`, `ProposalAlreadyExecuted`). Sets `eta = now + queue_delay` and renews the proposal's TTL to 120 days |
| `treasury.execute` then `governor.consume` | Anyone calls `execute`; `consume` requires the Treasury's authorisation | Each contract's storage layout current, or a recovery proposal; `Live`; state `Queued` (`ProposalNotQueued`, `ProposalAlreadyExecuted`); `now >= eta` (`ProposalNotReady`, 7513). Marks the proposal `Executed`; the Treasury then runs each action in order, and refuses an action, or a node of an `authorize` tree, that calls the Governor's `consume` (`CannotConsume`, 7606). If any action fails, the whole transaction reverts, including the `Executed` mark, and the proposal stays `Queued` |
| `cancel` | The proposer only | The storage layout current, or a recovery proposal; proposer authorisation (`ProposalNotCancellable` for anyone else); state `Pending` or `Active`; no vote cast, For, Against, or Abstain (`ProposalNotCancellable`, 4209) |
| `governor.execute` | Anyone | Always fails (`UseTreasuryExecute`, 7507) |

The voting delay, voting period, and queue delay are each 300 seconds to 30 days. The longest lifecycle is therefore 118 days: 30 days each of voting delay and voting period, 14 days to queue, a 30-day queue delay, and 14 days to execute. `propose` covers the first stage (up to 74 days) and `queue` the second (up to 44), each with a 120-day TTL; compile-time checks in [`governor/src/storage.rs`](../../contracts/governor/src/storage.rs) keep each stage within the TTL even if ledgers close every 4 seconds rather than 5. A Governor without `votes_needed_to_propose` (0.5.0 and earlier) applies the configured threshold uncapped.

Because no proposal can call `consume`, a proposal reaches `Executed` only through `treasury.execute` running its own actions, and a queued proposal cannot be cancelled by consuming it.

## Storage layout: Governor and Treasury

The Governor and the Treasury check their stored storage version against their code's `STORAGE_VERSION` (`common::upgrade::is_current_layout`, [`common/src/upgrade.rs`](../../contracts/common/src/upgrade.rs)). While the two differ, a migration is due and only a recovery proposal can run.

```mermaid
stateDiagram-v2
    [*] --> Current: constructor
    Current --> MigrationDue: upgrade to code with another STORAGE_VERSION
    MigrationDue --> Current: migrate, by anyone, when the code is newer than the data
    MigrationDue --> MigrationDue: recovery proposal only
    MigrationDue --> Current: recovery proposal upgrades to code that matches the stored layout
```

A **recovery proposal** is one whose every action is `upgrade` or `migrate` on the DAO's own Governor or Treasury. `propose` marks it with a `RecoveryProposal(id)` key while a migration is due, and only marked proposals take votes during that time.

| Entry point | While a migration is due |
| --- | --- |
| Governor `propose`, `queue`, `consume`, `cancel` | Only a recovery proposal (`StorageVersionMismatch`, 7518) |
| Governor `cast_vote` | Only on a proposal marked as a recovery proposal (7518) |
| Governor `comment`, setters, `launch`, `handoff` | Refused (7518) |
| Treasury `execute` | Only a recovery proposal (`StorageVersionMismatch`, 7607) |
| Treasury `launch`, `handoff` | Refused (7607) |
| `upgrade`, `migrate`, and the views on both | Outside the gate. `migrate` needs no authorisation on these two modules and runs the installed code's migration once (`NothingToMigrate`, 7012, when the stored version is not older; `MigrationUnsupported`, 7014, when it is more than one step older) |

The Governor upgrades and migrates in one proposal. The Treasury runs a proposal on the code it started with until the proposal ends, so it migrates in two steps: a proposal that only upgrades it, then anyone calls `treasury.migrate()`. If a release's `migrate` fails, the DAO recovers by a recovery proposal that upgrades to a fixed release on a path the Manager admin approved. The Manager does not record storage versions, so it cannot refuse a path to a lower `STORAGE_VERSION`; see [Upgrade path and migrations](../SECURITY_MODEL.md#upgrade-path-and-migrations).

The other modules have the same states without a recovery proposal: while a migration is due, every entry point that changes state is refused with the module's own `StorageVersionMismatch` (Token 7223, Metadata 7320, Auction 7421, Marketplace 7730, ClaimMinter 7831, Manager 7147), and `upgrade`, `migrate` and the views stay open. The ClaimMinter's and the Manager's `migrate` need no authorisation; the others are admin-only and run by proposal. The Manager keeps its own upgrade path open (`register_implementation` and `set_latest_implementation` for `Manager`, `approve_upgrade` and `revoke_upgrade` to a `Manager` hash, `upgrade_manager`).

`migrate` moves one layout step, from `STORAGE_VERSION - 1` to `STORAGE_VERSION`. If a proposal upgrades twice without migrating in between, the stored layout is two steps behind and `migrate` refuses (`MigrationUnsupported`), leaving the migration due; code written to rewrite several layouts uses `common::upgrade::migrate_steps`.

## Assurance drive and claim lists

An assurance drive is a paid claim list that must reach a number of distinct claimers before a deadline for the DAO to launch. The Manager records the drive ([`manager/src/contract.rs`](../../contracts/manager/src/contract.rs) `open_assurance`, `launch_when_ready`, `release_slug`, `recover_claims`); the ClaimMinter holds the list and the escrow ([`minter/src/contract.rs`](../../contracts/minter/src/contract.rs)).

```mermaid
stateDiagram-v2
    [*] --> Open: manager.open_assurance
    Open --> Open: claim, paid into escrow
    Open --> Met: claimers >= threshold_claimers
    Met --> Met: claim, paid into escrow
    Met --> Launched: launch_when_ready or launch_dao, at or before the deadline; the ClaimMinter releases the escrow
    Open --> Failed: now > deadline and Token not Live
    Met --> Failed: now > deadline and Token not Live
    Failed --> Failed: refund, release_slug, recover_claims
    Launched --> [*]
```

`assurance_state(list_id)` computes `Failed` first (the deadline has passed and the Token is not Live), then `Met` (at least `threshold_claimers` distinct addresses have claimed), otherwise `Open`. The Manager uses the same failure rule itself (`drive_failed`) and reads only `Met` from the ClaimMinter. The ClaimMinter checks again where the Manager's word would otherwise be enough: its `launch` releases the escrow only when at least `threshold_claimers` have claimed and the deadline has not passed (`AssuranceNotMet`, 7833), and its `recovery_upgrade` only after a failed drive and its refund window. `Launched` is not a stored state: it is the Token being Live.

| Entry point | Caller | Guards and effect |
| --- | --- | --- |
| `manager.open_assurance(token, list, launch_config)` | The launch admin | Factory not paused; no drive yet (`AssuranceExists`); the code every core contract and registered module runs registered and not revoked, as at launch (`PendingDaoUsesRevokedImplementation`, 7121); the launch admin is still the Token admin; a ClaimMinter is registered (`NoClaimMinter`); its code, read with `address.executable()`, is the current `claims` implementation or the hash announced as the latest `ClaimMinter` at least `upgrade_delay()` ledgers ago (`DriveCodeNotAllowed`, 7148); the recorded claims payment asset a Stellar Asset Contract (`InvalidPaymentAsset`, 7146); the launch checks a freeze would make unfixable: an outside vote source approved or the DAO's NQG adapter (`VoteSourceNotApproved`), a gating source gating by this Token with transfers locked (7149, 7150), and each module's payment asset equal to the one recorded at creation (`PaymentAssetMismatch`), but not the supply checks; `deadline` at most 90 days away (`DeadlineTooFar`); slug free (`SlugTaken`). The ClaimMinter's `open_list` then checks the terms: a root that is not all zeros (`InvalidRoot`, 7835), price not negative, `total` above zero, `expires_at` in the future, an `ipfs://` tree URI, `threshold_claimers` from 1 to `total` and `deadline` between now and `expires_at` (`InvalidAssurance`, 7825), the payment asset recorded at creation, artwork present, and one assurance list per ClaimMinter. Grants the ClaimMinter `total` more mint allowance, claims the slug, and hands every admin to the Treasury |
| `claim(list_id, claimer, leaf_amount, mint_now, proof, max_price)` | The claimer named in the list | Claimer authorisation; before `expires_at` (`ListExpired`); drive not failed (`AssuranceFailed`); during a drive, the drive's own list (`ListsFrozen`, 7834, for any other); price at most `max_price` (`PriceAboveMax`); a nonzero `leaf_amount` (`InvalidAmount`); `mint_now` from 1 to `MAX_BATCH_MINT` (43); a valid Merkle proof for `(claimer, leaf_amount)` (`MerkleProofInvalid`); the claimer's total within `leaf_amount` (`AlreadyClaimed`); the list's total within `total` (`ListSoldOut`); the ClaimMinter's mint allowance (Token errors propagate). Before launch the payment goes into the list's escrow; after launch it goes to the Treasury. A claimer's first claim adds one to `claimers`. The claim record is restored if it archived, never read as absent |
| `launch_when_ready(token)` | Anyone | Every launch guard in the [module lifecycle](#module-lifecycle-setup-handoff-live), with the stored launch config. The ClaimMinter's own `launch` then requires the drive Met at or before its deadline (`AssuranceNotMet`, 7833) and releases the escrow to the Treasury in the same transaction |
| `release(list_id)` | Anyone | Token Live (`TokenNotLive`). Moves the list's whole escrow to the Treasury wired at construction and sets it to zero |
| `refund(list_id, claimer)` | Anyone; the funds go only to the claimer | The list is the assurance list (`NotAssurance`); the drive failed (`NotFailed`); the claimer has escrow (`NothingToRefund`). Sets the claimer's escrow to zero, subtracts it from the list's escrow, and pays it back to the claimer. If the claimer cannot receive the asset, the call fails and the escrow stays until a later call succeeds. The claimer keeps the tokens, which carry no power because the DAO never goes Live |
| `manager.release_slug(token)` | Anyone | The drive failed (`AssuranceNotFailed`); the slug is still held by this DAO (`SlugNotFound`) |
| `manager.recover_claims(token, from_hash, to_hash)` | The launch admin recorded for the pending DAO | The drive failed by the Manager's rule (`AssuranceNotFailed`); the registry approves `from_hash` to `to_hash`, and the approval has not been withdrawn (`InvalidUpgradePath`); `to_hash` registered as `ClaimMinter` (`InvalidImplementationName`); `to_hash` is the hash the registry announces as latest for its name (`latest_pointer`; `UpgradeNotLatest`, 7131); the notice has passed since the later of the approval and the announcement (`upgrade_delay()` ledgers, never fewer than seven days of ledgers, `MIN_RECOVERY_NOTICE_LEDGERS`) and since the deadline (the same notice at five seconds a ledger, never less than seven days, `MIN_RECOVERY_REFUND_WINDOW`; `UpgradeDelayNotElapsed`, 7130). Emits `ClaimsRecovered`, then calls the ClaimMinter's `recovery_upgrade`, which needs the Manager's authorisation and Setup, and checks itself that an assurance list exists (`NotAssurance`), its deadline has passed with the Token not Live (`NotFailed`), and more than seven days have passed since the deadline (`RecoveryTooEarly`, 7832) |

Because `release` needs the Token Live and `refund` needs it not Live, the two can never both pay out from the same drive. The notice rules give members at least seven days after a drive fails, and after each recovery target is announced, to take their refunds with the code in place.

Only `claim` puts assets into escrow, and only `release` and `refund` take them out. An asset sent to the ClaimMinter directly is in no escrow, and no function moves it.

### Claim lists in general

Every claim list, assurance or free, follows the same shorter lifecycle:

```mermaid
stateDiagram-v2
    [*] --> Claimable: open_list
    Claimable --> Claimable: claim
    Claimable --> Ended: now >= expires_at
    Claimable --> Ended: close_list by the admin
    Ended --> [*]
```

`open_list` is admin-only: the launch admin in Setup (a priced or assurance list also needs the Manager's authorisation, so it comes through `open_assurance`), the Treasury by proposal once Live, where assurance terms are refused (`AssuranceNotAllowed`) and a list with a price must use a Stellar Asset Contract (`NotStellarAsset`, 7836). Setup and Live are read from the Token's `is_live`, in `open_list`, `close_list`, and `claim` alike. Every list needs a root that is not all zeros (`InvalidRoot`, 7835). A free list opened in Setup is paused during a drive (`ListsFrozen`, 7834) and claimable again after launch until it ends. `close_list` sets `expires_at` to now and emits `ListClosed`; it refuses a list that has already ended (`ListExpired`) and the assurance list before launch (`AssuranceNotAllowed`).

Every list draws on the ClaimMinter's one mint allowance on the Token, and a claim fails with the Token's `AllowanceExceeded` once the allowance is spent, even before a list reaches its `total`. During a drive only the drive's list claims, so the allowance `open_assurance` granted is the drive's alone. Founders claim their free lists before opening a drive. The renewal sweep stops renewing a list once it has expired or been closed, except the assurance list, which refunds need.

A leaf is `sha256(claimer_xdr || leaf_amount as big-endian u128)`, and an internal node is `sha256(min(a, b) || max(a, b))`. [`contracts/minter/test-vectors/merkle-v1.json`](../../contracts/minter/test-vectors/merkle-v1.json) pins this format; the ClaimMinter's tests and the web's tree builder tests both check it.

## Auction

The Auction ([`auction/src/contract.rs`](../../contracts/auction/src/contract.rs), [`helpers.rs`](../../contracts/auction/src/helpers.rs)) sells one new token at a time. It starts paused, holds at most one auction, and keeps a separate pause flag (OpenZeppelin `pausable`).

```mermaid
stateDiagram-v2
    [*] --> PausedIdle: constructor (paused, no auction)
    PausedIdle --> Running: launch with start, or unpause after launch
    Running --> Running: create_bid
    Running --> Ended: now >= end_time
    Ended --> Running: settle_and_create_new, allowance left
    Ended --> PausedIdle: settle_and_create_new, allowance 0
    Running --> PausedOpen: pause
    Ended --> PausedOpen: pause
    PausedOpen --> Running: unpause, auction not ended
    PausedOpen --> Ended: unpause, auction ended
    PausedOpen --> PausedIdle: settle_auction, after end_time
    PausedOpen --> PausedIdle: cancel_auction, running or ended, until settled
```

`PausedIdle` covers both "no auction yet" and "last auction settled or cancelled". `Ended` is computed: the auction is unsettled and `now >= end_time`. A pause does not stop the clock, and `unpause` keeps the end time, so an auction whose end passes during a pause is `Ended` when it resumes, and its leader wins ([KI-24](KNOWN_ISSUES.md#ki-24-a-pause-that-spans-the-end-of-an-auction-hands-the-lot-to-the-leader)).

| Entry point | Caller | Guards and effect |
| --- | --- | --- |
| Constructor | The Manager's `create_dao` or `create_module` | The payment token a Stellar Asset Contract (`NotStellarAsset`, 7419). Starts paused, in Setup |
| `launch(treasury, start)` | The Manager | One-shot (`AlreadyLive`); Treasury matches. With `start`, unpauses and creates the first auction, which mints the token into the Auction's custody |
| `unpause(caller)` | The admin (the Treasury after launch) | `Live`; admin authorisation (`Unauthorized`). Creates a new auction if there is none or the last one is settled; with no mint allowance left, the mint fails and the Auction stays paused. A running auction keeps its end time |
| `pause(caller)` | The admin | Admin authorisation |
| `create_bid(bidder, token_id, amount, comment, proof)` | Any bidder | Not paused; bidder authorisation; the current token (`InvalidTokenId`); `now < end_time` (`AuctionOver`); the first bid at least the reserve (`ReservePriceNotMet`), later bids at least the previous bid plus the minimum increment (`MinBidNotMet`); the bidder admitted by the bid gate (`NotAHolder`, 7422; `NotOnAllowlist`, 7423, checked against `proof`; [INV-45](INVARIANTS.md#inv-45-a-sale-gate-is-checked-only-on-entry)). Takes the bid, refunds the previous leader, and moves `end_time` to `now + time_buffer` when less than the buffer remains, every time, with no cap (`extension_count` only counts them) |
| `settle_and_create_new()` | Anyone | Not paused; not settled; `now >= end_time` (`AuctionActive`, 7404). Marks it settled, sends the token to the winner and the bid to the Treasury (or the token to the Treasury if there was no bid), then creates the next auction. If the Token's mint allowance for the Auction is 0 (cut by a proposal, or a finite allowance used up), it pauses the Auction instead, so the settlement still completes |
| `settle_auction()` | Anyone | Paused; the same checks as above, without creating a new auction |
| `cancel_auction()` | The admin | Paused; not settled or cancelled (`AuctionSettled`). Works on a running auction and on one whose end has passed, until someone settles it ([KI-23](KNOWN_ISSUES.md#ki-23-an-ended-auction-can-be-cancelled-until-someone-settles-it)). Refunds the leader, marks it settled, and sends the token to the Treasury |
| `recover_token(token_id)` | The admin | Paused; not the token of an auction that has not settled (`TokenInAuction`, 7420). Sends a token no auction records to the Treasury: one sent to the Auction directly before the Token refused that (`ModuleCustodyClosed`, 7224) |
| `withdraw_refund(bidder)` | The bidder | A credited refund exists (`NoPendingRefund`, 7416) |
| Setters (`set_duration`, reserve, increment, time buffer, `set_gate`, and others) | The admin | Paused. The time buffer is 60 to 86,400 seconds (`InvalidTimeBuffer`, 7417); a reserve below the minimum fails `InvalidBid` (7412). `set_payment_token` also needs a Stellar Asset Contract (`NotStellarAsset`, 7419) and no bid ever placed. `set_gate` needs a valid gate (`InvalidGate`, 7424); the running auction keeps its leader. A change reaches the running auction: the reserve from its next first bid, the increment and time buffer from its next bid, the duration from the next auction ([KI-22](KNOWN_ISSUES.md#ki-22-auction-setting-changes-reach-the-running-auction)) |

A refund to an outbid leader is pushed; if the transfer fails, the amount is credited and the bidder pulls it with `withdraw_refund`. A pause cannot end a running auction early: settlement on either path needs `now >= end_time`. If the winner became a non-voting module after bidding, the Token still lets the Auction hand it the token (custody to custody).

## Listings

A listing is a token a holder escrows in the Marketplace ([`marketplace/src/contract.rs`](../../contracts/marketplace/src/contract.rs)) at a fixed price.

```mermaid
stateDiagram-v2
    [*] --> Escrowed: list
    Escrowed --> Sold: buy
    Escrowed --> Returned: cancel by the seller
    Escrowed --> Returned: expire, now >= expires_at
    Escrowed --> Returned: return_listing by the admin, while paused
    Sold --> [*]
    Returned --> [*]
```

| Entry point | Caller | Guards and effect |
| --- | --- | --- |
| `list(token_id, seller, price, expires_at, max_fee_bps, payment_asset)` | The token's owner | `Live`; not paused; price above zero; `expires_at` in the future and at most 180 days away (`InvalidExpiry`, 7703); seller authorisation; the current fee at most `max_fee_bps` (`FeeAboveMax`, 7714); the current asset equal to `payment_asset` (`PaymentAssetMismatch`, 7712); no listing for the token (`ListingExists`); the seller owns it (`NotSeller`). Moves the token into escrow and records the fee and asset in force |
| `buy(token_id, buyer, max_price, proof)` | Any buyer | `Live`; not paused; buyer authorisation; listing exists; `now < expires_at` (`ListingExpired`); price at most `max_price` (`PriceAboveMax`, 7715); the buyer admitted by the resale gate (`NotAHolder`, 7731; `NotOnAllowlist`, 7732). Pays the recorded fee to the Treasury and the rest to the seller, in the recorded asset, and sends the token to the buyer |
| `cancel(token_id, seller)` | The seller | Seller authorisation; the seller recorded on the listing (`NotSeller`). Works while paused. Returns the token |
| `expire(token_id)` | Anyone | `now >= expires_at` (`ListingActive`). Works while paused. Returns the token to the seller |
| `return_listing(token_id)` | The admin: the Treasury, by proposal | Paused (`NotPaused`, 7729). Returns the token to the seller with no payment and emits `ListingCancelled`; a token with no listing (cancelled or expired since the proposal was drafted) is skipped, with nothing moved and no event |
| `set_resale_gate(gate)` | The admin: the launch admin in Setup, the Treasury by proposal once Live | A valid gate (`InvalidGate`, 7733). Works while open or paused. Listings already in escrow follow the new gate at purchase; `cancel`, `expire`, and `return_listing` never read it |
| `recover_token(token_id)` | The admin | Paused (`NotPaused`); no listing records the token (`ListingExists`, 7704); no pool left to sweep (`PoolOpen`, 7725). Sends a token no listing or pool records to the Treasury: one sent to the Marketplace directly before the Token refused that (`ModuleCustodyClosed`, 7224) |

A token in escrow carries no votes, because the Marketplace is a non-voting module; its votes return with it. Tokens enter only through `list` and `restock`, because the Token refuses a token sent to the Marketplace by anyone else; the one exception is a `transfer` from the Auction (custody to custody). A seller who became a non-voting module after listing still gets the token back on `cancel`, `expire`, or `return_listing`. The renewal sweep lists every listing slot without reading it, so it renews an expired listing until `cancel` or `expire` deletes it (restoring it first if it archived). `return_listing` and `recover_token` let the DAO empty the Marketplace before unregistering it, which the Token refuses while the Marketplace holds tokens ([module lifecycle](#module-lifecycle-setup-handoff-live)). The constructor and `set_payment_asset` accept only a Stellar Asset Contract (`NotStellarAsset`, 7728).

## Quick-buy pools

A pool sells new tokens at a fixed price into the Treasury, within per-buyer and per-period caps.

```mermaid
stateDiagram-v2
    [*] --> Open: open_pool
    Open --> Open: restock
    Open --> Open: buy_from_pool
    Open --> Closed: close_pool by the admin
    Open --> Closed: close_pool by anyone, now >= expires_at
    Closed --> Closed: sweep_pool
    Closed --> [*]: sweep_pool returns 0
```

An open pool past `expires_at` refuses `restock` and `buy_from_pool` (`PoolClosed`) until someone closes it.

| Entry point | Caller | Guards and effect |
| --- | --- | --- |
| `open_pool(..., gate)` | The admin: the Treasury, by proposal | `Live`; not paused; price above zero; `expires_at` in the future; size, `max_per_buyer`, `max_sold_per_period`, and `period_secs` above zero (`InvalidPool`); the asset a Stellar Asset Contract (`NotStellarAsset`, 7728); fewer than the maximum open pools (`TooManyPools`); the Marketplace's mint allowance not reserved by other open pools covers `size` (`AllowanceNotReserved`); a valid `gate` (`InvalidGate`, 7733) |
| `set_pool_gate(pool_id, gate)` | The admin: the Treasury, by proposal | The pool exists (`PoolNotFound`, 7719), is open and not expired (`PoolClosed`, 7720); a valid gate (`InvalidGate`, 7733). Applies to the next purchase |
| `restock(pool_id)` | Anyone | `Live`; open and not expired (`PoolClosed`); stock left to mint (`PoolFullyStocked`). Mints the next chunk into the Marketplace's custody, spending its allowance |
| `buy_from_pool(pool_id, page, token_id, buyer, max_price, proof)` | Any buyer | `Live`; not paused; buyer authorisation; open and not expired; price at most `max_price`; the buyer admitted by the pool's gate (`NotAHolder`, 7731; `NotOnAllowlist`, 7732); the buyer under `max_per_buyer` (`BuyerLimitReached`); the period under `max_sold_per_period` (`PoolRateLimited`); the token in that stock page (`NotInPool`). Pays the price to the Treasury and sends the token to the buyer |
| `close_pool(pool_id)` | The admin at any time; anyone once expired | Not already closed. Lowers the Marketplace's mint allowance by the unminted part of the reservation (`release_mint_allowance`). Unsold stock stays in custody |
| `sweep_pool(pool_id)` | Anyone | Closed (`PoolOpen`). Returns up to a fixed number of unsold tokens to the Treasury per call, until it returns 0 |

Each token sold from a pool adds a vote for its buyer. The per-buyer cap counts addresses, not people.

## NQG epochs

The NQG vote adapter ([`nqg-votes/src/contract.rs`](../../contracts/nqg-votes/src/contract.rs)) copies one NQG round at a time into an epoch. At most one epoch is pending (open or staged). Activating an epoch appends a checkpoint, and vote reads use the epoch active at the ledger they ask about.

```mermaid
stateDiagram-v2
    [*] --> Open: open_epoch
    Open --> Open: stage, entries left
    Open --> Staged: stage copies the last entry, activates_at recorded
    Staged --> Staged: prune
    Staged --> Active: activate, now >= activates_at
    Open --> Abandoned: abandon_epoch, open_epoch(restage), or set_source
    Staged --> Abandoned: abandon_epoch, open_epoch(restage), or set_source
    Active --> Active: reinstate_epoch, when another epoch is active
    Abandoned --> [*]
```

| Entry point | Caller | Guards and effect |
| --- | --- | --- |
| `open_epoch(restage)` | Anyone; a restage needs the admin once the membership token is Live or when it would abandon a pending epoch | Without `restage`, no epoch pending (`EpochPending`). With it, any pending epoch is abandoned first. NQG's round must be newer than the last activated one, or the same round with `restage` (`RoundNotNewer`); without `restage`, it must also be newer than the last round the admin rejected with `abandon_epoch` (`RoundNotNewer`); the map not empty. Before launch, with nothing pending, anyone may restage, so a founder can pick up members minted after the last copy |
| `stage(epoch, max)` | Anyone | The open epoch; `max` 1 to 40 (`InvalidBatch`); the Token's transfers locked (`MembershipUnlocked`); NQG unchanged since `open_epoch` (`SourceChanged`). Copies the next entries, giving power only to accounts that hold the membership token. The last batch sets `Staged` and records `activates_at = staged_at + activation_delay` |
| `prune(epoch, accounts)` | Anyone | The staged epoch (`WrongEpochState`); at most 40 accounts (`InvalidBatch`). Removes the power of each account that no longer holds the membership token and lowers `members` and `total` (`EpochPruned`). Keepers run it during the activation delay, because membership is checked per batch and a token moved between batches could count twice |
| `activate(epoch)` | Anyone | The staged epoch; `now >= activates_at` as recorded on the epoch, so a later `set_activation_delay` does not move it (`ActivationTooEarly`); transfers locked; NQG unchanged; a nonzero total (`EmptyEpoch`); one activation per ledger (`ActivatedThisLedger`). Appends a checkpoint |
| `abandon_epoch(epoch)` | Anyone once NQG changed under it or it staged empty; otherwise the admin | The pending epoch (`EpochNotPending`). The admin's abandon also rejects the epoch's round, so only the admin's restage can copy it again |
| `reinstate_epoch(epoch)` | The admin | An earlier activated epoch that is not active now (`EpochNotReinstatable`); transfers locked (`MembershipUnlocked`); one activation per ledger. Appends a checkpoint, so the epoch is active from this ledger. Proposals created while another epoch was active keep their snapshot ([KI-26](KNOWN_ISSUES.md#ki-26-a-bad-nqg-epoch-must-be-stopped-before-it-activates)) |
| `set_source(source)` | The admin | Abandons any pending epoch itself (`EpochAbandoned`, by the admin), so opening an epoch from the old source cannot block the switch, and forgets the last activated and the last rejected round, so the new source's rounds may start lower |
| `set_activation_delay(seconds)` | The admin | 1 to 30 days (`InvalidActivationDelay`, 7903). Applies to epochs staged from then on. Not checked against the Governor's timings; the Manager checks that only at `create_dao` |

A vote read gives 0 to an account that holds no membership token now, at any ledger. The epoch's total is not re-gated at read time ([KI-27](KNOWN_ISSUES.md#ki-27-nqg-membership-is-checked-at-staging-and-at-read-time-not-continuously)).

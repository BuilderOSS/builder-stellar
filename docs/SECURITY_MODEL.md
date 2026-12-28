# Security Model

Scope: the Soroban contracts under `contracts/`. The Rust sources under `contracts/*/src` are authoritative; this document describes behaviour, not intent. It is not an audit. The documentation package for an external audit is in [`docs/audit/`](audit/README.md).

## Roles

| Role | Holder | Authority |
| --- | --- | --- |
| Manager admin | Address set in the Manager constructor; two-step handover via `propose_admin` / `accept_admin` | Registers/revokes implementation WASM hashes, selects the latest hash per name (`set_latest_implementation`) and the factory's current hashes (`set_current_implementations`), approves upgrade transitions and withdraws approvals (`revoke_upgrade`), sets the upgrade notice within its bounds, pauses the factory (`create_dao`, `create_module`, `open_assurance`, `launch_dao`, `launch_when_ready`, `change_slug`), upgrades the Manager. It mints for no DAO: there is no platform minter |
| Deployer | `params.deployer` of `create_dao` | Authorises `create_dao` (together with the launch admin); no standing authority afterward |
| Launch admin | `params.launch_admin` of `create_dao` | Admin of the core contracts (Token, Metadata, Governor, Treasury) and of every module (Auction, Marketplace, ClaimMinter) during the setup window. Must also authorise `create_dao`; authorises `create_module`, `launch_dao`, `open_assurance`, `update_pending_slug`, and `recover_claims` after a failed drive |
| Treasury | The DAO Treasury contract | Admin of every contract (including itself) from launch onward, or from `open_assurance`; acts only through passed proposals. It can neither propose nor vote, and nobody can delegate to it |
| Transfer agent | A registered module the DAO named (`set_transfer_agent`) | Moves a member's token with that member's signature (`agent_transfer`), locked or not; see [Membership switches](#membership-switches-locked-tokens) |
| Anyone | Any account | `treasury.execute` for a Queued proposal, auction bid/settle, `marketplace.expire`, `restock` and `buy_from_pool` on a quick-buy pool, ClaimMinter `refund` and `release`, Manager `launch_when_ready` and `release_slug`, the DAO storage sweep (`ExtendFootprintTTL` / `RestoreFootprint`, no contract call), token holders' own actions, and claims by the people a claim list names |

## One admin model

Every module stores its admin with `common::admin`. The admin is the launch admin during setup and the Treasury after `launch`; `common::admin::handoff` is the only change and emits `AdminChanged { old_admin, new_admin }`. There is no `transfer_ownership`, two-step handover, `set_admin` or `renounce_ownership` on any module, so:

- a transfer started during setup cannot survive launch (there is none to start);
- governance cannot hand a module to a non-Treasury address, and cannot renounce the admin and brick minting, upgrades or settings.

Each module exposes `admin()` for reads. Admin-gated functions call `common::admin::require_admin`.

## Lifecycle: setup window and launch

Every contract starts in Setup. `launch` is one-shot, callable only by the Manager (`manager.require_auth()`), and panics `AlreadyLive` (7002) on a second call. `launch_dao` (and `launch_when_ready`, below) calls them in this order: Token, Governor, Treasury, every registered module (the Auction and Marketplace open only if the launch config says so), Metadata. It fails atomically, so a failed launch leaves every contract in Setup and `PendingDao` intact.

`create_dao` deploys the core four and the modules named in `Vec<ModuleSpec>` (Auction, Marketplace and Claims are each optional); `create_module` adds one more in Setup. All core wiring (token, treasury, governor, metadata, manager addresses) is passed to constructors and is immutable; modules are found through the Token's registry (`token.modules()`, `token.module(kind)`). `launch` checks that the Treasury argument equals the Treasury wired at construction (`TreasuryMismatch`).

During setup the launch admin can:

- mint founder tokens directly on the Token (`mint`, `batch_mint`; the admin mints without an allowance);
- grant or cut module allowances, and open free claim lists on the ClaimMinter;
- set the membership switches (`set_transfers_locked`, `set_members_only_delegation`, `set_dao_recovery`);
- add artwork to Metadata and update its settings (strings capped at 256 characters);
- change Auction, Marketplace and Governor parameters through the admin-only setters;
- upgrade contracts along Manager-approved transitions;
- rename the pending DAO's requested slug (`update_pending_slug`);
- open an assurance drive (`open_assurance`), which ends all of the above (see [Assurance launch](#assurance-launch)).

Before launch, `auction.unpause`, the Marketplace's `open_pool`, `restock`, `buy_from_pool`, `list` and `buy`, all Governor proposal functions, `treasury.execute`, `dao_transfer` and `agent_transfer` fail with `NotLive` (7001). The ClaimMinter's `claim` works in Setup: on a free list for the people it names, and on the assurance list (paid into escrow). During a drive only the assurance list takes claims; every other list fails `ListsFrozen` (7834) until launch.

`launch_dao` enforces:

- the factory is not paused (`FactoryPaused`, 7111): the pause is the emergency stop for creation, drives and launch;
- `launch_admin` authorisation and that it is still the Token admin (`LaunchAdminNotOwner`, 7126);
- the requested slug is still unclaimed (`SlugTaken`, 7123); see [Slugs](#slugs);
- the code every contract runs (core and registered modules) is a registered, non-revoked hash (`PendingDaoUsesRevokedImplementation`, 7121). The Manager reads the code from the host (`address.executable()`), not from the contract's own `wasm_hash()`, which reports only what its storage says. It checks each contract before calling into it, and before any launch call. `open_assurance` runs the same check before a drive opens;
- a vote source other than the Token is still approved, or is this DAO's NQG adapter (`VoteSourceNotApproved`); a source that gates by membership gates by this DAO's Token, and the Token locks transfers (`VoteSourceWrongToken`, 7149; `VoteSourceNeedsLockedToken`, 7150); and the source reports a nonzero total supply (`LaunchSupplyZero`, or `InvalidVoteSource` if it does not answer). `open_assurance` runs these checks and the payment-asset check below before a drive opens, because the drive's freeze would make a failure unfixable; it does not run the supply checks, since claims add members and an NQG adapter has no power before its first sync. Instead, for an NQG adapter with no power yet it requires the deadline to be later than now plus the adapter's `activation_delay` plus one day (`NqgDriveTooShort`, 7154), so the first scores can activate before the drive ends;
- the Token's voting supply is greater than zero (`LaunchSupplyZero`, 7120): at least one token is held by someone other than the Treasury or a non-voting module;
- each module's payment asset equals the one recorded at `create_dao` / `create_module` (`PaymentAssetMismatch`). `create_dao`, `create_module` and `open_assurance` refuse a payment asset that is not a Stellar Asset Contract (`InvalidPaymentAsset`, 7146), so a module created by a Manager with this check launches only with one (a DAO created before the check keeps the asset it recorded);
- allowances: a started Auction is granted an unlimited allowance (`u32::MAX`, it sells one token per auction); the Marketplace gets none (each pool's proposal grants its stock); the ClaimMinter keeps what the launch admin granted; the Treasury needs none, because the admin mints without one.

## Mint allowances and modules

Minting is capped per module, not granted as a yes/no authority (docs/designs/membership-models.md § 1):

- The admin (launch admin in Setup, Treasury once Live) mints without limit. Every other minter must be a registered module and spends its `mint_allowance(module)`; `u32::MAX` means unlimited and is never decremented. The admin raises, lowers or releases allowances (`increase_mint_allowance`, `decrease_mint_allowance`, `release_mint_allowance`), each emitting `MintAllowanceChanged`. Spending allowance on a mint emits no allowance event; read what is left with `mint_allowance`.
- An increase saturates at `u32::MAX`, and so does a launch grant added to an existing allowance. Because `u32::MAX` means unlimited, an increase that reaches the cap, for example a second large grant on top of a first, makes the module's minting unlimited rather than capped at the sum. A `decrease_mint_allowance` by any non-zero amount makes it finite again.
- The registry holds at most `MAX_MODULES` entries, one per kind. The Treasury is never a module (`TreasuryIsNotAModule`, 7226), and the built-in custody kinds `auction` and `marketplace` register only as non-voting (`InvalidKind`, 7211). In Setup only the Manager registers (`create_dao` / `create_module`, Manager-deployed code on registered hashes). Between the `open_assurance` handoff and launch nobody registers or unregisters a module (`Frozen`, 7225). After launch the Treasury may register any contract by proposal (`register_module(kind, address, non_voting)`), including code the Manager never deployed. Such a module's power is its allowance and anything the DAO approves it for; the web labels it "not deployed by the Manager".
- **A contract wallet can be registered as non-voting custody.** `register_module` refuses account (`G...`) wallets, Stellar Asset Contracts, and addresses with nothing deployed (`NotAContract`, 7210), but a smart-contract wallet is a deployed Wasm contract, and registration does not ask the module to agree. A proposal can therefore register a member's contract wallet with `non_voting` set. Its tokens then carry no votes: the votes leave the wallet's delegate and the voting supply at once. The wallet becomes DAO custody: under the transfer lock it may still move its tokens out and approve anyone for them, `dao_transfer` cannot touch them (`ModuleCustody`), nobody can delegate to it (a delegation made before the registration stays until its holder changes it), and it receives tokens only by pulling them itself (`ModuleCustodyClosed`, below). The member gets the votes back by moving the tokens to an address that is not a module, which custody may do even under the lock; once the wallet holds no tokens, a proposal can unregister it. Voters should check what each address a registration proposal names is.
- `non_voting` modules (Auction, Marketplace) are custody: tokens they hold carry no votes, and nobody can delegate to them. A voting module (the ClaimMinter, a custom vault) holds voting units like any member, can be delegated to, and can vote if its code calls the Governor; Manage → Membership shows the votes each module holds.
- **Only a non-voting module brings tokens into its own custody.** A `transfer`, `transfer_from`, `agent_transfer`, `mint` or `batch_mint` to a registered non-voting module fails `ModuleCustodyClosed` (7224) unless the module is the call's minter, spender or transfer agent, or already owns the token. The Auction mints each lot to itself, and the Marketplace pulls listed tokens with `transfer_from` and mints pool stock to itself, so both pass; a token anyone else sends them, the Treasury included, is refused. One exception: the built-in Auction or Marketplace (a registered non-voting module of kind `auction` or `marketplace`) may `transfer` a token straight into another non-voting module, so an auction settles, and a listing is cancelled, expires, or is returned, when the winner or seller became a custody module after bidding or listing. The token stays in DAO custody and no vote moves; `transfer_from`, `agent_transfer`, `mint` and `batch_mint` keep the rule, and a custom non-voting module gets no exception, so it cannot push a token into the Auction, the Marketplace, or another module. Such a module gains tokens only through its own entry points or from the Auction or Marketplace, so nobody can keep it registered by sending it a token, and nobody can take a vote out of the supply by parking one there. The Treasury is not a module and takes tokens from anyone, and a voting module takes them like any member.
- `unregister_module` drops the module's allowance and any transfer-agent right. A `non_voting` module must hold no tokens (`ModuleHoldsTokens`, 7222): once unregistered it is no longer custody, so in a locked DAO the tokens it held for others (escrowed listings, the auctioned token, and pool stock) could never move out. Empty it first, in the same proposal if you like: for the Auction, `pause` then `cancel_auction` (or `settle_auction` once it has ended); for the Marketplace, `pause`, then `return_listing` for each listing (back to its seller), `close_pool` and enough `sweep_pool` calls for each pool (25 tokens and 25 stock pages each). On either, `recover_token` sends the Treasury a token sent to the module directly before the custody rule above. `return_listing` skips a listing that is gone, so a seller who cancels one during the vote cannot make the removal fail. A listing made before the proposal's `pause` runs still does, so for a market members may still list on, pause it in an earlier proposal. A voting module's tokens already count as votes, for its delegate, and still do after it leaves, so it may be unregistered while holding them.

Each ClaimMinter, Marketplace and Auction is per DAO. A bug in one is fixed by that DAO's own upgrade proposal to a Manager-approved hash, and cannot touch another DAO's escrow or mints.

## Membership switches (locked tokens)

Three Token switches, set by the admin (the launch admin in Setup, the Treasury by proposal once Live; all off by default; docs/designs/locked-tokens.md):

- **`transfers_locked`.** A token moves only along three paths: out of DAO custody (the Treasury or a non-voting module sends it: auction settlement, pool sales, cancels and sweeps), back to the DAO (to the Treasury), or a DAO-approved transfer (the Treasury is the spender). A holder's token can be approved, singly or for all, only to the Treasury; the rule reads the token's owner, not the approver, and revoking is always allowed. Minting is never a transfer, so claims, restocks and auctions keep working. **Locking takes away every member's exit by sale**: on an unlocked DAO a majority can lock by proposal, after which only giving the token back remains. The web flags the lock in proposal review.
- **`members_only_delegation`.** A new delegation must name the delegator or a member: an account holding at least one token. DAO custody (the Treasury or a non-voting module) is never a delegatee, with the switch on or off (`DelegateNotMember`, 7221). Tokens escrowed on the Marketplace don't count, so a member whose tokens are all listed can't be delegated to while listed. Existing delegations stay. Turning it on takes away members' freedom to delegate to non-members.
- **`dao_recovery`.** `dao_transfer(token_id, to)` lets the Treasury move any member's token by proposal (Live only; `RecoveryOff` otherwise; never to or from a registered module, `ModuleCustody`). It is lost-key recovery and, by the same power, recall. **With recovery on, a majority can take any membership.** Combined with a lock, a majority can lock and then recall; the web flags both switches.

Transfer agents are registered modules the DAO names (`set_transfer_agent`; the Manager in Setup, from `transfer_agents` at `create_dao`, the Treasury after launch). `agent_transfer(agent, from, to, token_id)` needs both the agent's and the owner's signatures, works on locked and unlocked tokens, and doesn't check the recipient's consent (an agent that needs it checks it itself), except that it reaches a non-voting module's custody only when the agent is that module (`ModuleCustodyClosed`). Unregistering a module revokes it as an agent.

## Assurance launch

A launch admin can open the DAO's launch as an assurance drive: `manager.open_assurance(token, list, launch_config)` (docs/designs/membership-models.md § 2–3).

- It opens the ClaimMinter's assurance list (price, `threshold_claimers` from 1 to the list's `total`, `InvalidAssurance`, and a `deadline` at most 90 days out, `DeadlineTooFar`), grants the allowance, reserves the slug, and hands every admin to the Treasury at once (early `handoff`). From then on nothing in Setup can change: settings, artwork, allowances, the module registry (`Frozen`, 7225), and upgrades are frozen until launch. Mints are frozen too: the Treasury cannot mint before launch, and the ClaimMinter refuses claims on every list without assurance terms (`ListsFrozen`, 7834), so the drive's own list is the only way to mint. Because the freeze makes a mistake unfixable, `open_assurance` first runs the launch checks it can (vote source, gate, and payment assets; see [Lifecycle](#lifecycle-setup-window-and-launch)).
- People on the list claim and pay into the ClaimMinter's per-list escrow. `assurance_state` is `Met` once enough distinct addresses have claimed, and `Failed` once the deadline passes with the Token not Live, whether the list was `Open` or `Met`.
- **One allowance, for the drive alone.** The allowance `open_assurance` grants is added to the ClaimMinter's single Token allowance, which all of its lists draw on. During the drive every list without assurance terms is paused (`ListsFrozen`), so only the drive draws on that allowance; a free Setup list opens again at launch, until its own `expires_at`. Founders claim their free lists before opening a drive.
- `launch_when_ready(token)` is open to anyone while the state is `Met` and the deadline hasn't passed; it runs every `launch_dao` check with the stored launch config, and the ClaimMinter's own `launch` releases the escrow to the Treasury in the same transaction. The ClaimMinter releases it only for a drive that is Met at or before its deadline (`AssuranceNotMet`, 7833), whatever the Manager decided.
- After a failure, `refund(list_id, claimer)` (anyone may call it; funds go only to the claimer) returns each payment, and `release_slug` frees the slug. Claimers keep their tokens, which carry no power because the DAO never goes Live.
- **Refunds go only to the address that paid.** The ClaimMinter's code has no way to redirect one. If that address can't receive the asset (the asset's issuer froze or deauthorised it, or an account removed its trustline), `refund` fails and the payment stays in escrow until a later call succeeds. Assets sent to the ClaimMinter directly, outside `claim`, are in no escrow: `release` and `refund` move only what `claim` recorded, and no other function moves assets, so such transfers stay in the contract. Only an upgrade (the DAO's own, or `recover_claims` after a failed drive) could change either rule.
- **`recover_claims`.** If the ClaimMinter's own refund code is broken, the launch admin recorded in `PendingDao` can upgrade that DAO's ClaimMinter. The Manager allows it only:
  - after the drive has failed by the Manager's rule (`deadline` passed and the Token not Live; ClaimMinter's state machine is never consulted), so the upgrade can't change whether the DAO launches;
  - to a hash registered as `ClaimMinter` (`InvalidImplementationName`) that the registry approves from the running one, with the approval not withdrawn, and announces as latest for its name (`latest_pointer`; `UpgradeNotLatest`, 7131);
  - once the upgrade notice has passed since the approval and since the announcement (`upgrade_delay()` ledgers, never less than seven days of ledgers, `MIN_RECOVERY_NOTICE_LEDGERS`), and since the deadline (that notice at five seconds a ledger, never less than seven days, `MIN_RECOVERY_REFUND_WINDOW`; `UpgradeDelayNotElapsed`, 7130). The floors matter because a lowered notice takes effect after the old one: before the deadline members can't act on that warning, and after a first recovery a second target could otherwise apply at once.

  The Manager emits `ClaimsRecovered { token_address, claim_minter, from_hash, to_hash }`, and the ClaimMinter its own `Upgraded`. The ClaimMinter's `recovery_upgrade` also checks the failed-drive rule itself, so new Manager code alone cannot use it under an open or Met drive: an assurance list exists (`NotAssurance`), its deadline has passed and the Token is not Live (`NotFailed`), and more than `MIN_RECOVERY_REFUND_WINDOW` (7 days) has passed since the deadline (`RecoveryTooEarly`, 7832). It reads the deadline from its own instance key (`AssuranceDeadline`), not from the list record, so a broken list decoder cannot block a recovery.

  The new code takes over the escrow, so recovery is a trust point: the Manager admin chooses the code and the launch admin applies it. The rule guarantees time, not code. Members have at least seven days after the drive fails, and after each recovery target is announced, to take their refunds with the code in place (`refund` is open to anyone, for any claimer), and the only possible recovery target is visible as "running → latest" for at least that time. A member who has not been refunded by then depends on the recovery code.

  **The code that holds the escrow.** In Setup the launch admin can upgrade the ClaimMinter along any approved path, so `open_assurance` checks the code it runs, as the host reports it (`executable()`, not the contract's own `wasm_hash()`): it must be the current ClaimMinter implementation (`CurrentClaimsWasm`, what `create_dao` deploys now) or the hash announced as the latest `ClaimMinter` (`latest_pointer`) at least `upgrade_delay()` ledgers ago. Anything else, registered and approved or not, fails `DriveCodeNotAllowed` (7148) before anything changes (`open_assurance_refuses_claim_minter_code_that_is_not_current`, `open_assurance_accepts_the_latest_claim_minter_once_its_notice_has_passed`). The handoff in the same call freezes that code until launch, apart from `recover_claims`. The claims page shows the hash the network reports for the drive's ClaimMinter, with its registry release and whether it is the current one, on the drive card and in the payment review, before anyone pays. The current implementation itself has no notice: the Manager admin can change it at once, so this is a Manager admin trust point, as for every DAO created from it.
- **The platform can end a drive in refunds.** The Manager admin can pause the factory or revoke an implementation the DAO runs; either blocks `launch_when_ready` until the deadline passes, and the drive fails. Nobody loses funds (refunds stay open), but a `Met` drive can be denied its launch. Nobody can upgrade a drive-frozen DAO away from a revoked hash, so a revocation is final for that drive ([KI-25](audit/KNOWN_ISSUES.md#ki-25-revoking-code-a-drive-frozen-dao-runs-ends-the-drive-in-refunds)).

## Voting supply and quorum

Tokens held by the DAO's Treasury and its non-voting modules (Auction, Marketplace) carry no votes. The token reads custody from its registry (`non_voting`) and maps them to "no holder" in OpenZeppelin's `transfer_voting_units`: moving a token into one of them burns its voting unit and removes it from the `TotalSupply` checkpoint; moving it out mints the unit again for the receiver's delegate. Consequences:

- The Governor's quorum (`ceil(voting_supply_at_snapshot * quorum_bps / 10_000)`) and the proposal-threshold check use the voting-capable supply. `propose` caps the threshold at that supply (never below 1), so a supply below the threshold never blocks proposals: the proposer then needs every vote. `votes_needed_to_propose()` returns that requirement; a Governor without the view (0.5.0 and earlier) has no cap. Unsold auction tokens piling up in the Treasury, the token on auction and escrowed listings never raise the quorum, so governance cannot drift into a permanent quorum lock. The quorum is at most 5,000 basis points (`common::MAX_QUORUM_BPS`, 50%): only For and Abstain votes count toward it, so at a higher quorum members who never vote could block every proposal, including one that lowers it. A higher quorum stored by an earlier release is kept until changed.
- System holders are never auto-delegated. The Governor refuses the Treasury as a voter (`ZeroVotingWeight`, 7512) and as a proposer (`InsufficientProposerVotes`, 4202), and a non-voting module's own tokens carry no votes. A system holder calling `delegate` moves no votes, because it holds no voting units.
- A holder whose token is escrowed in the Marketplace loses that vote until the token returns (cancel/expire) or is bought (the buyer's delegate gains it). The holder's delegation itself is unchanged.
- Nobody can delegate *to* DAO custody (the Treasury or a non-voting module): `delegate` fails `DelegateNotMember` (7221), whatever the membership switches. Votes delegated there would count toward quorum but could be cast only by proposal, or never. A delegation made before its delegatee became custody stays until the holder changes it; those units belong to a voting-capable holder and stay in the voting supply.
- Votes are read at the ledger before `propose`, and the quorum is fixed when the proposal is created from the voting supply and rate at that moment (stored on the proposal; [STORAGE_DIET.md](STORAGE_DIET.md), D33), so later transfers, listings, mints or rate changes never change a proposal's weights or quorum. Votes, the quorum supply and the threshold cap are all read at the previous ledger, so tokens minted in the proposing ledger count toward none of them.

These behaviours are covered by `contracts/token` (`delegation_security`, `nobody_delegates_to_dao_custody_whatever_the_switches`), the Governor's `the_treasury_cannot_propose_or_vote`, and the e2e test `system_held_tokens_and_votes_through_a_real_proposal`.

## Governance execution path

1. Proposal functions (`propose`, `cast_vote`, `queue`) run on the Governor. `cast_vote` weighs a voter at the lesser of their votes at the proposal's snapshot and at the ledger before the vote (VS-01), so power held only around the snapshot counts for nothing. Only those two ledgers are read: power borrowed again for the ledger before the vote still counts, so tribes with a market for their memberships keep locked transfers or a vetoer as the answer to rented votes. Each weight is at most the snapshot votes, so votes cast never exceed the snapshot supply that set the quorum and `fast_votes`. `propose` emits OpenZeppelin `ProposalCreated` and `ProposalScheduled { vote_start, vote_end, snapshot_ledger, quorum_votes }`. It refuses a proposal from the Treasury, an action aimed at the Governor's own `consume` (`CannotConsume`, 7516), and mints that could not all execute together (`MintsTooLarge`, 7517; see [Batch minting](#batch-minting)). It then calls the Treasury's read-only `check_actions`, which applies the structural rules of `treasury.execute` without running anything (the order of `authorize` actions, each tree, the self-call allowlist and argument shapes, no `consume`), and fails with the Treasury's own error, so a proposal the Treasury would always refuse never reaches a vote. A Treasury released before `check_actions` answers with a host error, and the Governor skips the check. A description that ends with `#proposer=<address>` can be proposed only by that address (`ProposerMismatch`, 7519); the web app adds the suffix to every proposal. The proposer can cancel only while the proposal is Pending or Active and nobody has voted on it (`ProposalNotCancellable`, 4209).
2. Anyone calls `treasury.execute(targets, functions, args, description_hash)`. Authority comes from the proposal.
3. The Treasury calls `governor.consume(...)`, which requires the Treasury's auth, checks the proposal is Queued, past its ETA (`ProposalNotReady`, 7513) and unexpired, marks it Executed and emits `ProposalExecuted`.
4. The Treasury dispatches each action in order and emits one `Execute` event per action:
   - target = Treasury, function `authorize`: stores extra authorisation trees for the next action (see below);
   - target = Treasury, any other function: the allowlist `upgrade(from, to)`, `migrate()`; anything else fails with `UnknownSelfCall` (7602) or `InvalidSelfCallArgs` (7603);
   - any other target: invoked by the Treasury. The Treasury's own call to the target needs no authorisation entry, because Soroban treats the direct invoker as authorised; only the trees of a preceding `authorize` are added, for the deeper calls. An action aimed at the Governor's `consume` fails with `CannotConsume` (7606).
5. Any failing action reverts the whole transaction, including the Executed mark. The proposal stays Queued and can be retried until it expires.

`governor.execute` always fails with `UseTreasuryExecute` (7507). A proposal has at most 20 actions (`TooManyActions`, 7508). A Succeeded proposal that is never queued expires 14 days after voting ends; a Queued proposal expires 14 days after its ETA. The longest lifecycle is therefore 118 days: 30 days each of voting delay and voting period, 14 days to queue, a 30-day queue delay, and 14 days to execute. `propose` and `queue` each renew the proposal's TTL to 120 days, so each stage (up to 74 days, then up to 44) is covered by the call that starts it (see [TTL and archival](#ttl-and-archival)).

`ProposalExecuted` means the proposal's actions ran in the same transaction. Only `treasury.execute` can consume a proposal, and only the one it is running: with the Treasury's authority, a `consume` call made by one proposal would mark another Executed without running its actions, so `propose` refuses such an action, and the Treasury refuses to dispatch one or to authorise one in an `authorize` tree. No supported flow uses it. A DAO therefore has no way to cancel a queued proposal by consuming it; only expiry, or the vetoer (below), stops a queued proposal.

### Vetoer

A DAO may have one vetoer: an address that can cancel any proposal that has not run. It is off by default. A DAO created before this release has none until it upgrades its Governor and names one. The members can also veto by vote, with or without a vetoer (below); that path is part of the Governor and always on, by decision: no setting turns it off. A DAO chooses its vetoer at creation (the create flow records the choice, and the launch checklist names it in setup with `set_vetoer`) or later by proposal, and removes it by proposal (`set_vetoer(None)`) or by the vetoer's `renounce_vetoer`. The Manager's launch config does not carry a vetoer: the launch admin is the Governor admin in setup, so `set_vetoer` needs no Manager support, and a named vetoer that has not accepted never blocks launch. `pnpm deploy:dao` takes an optional `governance.vetoer` and `governance.vetoerUntil` and names the vetoer in `admin_checklist`.

- **Who sets it.** `set_vetoer(Some(address), until)` is admin only: the launch admin during setup, a passed proposal once live. It names a pending vetoer, with a required sunset at most `MAX_VETOER_TERM` (365 days) ahead (`InvalidVetoerSunset`, 7523), which takes the role only when that address calls `accept_vetoer` (two-step, so a mistyped address never becomes the vetoer; the Nouns DAO V2 lesson). `launch` clears a pending nomination that was not accepted (`VetoerNominationCleared`), so a nominee named in setup cannot take the role after launch without a vote; a vetoer that accepted keeps it. `set_vetoer(None, _)` removes the vetoer, its sunset and any pending vetoer at once (`VetoerChanged` when there was a vetoer, `VetoerNominationCleared` when there was a pending one). `renounce_vetoer` lets the vetoer give the role up at once; like `veto`, it is outside the storage-layout gate, so a vetoer can give up the role while a migration is due. Each change emits `VetoerNominated`, `VetoerChanged` or `VetoerNominationCleared`. No Manager setting or platform default names a vetoer, so the platform never holds one unless a DAO chooses it.
- **What it can do.** `veto(proposal_id, caller)` with the vetoer as `caller` needs the vetoer's authorisation (`NotVetoer`, 7525, for any other address that is not the Treasury) and, when a sunset is set, a time before `vetoer_until` (`VetoerExpired`, 7521). It accepts a Pending, Active, Succeeded or Queued proposal (`ProposalNotVetoable`, 7522 otherwise), stores it as `Canceled` (OpenZeppelin's state set has no Vetoed), and emits OpenZeppelin's `ProposalCancelled` and then `ProposalVetoed { proposal_id, vetoed_by, by_tribe }`. `queue` and `consume` refuse a Canceled proposal, so `treasury.execute` cannot run it (`ProposalNotQueued`). The read model shows it as vetoed (`vetoed_by`, migration 0020). `veto` is outside the storage-layout gate: while a migration is due only recovery proposals can advance, and the vetoer can still stop one.
- **Veto by vote.** `veto(proposal_id, treasury)` with the Treasury as `caller` needs the Treasury's authorisation, so it runs only as an action of a passed proposal: the Governor is off the call stack during `treasury.execute`, as for the setters. It works whether or not a vetoer is set, the vetoer's sunset does not apply, and `by_tribe` is true. A proposal cannot veto itself: its id commits to its own arguments, and `consume` marks it Executed before its actions run, so the state rule refuses it. **With the fast track off, a simple majority can veto another proposal**, including one that passed with more votes. On the normal path such a veto usually arrives too late: the vetoing proposal waits its own voting delay, voting period and queue delay, by which time a queued target has usually run. **With the fast track on, or on when the proposal calling `veto` was made, that proposal must have reached its fast-track threshold** (below): turning the fast track off in the same proposal, or in a parallel one, does not lift this, because `set_fast_track(None)` records the ledger (`FastTrackOffLedger`) and the gate covers any proposal snapshotted before it. `VetoNotFastTrack` (7529) for a proposal without a fast-track record, `VetoBelowThreshold` (7530) for one below it.
- **Several people.** The vetoer is one `Address`. A Stellar account with several signers (its signers and thresholds decide, through `require_auth`) or a contract account gives a group veto without a list in the Governor.
- **The sunset is the bound, not removal.** A proposal that removes or replaces the vetoer is an ordinary proposal, so the vetoer can veto it. So every vetoer has a sunset, required and at most 365 days after `set_vetoer` runs; a tribe that wants to keep its vetoer renews it by vote before the sunset. A sunset must be in the future when it is set and when it is accepted (`InvalidVetoerSunset`, 7523).
- **Censorship.** Until the sunset, the vetoer can stop any spending or change it dislikes. The app shows the vetoer and its sunset in Manage → Voting rules and on every proposal it can still stop, and shows each vetoed proposal as Vetoed with the vetoer's address.

### Supermajority fast track

A tribe can choose a fast track: proposals that a supermajority of the voting supply supports pass within hours, while every other proposal keeps the normal timings (docs/designs/supermajority-fast-track.md). It is off by default and off is a complete choice: no `FastTrack` stored means no urgent proposals, no early decision, and no fast-track records.

- **Who sets it.** `set_fast_track(Some(config) | None)` is admin only: the launch admin during setup, a passed proposal once live; an assurance drive's early handoff freezes it with the other settings. The Governor constructor and the Manager's `GovernanceConfig.fast_track` (`FastTrackSetting::Off | On`) let a tribe start with it, and `pnpm deploy:dao` takes an optional `governance.fastTrack`. Bounds (`common::fast_track::check`): the threshold 5,001 to 10,000 basis points of the voting supply (`InvalidFastTrackBps`, 7527), the voting delay and period within the governance timing bounds and the queue delay from one hour (`FAST_QUEUE_DELAY_MIN`) to 30 days (`InvalidFastTrackTiming`, 7528); the Manager refuses a bad one with `InvalidFastTrack` (7155). Each change emits `FastTrackChanged`.
- **Why above half.** Above half the voting supply at the snapshot, no votes still to come can reverse a result, so deciding early changes only when a proposal passes, never whether it does. Only For counts towards the threshold; quorum (For and Abstain) is checked too, since an earlier release may have stored a quorum above 5,000 bp. A vote source must never let the sum of weights at a ledger exceed its supply at that ledger (docs/designs/governance-adapter.md); the Token and the NQG adapter keep that.
- **Urgent proposals.** `propose_urgent` takes `propose`'s arguments and checks, with the fast voting delay and period (each capped at the normal one). It passes only when its For votes reach the threshold, which it records at `propose` (`ProposalFastTrack.fast_votes`, `max(1, ceil(supply × threshold_bps / 10,000))`); below it, it is Defeated when its vote ends, whatever its majority. It fails `FastTrackOff` (7526) while the fast track is off, `UrgentNeedsProposer` (7531) unless the description ends with `#proposer=` and the proposer (so nobody can take its id first with a normal proposal), and `StorageVersionMismatch` while a migration is due (recovery proposals take the normal timings: while a migration is due nobody can cancel by vote, so there is no fast path to new code).
- **Early decision.** With `early_decision` on (off by default in the app), a normal proposal also gets a fast-track record and passes as soon as it reaches the threshold; it still passes by simple majority at its vote end. Either way, the vote that reaches the threshold closes voting (`FastTrackReached`); later votes fail `ProposalNotActive`, and the proposer can no longer cancel it.
- **Queue delay.** A proposal that reached its threshold queues with the fast queue delay recorded when it was made (capped at the normal one), so turning the fast track off or lengthening its delay later never slows a proposal already in flight. Members always get at least the lesser of one hour and the normal queue delay. `queue` also renews the tally and the record, which the gate below reads when the proposal runs.
- **The fast-track gate.** `consume` writes the id of the proposal `treasury.execute` is running to temporary storage (`Running`) on every call. With the fast track on, or when the running proposal's snapshot is before the ledger it was last turned off (`FastTrackOffLedger`), `veto` by the Treasury and `set_vetoer(Some)` by the Treasury read it and need that proposal to have a record (`VetoNotFastTrack`) and to have reached it (`VetoBelowThreshold`). Removing a vetoer stays a normal proposal. A passed proposal that turns the fast track on clears a pending vetoer nomination (`VetoerNominationCleared`), so a vetoer named by simple majority while it was off cannot accept once it is on; the launch admin's nominations in setup are kept. With early decision on, a recovery proposal (made while a migration is due) gets no fast-track record, so it keeps the normal path, like `propose_urgent`'s refusal. The binding holds because the Treasury has no `__check_auth`, `execute` is not reentrant, and `consume` runs before any call the Treasury authorises, including those it pre-authorises with `authorize_as_current_contract`; a Treasury upgrade that changes any of these voids the gate. The Manager must never approve an upgrade from a fast-track Governor to code without the gate. The registry does not enforce this: it is a release rule, checked at every release promotion (`docs/AGENT_WORKFLOW.md`), and an accepted risk (December 2026 review, GOV-06), since an approval is global and would let one simple-majority proposal downgrade the Governor and then cancel another proposal.
- **Turning it off.** Proposals keep the record they were made with: an urgent proposal still needs its threshold, and any proposal with a record can still pass early and queue with its fast delay. Cancelling by vote falls back to the simple-majority rule for proposals that run after the change.
- **Limits.** Members who do not vote count against the threshold, so in a quiet tribe it may be out of reach. A holder or delegate above the threshold can act in about an hour plus the fast voting delay and period; the vetoer, while it lasts, and the one-hour floor are the guards.

### Nested authorisation (`authorize` actions)

Some calls need the Treasury's authorisation below the Treasury's direct call, for example `marketplace.buy` with the Treasury as buyer (the marketplace pulls the SAC payment from the Treasury) or a swap through a router. An `authorize` action (target = Treasury, function `authorize`, one `Vec<AuthNode>` argument) adds those authorisation trees to the next action only. Because it is an ordinary action, the trees are part of the proposal id and voters approve them.

Rules: trees apply only to the immediately following external call; an `authorize` that is dangling, followed by another `authorize` or by a Treasury self-call, empty or malformed fails with `InvalidAuthorization` (7605). Trees are bounded to depth 4 and 16 nodes. A node for the Governor's `consume`, at any depth, fails with `CannotConsume` (7606). `treasury.check_authorization(nodes)` is a read-only check to simulate before proposing. Each tree authorises exactly the invocation it describes (contract, function, arguments), so voters must read them like any other action. A node is used once, by that exact invocation at any depth below the next action's call, whichever contract makes it; its sub-nodes are used only below the invocation that used it; and trees the call leaves unused end when it returns, so no later action can use them ([`audit_invariants.rs`](../contracts/e2e/src/audit_invariants.rs)).

## Upgrade path and migrations

A module upgrade needs all of:

1. A Manager registry entry for the target hash that is not revoked, and an approval for the exact `from_hash -> to_hash` pair (Manager admin) that has not been withdrawn. The Manager refuses to approve a path from a hash to itself (`InvalidUpgradePath`).
2. The module's stored current hash equal to `from_hash`.
3. The module admin's authorisation. After launch this is the Treasury, reached by a proposal that targets the module's `upgrade`; for the Treasury itself the proposal uses the self-call allowlist.

Every module records a storage-layout version at construction (`StorageVersion`, initially 1) and exposes `migrate()` and a `storage_version()` view. The Manager records one too; a Manager deployed before it did holds none and reads as 1. A release that changes a module's storage layout bumps its `STORAGE_VERSION` by one and does its data rewrite in `migrate`, which first calls `common::upgrade::migrate` (fails with `NothingToMigrate`, 7012, unless the stored version is older, and with `MigrationUnsupported`, 7014, if it is more than one step older; emits `Migrated`). So a rewrite written for the previous layout never runs on data two layouts back, for example after two upgrades with no `migrate` between them. Code that can rewrite several older layouts uses `common::upgrade::migrate_steps`, which runs one rewrite per step. A governance upgrade proposal runs `upgrade` then `migrate` as consecutive actions; the new code runs the second call.

The Governor and the Treasury refuse to run on a layout that differs from their code's (`common::upgrade::is_current_layout`), except to recover. While the stored version differs from the code's `STORAGE_VERSION`:

- a **recovery proposal**, whose every action is `upgrade` or `migrate` on the DAO's own Governor or Treasury, can still be made, voted on, queued and executed. `propose` marks it (`RecoveryProposal(id)`), and `cast_vote` accepts votes only on marked proposals;
- every other Governor entry point that changes state, and the Treasury's `execute` for any other proposal, `launch`, and `handoff`, fail with `StorageVersionMismatch` (Governor 7518, Treasury 7607);
- `upgrade`, `migrate`, and the views stay outside the gate.

The recovery path reads only storage that a release must keep readable by both its own code and the code before it: the Governor's proposal records (`ProposalTime`, `ProposalId`, `ProposalCount`, `RecoveryProposal`, `ProposalFastTrack`, and the temporary `Running`), the fast track (`FastTrack`), its settings (`Treasury`, `Manager`, `QueueDelay`, and OpenZeppelin's voting settings, quorum checkpoints, vote tallies, and `HasVoted` records), the vote source, the Treasury's `Governor` and `Manager`, and both modules' admin, lifecycle, and upgrade keys. It also calls the vote source's checkpoint reads and the Manager's `is_upgrade_approved` and `get_implementation_version`. A release whose migration rewrites any of these keys, or changes those interfaces, needs its own recovery design.

On these two modules `migrate()` needs no authorisation: it runs only the migration that the installed code defines, once per layout, so a migration that is due never waits for a proposal.

**Every other module has the same gate.** The Token, Metadata, Auction, Marketplace, ClaimMinter and Manager refuse every entry point that changes state while their stored layout differs from their code's, each with its own `StorageVersionMismatch` (Token 7223, Metadata 7320, Auction 7421, Marketplace 7730, ClaimMinter 7831, Manager 7147). One check, the first in each entry point (after the pause check where the Auction has one); `upgrade`, `migrate`, `recovery_upgrade` and the views stay outside it. The unit tests `a_skipped_migration_halts_every_state_change_until_migrate` (Token, Metadata, Auction, Marketplace), `a_skipped_migration_halts_every_state_change` (ClaimMinter) and `a_skipped_migration_halts_the_manager_except_its_own_upgrade` call every gated entry point.

- **Token, Metadata, Auction, Marketplace:** `migrate` stays admin-only, run by proposal in the same proposal as `upgrade`. Neither the Governor nor the Treasury calls their gated entry points to run a proposal, and the Token's vote reads (`get_votes`, checkpoints, supply) are views, so a DAO with one of these modules halted can still vote on, queue and execute the proposal that migrates or upgrades it. While the Token is halted nothing mints, transfers or delegates; while the Metadata contract is halted the Token's mint hooks fail; the mint still stands, and the Token emits `MetadataHookFailed { first_token_id, count }` for the tokens left without attributes until `regenerate` after the migration (Metadata `a_skipped_migration_halts_every_state_change_until_migrate`).
- **ClaimMinter:** `migrate` needs no authorisation. During a drive its admin is the Treasury, which cannot act before launch, and `recover_claims` can install code with a newer layout; refunds (gated like every other state change) then wait only for anyone to call `migrate` (`after_a_failed_drive_anyone_migrates_and_refunds_pay_out`).
- **Manager:** `migrate` needs no authorisation: `upgrade_manager` swaps the code at the end of its own call, so a layout change is migrated in a second transaction. Until it runs, no DAO can be created, launched, or have a drive opened, launched or recovered, and no slug moves; a `Met` drive whose deadline passes meanwhile fails. Its recovery path stays open: `register_implementation` and `set_latest_implementation` for the name `Manager`, `approve_upgrade` and `revoke_upgrade` to a hash registered as `Manager`, and `upgrade_manager` (after the usual notice), so a failed migration is fixed by upgrading again. That path reads and writes only the admin, the upgrade notice, `CurrentManagerWasm`, `CurrentManagerVersion`, and the registry's `Implementation`, `LatestImplementation` and `UpgradeApproval` records, which a release must keep readable by both its code and the code before it. The registry views stay open throughout, so every DAO's own upgrades keep working.

**The Treasury migrates in two steps.** The Treasury runs a proposal on the code it started with until the proposal ends, so a `migrate` action after its own `upgrade` in the same proposal still runs the old code, finds nothing to do (`NothingToMigrate`) and reverts the whole proposal, upgrade included. A Treasury release that changes its layout is installed by a proposal that only upgrades the Treasury; anyone then calls `treasury.migrate()`. Until that call, `treasury.execute` runs only recovery proposals. A later proposal made only of the allowlisted `migrate` self-call is one, and runs the installed code's migration, but the direct call does the same work without a vote. The Governor has no such limit: it has finished with the proposal before the Treasury dispatches the actions, so its `upgrade` and `migrate` run in one proposal, and a failing `migrate` reverts the upgrade with it.

**A failing migration is recovered by proposal.** If a release's `migrate` fails (it panics or exceeds the transaction budget), the module stays on that release with its migration due. The DAO then passes a recovery proposal that upgrades to a fixed release: for the Governor, `upgrade(broken, fixed)` and `migrate()` in one proposal; for the Treasury, `upgrade(broken, fixed)`, then anyone calls `treasury.migrate()`. The Manager admin approves the `broken -> fixed` path as for any upgrade. The e2e tests `a_governor_whose_migration_fails_recovers_by_proposal` and `a_treasury_whose_migration_fails_recovers_by_proposal` do this with a release whose migration always fails. Rehearse every migration on a copy of production before the upgrade is proposed, so this path is a fallback.

**Never roll back across a layout change.** An upgrade to a release with a lower `STORAGE_VERSION` leaves the Governor or the Treasury on code older than its data. A release that has the recovery path then accepts only recovery proposals until one upgrades it to a release that matches the stored layout. A release without it (every release before this one, all with `STORAGE_VERSION` 1) has no such path, and the module could no longer run proposals. Any other module on code older than its data has nothing to migrate (`NothingToMigrate`) and stays halted until the DAO upgrades it again by proposal; a ClaimMinter during a drive, whose upgrades are frozen, stays halted with its refunds until a recovery. The Manager admin must never approve a path to a lower `STORAGE_VERSION`. The registry does not record storage versions, so the Manager cannot refuse one itself; an approval given by mistake is withdrawn with `revoke_upgrade`. A rollback to a release before 0.6 also drops the sale gates, which earlier code does not read.

Revocation: `is_upgrade_approved(from, to)` requires only the target to be non-revoked, so a module on a revoked hash can still migrate away. `revoke_upgrade(from, to)` (Manager admin) withdraws one approval (`UpgradeApprovalNotFound`, 7153, if there is none) and emits `UpgradeApprovalRevoked`; module upgrades, `upgrade_manager` and `recover_claims` on that path are then refused, and approving it again records a new approval ledger, so its notice starts over.

**The Marketplace and ClaimMinter keep the Manager under its own key.** Each writes the Manager to its own instance key at construction (`Manager`), and `upgrade`, `migrate` (Marketplace), `recovery_upgrade` (ClaimMinter) and `version` read it and the admin directly, never decoding the whole config. A later release that changes the config layout therefore cannot lock the upgrade path. A contract deployed before the key existed falls back to the config.

**The Manager's notice is bounded.** `upgrade_delay()` is at most `MAX_UPGRADE_DELAY` (30 days of ledgers) and, on the public network, at least `RECOMMENDED_UPGRADE_DELAY` (7 days of ledgers); test networks have no floor. The constructor and `set_upgrade_delay` refuse anything else (`InvalidUpgradeDelay`, 7152), and the notice in force is clamped to the same bounds, so no value can block every later upgrade and recovery for good, and on the public network a Manager upgrade is always visible for at least a week. Registry records are immutable (`ImplementationAlreadyRegistered`, 7109). Registration does not move the "latest" pointer for a name; the Manager admin sets it explicitly with `set_latest_implementation`, so registering an older patch release never regresses it.

## Slugs

`create_dao` validates the requested slug and rejects one already claimed by a launched DAO, but does not claim it. The slug is stored in `PendingDao`; `launch_dao` claims it (permanent, unique, emits `SlugClaimed`) and fails with `SlugTaken` if another DAO launched with it first. The launch admin can then rename with `update_pending_slug`. An abandoned pending DAO holds no slug, so there is nothing to release or expire. The exception is an assurance drive: `open_assurance` claims the slug when the drive opens, writing both `SlugToDao` and `DaoSlug` (`SlugClaimed`), so nobody can take it while people pay in, and `get_slug` and `get_dao_by_slug` resolve it before launch. If the drive fails, anyone can free it with `release_slug`, which removes both entries (`SlugReleased`).

After launch, `change_slug(token, new_slug)` (Manager 0.2.0) moves a DAO to a new slug. It refuses unknown tokens before calling them (only `launch_dao` and `open_assurance` write `DaoSlug`, both for tokens the Manager created), then requires the token's `admin()`, which is the Treasury after launch, so only a passed proposal can rename. A DAO in an assurance drive has a `DaoSlug` but can't rename: its token admin is already the Treasury, which can't act before launch. This relies on the token having no admin transfer after launch; a token release that adds one must revisit it. The old slug is released in the same call and anyone may claim it, even in the same transaction as `treasury.execute`. The app redirects an old link only while no DAO holds it and tells voters so. The new slug is visible in the proposal before execution and can be taken first; execution then fails with `SlugTaken` and the DAO proposes again. The factory pause also blocks `change_slug`.

Trade-off: a pending DAO's requested slug is public, so someone can create and launch their own DAO with it first. This costs no create fee, only rent for the core contracts, and yields a real, launched DAO, so it is costlier than squatting at creation, but not impossible. Slug pricing (TODO in `manager/src/contract.rs`) is the lever if it becomes a problem.

## Auction

Settlement requires `now >= end_time` on both paths (`settle_and_create_new`, and `settle_auction` while paused; `AuctionActive`, 7404 otherwise). A pause, which every config change requires, therefore cannot be used to end a running auction early in the leader's favour; `cancel_auction` (admin, paused) is the only way to end a running auction, and it refunds the leader and sends the token to the Treasury. It also works after the end time, until someone settles: the DAO, by proposal, can cancel an ended auction and refund the winner. That is the only exit when settlement can never succeed, for example when the Treasury's trustline for the payment asset is frozen; anyone can close the window by settling first.

A pause refuses bids but does not stop the clock, and `unpause` keeps a running auction's end time. A pause that spans the end therefore lets the current leader win; resume before the end, or cancel, if others should get a chance to bid.

A bid with less than `time_buffer` left moves the end to `now + time_buffer`, every time; there is no cap on extensions, so a last-moment bid can always be answered. Each extension needs a higher bid, so an auction runs long only while people keep outbidding each other. The time buffer is 60 to 86,400 seconds (`InvalidTimeBuffer`, 7417): a buffer shorter than a minute is close to the ledger close time and would extend an auction only by chance.

The setters work only while paused, and a change reaches the running auction: the reserve applies from its next first bid, the increment and time buffer from its next bid, the duration from the next auction, and the payment token only before any bid was ever placed. A reserve below the minimum fails `InvalidBid` (7412).

Refunds to an outbid bidder are pushed; if the push fails, the amount is credited (`RefundDeferred`) and pulled later with `withdraw_refund` (`NoPendingRefund`, 7416, when empty), so a bidder that cannot receive cannot freeze the auction. The outbidder's transaction pays the rent for that credited entry.

The payment token must be a Stellar Asset Contract, checked at construction and by `set_payment_token` (`NotStellarAsset`, 7419). A custom token contract could fake a payment, refuse chosen refunds, or use up the whole budget inside the refund's `try_transfer`, which cannot be caught, so that no one could outbid its holder.

Cutting the Auction's allowance does not block a settlement. `settle_and_create_new` settles first; if the Token will not let the Auction mint the next token (its allowance is 0, for example after `decrease_mint_allowance`), the Auction pauses itself (OpenZeppelin `Paused`) instead of starting another auction. The winner gets the token and the Treasury the bid as usual. `unpause` starts the next auction once an allowance is granted again. `recover_token` (admin, paused) sends a token someone transferred to the Auction directly to the Treasury; the token of an auction that has not settled is refused (`TokenInAuction`, 7420).

## Marketplace

- The secondary fee is capped at 25% (`common::MAX_FEE_BPS` = 2,500; `InvalidFee`, 7709). It is snapshotted into each listing.
- `list(token_id, seller, price, expires_at, max_fee_bps, payment_asset)`: the seller signs the worst fee and the asset they accept. If a fee or asset change lands between signing and inclusion, the listing fails (`FeeAboveMax`, 7714; `PaymentAssetMismatch`, 7712) instead of applying worse terms.
- `buy(token_id, buyer, max_price, proof)` and `buy_from_pool(pool_id, page, token_id, buyer, max_price, proof)` fail with `PriceAboveMax` (7715) above the buyer's bound, and with `NotAHolder` (7731) or `NotOnAllowlist` (7732) when the resale or pool gate does not admit the buyer (`proof` is the buyer's allowlist proof, empty otherwise; see the sale-gate item in [Known limitations](#known-limitations)).
- A listing's `expires_at` is at most `MAX_LISTING_DURATION` (180 days) away (`InvalidExpiry`, 7703); to sell for longer, list again. A pool's expiry has no maximum. Escrowed tokens stay in escrow until bought, cancelled (seller), expired (anyone, after expiry), or returned by the DAO. The read model reads an expiry past the bigint range as the bigint maximum, so such a listing (or a pool or claim list with one) can't stop the marketplace and claims views from reading (migration 0013). `return_listing(token_id)` (admin, only while paused, `NotPaused`, 7729) sends a listing's token back to its seller with no payment and emits `ListingCancelled`. `recover_token(token_id)` (admin, paused) sends a token no listing or pool records, one someone transferred here directly, to the Treasury; it refuses a listed token (`ListingExists`, 7704) and any token while a pool is not yet swept empty (`PoolOpen`, 7725).
- Payment assets must be Stellar Asset Contracts wherever one is set: the constructor, `set_payment_asset`, and `open_pool` (`NotStellarAsset`, 7728). A custom contract could report a payment that never happened or refuse chosen transfers.
- The buyer pays the Treasury and the seller directly, so no payment rests in the Marketplace. The fee is `price * fee_bps / 10_000`, rounded down, so it is zero on a very small price and the seller receives the whole price. A seller who removes their trustline, or loses authorisation, makes their own listing unbuyable until they restore it or cancel.
- `pause` on a paused market and `unpause` on an open one succeed and do nothing (no event), so a proposal that pauses first never fails on the current state.
- Quick-buy pools (`open_pool`, by proposal) sell new tokens at a fixed price into the Treasury, capped per buyer (`max_per_buyer`) and per period (`max_sold_per_period` every `period_secs`). Stock is minted into Marketplace custody by `restock` (anyone; it spends the Marketplace's allowance, which the opening proposal grants) and stored in pages of 64 ids. Closing (admin before expiry, anyone after) and `sweep_pool` send unsold stock back to the Treasury. **Each token sold adds a vote**: a pool larger than the voting supply can let buyers outvote today's members. The web shows the largest share one wallet could reach in the proposal draft. The per-buyer cap counts addresses, so it doesn't stop one person with many wallets.

## Batch minting

A transaction may publish at most 16 KiB of contract events. A `batch_mint` emits OpenZeppelin `Mint` per token, one `MintBatchWithMinter` for the id range and one metadata `SeedsGenerated` carrying every token's selections, plus OpenZeppelin delegation events for each recipient without a delegate. Measured worst case (16-trait artwork, all recipients new): ~376 bytes per call, ~288 per token, ~436 per recipient.

A ClaimMinter claim mints through `batch_mint` too, so one claim mints at most 43 tokens; `claim(list_id, claimer, leaf_amount, mint_now, proof, max_price)` records how much of the leaf is claimed, and a larger allocation is claimed over several transactions. A paid claim adds the payment transfer and `Claimed` events to the mint's own. The measured worst case (a 43-token first claim by an account, against 16-trait artwork, into escrow or to the Treasury) publishes 13,888 bytes, 2,496 under the limit and above the 13,500-byte batch-mint budget (e2e `the_largest_paid_claim_fits_the_event_limit`). That holds for a payment asset that is a Stellar Asset Contract, which every list with a price must use (Setup lists through the Manager's check, lists opened after launch through the ClaimMinter's, `NotStellarAsset`, 7836); a free list moves no asset.

Each call must satisfy `common::batch_mint_fits`: `300 × tokens + 450 × recipient entries ≤ 13,500` estimated bytes (`BatchTooLarge`, 7205), about 85% of the limit. That allows up to `MAX_BATCH_MINT` = 43 tokens to one recipient, `MAX_BATCH_RECIPIENTS` = 18 recipients with one token each, or mixes such as 35 tokens over 5 recipients. Entries are counted as new recipients even when they repeat or already delegate. Storage writes (2 per token, ~5 per new recipient, limit 200) and CPU stay well below their limits. The budget also bounds the metadata seeding hook. A hook that fails with a contract error does not stop the mint: the Token emits `MetadataHookFailed { first_token_id, count }` (about 100 bytes) in place of the hook's own `SeedsGenerated`, so the budget still holds, and `regenerate` seeds those tokens later. A hook that exhausts the budget cannot be caught. The e2e suite mints batches at the budget edge against real 16-trait metadata; re-measure there if events change. Larger allocations are minted in several calls.

A proposal runs all its actions in one `treasury.execute` transaction, under one event limit, so two mints that each fit could still never execute together. `propose` therefore estimates the whole execution and refuses a proposal above `common::EXECUTION_EVENT_BUDGET` (15,500 estimated bytes, about 95% of the limit) with `MintsTooLarge` (7517): 150 for `ProposalExecuted`, 300 per action for its `Execute` event, 400 per mint call plus the per-token and per-recipient bytes above, and an allowance of 200 for the own events of each action that is not a mint. Mints are recognised by name and argument shape (`mint(Address, Address)` and `batch_mint(Address, Vec<Address>, Vec<u128>)`) on any target. This accepts one 43-token batch with up to two other actions, two batches of 21, ten single mints, or five mints among 20 actions; the e2e suite executes each of these against 16-trait artwork. An action whose own events exceed the allowance can still make a passed proposal fail at execution, and the Governor does not estimate CPU or memory: a 20-action proposal with five mints and fifteen Governor setters uses about 87% of the transaction memory limit, because every call into a contract instantiates its code. Split a proposal near these limits into two.

## Metadata and names

Text that reaches on-chain token JSON or a wallet must be safe text (`common::is_safe_text`): valid UTF-8 with no `"` or `\`, no C0, DEL, or C1 control character, and no bidirectional override or isolate (U+202A to U+202E, U+2066 to U+2069), which could make a name display as something else. The Token's collection name and symbol, and the Metadata's property and item names (at most 64 bytes), IPFS `base_uri` (at most 256 bytes), and `extension` (at most 16 bytes), are refused otherwise when written (`InvalidName`; `StringTooLong` over a cap). The Metadata's `token_uri` checks the collection name the Token passes only for what would break the JSON (`"`, `\`, a byte below 0x20), so a name stored before the safe-text rule cannot make every `token_uri` fail after a Metadata upgrade. The IPFS `base_uri` must start with `ipfs://`. The `renderer_base`, at construction and in `update_renderer_base`, must start with `https://` or `http://` (lower case; `http://` is for local development), so a token's `image` can never be a `javascript:` or `data:` URL. `get_attributes` and `token_uri` report a minted token without traits as `NotSeeded` (7319); `regenerate` seeds it.

## NQG vote source

A DAO created with `VoteSource::Nqg` votes with scores copied from an NQG contract, normally SCF's, by its own NQG adapter (`nqg-votes`), which cannot be upgraded. `create_dao` accepts any `nqg.source` that answers `get_current_round`, so whoever administers that contract, possibly the creator, is the trust root; members should check which contract a tribe copies from. That operator decides the scores, so the adapter's defences are about time and membership:

- **Activation delay.** A staged epoch activates only after its recorded `activates_at`, staging end plus `activation_delay`. The delay is 1 to 30 days (`InvalidActivationDelay`, 7903), and at `create_dao` the Manager requires it to cover the Governor's voting delay, voting period and queue delay plus one day (`InvalidNqgConfig`, 7151), so a proposal to `abandon_epoch` can pass and run first. The admin's abandon rejects the epoch's round: without a restage, which needs the admin once the Token is Live, `open_epoch` refuses that round until NQG publishes a newer one (adapters from contracts 0.7.0; [KI-26](audit/KNOWN_ISSUES.md#ki-26-a-bad-nqg-epoch-must-be-stopped-before-it-activates) covers older ones). A later `set_activation_delay` applies to epochs staged from then on. The timing check runs only at creation: a later change of either side is not checked against the other.
- **Membership.** Staging gives power only to holders of the membership token, and the epoch's total counts only them. Vote reads give 0 to an account that holds no membership token now, at any ledger: by decision (VS-02, `governance-adapter.md` §1 rule 6), a member removed after a proposal's snapshot, by a `dao_transfer` recall or a transfer agent, cannot vote on proposals already open. It never adds power. An epoch's staged total is at most `MAX_EPOCH_TOTAL` (`u128::MAX / 10,000`; `Overflow`, 7913), and the Governor computes the quorum and `fast_votes` without the full product, so no supply blocks `propose` (VS-04). Staging checks each batch separately, so `prune` (anyone, while the epoch is staged) removes accounts that no longer hold a token and lowers the total; keepers run it during the activation delay. Staging, activation and reinstating refuse while the Token's transfers are unlocked (`MembershipUnlocked`). The lock does not stop primary sales: an account that gains a membership just before a sync gets its score.
- **Restaging.** `open_epoch(restage)` copies the same round again and abandons any pending epoch. It needs the admin (the Treasury) once the Token is Live or when it would abandon a pending epoch; before launch, with nothing pending, anyone may restage, so a founder can pick up members minted after the last copy.
- **Switching source.** `set_source` (admin) abandons any pending epoch itself and forgets the last activated round and any rejected round, so nobody can block the switch by opening an epoch from the old source.
- **Reinstating.** `reinstate_epoch` of an earlier epoch makes it active again for later proposals. Proposals created while a bad epoch was active keep its weights until they close, and their proposers can cancel them only before anyone votes, so the defence is to reject a bad epoch before it activates.

## Contract limits

This table and the error codes below are the repository's reference for contract limits and codes; other runbooks link here instead of restating them. The sections above give the reasons. The constants are in `contracts/common/src/lib.rs` unless the row names another file.

| Limit | Value |
| --- | --- |
| Voting delay, voting period, and queue delay | 300 seconds to 30 days each (`MIN_GOVERNANCE_DELAY`, `MAX_GOVERNANCE_DELAY`) |
| Quorum | 1 to 5,000 basis points, 50% (`MAX_QUORUM_BPS`; `InvalidQuorumBps`) |
| Fast-track threshold | 5,001 to 10,000 basis points of the voting supply (`FAST_TRACK_MIN_BPS`; `InvalidFastTrackBps`, 7527) |
| Fast-track timings | Voting delay and period 300 seconds to 30 days; queue delay one hour to 30 days (`FAST_QUEUE_DELAY_MIN`); each used capped at its normal value (`InvalidFastTrackTiming`, 7528) |
| Auction duration | 300 seconds to 30 days (`MIN_AUCTION_DURATION`, `MAX_AUCTION_DURATION`) |
| Auction time buffer | 60 to 86,400 seconds (`InvalidTimeBuffer`, 7417); no cap on extensions |
| Auction reserve price | At least 1,000 of the payment asset's smallest unit (`MIN_RESERVE_PRICE`; `InvalidBid`, 7412) |
| Marketplace fee | At most 2,500 basis points, 25% (`MAX_FEE_BPS`; `InvalidFee`, 7709) |
| Listing expiry | At most 180 days away (`MAX_LISTING_DURATION` in `marketplace/src/storage.rs`; `InvalidExpiry`, 7703) |
| Open pools | At most 8 (`MAX_OPEN_POOLS` in `marketplace/src/storage.rs`; `TooManyPools`, 7724); 64 ids per stock page, 25 tokens per `sweep_pool` call |
| Assurance drive deadline | At most 90 days away (`MAX_ASSURANCE_WINDOW` in `manager/src/contract.rs`; `DeadlineTooFar`, 7137) |
| Refund time before a recovery upgrade | 7 days after a failed drive's deadline (`MIN_RECOVERY_REFUND_WINDOW`; `RecoveryTooEarly`, 7832) |
| Upgrade notice | At most 30 days (`MAX_UPGRADE_DELAY`), and on the public network at least 7 days (`RECOMMENDED_UPGRADE_DELAY`), counted in ledgers, in `common/src/upgrade.rs` (`InvalidUpgradeDelay`, 7152) |
| NQG activation delay | 1 to 30 days (`MIN_NQG_ACTIVATION_DELAY`, `MAX_NQG_ACTIVATION_DELAY`; `InvalidActivationDelay`, 7903) |
| Batch mint | 43 tokens to one recipient or 18 recipients with one token each, within `300 × tokens + 450 × recipients ≤ 13,500` (`BatchTooLarge`, 7205); see [Batch minting](#batch-minting) |
| Proposal execution events | 15,500 estimated bytes (`EXECUTION_EVENT_BUDGET`; `MintsTooLarge`, 7517) |
| Modules per DAO | 16 (`MAX_MODULES` in `common/src/modules.rs`; `TooManyModules`, 7214) |
| Merkle proof | At most 32 siblings (`MAX_PROOF_LEN` in `common/src/merkle.rs`) |
| Text | 256 bytes for a configurable string, 64 for an artwork name, 16 for a file extension, 4,096 for a DAO profile, 8,192 for a proposal comment or vote reason, and 1,024 for a bid or listing comment |

## Error codes

Every project error code is unique across contracts. Each crate owns a block of 100 codes in 7000-7999, outside every OpenZeppelin range:

| Block | Crate |
| --- | --- |
| 7000 | common (`NotLive` 7001, `AlreadyLive` 7002, ... `NothingToMigrate` 7012, `StorageVersionNotSet` 7013, `MigrationUnsupported` 7014) |
| 7100 | manager |
| 7200 | token |
| 7300 | metadata |
| 7400 | auction |
| 7500 | governor (custom; OpenZeppelin governor lifecycle errors keep their own codes: 4200s from 0.7.0, 5000s before) |
| 7600 | treasury |
| 7700 | marketplace |
| 7800 | minter |
| 7900 | nqg-votes |

A code therefore identifies its crate even when it surfaces through a cross-contract call. The e2e test `error_codes_are_unique_per_crate_block` and a `common` unit test enforce the blocks. Errors raised by the token inside a ClaimMinter, Marketplace or Auction call propagate unchanged.

Each crate's full list is its error enum (`contracts/<crate>/src/error.rs`; the ClaimMinter's is `contracts/minter/src/errors.rs`), and the web app maps the codes to messages in `apps/web/src/lib/contract-errors.ts`.

## TTL and archival

See [TTL_ECONOMICS.md](./TTL_ECONOMICS.md) for the policy. In short: instances are extended to ~170 days when fewer than 60 days remain; long-lived persistent entries (registry, slugs, delegations, mint allowances, artwork, refunds, claim lists and records) to the network cap when fewer than 30 days remain; proposals to 120 days, at `propose` and again at `queue`, and on any other touch when fewer than 30 remain (the longest lifecycle is 118 days: up to 74 days before `queue`, up to 44 after, so each stage fits one TTL even if ledgers close every 4 seconds rather than 5); a voter's `HasVoted` record to 38 days at `cast_vote`, longer than the longest voting period even at 4-second ledgers; listings to 30 days when fewer than 7 remain. `batch_mint` gives a voting recipient's new `Owner` entry OpenZeppelin's own owner TTL (renewed below 29 days, to 30 days) and a custody recipient's the long policy; `mint` gives a token minted into custody (an auction lot, pool stock, a Treasury mint) the long policy. Every module entry point extends the module's own instance. Contracts bump shared code only to 4 days (when under 2), so a caller never pays more than a few days of code rent; the platform prepays code. Everything else a DAO owns is renewed by a permissionless sweep: the core contracts' keys from chain reads, and each registered module's from its own `renewal_keys` pages; the payer is whoever signs. The Marketplace's pages list every listing slot without reading it, so an expired listing is renewed until anyone calls `expire`, which deletes it; the ClaimMinter's leave out expired or closed lists other than the assurance list, so the DAO stops paying for them, and such a list is restored on demand if it archives. An archived record is restored by the transaction that reads it, never read as absent, which the double-claim, double-refund and double-vote checks rely on. A module without `renewal_keys` (one registered from outside the Manager) has only its instance renewed, and the web says so.

## Known limitations

These are behaviours of the current contracts, not planned fixes.

- Metadata seed grinding. The artwork seed is `keccak256(token_id, ledger sequence, ledger timestamp, host PRNG u64)`, computed in the mint transaction. Simulation does not reveal the PRNG's output, but whoever controls when a mint happens can pick the ledger, and a mint made through a wrapper contract can revert the whole transaction when the traits are unwanted, at the cost of a fee per attempt. Each trait is a 16-bit value modulo the item count (a bias of at most about 1.5% below 1,000 items). `regenerate(token_id)` only seeds a token without attributes (`AlreadySeeded` otherwise).
- Governance parameter bounds. Voting delay, voting period and queue delay must be 300 seconds ..= 30 days; quorum 1 ..= 5,000 bp; proposal threshold nonzero, and not above the voting supply at the previous ledger when it is set (the check is skipped while the supply is zero, so a launch admin can set it before minting). `propose` caps the threshold at the voting supply at the snapshot, so a threshold above the supply means a proposer needs every vote rather than locking proposals. A DAO can still choose capturable or very slow parameters within those bounds. Abstain counts toward quorum; members who never vote count against it, so at a high quorum enough of them can block every proposal. A quorum above 5,000 bp stored by an earlier release is kept until changed.
- Founder supply and early takeover. During setup the launch admin can mint any number of founder tokens (in batches that fit the event budget) and delegate them; launch only requires a nonzero voting supply. With minimum timings a majority holder can propose, vote, queue and execute about 15 minutes after launch. Bidders and holders should inspect founder supply and delegation; front ends should display founder share. A fast track set before launch lets founders who hold more than its threshold pass urgent proposals on their own within about an hour plus the fast voting delay and period; the app shows the fast track and warns at launch.
- Unclaimed Setup lists. A free claim list the launch admin opens in Setup stays claimable after launch until its `expires_at`, up to the ClaimMinter's remaining mint allowance. It is paused during an assurance drive (`ListsFrozen`), so founders claim before opening one. Its unclaimed allocations are founder supply that `total_supply` doesn't show until they are claimed, and they become votes as soon as they are. The claims page and Manage → Membership show this founder supply from the read model (`claims.lists.opened_in_setup`, migration 0014), capped at the ClaimMinter's remaining allowance, and mark each such list. The DAO can end such a list by proposal: the composer's "Close a claim list" action calls `close_list`, which sets the list's `expires_at` to now and emits `ListClosed`. Only ClaimMinters from the release that adds `close_list` have it, so the app simulates the call first and offers the action only when the function exists. A claim can still land before the proposal executes.
- Treasury-held tokens never vote. Tokens the Treasury holds (unsold auctions, transfers to the Treasury) only regain voting power when a proposal transfers them out.
- A proposal can be stopped after it passes only by a vetoer, if the DAO has one, before its sunset, or by another passed proposal that vetoes it, which on the normal timings usually comes too late for a queued one (an urgent proposal on the fast track can arrive in time); otherwise only expiry (14 days after the ETA) stops a queued proposal. With the fast track off, a simple-majority proposal made while it was off can veto another proposal; with it on, or for a proposal made before it was last turned off, only one that reached the fast-track threshold can. A vetoer can also veto its own removal, so it holds the role until its sunset, at most 365 days after it was named, unless it renounces it (see [Vetoer](#vetoer)).
- Opaque upgrade hashes and authorisation trees. The chain checks registry approval, not code; voters must check that `to_hash` is the published build of a release tag (`node scripts/verify-wasm.mjs <tag>`, see [Reproducible contract builds](REPRODUCIBLE_BUILDS.md)) and read any `authorize` trees.
- Proposal ids do not include the proposer, so someone with enough votes can make an identical proposal first. Mitigated: the proposer cannot cancel once anyone has voted, and a description ending `#proposer=<address>`, which the web app always adds, can be proposed only by that address. A description without the suffix can still be copied; the honest proposer then votes on the copy or changes the description.
- Slug front-running at launch (see [Slugs](#slugs)).
- Payment assets must be plain, non-regulated Stellar Asset Contracts. The Manager (at `create_dao`, `create_module`, and `open_assurance`, `InvalidPaymentAsset`), the Auction, the Marketplace, and the ClaimMinter for a list with a price opened after launch (`NotStellarAsset`) refuse anything that is not a Stellar Asset Contract, but cannot tell which issuer flags an asset has: AUTH_REQUIRED, clawback, fee-on-transfer, or rebasing assets can freeze or misprice settlement.
- A non-voting module that will not release its tokens stays registered. The Token refuses to unregister a non-voting module while it holds tokens, and `dao_transfer` cannot move tokens out of a module. An outside module whose code holds tokens and offers no way to release them, or a member's contract wallet registered as non-voting custody that keeps its tokens, can then never be unregistered: it stays custody (it may move its tokens out to anyone but another module, and approve anyone for them under the lock), keeps its kind, and stays in the indexer's allowlist. The DAO can still cut its allowance to 0 and revoke it as a transfer agent, and the operator can remove it from the indexer's allowlist (see "Indexer allowlisting" below).
- A listing made during the vote can delay removing the Marketplace in an unlocked DAO. The DAO can empty it by proposal (see [Mint allowances and modules](#mint-allowances-and-modules)), but `return_listing` names the listings known when the proposal is drafted. Nobody but the other of the two can send a token directly to the Auction or the Marketplace (`ModuleCustodyClosed`), and `return_listing` skips a listing its seller cancelled meanwhile, but while transfers are unlocked a member can list a token before the proposal's `pause` runs; the removal then fails and the proposal reverts. Pausing the market in an earlier proposal closes this, because no listing can be made once it is paused.
- Manager admin trust. The admin selects the hashes future DAOs deploy, can revoke implementations and upgrade approvals, and pause the factory. After launch it has no power over a DAO: every module is the DAO's own, mints within an allowance the DAO sets, and upgrades only by the DAO's proposal (docs/designs/membership-models.md supersedes the shared Minter and STORAGE_DIET D41). Before launch a pending DAO trusts the Manager's code. The ClaimMinter checks a recovery (failed drive, seven-day refund window) and the escrow release at its launch (Met drive) itself, and the Token freezes its registry during a drive, but the Token's `launch` is Manager-only: new Manager code could launch a pending DAO's Token with mint allowance grants to modules already registered. The bounded notice is the protection for that. **The Manager's own upgrade is visible for the full notice (D42):** it applies only `upgrade_delay()` ledgers after the approval and only to the hash the registry announces as latest (`latest_pointer(name)`), counting from the later of the approval and that announcement; re-announcing or re-approving never restarts the clock, and a reduction of the delay waits out the notice in force. The notice an upgrade must wait is the one in force when it is applied, so an approval made while a reduction is pending gets the shorter notice once the reduction takes effect; the reduction itself was public for the whole notice before it (audit 0.7.0, COM-01). The notice is at most 30 days of ledgers and, on the public network, at least 7. Manage shows the pending upgrade with the ledger it can apply from. DAO contracts keep per-path approvals (a migration can pass through v2 on the way to v3) and need no latest-only rule, except a recovery upgrade (see [Assurance launch](#assurance-launch)). Creators should verify `DaoCreated.wasm_hashes` before launch. The admin is a single address with a two-step handover and no timelock; `PendingAdmin` has no expiry (withdraw with `cancel_pending_admin`). The admin can also end an assurance drive in refunds (by pausing the factory, revoking code the DAO runs, withdrawing the vote source it uses, or revoking the `NqgVotes` code its adapter runs; audit 0.7.0, MGR-01), and, with the launch admin of a failed drive, replace that drive's ClaimMinter code once the upgrade notice has passed (see [Assurance launch](#assurance-launch)).
- Assurance proves a launch, not a community. A drive shows that enough listed addresses claimed before the deadline. The launch admin wrote the list, so the addresses may all be theirs; the threshold counts addresses, not people.
- A drive holds its slug until its deadline. `open_assurance` reserves the slug when the drive opens, and `release_slug` frees it only once the drive has failed. A drive nobody intends to meet can therefore keep a slug from other DAOs for up to 90 days (`MAX_ASSURANCE_WINDOW`).
- Sale gates guard the DAO's own sales, not the Token ([private sales](designs/private-sales.md)). A gate on the Auction or the Marketplace decides who may bid and buy there; on an unlocked DAO an admitted member can still transfer a token to anyone, so a private DAO locks transfers. An allowlist root is not bound to a contract or network, like a claim root, and the published list is public. The gate is checked only on the way in, so a gate change never blocks a refund, settlement, cancellation, expiry, or sweep, and a leading bidder keeps their place. A Treasury purchase (`treasury-buy-listing`) carries the Treasury's own proof, found when the purchase is prepared; the web refuses to prepare one the resale gate would refuse. Making the Marketplace a transfer agent lets it move a locked token into escrow on the seller's own signature, only behind a resale gate.
- Claim list hashing. Merkle leaves and nodes carry no tag, and a root is not bound to a list, a ClaimMinter, or a network. Tags would add no protection here: the contract computes every leaf itself from the claimer and amount, a leaf never has a node's length for any address `claim` accepts (a node hashes 64 bytes, an account leaf 60, and a contract leaf 56; a muxed address would make 64, but `claim` takes an `Address`, which a muxed address never converts to), and a root takes effect only when an admin opens a list with it. A root opened on two lists lets each listed address claim on both, as the admins chose. Changing the format would also cost more than it gives: binding the list id needs the id when the tree is built, but a proposal opens its list under the id current when it executes, and a hashing version recorded per list would depend on the code running at that moment unless `open_list` took the version as an argument. `contracts/minter/test-vectors/merkle-v1.json` pins the format for the contract and the web's tree builder.
- Issuer-controlled payment assets. A pool, claim list or escrow priced in an asset whose issuer can freeze, claw back or deauthorise holders can be frozen or drained by that issuer, including the escrow refunds depend on. DAOs should price in plain assets (see the payment-asset limitation above).
- Modules can be delegates. A voting module holds voting units like any member and can receive delegations; if its code calls the Governor it can vote them. Manage → Membership shows the votes each module holds. Custody (the Treasury or a non-voting module) is never a new delegatee, but a delegation made before an address became custody stays until its holder changes it.
- Outside modules. After launch the Treasury can register any contract as a module by proposal, under any kind, a built-in one included. Its mint allowance caps what it can mint, but the platform can't vouch for its code and its records are not covered by one-click renewal. A known role (`auction`, `marketplace`, `claims`) means the Manager deployed the code for that DAO: the indexer fills those roles only from the Manager's `DaoCreated` / `ModuleCreated`, and the read model takes a registration's role from the kind the Manager deployed it as, only when the registering DAO is the one it was deployed for (`manager.created_modules`, migration 0015). A DAO that registers another DAO's module sees it as role `module`, so it can't present that DAO's market or claims list as its own and send buyers' payments to the other DAO. Every other registered contract is role `module` too: its events are indexed for its DAO but stay out of the domain views (pools, claim lists, auctions) and the public feed, `manager.daos` doesn't list it as the DAO's module of that kind, the claims page refuses to prepare calls against it, and Manage → Membership badges it "Not deployed by the Manager".
- Indexer allowlisting (accepted, review finding 3). The indexer follows every contract a DAO's Token registers (`ModuleRegistered`, into `streamling.dao_modules`), so a contract a DAO registers by proposal has its events indexed under that DAO as admin rows. A DAO can't use this to inject rows into another DAO's views (identity is windowed per DAO), but a hostile contract can fill its own DAO's admin feed with noise. The views ignore malformed values from outside modules: a view that casts an event field reads only the roles the Manager deployed, and `manager.module_versions` and `manager.module_launches` don't take an outside module's own upgrade, storage-migration or launch events (migration 0012), so such a contract's events can't stop a shared view from reading for every DAO. Remedies: the DAO unregisters it by vote (once it holds no tokens, if it is non-voting), which ends its window in every view; or the operator deletes its row from `streamling.dao_modules`, the only allowlist an outside contract is in, then re-applies the pipeline (`packages/goldsky/scripts/deploy.sh deploy`) and checks that new events stop (whether a running pipeline notices a deleted row without that is unverified). Rows already indexed stay: the landing tables are append-only.
- Archival assumptions. The design assumes protocol 23+ automatic restoration where footprints allow, plus periodic maintenance (see MONITORING.md). An archived record is restored by the transaction that reads it, never read as absent; the ClaimMinter's `Claim` records (double claims and refunds) and the Governor's `HasVoted` records (double votes) rely on that.
- Auction setting changes reach the running auction. The setters need a pause (a proposal once Live), and the reserve, increment, and time buffer apply to the running auction from its next first bid or next bid. Bidders should watch for a proposal that pauses the Auction and changes its settings.
- An ended auction can be cancelled until someone settles it. A winner should settle promptly; see [Auction](#auction).
- A pause that spans the end of an auction hands the lot to the leader, because `unpause` keeps the end time; see [Auction](#auction).
- Revoking code a drive-frozen DAO runs ends the drive in refunds, even a `Met` one: nobody can upgrade during the freeze.
- A bad NQG epoch must be stopped before it activates. The timing check against the Governor runs only at `create_dao`, and `reinstate_epoch` does not change the snapshot of proposals created while a bad epoch was active; see [NQG vote source](#nqg-vote-source).
- NQG membership is checked at staging and at read time, not continuously. A primary-sale membership bought just before a sync gets its score; a removed member's power stays in the total until the next epoch; a token moved between staging batches is removed only by `prune`, which keepers must run during the activation delay. One `prune` call is atomic, but a sweep over several calls is not: colluders with a transfer agent can move one token to whichever account the next batch checks, so both keep their staged power (VS-03, open). This only raises the total, making the quorum and threshold harder to reach, never easier; the sound fix, staging by token rather than by account, needs a token interface the adapter does not have.
- An outbidder pays the rent for a parked refund when the previous leader's refund cannot be pushed.
- The mock vote adapter (`vote-adapter-mock`) is for tests and testnet. Nothing on-chain stops a Manager admin from approving it on the public network; keeping it off is an operational rule.
- Older Treasuries skip the Governor's action check. A Treasury released before `check_actions` cannot check a proposal at `propose`, so a proposal it would always refuse can pass the vote and fail at `execute`. Upgrade the Treasury before the Governor.
- Executable references look like Wasm code. From protocol 28 (CAP-85) a contract can run code read, on every call, from an executable reference entry another contract owns and can point at new code at any time, and `Address::executable()` reports it as `Wasm(hash)` like any other contract. The Manager pins code only on contracts it deployed itself with plain Wasm, which upgrade only to plain Wasm, so a reference cannot get in there. A vote source the Manager admin approves (`approve_vote_source`) is the exception: before approving one, read its ledger instance entry and require `ContractExecutable::Wasm`. The app's drive check reads the instance entry the same way. Applies to every release once the network runs protocol 28 (audit 0.7.0, SDK-01).
- Contract arguments ignore unknown fields. Under soroban-sdk 28 a `contracttype` struct argument may carry map keys the struct does not define; they are dropped when the contract decodes it. No struct the contracts take has an optional field, so a missing field still fails. An extra field changes nothing on chain, but it is part of a proposal's arguments and its id, so voters see it, and a client that sends a field an older contract does not know gets no error. Front ends decode arguments, authorisation trees included, against the contract's spec and flag unknown keys (audit 0.7.0, TRS-01 and MGR-02).

## Application trust boundaries

The app authenticates wallets with SEP-53 message signing and a SEP-10 fallback,
then uses an encrypted `iron-session` cookie. Wallet connection alone is not an
authenticated session. Public DAO reads remain scoped to the configured deployment.
Trading inventory/readiness derive the actor from the session, not a submitted address.

Both sign-in paths read the account's current signers and medium threshold from
canonical Horizon. The weight sign-in needs is the medium threshold, and never less
than 1. SEP-53 checks the message signature first. That signature comes from the
address's own (master) key, so for an existing account that key's current weight must
reach the required weight: a master key that was disabled (weight 0), or outweighed
after a move to other signers, can't sign in. SEP-10 first checks that the signed
transaction is exactly the challenge it issued, then verifies the challenge's weighted
signatures against the same weight, excluding the server signer. Neither path falls
back to the master key alone for an existing account. An address with no account yet
signs in with its own key's signature, as before, but only on an authoritative Horizon
account-not-found 404 problem response, not a generic 404 or a network failure. That
session proves possession of the key, not funding or transaction readiness. Read
failures, timeouts (8 seconds) and malformed account responses return 503.

Sessions are sealed cookies: `__Host-stellar-auth` in production, so the browser
accepts it only when it is Secure, host-only and on path `/`, and `stellar-auth` in
local development over HTTP. Both are `HttpOnly` and `SameSite=Lax`. A session ends
24 hours after its cookie was last issued. The app's session check on each page load
(`GET /api/auth/session`) re-issues it, at most every 15 minutes, so a session in use
continues, but every session ends 3 days after sign-in. Only that route re-issues the
cookie, because a response to a request sent before a logout could otherwise restore
the session. Each sign-in puts a random session id in the cookie, and the server checks
a list of revoked sessions on every request that reads the session. Logout revokes its
session before it clears the cookie, and an operator can revoke one session id, or every
session an account signed in before then (`pnpm sessions`). With the shared store
([the threat model](audit/THREAT_MODEL.md#5-replay-and-rate-limit-state-per-instance)),
a revoked session stops working on every server instance; with the memory store, only on
the instance that revoked it, so elsewhere a copy of the cookie taken earlier stays valid
until one of those limits. If the list can't be read, the session counts as not revoked. `IRON_PASSWORD` may be a JSON map of numbered secrets, such
as `{"2":"<new>","1":"<old>"}`. New cookies are sealed with the highest number and
cookies sealed with any listed number still open, so adding a higher number rotates the
secret without signing anyone out. Removing a number ends every session sealed with it,
and replacing the map with one new secret under a new number ends every session.

The routes that change who is signed in (both challenges, both verifies, and logout)
accept only POST, and only from the app's own pages: they refuse a request whose
`Sec-Fetch-Site` is anything but `same-origin`, which includes a sibling subdomain
such as dev.tribes.build, and, from a browser that doesn't send that header, a request
whose `Origin` is not `APP_URL`. So another page can't replace or clear a visitor's
session. A request with neither header is not from a browser page and carries no
visitor's cookie.

On a deployment that serves white-label sites by host ([white-label sites](WHITE_LABEL_SITES.md)),
a request sent to a host listed in `sites/` uses that site's own origin instead of `APP_URL`:
sign-in binds its challenge to it, SEP-10's home and web-auth domains are that host, and the
preparation routes accept only that `Origin`. Each request still has exactly one allowed origin,
the one for the host it was sent to, and the set of hosts is fixed at build. A page on one site
can't prepare a transaction or change the session on another, or on the platform: the origins
differ, and the session cookie is host-only (`__Host-` prefix). Every host shares one session
secret, so a session also records the host it signed in on and counts only there: a cookie taken
from one site's traffic (by whoever runs that domain's proxy or DNS) does not sign anyone in on
tribes.build or another site. A session from before hosts were recorded counts only on the
platform. With `SITE_ID` set, a deployment serves one site and `APP_URL` is that site's origin,
as before.

Before the wallet signs a SEP-10 challenge, the browser checks it: a transaction on
this network with sequence number 0, so it can never be applied on chain; from the
server key that also signed this sign-in's SEP-53 message, as source and signer; with
only manageData operations, the first one `<home domain> auth` for the connected
address and the rest from the server key (apart from `client_domain`). The domains
come from the same server response, and time bounds are left to the server, so a
browser with a wrong clock can still sign in. Every transaction the wallet signs
passes the fee guard, which also refuses a transaction whose fee it can't read.

Challenge replay bookkeeping and the sign-in rate limits are kept in a store with two
implementations: each server instance's memory, the default, and the appdata database,
which every instance shares once `APP_WRITER_DATABASE_URL` is set and appdata migration
0002 and its grants are applied. In memory, another instance doesn't see a used challenge
or a client's count, so the limits slow a client down rather than cap the deployment;
shared, a used challenge is known everywhere and a limit holds for the deployment. When
the shared store can't be reached, the rate limits count in memory, sign-in refuses with
503 rather than check a challenge it can't record, and uploads refuse with 503. Every
in-process store is bounded: the rate limits and upload counts at about
10,000 entries, the read cache at 2,000 entries and an estimated 128 MB, and challenge
replay by the challenge's 5-minute expiry (see
[the threat model](audit/THREAT_MODEL.md#5-replay-and-rate-limit-state-per-instance)). Sign-in deletes the challenge from the cookie it returns, so a replay needs
the older cookie, within the challenge's 5 minutes, on another instance (with the memory
store). The limits
count per client address, read from one trusted header: `x-vercel-forwarded-for` on
Vercel, or the header named in `TRUSTED_CLIENT_IP_HEADER` behind another proxy. The
app reads the last address in that header, the one the nearest proxy added, so name a
header only when a proxy in front of the app sets or overwrites it: with no proxy,
`next start` passes on whatever the client sent, and behind two proxies that both
append to `X-Forwarded-For`, the last address is the outer proxy's and every client
shares one count. Client-supplied `X-Forwarded-For`, `X-Real-IP` and
`CF-Connecting-IP` are otherwise ignored, and a production request with no trusted
address is refused with 503.

Platform → Tribes' storage checks are cached the same way: in each instance's memory, and in
`appdata.shared_cache` (appdata migration 0004) once it is applied and granted, so every instance
reuses a check for its 5 minutes. A row holds only public chain data (a tribe's storage status and
when it was read), at most 64 KB, and expires; `app_writer` reads, writes, and deletes it, and no
other role sees it. When the table can't be reached, a read finds nothing and a write is skipped,
so the page reads the chain as before.

Marketplace preparation checks same origin, session network, tenant/module/listing
identity, live wiring/terms, ownership, and relevant account funds/trustlines. It
returns unsigned XDR; the server does not sign/submit a trade. The wallet path
checks account/network/source/expiry and unchanged envelope. Approval and listing
are separate transactions. `list` carries the fee and payment asset the seller
saw (`max_fee_bps`, `payment_asset`) and purchases carry `max_price`, so a
governance or price change before confirmation makes the call fail (7714, 7712,
7715) instead of applying new terms; the web re-reads and asks again.

Proposal submission uses target-specific generated specs and explicit registered
SAC transfer encoding. Unsupported external ABIs, scalar batch-mint shapes, unsafe
integers, proposal-ID mismatch, or unavailable live state disable submission.
Voting on, queueing, and executing an indexed proposal re-encode its calls from the
typed arguments the chain emitted (`app.proposal_detail.args_typed`), whatever the
callee, and the Governor's `get_proposal_id` must return the proposal's ID before
anything is signed; a value that can't be read, or a mismatch, disables submission.
Execution receipt checks bind Treasury, Governor, proposal and ordered calls; a
missing indexed receipt is not evidence of failed execution.

Treasury funding prepares a session-owned SAC transfer after scoped wiring,
simulation and funds/reserve/fee checks; spending Treasury funds still requires
governance. Holder preparation rechecks current on-chain NFT owner, not merely
indexed ownership. Delegation applies to the account's owned voting units;
single-token approval revocation is not collection-wide permission revocation.

Claims use the ClaimMinter the Token's registry names (`token.module("claims")`),
the list's root, price and the claimer's record read from chain, and a
claimer-bound Merkle proof; restoration-required simulations are rejected. The
claim list is fetched from the list's `tree_uri` through public IPFS gateways (see
[Server-side fetches](#server-side-fetches)) and rebuilt: the app offers a
proof only when the rebuilt root equals the chain's, and uses the rebuilt proof,
never the file's. The claim carries `max_price`, so a price change fails the claim.
The client rechecks the list, price and the claimer's progress before signing.
Opening a list after launch is a governance action (allowance grant, then
`open_list`) with exact-spec encoding; in Setup the launch admin signs it directly.

Display text is not authenticated by storage: the DAO profile is shown only when the
indexed text hashes to Metadata's `profile_hash()`; otherwise the app says the profile
is unavailable. Every app signature passes a fee guard that refuses a transaction able
to charge more than 50 XLM.

A member's ownership, balance and vote entries renew 30 days per touch. When one has
archived, the app restores it before the member's transaction: the restore is a
separate `RestoreFootprint` the member signs and pays for, built from the simulation
for their own account, and nothing else is sent until it confirms.

Creation/launch recovery saves finite signed envelopes separately from RPC
acceptance. Rebroadcast preserves exact bytes/hash; reviewed configuration and
nonce cannot be silently changed after freezing. Unknown acceptance is not proof
of failure. Missing older envelopes cannot be safely rebroadcast.

Uploads to IPFS go through the operator's Pinata account, so they cost the operator.
Every upload route (`/api/pinata/generate-jwt`, `/api/pinata/pin-cid`,
`/api/uploads/pinata-url`, `/api/uploads/complete`) needs a session on the
deployment's network, then limits each account per route per 10 minutes, then
requires that the account exists on that network (canonical Horizon; a failed or
timed-out lookup refuses, it never passes; an unfunded result is remembered for a
minute). A key costs nothing; a funded account holds the base reserve on mainnet, but
on testnet Friendbot funds accounts for free, so there the funded check costs an
abuser one Friendbot call per key and the limits are per account. There is no
deployment-wide upload budget unless `UPLOAD_BUDGET_PER_HOUR` is set (then
`generate-jwt` and `pinata-url` together start at most that many uploads an hour), and the
counts are per server instance until the shared store is set up.
Upload tokens name the account they were issued to and only that account completes
them, until they expire (they are not single-use). `complete` and `pin-cid` only read:
the CID must be a file already in the operator's account (Pinata's file list), and
`complete` checks its size against the token's limit; neither pins a CID the client
names. `pin-cid` also needs the pin token `generate-jwt` returned to the same account
within an hour. Each `generate-jwt` key is a Pinata key for one legacy
`pinFileToIPFS` upload (`maxUses: 1`) with no size cap of its own (the 100 MB folder
limit is checked in the browser). Pinata keys have no expiry, and Pinata states no limit
on how many an account holds, so the app bounds their lifetime: the pin token names its
key, `pin-cid` revokes that key once it has checked the upload, and the upload routes
revoke any of this app's keys still live 15 minutes after they were made (at most every
5 minutes per instance). There is no scheduled sweep, so an abandoned upload's key stays
usable for one upload until the next upload call. Upload and pin tokens are signed with
`UPLOAD_TOKEN_SECRET` when it is set, so either secret can rotate without the other.
When it is unset they use a key derived from the current (highest-numbered)
`IRON_PASSWORD` under its own label, never the session key itself. Changing the secret
ends the tokens already issued.

Local drafts, home preferences, artwork plans, and marketplace labels/favourites are
browser storage, not encrypted shared permissions or on-chain rights. Scope filters
avoid mixing workspaces but do not secure data from another user of the same browser.
Clearing storage removes recovery data. Read-only SQL credentials do not imply that
all server endpoints are side-effect free: uploads and transaction preparation have
their own boundaries. See [web reference](../apps/web/README.md).

### Response headers

Every response carries `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
`Referrer-Policy: strict-origin-when-cross-origin`, and a `Permissions-Policy` that turns off
the camera, microphone, location, payment, screen capture, and motion sensors. WebUSB and WebHID
stay available for hardware wallets. Vercel sends `Strict-Transport-Security` on every
deployment; a production build that runs elsewhere sends the same value itself. API responses
add `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`. The rules are in
`apps/web/security-headers.mjs`.

Pages get a Content-Security-Policy from `apps/web/src/proxy.ts`, with a fresh nonce for
each response. Scripts run only with that nonce (`'strict-dynamic'` lets them load the app's
chunks), so markup injected into a page can't run script. The policy also lists the hosts the
app and its wallets use for images, connections, and frames: the IPFS gateways, this site, the
production site (tribes.build and its `www` host), the old host, Stellar RPC and Horizon, Pinata
uploads, the wallet icons, WalletConnect, and Albedo. It also lists the origins white-label sites
add, which codegen derives from `sites/*/site.json`: each site's custom domain and `imageOrigins`
for images, and its `connectOrigins` for connections ([white-label sites](WHITE_LABEL_SITES.md),
"Custom domains and origins"). Today every site is on `*.showcase.tribes.build`, so none are
added. It covers the wallets
`apps/web/src/lib/wallet-kit.ts` registers: the kit's default modules and WalletConnect. Trezor,
HOT, and Ledger are not offered, so their hosts are not listed; adding one of them means adding
the hosts it loads. Albedo signs in a popup, which the page policy does not govern. Reading the
nonce makes every page render per request. Since no page may be framed, the app can't run inside
another site's frame, including a wallet that opens apps in one.

The page policy is enforced. Setting `CSP_MODE=report-only` and redeploying makes it report
only, for checking a change; pages then enforce nothing beyond `X-Frame-Options: DENY`. Pages get
exactly one policy, the proxy's: Next reads the script nonce from the request's policy
header, and while `next.config.mjs` also sent a nonce-free page policy, dev.tribes.build served
Next's own scripts without the nonce. Browsers send violations to `POST /api/csp-report`, which
logs a trimmed summary as `[csp-report]` and stores nothing. In the browser, Zod runs in jitless
mode (`apps/web/src/instrumentation-client.ts`): its compiled parsers use `new Function`, which
the policy refuses, and validation gives the same results without them. The Vercel toolbar on
preview deployments loads a script without the nonce, so the policy blocks it there. A tribe's
image, and a token image from a renderer other than this site, can be any `https:` address the
tribe chose; an image on a host the policy does not list does not show.

### Member-written content

Markdown (proposal descriptions, comments, and tribe descriptions) shows images only from IPFS,
through the app's gateways. An image at any other address would tell its author who read the
text and when, so it is shown as a link the reader can choose to open, or as plain text when it
already sits inside a link. A gateway address on
another host is read as its IPFS path, so that host is never contacted. The app does not proxy
remote images: a proxy would fetch any address from the server and cost the operator on every
view, while the editor already uploads images to IPFS.

Links and image addresses pass through `safeMarkdownUrl` (`apps/web/src/lib/safe-url.ts`):
only `https:`, `http:`, `mailto:`, and `ipfs:` addresses survive. A proposal's discussion link
goes through the same check when it is written and again when it is read, since the chain
stores any text; a link with another scheme is dropped.

### API errors and rate limits

When a route fails for a reason the client can't act on (the database, the indexer, RPC, or
IPFS), it answers with a short message and logs the detail on the server, since upstream error
text can name hosts, queries, or configuration. Validation errors and the app's own errors keep
their messages. `/api/health` returns how many Goldsky pipeline errors there are
(`pipeline.error_count`), not their text. This applies to every API route except sign-in
(`/api/auth/*`) and uploads (`/api/pinata/*`, `/api/uploads/*`).

These routes are limited per client address, per server instance until the shared store is set
up and then for the deployment, with the same bookkeeping as sign-in (`apps/web/src/lib/api-rate-limit.ts`):

| Routes | Limit |
| --- | --- |
| Artwork rendering (`/api/render`) | 300 a minute |
| Transaction preparation (claims, marketplace, tokens, treasury `prepare`) | 60 a minute, shared |
| Claim state, claim history, and open claim lists | 120 a minute, shared |
| `/api/health` and `/api/goldsky/health` | 30 a minute, shared |
| Platform tribe storage checks (`/api/platform/tribes/health`) | 400 a minute |
| Name lookups and the connected account's name (`/api/names`, `/api/names/owner`, `/api/names/chosen`) | 60 a minute, shared |
| `POST /api/csp-report` | 30 a minute |

Sending a flag (`POST /api/feedback`) is limited per account instead: 30 an hour, counted from the
stored reports, so it holds across server instances ([Flag it](#flag-it-tester-reports)).

Over the limit, a route answers 429 with `Retry-After`. The limits leave room for a group that
shares one network address, such as people claiming at an event. The client is identified as
sign-in identifies it: by `x-vercel-forwarded-for` on Vercel, or by the header
`TRUSTED_CLIENT_IP_HEADER` names. A request without such an address is not counted, where
sign-in refuses it, so these public routes stay available; off Vercel the limits apply only once
`TRUSTED_CLIENT_IP_HEADER` is set. Local development is not counted. The limits stop one client
from hammering a route; they don't stop a distributed flood, which needs the platform's own
protection ([bot protection](BOT_PROTECTION.md)). Each health route also reuses one result for 10 seconds.

### Flag it (tester reports)

Testers send reports from the Flag it tab ([runbook](FLAG_IT.md)). They are the app's only
writes, and go to the `appdata` schema as `app_writer`, a role with no access to the read model;
`app_server` and the pipeline's writer can't read them ([db/README.md](../db/README.md#app-data-appdata)).

- **Who.** Every Flag it route needs a signed-in session. Sending and reading your own reports need
  the account to be on the tester list or to be the platform admin. The inbox, screenshots, triage
  and the tester list need the platform admin, which the server reads from the Manager
  (`get_admin`) and keeps for a minute; a failed read counts as no admin. Being a tester grants
  nothing else: no other check reads the list. Writes are refused from any page but the app's own
  (`Sec-Fetch-Site`, as for sign-in).
- **What is stored.** The page's path without its query or fragment; the message and marks; the
  window size, pixel ratio, colour scheme, time zone and browser; up to five recent uncaught errors
  with emails and secret seeds masked; and up to three screenshots. The environment and version
  come from the server. The tab tells the tester what is sent before they send it.
- **Screenshots** are checked by decoding them (PNG, JPEG or WebP only, 600 KB each), stored in
  the database rather than on IPFS, and served only to the admin, `private, no-store`, with
  `nosniff`. A tester can't read one back, not even their own. The report and its screenshots are
  written in one transaction.
- **What testers see back:** their own reports' status and the admin's note, never the admin's
  fixed-in link.
- **Webhook.** An optional `FLAG_WEBHOOK_URL` gets the kind, a short reporter address, the path,
  the message's first line and a link to the inbox, never a screenshot. It is sent after the
  response, with a 3-second limit, and a failure is only logged.
- Every tester change and every triage writes a row to `appdata.audit`, which `app_writer` can
  add to but not change or delete.

### Scheduled jobs and the keeper's key

The app server holds one Stellar signing key besides the SEP-10 server key: `KEEPER_SECRET_KEY`, the
renewal payer ([key custody](KEY_CUSTODY.md#renewal-payer)). It signs only the NQG keeper's calls from
`/api/cron/nqg-keeper` (`open_epoch(false)`, `stage`, `prune`, `activate`, and `abandon_epoch` where anyone
may call it), which are permissionless: anyone may send the same calls, so the key adds no authority to any
tribe. It has no admin rights on the Manager, a Governor, a Treasury, or an adapter, and cannot restage a
launched tribe's scores. What a holder of the key can do is spend its balance on fees, so it is kept low
(10,000 testnet XLM) and is set for Vercel's Production environment only.

- **Who can start a run.** The `/api/cron/*` routes answer only `Authorization: Bearer <CRON_SECRET>`,
  compared in constant time; anyone else gets 401, and the routes answer 503 while a variable is unset.
  Someone with `CRON_SECRET` can only start a run early. A run repeats nothing: every step re-reads the
  adapter and sends only what is still to do.
- **Where the key can be read.** Only in `apps/web/src/lib/server/keeper-signer.ts`, which imports
  `server-only` (a client build that imports it fails) and sits in `src/lib/server`, which an ESLint rule
  keeps out of components, hooks, contexts, stores, and pages. The key is never logged or returned: logs and
  the response carry the payer's public address, and error text is scrubbed of anything shaped like a secret.
- **Limits.** The keeper refuses mainnet until the NQG adapter has been audited, as the CLI keeper does. It
  never waits for an activation delay, starts no tribe after 180 seconds and signs nothing after 240, inside
  the function's 300-second limit.

### Server-side fetches

The server fetches remote content in three places: artwork layers (`/api/render` and share
cards), claim lists, and federation name lookups (`/api/names`, below). All use `fetchPublicUrl`
(`apps/web/src/lib/safe-remote-fetch.ts`).
Each hop, redirects included, must use HTTPS and resolve only to public addresses, and the
connection is pinned to the address that was checked, so a second DNS answer can't swap in an
internal one. At most three redirects are followed, each checked before it is requested, and
the body is capped in size.

### Name lookups

Address fields that take a recipient, delegate, or holder also accept a name
(`apps/web/src/lib/names`, `GET /api/names`). The lookup runs on the server and returns an
address; the form keeps only that address, and shows it in full beside the name so the user can
check it before signing. A name is never stored or re-resolved later, so a name that lapses or is
pointed elsewhere after the draft cannot change where a proposal sends anything.

- **`.xlm` names (Soroban Domains).** A read-only simulation of `record` on the Soroban Domains
  registry. The registry exists on mainnet only, so every deployment reads names there, testnet
  included. `apps/web/src/config/names.ts` is the one place that says so: it holds the registry
  ID and takes the RPC and passphrase from the mainnet entry of `config/networks.ts`. Off
  mainnet, a name that points to a contract (C…) is refused, since a mainnet contract ID means
  nothing on another network; an account (G…) is the same key everywhere. Expired and
  unregistered names return no address.
- **Federation (`name*domain`, SEP-0002).** The domain is user input, so both requests
  (`/.well-known/stellar.toml`, then its `FEDERATION_SERVER`) go through `fetchPublicUrl`, time
  out after 6 seconds, and are capped at 100 KB and 16 KB. Only a G… account is accepted. A
  record that carries a memo is refused: a contract call has no memo, so a payment to an
  exchange's shared account would not reach the person.

Results are cached per server instance for 2 minutes; failures are not cached and answer
`unavailable`.

**Your own name, in place of your address.** `GET /api/names/owner?address=[&token=]` returns
the `.xlm` name the top bar and the You sheet show for the connected account
(`apps/web/src/lib/names/owned-names.ts`). The registry has no usable reverse lookup: its
reverse registrar still reads the retired V1 registry. So the lookup goes through the name NFT
(`nameNft` in `config/names.ts`), which stores each token's node, and the registry record at that
node, which holds the name. A name shows for an address only when the address **owns its NFT**
and the name **points to the address**, has not expired, and its record names that token.
Pointing alone proves nothing, since anyone can point a name they own at someone else's address.

- The first lookup for an address reads its NFT balance; if it is above zero, the owner of every
  token is read (a few hundred keys, in batches of 200) and the oldest qualifying name is chosen.
  The owners are cached for an hour, and read again sooner when an address's live balance
  disagrees with them (it bought, sold or burned a name), at most every 30 seconds.
- The browser remembers the name it was shown and sends its token as `token` next time. The
  server checks only that token (owner, then record) and keeps the name while it still holds;
  otherwise it falls back to the first lookup. The hint is never trusted: a token the address does
  not own is ignored.
- An account that owns several names can choose which one shows (`/api/names/chosen`, below).
  The choice is tried first, then the browser's hint, then the oldest name, and each only while it
  still holds.
- Off mainnet, a contract address (C…) never has a name, as with forward lookups.
- Answers are cached per server instance for 2 minutes. A failed read returns 503 and is not
  cached; the app then shows the short address.

The You sheet shows its "Get a .xlm name" link only once the lookup has answered with no name; it
stays hidden while the lookup loads or if it fails.

**Choosing which name shows.** `GET /api/names/chosen` lists the signed-in account's names and
the one shown; `POST /api/names/chosen { tokenId }` saves a choice. Both take the address from the
session, never the request, and need app data (`APP_WRITER_DATABASE_URL`; otherwise 503 and no
picker). A POST is refused from another site, and only a token in the account's own list (owned,
pointing to it, unexpired) is saved, in `appdata.chosen_names` as the account and the token alone.
The name is always read from chain, so a stored choice cannot show a name the account no longer
holds. Saving drops that instance's cached name for the account; other instances may show the
earlier name for up to 2 minutes, though the browser shows the new one at once. A choice that
can't be read (the database is down) is skipped, and the name still shows.

`.xlm` always means Soroban Domains. XLM Domains (xlm.domains) keeps a separate list of `.xlm`
names, some of which point elsewhere, and serves them by federation as `name*xlm.domains`, so
the app reaches them only in that form.

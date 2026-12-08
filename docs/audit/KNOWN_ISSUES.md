# Known issues

These are behaviours of the contracts and the read model that the project has accepted and documented. They are listed so that an auditor can see them before reporting them as new. Each entry restates an item from "Known limitations" in [`docs/SECURITY_MODEL.md`](../SECURITY_MODEL.md#known-limitations), with the code it concerns. Where `SECURITY_MODEL.md` documents closely related accepted behaviour in another section, the entry adds it under **Also documented**, with a link to that section. Where this page and `SECURITY_MODEL.md` differ, `SECURITY_MODEL.md` is the reference and this page needs updating.

This page reflects the fixes, released in contracts 0.6.1, for the internal audit of tag `contracts-0.6.0` (audit 0.6.0); see the package [status](README.md#status). Entries KI-22 to KI-30 record behaviours that audit found and the project accepted; KI-32 and KI-33, and additions to KI-01, KI-07, KI-11, KI-25, and KI-27, record those the internal audit of contracts 0.7.0 accepted ([report](AUDIT_0.7.0.md)). IDs are stable, so a new entry takes the next number. An entry is not a claim that the behaviour is safe for every DAO: several depend on how a DAO configures itself, and say what voters, holders, or front ends should check.

| ID | Issue | Area |
| --- | --- | --- |
| [KI-01](#ki-01-metadata-seed-grinding) | Metadata seed grinding | Metadata |
| [KI-02](#ki-02-governance-parameter-bounds) | Governance parameter bounds | Governor |
| [KI-03](#ki-03-founder-supply-and-early-takeover) | Founder supply and early takeover | Token, Manager |
| [KI-04](#ki-04-unclaimed-setup-lists) | Unclaimed Setup lists | ClaimMinter |
| [KI-05](#ki-05-treasury-held-tokens-never-vote) | Treasury-held tokens never vote | Token |
| [KI-06](#ki-06-no-veto-once-a-proposal-is-queued) | No veto once a proposal is queued | Governor |
| [KI-07](#ki-07-opaque-upgrade-hashes-and-authorisation-trees) | Opaque upgrade hashes and authorisation trees | Treasury, upgrades |
| [KI-08](#ki-08-proposal-ids-do-not-include-the-proposer) | Proposal ids do not include the proposer | Governor |
| [KI-09](#ki-09-slug-front-running-at-launch) | Slug front-running at launch | Manager |
| [KI-10](#ki-10-payment-assets-must-be-plain-stellar-asset-contracts) | Payment assets must be plain Stellar Asset Contracts | Auction, Marketplace, ClaimMinter |
| [KI-11](#ki-11-manager-admin-trust) | Manager admin trust | Manager |
| [KI-12](#ki-12-assurance-proves-a-launch-not-a-community) | Assurance proves a launch, not a community | Manager, ClaimMinter |
| [KI-13](#ki-13-issuer-controlled-payment-assets) | Issuer-controlled payment assets | Every module that holds funds |
| [KI-14](#ki-14-modules-can-be-delegates) | Modules can be delegates | Token |
| [KI-15](#ki-15-outside-modules) | Outside modules | Token, read model |
| [KI-16](#ki-16-indexer-allowlisting) | Indexer allowlisting | Indexer, read model |
| [KI-17](#ki-17-archival-assumptions) | Archival assumptions | All contracts |
| [KI-18](#ki-18-a-non-voting-module-that-will-not-release-its-tokens-stays-registered) | A non-voting module that will not release its tokens stays registered | Token |
| [KI-19](#ki-19-a-listing-made-during-the-vote-can-delay-removing-the-marketplace) | A listing made during the vote can delay removing the Marketplace | Marketplace, Token |
| [KI-20](#ki-20-a-drive-holds-its-slug-until-its-deadline) | A drive holds its slug until its deadline | Manager |
| [KI-21](#ki-21-claim-list-hashing) | Claim list hashing | ClaimMinter |
| [KI-22](#ki-22-auction-setting-changes-reach-the-running-auction) | Auction setting changes reach the running auction | Auction |
| [KI-23](#ki-23-an-ended-auction-can-be-cancelled-until-someone-settles-it) | An ended auction can be cancelled until someone settles it | Auction |
| [KI-24](#ki-24-a-pause-that-spans-the-end-of-an-auction-hands-the-lot-to-the-leader) | A pause that spans the end of an auction hands the lot to the leader | Auction |
| [KI-25](#ki-25-revoking-code-a-drive-frozen-dao-runs-ends-the-drive-in-refunds) | Revoking code a drive-frozen DAO runs ends the drive in refunds | Manager |
| [KI-26](#ki-26-a-bad-nqg-epoch-must-be-stopped-before-it-activates) | A bad NQG epoch must be stopped before it activates | NQG vote adapter, Manager |
| [KI-27](#ki-27-nqg-membership-is-checked-at-staging-and-at-read-time-not-continuously) | NQG membership is checked at staging and at read time, not continuously | NQG vote adapter |
| [KI-28](#ki-28-an-outbidder-can-pay-rent-on-a-parked-refund) | An outbidder can pay rent on a parked refund | Auction |
| [KI-29](#ki-29-the-mock-vote-adapter-is-kept-off-mainnet-by-practice-only) | The mock vote adapter is kept off mainnet by practice only | Manager, vote-adapter-mock |
| [KI-30](#ki-30-older-treasuries-skip-the-governors-action-check) | Older Treasuries skip the Governor's action check | Governor, Treasury |
| [KI-31](#ki-31-sale-gates-guard-the-daos-own-sales-not-the-token) | Sale gates guard the DAO's own sales, not the Token | Auction, Marketplace |
| [KI-32](#ki-32-executable-references-look-like-wasm-code) | Executable references look like Wasm code | Manager, Token |
| [KI-33](#ki-33-contract-arguments-ignore-unknown-fields) | Contract arguments ignore unknown fields | All contracts, front ends |

## KI-01: Metadata seed grinding

**Behaviour.** A token's artwork seed is `keccak256(token_id, ledger sequence, ledger timestamp, host PRNG u64)`, computed in the mint transaction. Simulation does not reveal the host PRNG's output, so a preview cannot predict the traits. A caller can still influence them: whoever controls when a mint happens can pick the ledger, and a mint made through a wrapper contract can revert the whole transaction when the traits are unwanted, at the cost of a fee per attempt. This applies to any mint a caller triggers, such as a claim or the next lot that `settle_and_create_new` mints, and to a proposal that mints or calls `regenerate`: anyone may call `treasury.execute`, so a wrapper can run it and revert on unwanted traits until the proposal expires. Each trait is a 16-bit value modulo the item count, which adds a bias of at most about 1.5% below 1,000 items and none at the 1,024-item maximum. `regenerate(token_id)` seeds only a token that has no attributes yet (`AlreadySeeded` otherwise). Removing the choice would need the seed to come from a later transaction.

**Code.** [`metadata/src/contract.rs`](../../contracts/metadata/src/contract.rs): the seed function and `regenerate`.

## KI-02: Governance parameter bounds

**Behaviour.** The voting delay, voting period, and queue delay must each be 300 seconds to 30 days; the quorum 1 to 5,000 basis points (`common::MAX_QUORUM_BPS`, 50%, `InvalidQuorumBps`); the proposal threshold nonzero, and, when the launch admin sets it in Setup, not above the voting supply at the previous ledger (the supply `propose` reads). The supply check is skipped while the supply is zero, so a launch admin can set the threshold before minting, and once the DAO is Live, so a holder cannot make a threshold proposal fail at `execute` by moving tokens into custody first (audit 0.7.0, GOV-01; a Governor before 0.7.0 checks at `execute` too). `propose` caps the threshold at the voting supply at the snapshot, so a threshold above the supply means a proposer needs every vote rather than proposals being impossible. A Governor without `votes_needed_to_propose` (0.5.0 and earlier) has no cap. Within these bounds a DAO can still choose parameters that are easy to capture or very slow.

Only For and Abstain votes count toward quorum, so an abstainer helps a proposal reach it. A member who never votes, for example one who lost their key, counts against it. At a high quorum, enough non-voters can block every proposal, including one that would lower the quorum. With the 5,000 cap, the members who vote can reach quorum whenever they hold at least half of the voting supply. A Governor that stored a higher quorum under an earlier release keeps it until a proposal changes it; such a DAO should lower it while it still can.

**Code.** [`governor/src/contract.rs`](../../contracts/governor/src/contract.rs): the parameter checks, `set_proposal_threshold`, and `propose`.

## KI-03: Founder supply and early takeover

**Behaviour.** During Setup the launch admin can mint any number of founder tokens, in batches that fit the event budget, and delegate them. Launch requires only a nonzero voting supply. With the minimum timings, a majority holder can propose, vote, queue, and execute about 15 minutes after launch.

**Guidance.** Bidders and holders should inspect founder supply and delegation before taking part. Front ends should show the founders' share.

**Code.** [`token/src/contract.rs`](../../contracts/token/src/contract.rs) `mint` and `batch_mint`; [`manager/src/contract.rs`](../../contracts/manager/src/contract.rs) the launch checks.

## KI-04: Unclaimed Setup lists

**Behaviour.** A free claim list that the launch admin opens in Setup stays claimable after launch until its `expires_at`, up to the ClaimMinter's remaining mint allowance. During an assurance drive (in Setup, once `open_assurance` has handed the admin to the Treasury) every list without assurance terms refuses claims with `ListsFrozen` (7834), so only the drive draws on the allowance granted for it. Such a list opens again at launch, until its own `expires_at`. Founders should claim their free lists before opening a drive. Its unclaimed allocations are founder supply that `total_supply` does not show until they are claimed, and they become votes as soon as they are. The DAO can end such a list by proposal with `close_list`, which sets `expires_at` to now and emits `ListClosed`; a claim can still land before that proposal executes. `close_list` exists only in ClaimMinters from the release that adds it.

**In the app.** The claims page and Manage, Membership show this founder supply from the read model (`claims.lists.opened_in_setup`, migration 0014), capped at the ClaimMinter's remaining allowance, and mark each such list. The proposal composer's "Close a claim list" action calls `close_list`. The app first simulates the call and offers the action only when the function exists.

**Guidance.** Voters and front ends should read open Setup lists and the ClaimMinter's allowance when judging supply.

**Code.** [`minter/src/contract.rs`](../../contracts/minter/src/contract.rs) `claim` (the `ListsFrozen` check) and `close_list`; [`db/migrations/0014_claim_list_closed.sql`](../../db/migrations/0014_claim_list_closed.sql); [`apps/web/src/lib/minter/close-list.ts`](../../apps/web/src/lib/minter/close-list.ts) and [`founder-supply.tsx`](../../apps/web/src/components/minter/founder-supply.tsx).

## KI-05: Treasury-held tokens never vote

**Behaviour.** Tokens the Treasury holds, such as unsold auction tokens or tokens transferred to the Treasury, carry no votes. They regain voting power only when a proposal transfers them out.

**Code.** [`token/src/contract.rs`](../../contracts/token/src/contract.rs) `is_custody` and `voting_holder`. See also [Voting supply and quorum](../SECURITY_MODEL.md#voting-supply-and-quorum).

## KI-06: No veto once a proposal is queued

**Behaviour.** There is no veto once a proposal is queued. Only expiry, 14 days after the ETA, stops it.

This holds for contracts 0.7.0. The Governor on `dev` after 0.7.0 adds a vetoer and veto by vote, which can cancel a queued proposal ([status](README.md#contract-changes-on-dev-after-070), [Vetoer](../SECURITY_MODEL.md#vetoer)).

**Code.** [`governor/src/contract.rs`](../../contracts/governor/src/contract.rs) `cancel` and the state computation. See [the proposal state machine](STATE_MACHINES.md#proposal).

## KI-07: Opaque upgrade hashes and authorisation trees

**Behaviour.** The chain checks that an upgrade's target hash is registered and approved, not what the code does. Voters must check that `to_hash` is the published build of a release tag, and must read any `authorize` trees a proposal carries, because each tree authorises exactly the call it describes. A tree node may also carry map keys the contract ignores ([KI-33](#ki-33-contract-arguments-ignore-unknown-fields)); they have no effect, but front ends should flag them rather than show them as part of the authorisation.

**Guidance.** Run `node scripts/verify-wasm.mjs <tag>`; see [Reproducible contract builds](../REPRODUCIBLE_BUILDS.md).

**Code.** [`common/src/upgrade.rs`](../../contracts/common/src/upgrade.rs) `apply`; [`treasury/src/contract.rs`](../../contracts/treasury/src/contract.rs) the `authorize` action and `check_authorization`; [`scripts/verify-wasm.mjs`](../../scripts/verify-wasm.mjs).

## KI-08: Proposal ids do not include the proposer

**Behaviour.** A proposal id is the hash of its actions and description, not of its proposer, so someone else with enough votes can submit an identical proposal first. Two rules limit what that copy can do (mitigated in audit 0.6.0):

- A proposer can cancel only while the proposal is Pending or Active and nobody has voted on it (`ProposalNotCancellable`, 4209). Once members have voted, a copy can no longer be withdrawn.
- A description that ends with `#proposer=<address>` (the 56-character strkey, 66 bytes in all) can be proposed only by that address (`ProposerMismatch`, 7519). The suffix is opt-in, and it is part of the description and its hash. The web app adds it to every proposal it creates.

A description without the suffix can still be copied. The honest proposer then votes on the copy, or changes the description and proposes again.

**Code.** [`governor/src/contract.rs`](../../contracts/governor/src/contract.rs) `propose` (which uses OpenZeppelin's `hash_proposal`), `check_proposer_suffix`, and `cancel`; [`apps/web/src/lib/proposal-metadata.ts`](../../apps/web/src/lib/proposal-metadata.ts) the suffix in the app.

## KI-09: Slug front-running at launch

**Behaviour.** A pending DAO's requested slug is public, and it is claimed only at launch (or when an assurance drive opens). Someone can create and launch their own DAO with that slug first. That costs creating a DAO and the rent for its core contracts, and produces a real, launched DAO. The pending DAO's launch then fails with `SlugTaken`, and its launch admin renames it with `update_pending_slug`.

**Code.** [`manager/src/contract.rs`](../../contracts/manager/src/contract.rs) `create_dao`, `launch_dao`, and `update_pending_slug`. See [Slugs](../SECURITY_MODEL.md#slugs).

## KI-10: Payment assets must be plain Stellar Asset Contracts

**Behaviour.** Payment assets must be plain, non-regulated Stellar Asset Contracts. The Manager (at `create_dao`, `create_module`, and `open_assurance`, `InvalidPaymentAsset`), the Auction, and the Marketplace (`NotStellarAsset`) refuse anything that is not a Stellar Asset Contract. The ClaimMinter refuses a list with a price opened after launch in any other asset (`NotStellarAsset`, 7836); a free list moves no asset and may name any. Setup lists use the asset the Manager recorded and checked at creation ([INV-35](INVARIANTS.md#inv-35-payment-assets-are-stellar-asset-contracts)), but cannot tell which issuer flags an asset has. An asset with `AUTH_REQUIRED`, clawback, a fee on transfer, or a rebasing balance can freeze or misprice settlement.

**Guidance.** DAOs should price auctions, listings, pools, and claim lists in plain assets.

**Also documented** ([Lifecycle](../SECURITY_MODEL.md#lifecycle-setup-window-and-launch)). Launch checks that each module's payment asset equals the one recorded at `create_dao` or `create_module`; it does not check again that the asset is a Stellar Asset Contract. A DAO created before the Manager's check keeps the asset it recorded.

**Code.** `require_stellar_asset` in [`manager/src/contract.rs`](../../contracts/manager/src/contract.rs), [`auction/src/helpers.rs`](../../contracts/auction/src/helpers.rs), and [`marketplace/src/contract.rs`](../../contracts/marketplace/src/contract.rs); the payment paths in those modules and in [`minter/src/contract.rs`](../../contracts/minter/src/contract.rs).

## KI-11: Manager admin trust

**Behaviour.** The Manager admin selects the hashes that future DAOs deploy, can revoke implementations and upgrade approvals, and can pause the factory. After launch it has no power over a DAO: every module belongs to the DAO, mints only within an allowance the DAO sets, and is upgraded only by the DAO's proposal.

Before launch, a pending DAO trusts the Manager's code, and the Manager admin can install new Manager code. That upgrade is visible for a notice period: it applies only `upgrade_delay()` ledgers after the approval, and only to the hash the registry announces as latest (`latest_pointer(name)`), counting from the later of the approval and that announcement. Re-announcing or re-approving never restarts the clock, and a reduction of the notice waits out the notice in force. The notice is at most `MAX_UPGRADE_DELAY` (30 days of ledgers) and, on the public network, at least `RECOMMENDED_UPGRADE_DELAY` (7 days of ledgers); the constructor and `set_upgrade_delay` refuse anything else (`InvalidUpgradeDelay`, 7152), and the notice in force is always kept within those bounds. Test networks have no floor. Manage shows the pending upgrade with the ledger it can apply from. DAO contracts keep per-path approvals (a migration can pass through v2 on the way to v3) and need no latest-only rule, except a recovery upgrade.

A pending DAO's contracts no longer rely on the Manager's code alone to protect a drive's escrow (audit 0.6.0):

- The ClaimMinter's `recovery_upgrade` checks the failed-drive rule itself: an assurance list exists (`NotAssurance`), its deadline has passed and the Token is not Live (`NotFailed`), and more than `MIN_RECOVERY_REFUND_WINDOW` (7 days) has passed since the deadline (`RecoveryTooEarly`, 7832).
- The ClaimMinter's `launch` releases the escrow only for a Met drive at or before its deadline (`AssuranceNotMet`, 7833).
- The Token's module registry is frozen between `open_assurance` and launch (`Frozen`, 7225), for everyone.

What remains: the Token's `launch` is Manager-only and trusts the Manager. New Manager code can launch a pending DAO's Token, with mint allowance grants to modules already registered, whether or not a drive is Met. The bounded notice, with its 7-day floor on the public network, is the protection for that. Separately, the check of an NQG adapter's activation delay against the Governor's timings runs only at `create_dao` ([KI-26](#ki-26-a-bad-nqg-epoch-must-be-stopped-before-it-activates)).

The admin is a single address with a two-step handover and no timelock. `PendingAdmin` has no expiry; the admin withdraws it with `cancel_pending_admin`. The admin can also end an assurance drive in refunds, by pausing the factory, revoking an implementation the DAO runs, withdrawing the vote source the DAO uses (`approve_vote_source` with `false`), or revoking the `NqgVotes` code its adapter runs (audit 0.7.0, MGR-01; `launch_when_ready` then fails with `VoteSourceNotApproved`, 7144), until the deadline passes ([KI-25](#ki-25-revoking-code-a-drive-frozen-dao-runs-ends-the-drive-in-refunds)). With the launch admin of a failed drive, it can also replace that drive's ClaimMinter code with code registered as `ClaimMinter`, once the upgrade notice has passed (the Manager emits `ClaimsRecovered`; [Assurance launch](../SECURITY_MODEL.md#assurance-launch), [INV-26](INVARIANTS.md#inv-26-recovery-upgrades-of-a-failed-drive)). `revoke_upgrade(from, to)` withdraws an approval (`UpgradeApprovalRevoked`), so a path approved by mistake, such as a rollback to code without later hardening, can be closed; approving it again restarts its notice.

**Guidance.** Creators should check `DaoCreated.wasm_hashes` before launch.

**Code.** [`manager/src/contract.rs`](../../contracts/manager/src/contract.rs): the registry, `revoke_upgrade`, `pause_factory`, `set_upgrade_delay`, `upgrade_manager`, `recover_claims`, `propose_admin`, and `accept_admin`; [`common/src/upgrade.rs`](../../contracts/common/src/upgrade.rs) the notice bounds; [`minter/src/contract.rs`](../../contracts/minter/src/contract.rs) `recovery_upgrade` and `launch`; [`token/src/contract.rs`](../../contracts/token/src/contract.rs) `require_registry_open` and `launch`.

## KI-12: Assurance proves a launch, not a community

**Behaviour.** A drive shows that enough listed addresses claimed before the deadline. The launch admin wrote the list, so the addresses may all be theirs. The threshold counts addresses, not people.

**Also documented** ([Assurance launch](../SECURITY_MODEL.md#assurance-launch)). A drive opens only on the current ClaimMinter implementation or the hash announced as the latest ClaimMinter at least the upgrade notice ago ([INV-37](INVARIANTS.md#inv-37-a-drive-opens-only-on-current-or-announced-claimminter-code)). The current implementation itself has no notice: the Manager admin can change it at once.

**Guidance.** The claims page shows the hash the network reports for the drive's ClaimMinter, with its registry release, before anyone pays. Members can check it against the published releases (`node scripts/verify-wasm.mjs <tag>`).

**Code.** [`minter/src/contract.rs`](../../contracts/minter/src/contract.rs) `claim` and `assurance_state`; [`manager/src/contract.rs`](../../contracts/manager/src/contract.rs) `open_assurance`.

## KI-13: Issuer-controlled payment assets

**Behaviour.** A pool, claim list, or escrow priced in an asset whose issuer can freeze, claw back, or deauthorise holders can be frozen or drained by that issuer, including the escrow that refunds depend on.

**Guidance.** DAOs should price in plain assets ([KI-10](#ki-10-payment-assets-must-be-plain-stellar-asset-contracts)).

## KI-14: Modules can be delegates

**Behaviour.** A voting module holds voting units like any member and can receive delegations. If its code calls the Governor, it can vote them. Manage, Membership shows the votes each module holds.

DAO custody is never a delegatee: `delegate` to the Treasury or a non-voting module fails `DelegateNotMember` (7221), whatever the membership switches. A delegation made before its delegatee became custody stays until the holder changes it. The Treasury can neither propose nor vote, even with votes delegated to it, and the tokens a non-voting module holds carry no votes ([INV-02](INVARIANTS.md#inv-02-system-holders-never-vote)).

**Code.** [`token/src/contract.rs`](../../contracts/token/src/contract.rs) `register_module` (the `non_voting` flag), `delegate`, and the voting-unit hooks; [`governor/src/contract.rs`](../../contracts/governor/src/contract.rs) `propose` and `cast_vote`.

## KI-15: Outside modules

**Behaviour.** After launch, the Treasury can register any contract as a module by proposal, under any kind, including a built-in one. Its mint allowance caps what it can mint, but the platform cannot vouch for its code, and its records are not covered by one-click renewal.

In the read model, a known role (`auction`, `marketplace`, `claims`) means the Manager deployed the code for that DAO: the indexer fills those roles only from the Manager's `DaoCreated` and `ModuleCreated` events, and the read model takes a registration's role from the kind the Manager deployed it as, only when the registering DAO is the one it was deployed for (`manager.created_modules`, migration 0015). A DAO that registers another DAO's module sees it as role `module`, so it cannot present that DAO's market or claim list as its own and send buyers' payments to the other DAO. Every other registered contract has the role `module` too: its events are indexed for its DAO but stay out of the domain views (pools, claim lists, auctions) and the public feed, `manager.daos` does not list it as the DAO's module of that kind, the claims page refuses to prepare calls against it, and Manage, Membership marks it "Not deployed by the Manager".

**Code.** [`token/src/contract.rs`](../../contracts/token/src/contract.rs) `register_module`; [`db/migrations/0015_known_role_owner.sql`](../../db/migrations/0015_known_role_owner.sql), which replaces the registration views of [`0002_manager_views.sql`](../../db/migrations/0002_manager_views.sql).

## KI-16: Indexer allowlisting

**Behaviour.** The indexer follows every contract a DAO's Token registers (`ModuleRegistered`, into `streamling.dao_modules`), so a contract a DAO registers by proposal has its events indexed under that DAO as admin rows. A DAO cannot use this to add rows to another DAO's views, because identity is windowed per DAO, but a hostile contract can fill its own DAO's admin feed with noise.

The views ignore malformed values from outside modules: a view that casts an event field reads only the roles the Manager deployed, and `manager.module_versions` and `manager.module_launches` do not take an outside module's own upgrade, storage-migration, or launch events, so such a contract's events cannot stop a shared view from reading for every DAO (migration 0012).

**Remedies.** The DAO unregisters the contract by vote (once it holds no tokens, if it is non-voting; see [KI-18](#ki-18-a-non-voting-module-that-will-not-release-its-tokens-stays-registered)), which ends its window in every view. Or the operator deletes its row from `streamling.dao_modules`, the only allowlist an outside contract is in, re-applies the pipeline (`packages/goldsky/scripts/deploy.sh deploy`), and checks that new events stop. Whether a running pipeline notices a deleted row without re-applying is not verified. Rows already indexed stay, because the landing tables are append-only.

**Code.** [`packages/goldsky/`](../../packages/goldsky/README.md); [`db/migrations/`](../../db/migrations).

## KI-17: Archival assumptions

**Behaviour.** The design assumes protocol 23 or later, with automatic restoration where footprints allow, plus periodic maintenance. On protocol 23 or later an archived persistent record is restored by the transaction that reads it, never read as absent. Several protections rely on that: the ClaimMinter's `Claim(list, claimer)` record stops a double claim and a double refund, and the Governor's `HasVoted` record stops a second vote (`cast_vote` gives it 38 days, longer than the longest voting period even at 4-second ledgers). On a network that read an archived record as absent, those checks would not hold. See [`docs/TTL_ECONOMICS.md`](../TTL_ECONOMICS.md) and [`docs/MONITORING.md`](../MONITORING.md).

## KI-18: A non-voting module that will not release its tokens stays registered

**Behaviour.** The Token refuses to unregister a non-voting module while it holds tokens (`ModuleHoldsTokens`, 7222), and `dao_transfer` cannot move tokens out of a module. An outside module whose code holds tokens and offers no way to release them, or a member's contract wallet registered as non-voting custody that keeps its tokens, can then never be unregistered. It stays custody (it may move its tokens out to anyone but another module, and approve anyone for them under the lock), keeps its kind, and stays in the indexer's allowlist. The DAO can still cut its allowance to 0 and revoke it as a transfer agent, and the operator can remove it from the indexer's allowlist ([KI-16](#ki-16-indexer-allowlisting)).

**Code.** [`token/src/contract.rs`](../../contracts/token/src/contract.rs) `unregister_module` and `dao_transfer`.

## KI-19: A listing made during the vote can delay removing the Marketplace

**Behaviour.** The Token refuses a token sent to the Auction or the Marketplace by anyone but the module itself (`ModuleCustodyClosed`, 7224). The one exception is a `transfer` from the other of the two built-in modules (kind `auction` or `marketplace`; a custom non-voting module gets no exception), so a settlement or a returned listing still completes when the winner or seller became a custody module after bidding or listing; the token stays in DAO custody. `return_listing` skips a listing that is gone, so neither a direct send nor a seller who cancels a listing can make a removal fail. The Auction gains tokens only by minting its own lot, which `cancel_auction` in the removal proposal handles whichever lot is running. The Marketplace still takes tokens through `list` until it is paused. In a DAO whose transfers are unlocked, a member can list a token while a removal proposal that pauses the market itself is open; the proposal does not return that listing, so the removal reverts. Pausing the market in an earlier proposal closes this: once it is paused no listing can be made, so a removal drafted after the pause names every listing there will be. A locked DAO is not exposed, because a holder cannot list under the lock.

**Code.** [`marketplace/src/contract.rs`](../../contracts/marketplace/src/contract.rs) `list` and `return_listing`; [`token/src/contract.rs`](../../contracts/token/src/contract.rs) `unregister_module` and `require_custody_entry`. See [Mint allowances and modules](../SECURITY_MODEL.md#mint-allowances-and-modules).

## KI-20: A drive holds its slug until its deadline

**Behaviour.** `open_assurance` reserves the slug when the drive opens, and `release_slug` frees it only once the drive has failed. A drive nobody intends to meet can therefore keep a slug from other DAOs for up to 90 days (`MAX_ASSURANCE_WINDOW`).

**Code.** [`manager/src/contract.rs`](../../contracts/manager/src/contract.rs) `open_assurance` and `release_slug`.

## KI-21: Claim list hashing

**Behaviour.** Merkle leaves and nodes carry no tag, and a root is not bound to a list, a ClaimMinter, or a network. The contract computes every leaf itself from the claimer and amount. No leaf `claim` can hash has a node's length: a node hashes 64 bytes, an account leaf 60, and a contract leaf 56; a muxed address would give 64, but `claim` takes an `Address`, which a muxed address never converts to. A root takes effect only when an admin opens a list with it, so a root opened on two lists lets each listed address claim on both, as the admins chose. Binding the list id would need the id when the tree is built, but a proposal opens its list under the id current when it executes.

**Code.** [`common/src/merkle.rs`](../../contracts/common/src/merkle.rs) `leaf_hash`, `node_hash`, and `verify`, shared with the sale gates of the Auction and Marketplace; [`minter/src/contract.rs`](../../contracts/minter/src/contract.rs) `claim`. The `open_list` call refuses an all-zero root (`InvalidRoot`, 7835). The shared vectors in [`contracts/minter/test-vectors/merkle-v1.json`](../../contracts/minter/test-vectors/merkle-v1.json) pin the format for the contract and the web's tree builder ([INV-25](INVARIANTS.md#inv-25-claims)).

## KI-22: Auction setting changes reach the running auction

**Behaviour.** The Auction's setters work only while it is paused, and a change applies to the running auction as well as later ones. The terms are not fixed per auction:

- `set_reserve_price` applies from the next first bid, so it binds the running auction only while nobody has bid on it.
- `set_min_bid_increment` and `set_time_buffer` apply from the next bid.
- `set_duration` applies from the next auction; the running auction keeps its end time.
- `set_payment_token` works only before anyone has ever bid, in any auction.

Every change needs a passed proposal once the DAO is Live, so members see it before it runs (audit 0.6.0, AUC-02, documented rather than changed).

**Guidance.** Bidders should check for an open proposal that pauses the Auction and changes its settings.

**Code.** [`auction/src/contract.rs`](../../contracts/auction/src/contract.rs) the setters; [`auction/src/helpers.rs`](../../contracts/auction/src/helpers.rs) `validate_bid_amount` and `process_bid`, which read the current config.

## KI-23: An ended auction can be cancelled until someone settles it

**Behaviour.** `cancel_auction` (the admin, while paused) works on a running auction and also on one whose end has passed but that nobody has settled. The DAO can therefore, by proposal, cancel an ended auction and refund its winner instead of selling them the token. This is deliberate: it is the only exit when settlement can never succeed, for example when the Treasury's trustline for the payment asset is frozen, so the proceeds cannot reach it. Anyone can close the window by settling first: `settle_auction` works while paused, once the end has passed (audit 0.6.0, AUC-05, documented rather than changed).

**Guidance.** A winner should settle as soon as the auction ends.

**Code.** [`auction/src/contract.rs`](../../contracts/auction/src/contract.rs) `cancel_auction` and `settle_auction`.

## KI-24: A pause that spans the end of an auction hands the lot to the leader

**Behaviour.** A pause refuses new bids but does not stop the clock. A running auction keeps its end time, and `unpause` does not move it. If a pause lasts past the end, nobody else can bid, and the current leader wins once anyone settles. An admin that wants others to keep bidding resumes before the end, or cancels the auction (refunding the leader). The end time is not extended at `unpause` because the indexer reads the end from bid events, and an extension without one would leave it stale.

**Guidance.** A proposal that pauses the Auction should resume it before the running auction ends, or cancel it.

**Code.** [`auction/src/contract.rs`](../../contracts/auction/src/contract.rs) `pause` and `unpause`.

## KI-25: Revoking code a drive-frozen DAO runs ends the drive in refunds

**Behaviour.** An assurance drive freezes the DAO's contracts until launch, and nobody can upgrade them during the freeze. Launch refuses a DAO whose contracts run a revoked implementation (`PendingDaoUsesRevokedImplementation`). So if the Manager admin revokes a hash that a drive-frozen DAO runs, that DAO can never launch, even once its drive is Met: the deadline passes, the drive fails, and members take their refunds. This is by design: code the platform has revoked never goes Live (audit 0.6.0, UPG-02, documented rather than changed).

The same holds for a drive whose vote source the admin withdraws, or whose NQG adapter runs `NqgVotes` code the admin revokes: the adapter is not among the contracts `require_dao_code` checks, but `check_launchable` refuses the source at launch (audit 0.7.0, MGR-01). A platform-wide withdrawal, for example of a compromised source, should stop launches, so this is kept.

**Guidance.** The Manager admin should check the open drives before revoking a hash they run or withdrawing a vote source they use, and tell their members.

**Code.** [`manager/src/contract.rs`](../../contracts/manager/src/contract.rs) `revoke_implementation`, `approve_vote_source`, `require_dao_code`, `check_launchable`, and `is_nqg_adapter`.

## KI-26: A bad NQG epoch must be stopped before it activates

**Behaviour.** An NQG adapter's scores come from NQG's operator. The DAO's defence against a bad round is to pass a proposal that calls `abandon_epoch` while the epoch is staged. To make that possible:

- The adapter's `activation_delay` is 1 to 30 days (`InvalidActivationDelay`, 7903), and a staged epoch keeps the `activates_at` recorded when staging ended.
- At `create_dao` the Manager requires the delay to cover the Governor's voting delay, voting period, and queue delay plus one day (`InvalidNqgConfig`, 7151).
- `set_source` abandons any pending epoch itself, so nobody can block a switch of source.
- The admin's `abandon_epoch` also rejects the epoch's round: from contracts 0.7.0, `open_epoch` without `restage` refuses that round (`RoundNotNewer`, 7907) until NQG publishes a newer one, so a keeper cannot copy the rejected round again straight away (audit 0.7.0, NQG-01). `set_source` forgets the rejection with the last activated round.
- The delay also holds back a DAO's first scores. `open_assurance` refuses a drive for a DAO whose NQG adapter has no power yet unless the deadline is later than now plus `activation_delay` plus one day (`NqgDriveTooShort`, 7154; the day covers copying the scores in and sending the activation and the launch), since a drive must launch before its deadline and launch needs voting power. The check is conservative: an epoch already staged, which could activate sooner, does not shorten it.

Two limits remain:

- The timing check runs only at `create_dao`. A later change of the Governor's timings, or of the delay, is not checked against the other. A DAO that changes either should keep the delay longer than the whole cycle plus a day.
- An adapter from before contracts 0.7.0 does not reject an abandoned round, and adapters cannot be upgraded. Anyone, including the project's keeper, can open the same round again as soon as the DAO's proposal abandons it, so the DAO must abandon each new copy in turn until NQG publishes a newer round. A lasting rejection on such an adapter takes two proposals: `set_source` to another contract, then back once NQG has moved past the round.
- `reinstate_epoch` of the previous epoch restores it for later proposals only. A proposal created while a bad epoch was active keeps that epoch's weights until it closes; its proposer can cancel it only while nobody has voted on it ([KI-06](#ki-06-no-veto-once-a-proposal-is-queued), [KI-08](#ki-08-proposal-ids-do-not-include-the-proposer)).

**Code.** [`nqg-votes/src/contract.rs`](../../contracts/nqg-votes/src/contract.rs) `open_epoch`, `abandon_epoch`, `activate`, `reinstate_epoch`, `set_source`, and `set_activation_delay`; [`manager/src/contract.rs`](../../contracts/manager/src/contract.rs) the NQG checks in `create_dao`, and `require_nqg_drive_time` in `open_assurance`.

## KI-27: NQG membership is checked at staging and at read time, not continuously

**Behaviour.** The NQG adapter gives power only to holders of the membership token, and checks that in two places:

- When an epoch is staged, only holders get power, and the epoch's total (the quorum denominator) counts only them. Staging checks each batch separately. A transfer agent can move a token under the lock between batches, so one token could give power to two accounts. `prune(epoch, accounts)` removes accounts that no longer hold a token, and lowers the total, during the activation delay. Keepers must run it: `nqg-keeper.mjs sync` and the scheduled `all` prune during the delay and again just before activating, but only where an operator has scheduled them ([monitoring](../MONITORING.md#maintenance-and-investigation)).
- When votes are read, an account that holds no membership token now reads 0 at any ledger, so a member removed during a vote cannot vote on it. The total is not re-gated at read time: a removed member's power stays in the total, and so in quorum, until the next epoch.

The transfer lock stops transfers between holders, not new memberships. An account that gains a membership in a primary sale just before a sync gets its score. The Token's sale gates are the control for that.

Before launch, members who join after a copy wait for the next one (audit 0.7.0, NQG-02). The adapter's admin is the Treasury, which cannot act before launch. Before launch anyone may restage while nothing is pending, but a restage over a pending epoch, and abandoning an epoch NQG still matches, need the admin. So once anyone opens and stages a copy during a drive, members who claim afterwards are not in it, and nobody can replace it until it activates, at least `activation_delay` later. A Met drive launches permissionlessly, so its latest claimers can reach launch with no power, and after launch scoring them takes a restage proposal decided by the members already scored. Founders should sync after the drive's last claims and before launch, and a drive's deadline should leave a full `activation_delay` after the claims they expect.

The adapter's gate reads the Token's raw `balance`, not its voting units, so an NQG-scored Treasury or non-voting module would get power that counts in the total. The Governor refuses the Treasury as voter and proposer, modules cannot sign, and NQG's operator decides who is scored (audit 0.7.0, NQG-03; [INV-02](INVARIANTS.md#inv-02-system-holders-never-vote) holds for the Token as vote source).

**Code.** [`nqg-votes/src/contract.rs`](../../contracts/nqg-votes/src/contract.rs) `stage`, `prune`, and `get_votes_at_checkpoint`.

## KI-28: An outbidder can pay rent on a parked refund

**Behaviour.** When a bid is outbid, the Auction pushes the refund to the previous leader. If the push fails, for example because that bidder removed their trustline, the amount is parked in a persistent `PendingRefund(bidder)` entry with the long TTL, and the bidder withdraws it later. The new bidder's transaction creates or extends that entry and pays its rent, a small amount, each time it happens (audit 0.6.0, S-06, accepted).

**Code.** [`auction/src/helpers.rs`](../../contracts/auction/src/helpers.rs) `refund_bid`; [`auction/src/storage.rs`](../../contracts/auction/src/storage.rs) `add_pending_refund`.

## KI-29: The mock vote adapter is kept off mainnet by practice only

**Behaviour.** `vote-adapter-mock` lets its admin set any account's weight at any time, and keeps its total's checkpoint history in its instance entry, which grows without limit. It is for tests and testnet. Nothing on-chain stops a Manager admin from approving it as a vote source on the public network; keeping it off mainnet is an operational rule.

**Code.** [`vote-adapter-mock/src/lib.rs`](../../contracts/vote-adapter-mock/src/lib.rs); [`manager/src/contract.rs`](../../contracts/manager/src/contract.rs) `approve_vote_source`.

## KI-30: Older Treasuries skip the Governor's action check

**Behaviour.** `propose` calls the Treasury's read-only `check_actions`, which applies the structural rules of `treasury.execute` (the order of `authorize` actions, each authorisation tree, the self-call allowlist and argument shapes, no `consume`). A proposal the Treasury would always refuse is then refused at `propose`, with the Treasury's own error. A Treasury released before `check_actions` answers with a host error, and the Governor skips the check. Such a proposal can then pass the vote and fail at every `execute` until it expires, as before. Upgrading the Treasury before the Governor closes this ([Contract upgrades](../CONTRACT_UPGRADES.md)).

**Code.** [`governor/src/contract.rs`](../../contracts/governor/src/contract.rs) `check_treasury_rules`; [`treasury/src/contract.rs`](../../contracts/treasury/src/contract.rs) `check_actions` and `for_each_action`.

## KI-31: Sale gates guard the DAO's own sales, not the Token

**Behaviour.** A sale gate on the Auction or the Marketplace (`Open`, `Holders`, or an `Allowlist`; see [private sales](../designs/private-sales.md)) decides who may bid and buy there. It does not restrict the Token: on a DAO whose transfers are unlocked, an admitted member can still transfer a token to anyone, so a private DAO locks transfers. An allowlist root is not bound to a contract or a network, like a claim root ([KI-21](#ki-21-claim-list-hashing)), and the published list is public. The gate is checked only on the way in (`create_bid`, `buy`, `buy_from_pool`), so a gate change never blocks a refund, settlement, cancellation, expiry, or sweep, and a leading bidder keeps their place ([INV-45](INVARIANTS.md#inv-45-a-sale-gate-is-checked-only-on-entry)). A Treasury purchase (`treasury-buy-listing`) carries the Treasury's own proof, found when the purchase is prepared; the web app refuses to prepare one the resale gate would refuse. Making the Marketplace a transfer agent lets it move a locked token into escrow on the seller's own signature, only behind a resale gate.

**Code.** [`common/src/gate.rs`](../../contracts/common/src/gate.rs) `SaleGate`; [`auction/src/contract.rs`](../../contracts/auction/src/contract.rs) `set_gate` and `create_bid`; [`marketplace/src/contract.rs`](../../contracts/marketplace/src/contract.rs) `set_resale_gate`, `set_pool_gate`, `open_pool`, `buy`, `buy_from_pool`, and `list`.

## KI-32: Executable references look like Wasm code

**Behaviour.** From protocol 28 (CAP-85, soroban-sdk 28) a contract can be deployed with, or switch to, an executable reference: its code is read on every call from a persistent entry that another contract owns, and that owner can point the entry at other uploaded code at any time. `Address::executable()` resolves the reference and returns `Executable::Wasm(hash)`, the same as for a contract with its own code, so a contract cannot tell them apart. This is host behaviour, so it applies to every release on a network that runs protocol 28.

The Manager pins code only on contracts it deployed itself with `ContractExecutable::Wasm`: the core four, modules, and the NQG adapter (`require_active_code`, `require_drive_code`, `is_nqg_adapter`). Those change code only along approved upgrade paths, which install plain Wasm too, so a reference cannot get in. The Token's `register_module` only needs a contract ([KI-15](#ki-15-outside-modules)). The one outside address the Manager trusts by its code is a vote source the Manager admin approves (`approve_vote_source`): a reference-backed source could pass any hash check and be pointed at other code after approval (audit 0.7.0, SDK-01).

**Guidance.** Before approving a vote source, read its ledger instance entry and require `ContractExecutable::Wasm`, as the app's drive check does.

**Code.** [`manager/src/contract.rs`](../../contracts/manager/src/contract.rs) `approve_vote_source`, `is_nqg_adapter`, `require_active_code`, and `require_drive_code`; [`apps/web/src/lib/minter/drive-code.ts`](../../apps/web/src/lib/minter/drive-code.ts).

## KI-33: Contract arguments ignore unknown fields

**Behaviour.** Under soroban-sdk 28 (contracts 0.7.0) a `contracttype` struct is decoded leniently: a missing key reads as void, which only an `Option`, `()` or `Val` field accepts, and a key the struct does not define is dropped. No struct the contracts take as an argument has such a field, so leaving a field out still fails and no check can be skipped. An extra field is ignored. It has no effect on chain, but it is part of a proposal's arguments, and so of its id, and voters see it; and a client that sends a field an older contract does not know gets no error (audit 0.7.0, TRS-01 and MGR-02).

**Guidance.** Front ends decode arguments, authorisation trees included ([KI-07](#ki-07-opaque-upgrade-hashes-and-authorisation-trees)), against the contract's spec and flag unknown keys, and check `version()` before building arguments for a contract they may not know.

**Code.** Every `#[contracttype]` struct taken as an argument, for example [`manager/src/storage.rs`](../../contracts/manager/src/storage.rs) `DaoCreationParams` and [`treasury/src/storage.rs`](../../contracts/treasury/src/storage.rs) `AuthNode`.

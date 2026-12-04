# Design: Circle, a savings-and-loan membership module for Tribe Builder

Status: DRAFT (reviewed 2026-10-13; not built)
Builds on: `docs/designs/membership-models.md` and `docs/designs/locked-tokens.md`, both shipped (PR #45 contracts, PR #46 web). That design owns how a Circle is created, registered,
granted a mint allowance, launched, upgraded, renewed, and indexed: the per-DAO module system. This design owns only
what happens inside the Circle: dues, stamps, loans, pledges, periods, and share-out. Where the two touch, the
membership design wins and this one follows it.

## Problem Statement

In the owner's words: "model how some African communities have savings circles where funds pile up in the shared account and they can use it for emergency funds or give loans to members especially when they aren't able to obtain loans via traditional banks."

The model is an accumulating savings group (CARE-style VSLA), not a rotating ROSCA. Every member pays a fixed amount per cycle. Money leaves the pot only as a loan, an emergency grant, or an end-of-period share-out. The DAO decides every loan by vote. Tribe Builder already has the vote (Governor) and the badge (Token); what is missing is a members' pot the DAO cannot spend, the passbook, the loan ledger, and the cap that keeps a vote from over-lending.

## Status (2026-11-18)

- **The gate is open.** Membership models and the three membership switches (locked transfers, members-only delegation, DAO recovery) shipped with transfer agents. Everything the Circle plugs into now exists on `main`: `create_module` / `predict_module_address`, the module trait `DaoModuleApi` (`launch`, `handoff`, `renewal_keys`), `set_transfer_agent` / `agent_transfer`, and `dao_transfer`. SEQ-1 is met.
- **Demand is still unproven.** No savings group has asked for this. The next step is a pilot with real circles before Wave 2 code (see Pilot and partners). The CEO review's sections below record the state on 2026-10-13 and are kept as history.
- **Revenue stance.** `docs/REVENUE.md` (proposed) decides the Circle pays no protocol fee on dues, savings, loans, interest, or donations (RV-2). A circle's costs are covered by the creation fee, managed renewal, and grants.

## What Makes This Cool

The passbook is the credit line. A member's paid months are their collateral: the contract caps a loan at `k × (stamps still in the pot) × dues`, so a group can lend to someone no bank will, with no upfront deposit, and the share-out at the end of the period is where a defaulter's savings are forfeited. Every stamp, loan, repayment, and pledge lands in the DAO feed as a sentence, so the whole group reads the same passbook. Guarantor pledges, the social collateral real circles run on, are the first follow-up (deferred from v1, RD-2).

## Constraints

- Builder DAO core: Token (one NFT, one vote; never burned; transferable), Metadata, Governor, Treasury (executes proposals as ordered target calls, `contracts/treasury/src/contract.rs:146`). Everything else is a per-DAO **module** under membership-models: registered on the Token (`register_module(kind, address, non_voting)`, one module per kind, `KindTaken`), minting only within a mint allowance (`increase_mint_allowance`, spent per mint, `AllowanceExceeded`), and, apart from the `claims` module, minting only once the Token is Live. `circle` is already a built-in kind (`contracts/common/src/modules.rs`). There is no platform minter.
- Shipped on `main` (checked 2026-11-18 at 8ffc2ca): Token allowances and registry; Manager `create_module` / `predict_module_address` / `module_count`; the module trait `DaoModuleApi` with `launch`, `handoff`, and `renewal_keys` (`contracts/common/src/clients.rs:72`); the three membership switches, `dao_transfer`, `set_transfer_agent`, and `agent_transfer` (`contracts/token/src/contract.rs:123-246`). This plan's `DaoModule` means that trait.
- Storage diet rules (docs/STORAGE_DIET.md, docs/TTL_ECONOMICS.md): one persistent entry per member, not per month; every key is in the DAO renewal sweep; no loops over members in one call (400 footprint entries per tx on testnet).
- Payment assets are Stellar asset contracts (SEP-41). `approve(from, spender, amount, expiration_ledger)` overwrites and expires silently.
- Pre-mainnet: breaking changes are fine; testnet is redeployed fresh.
- Everything display-worthy is an event; the indexer (Goldsky → Postgres → Next.js) is a read cache.

## Premises

Revised by the CEO review (2026-10-13); the decision rows are in the CEO Review ledger.

1. VSLA model with **two pots** (CEO-1): members' savings, repayments, and interest live in the Circle pot and come back at share-out by right; the DAO Treasury keeps every other DAO fund and can donate into the pot but never withdraw. Nothing rotates.
2. Loans are ordinary Governor proposals (CEO-4): the Treasury calls `circle.disburse`, which enforces the cap and pays from the pot.
3. Badge = the DAO token, one per member, minted by the Circle on `join` within the mint allowance the DAO grants. Stamps = a non-voting per-member record of paid cycles inside the Circle; they drive the cap, the share-out, and the passbook. Voters and savers are kept the same by the savings-only preset and locked tokens (SC-1 to SC-5).
4. Enforcement is a savings-backed cap plus forfeit: the cap is `k × (borrower's paid stamps in the open period) × dues − outstanding`, a loan is due before the period closes, a member with an open loan cannot claim, and a defaulter forfeits every unclaimed stamp. Governance sets `k` and can grant a one-loan override (RD-3). Guarantor pledges are deferred (RD-2).
5. Members pay themselves with `pay_dues`; automatic collection is deferred (RD-1). Each payment carries a governance-set social part for the Treasury (CEO-3).
6. One payment asset per Circle; fixed dues and social fee per cycle, changed by governance between cycles.

## Cross-Model Perspective

An independent reviewer read a summary of the design on 2026-10-13, before membership-models shipped. Its cold read, kept as history:

- Coolest version: "The passbook is the credit line, and the badge shows it." Cap loans at `k × paid_stamps × dues` (CARE's rule is 3× savings), forfeit savings on default, add `guarantee(loan_id, guarantor)` so a member pledges part of their share-out behind another's loan.
- What excites the owner: "give loans to members especially when they aren't able to obtain loans via traditional banks." The ledger is a means; credit access is the point.
- 50% already built: `Marketplace.buy_primary` (pay the Treasury, then `token.mint` under `authorize`) is `join()` almost verbatim; the Minter's per-token persistent keys with `extend_persistent` are the stamp pattern; `Treasury.execute` already dispatches `circle.open_loan` as a proposal action with no Treasury change.
- Challenged premise 4 (High): "no collateral" is wrong for a VSLA; the member's own savings back the loan. The owner accepted the revision.
- Recommendation: build the stamp bitmap and the `open_loan` cap first.

Where this design differs: stamps are not pushed into Metadata traits (that needs a Circle-writable trait path in Metadata; deferred to a later release), and the bitmap starts at the member's joining cycle, not the circle's start.

## Approaches Considered

### Approach A: Passbook Circle (minimal)
One contract with join, pay_dues, capped open_loan, repay; a bitmap passbook; indexer rows and a Circle tab. Share-out deferred, so forfeit is only a recorded status. Ruled out by the owner: the forfeit has to be real money.

### Approach B: Full VSLA cycle (chosen)
Approach A plus periods with a funded share-out claimed per member, forfeited stamps excluded, interest per loan, guarantor pledges, suspend/remove, and permissionless allowance collection.

### Approach C: Marketplace-as-dues
Monthly primary listings as dues, tokens as stamps, no contract changes. Ruled out: every stamp is a vote and the cap is advisory, which breaks premises 3 and 4.

## Recommended Approach

### Sequencing (SEQ-1)

Met on 2026-11-18: membership-models and the membership switches have shipped. Originally: no Circle work starts until membership-models ships as currently planned (its Phases 1–4). By then the Token registry and allowances, Manager `create_module` / `predict_module_address` / `module_count`, the `DaoModule` trait (`launch`, `handoff`, `renewal_keys`), the registry-driven renewal sweep, and the §7 indexer (`dao_circles`, registration-windowed `manager.module_events`) all exist. This plan does not amend membership-models; the Token and Manager additions below (locked tokens) are a follow-on wave on top of it.

### Two pots (CEO-1, CEO-3)

```
  member pays dues ─┬── savings part ──────────────► CIRCLE POT (members own it, pro-rata by stamps)
                    │                                 in:  savings, repayments, interest, donations
                    │                                 out: loans (DAO vote), share-out (by right)
                    └── social part (default 0) ───► DAO TREASURY (the DAO's own money)
                                                      in:  social part, auction / pool / claim fees, donations
                                                      out: any passed proposal (emergency grants, ...)
  Treasury ──donate──► Circle pot      (never the other way: no proposal can withdraw savings)
```

- **The Circle pot** holds the savings part of every payment, loan repayments with their interest, and donations. Money leaves it only as a loan the DAO voted (`disburse`) or as a member's share-out claim. There is no admin withdrawal, no `fund_share_out`, no settlement, and no `sweep_residual`.
- **The Treasury** keeps everything else the DAO owns. `pay_dues` sends the governance-set `social_fee` (default 0) to the Treasury in the same call; emergency grants are ordinary Treasury proposals.
- **Treasury into the pot:** `donate(from, amount)` (anyone; the Treasury by proposal) adds to the pot and is shared out with the period. Lending capital into the pot with repayment to the Treasury was part of the CEO-1 answer; its loss-priority rule is open (CEO-5, Open Questions), so v1 ships `donate` only.

### Module shape

A new crate `contracts/circle`: a per-DAO module of kind `circle`, `non_voting = false` (it never holds NFTs; it mints them straight to members).

**Attaching a Circle to a live DAO is one proposal with three actions** (membership-models §2, §5):

1. `manager.create_module(token, circle, CircleConfig, expected_n)`: deploys the registered `circle` implementation at `predict_module_address(token, circle, n)`; the Token is Live, so the Manager immediately calls the Circle's `DaoModule::launch(treasury, open)` and it is Live with the Treasury as admin. A stale `expected_n` reverts the whole proposal (`StaleModuleIndex`).
2. `token.register_module(circle, <address>, false)`.
3. `token.increase_mint_allowance(<address>, N)`: the number of badges the DAO will issue through the Circle.

A savings-only DAO (SC-1) gets its Circle at creation instead: `create_dao` with a `ModuleSpec::Circle(CircleConfig)` (a new `ModuleSpec` variant), launched by `launch_dao` with the other modules. `join` refuses before the Token is Live (`NotLive`).

**The allowance is the membership cap.** `join` mints through `token.mint(circle, member)`, spending one unit; at zero the Token refuses with `AllowanceExceeded` and the whole `join` reverts, dues included. The Circle tab shows "N badges left"; raising it is a proposal.

**Upgrades and admin** follow every module: `common::upgrade`, admin = launch admin in Setup and the Treasury once handed over, destinations limited to Manager-approved `circle` hashes. Because the Circle now custodies the members' pot (CEO-1), that upgrade path is what members trust: a DAO vote to a hash the platform approved. SECURITY_MODEL states this.

**One Circle per DAO** (`KindTaken`). `payment_asset`, `cycle_secs`, `start_at`, and `cycles_per_period` are immutable. Replacing a Circle is a wind-down: pause it, let loans close or default and members claim, then `unregister_module(old)` and attach the new one. Unregistering earlier would hide the old Circle's later events (the indexer drops a module's events after `ModuleUnregistered`).

**Blast radius.** A Circle bug can mint up to its remaining allowance and can lose the pot. Both are bounded by the DAO's choices: the allowance it granted and the hashes it upgrades to.

### Membership: an address, a badge, and locked tokens (SC-1 to SC-5)

`Member` is keyed by the member's address; the badge is a DAO token. Who votes matters because every loan is a full DAO vote (CEO-4), so the plan makes voters and savers the same people:

- **Savings-only DAO preset (SC-1, G1).** A creation preset where the Circle is the DAO's only module with a mint allowance and founders join through the Circle (no founder batch mint). No custody modules are registered in the preset. The preset fixes `proposal_threshold = 1` so any member can propose their own loan (S1-2).
- **Locked tokens and membership switches, settings for any DAO (SC-3, SC-5).** `docs/designs/locked-tokens.md` owns the rule; this is a summary. `InitialDaoConfigValues.token_settings: TokenSettings { transfers_locked, members_only_delegation, dao_recovery }`, all off by default, each changeable by proposal in either direction (by the launch admin before launch). On a locked token a transfer succeeds only through a DAO-controlled path:
  1. out of DAO custody: `from` is the Treasury or a registered `non_voting` module (auction settlement, pool sale, `sweep_pool`);
  2. back to the DAO: `to` is the Treasury (a member gives up membership);
  3. a DAO-approved transfer: `transfer_from` with the Treasury as spender, after the holder `approve`d the Treasury for that token (holder consent plus a proposal);
  4. a DAO move: `dao_transfer(token_id, to)`, admin only, only while `dao_recovery` is on (on locked and unlocked tokens alike), taking the token from its current owner, never from or into a module (event `DaoTransfer`);
  5. a transfer agent: `agent_transfer(agent, from, to, token_id)`, which requires `agent` to be a registered module the DAO named with `set_transfer_agent` (the Circle), `agent` authorised and `from` authorised (event `AgentTransfer`).

  Everything else fails with `TransfersLocked`: holder-to-holder transfers, a holder's `approve` / `approve_for_all` to anyone but the Treasury, and Marketplace secondary `list`. With `members_only_delegation` on, a holder can delegate only to themselves or to another voting member (`DelegateNotMember`).
- **Changing address (SC-2).** `circle.move_membership(old, new)`, signed by both, re-keys the `Member` record (stamps, window, open loan, last claimed period), replaces the address in its `MemberPage`, updates the open `Loan.borrower`, and calls `token.agent_transfer(circle, old, new, token_id)` (the attach proposal also runs `token.set_transfer_agent(circle, true)`). `new` must have no `Member` record. Event `MembershipMoved`.
- **Lost keys (SC-4).** Members first rotate signers on the same address (classic account signers, contract-wallet key rotation). If that is impossible, a proposal runs `token.dao_transfer(token_id, new)` (recovery must be on; the same proposal may turn it on) plus `circle.recover_membership(old, new)` (Treasury-auth, same re-keying as `move_membership`). The same `dao_transfer` power can recall a badge: SECURITY_MODEL states it, and the web flags every proposal containing `dao_transfer` or turning recovery on.
- **Residuals, accepted.** Unless the DAO turns on `members_only_delegation` (the savings-only preset does), a holder can delegate their vote to anyone (the web shows delegations). Left, Removed, and Defaulted members keep their badge unless the DAO moves it with `dao_transfer`.

**Admission (S3-1).** Joining needs the DAO's say: a proposal publishes an intake round with `circle.set_intake(root, tree_uri)` (one live round; a new round replaces it), and `join(member, proof)` verifies the member's leaf with the ClaimMinter leaf and proof format (amount fixed at 1). A savings-only DAO's founders come from the round in its `CircleConfig`. The web fetches `tree_uri` and recomputes the root before offering `join`.

`join` refuses an address that already has a `Member` record unless its status is Left (then it reactivates the record without a second badge). A Removed address comes back only through `reinstate`. Whether `join` mints for an address that already holds a badge is Open Question 2.

### Entry points

```text
join(member, proof)                            member auth; Live only; leaf in the live intake round (NotInRound); pays savings part to the pot and social part to the Treasury; mints the badge (spends 1 allowance); writes Member, appends MemberPage
pay_dues(member)                               member auth; pays the current cycle (savings part to the pot, social part to the Treasury)
donate(from, amount)                           from auth; adds to the pot (shared out with the open period)
disburse(borrower, principal, due_at) -> u64   Treasury auth (a loan proposal's action); enforces the cap; pays the borrower from the pot
repay(payer, loan_id, amount)                  anyone; pays the pot; closes the loan at zero
mark_default(loan_id)                          anyone, after due_at + grace; Loan and Member become Defaulted; forfeits
close_period(p)                                anyone, after period p ends + grace, p − 1 closed, and slot(p).open_loans == 0; payout = slot(p).cash
claim_share(member, p)                         member auth; pays payout × stamps / total_stamps
move_membership(old, new)                      old + new auth; re-keys the member and moves the badge (SC-2)
recover_membership(old, new)                   Treasury auth; re-keys the member after a dao_transfer (SC-4)
leave(member)                                  member auth; no open loan; status Left
suspend(member) / remove(member) / reinstate(member)       Treasury
set_member_cap_override(member, amount) / clear_member_cap_override(member)   Treasury (RD-3)
set_intake(root, tree_uri)                     Treasury (S3-1); event IntakeRoundSet{round, root, tree_uri}
set_dues / set_social_fee / set_cap_multiplier / set_interest_bps / set_grace / set_max_loan_bps / pause / unpause   Treasury; dues and social fee apply from the next cycle, max_loan_bps from the next period
launch(treasury, open) / handoff(treasury)     DaoModule, Manager-only
renewal_keys(cursor, limit)                    DaoModule, read-only
upgrade / migrate / version / wasm_hash / storage_version  common::upgrade, Manager-approved `circle` hashes
```

Deferred (TODOS.md): `collect` (RD-1), `pledge` / `withdraw_pledge` (RD-2).

### Loans and the cap (CEO-4, RD-2, RD-3)

A loan is a Governor proposal with one action, `circle.disburse(borrower, principal, due_at)`, executed by the Treasury; the Circle pays the borrower from the pot. Latency is the DAO's Governor settings (each delay 300 s to 30 days).

Cap, evaluated at execution: `principal ≤ k × open_stamps(borrower) × dues − outstanding(borrower)`, where `open_stamps` is the borrower's paid stamps in the open period. With an override set by a prior action in the same proposal: `principal ≤ override − outstanding`, consumed by that `disburse`. Every loan, override included, is also bounded by the loan ceiling (S3-2, S3-3): `principal ≤ max_loan_bps × slot(open).cash` (default 2,500 = 25%), else `LoanTooLarge`; `set_max_loan_bps` takes effect when the next period starts, so one proposal cannot raise the ceiling and drain the period. `disburse` also refuses when the open period's cash (`slot(open).cash`) is below `principal` (`PotTooLow`). `due_at` must fall on or before the open period's last cycle. Interest is flat: `outstanding = principal + principal × interest_bps / 10_000` at disbursement, and repayments go to the pot, so interest is the members' return. A member with an open loan cannot claim any share-out until it is repaid.

The "Request a loan" draft reads the chain, shows the live cap, the pot's free cash, and the latest allowed `due_at`, and warns when the vote would end after the period closes.

**Trustlines (S2-1).** A member must hold a trustline for the payment asset: `join` moves their savings, so it fails without one. `join`, `disburse`, and `claim_share` call the asset with `try_transfer` and turn a failure into `NoTrustline`; the loan draft and the claim button check the trustline before signing.

Who bears a loss: the forfeit recovers the defaulter's own savings in the pot; the rest of a defaulted principal reduces the pot, and so every other member's share-out. `k`, interest, and the override are the group's levers.

### Periods, share-out, and forfeit (S1-1: the period ring)

Period `p` covers cycles `[p × cycles_per_period, (p + 1) × cycles_per_period)`; `cycles_per_period ≤ 64`. Only three periods are ever live: the open one, the closing one, and the last claimable one. They live in a fixed ring of three slots inside `Config`, `slot = p % 3`, each `{p, total_stamps, open_loans, cash, payout, claimed, closed}`. There are no persistent per-period keys.

```
 money in/out                    slot it touches
 pay_dues / join (savings part)  the slot of the cycle being paid (always the open period)
 donate                          the open slot
 disburse                        the open slot: cash -= principal, open_loans += 1 (PotTooLow if cash < principal)
 repay                           the loan's slot while it is not closed; otherwise the open slot
 close_period(p)                 payout = slot(p).cash (an exact snapshot of p's own money)
 claim_share(member, p)          slot(p).claimed += share
 new period q starts             slot(q) is reused: if it held q-3, that period expires and its
                                 payout - claimed moves into slot(q).cash; if it held an unclosed
                                 period, PeriodBacklog
```

`close_period(p)` (anyone) requires the period's last cycle plus `grace_secs` to have passed, `p − 1` closed, and `slot(p).open_loans == 0` (overdue loans are first defaulted by anyone calling `mark_default`). It sets `payout = cash`. The whole of the period's own money is shared out, as in a VSLA.

`claim_share(member, p)` requires `p` closed and still in its slot, the member not Defaulted, and no open loan; it pays `payout × stamps_in_p / total_stamps` and advances `last_claimed_period`. Claims go in order, skipping periods that have expired. The claim window therefore runs from `close_period(p)` until period `p + 3` starts, about one period after close. A share not claimed by then rolls into the open period's cash. With `total_stamps = 0` the payout rolls over the same way. Integer-division dust stays in the slot and rolls over on expiry.

**PeriodBacklog.** If period `p − 1` is still unclosed when `p + 2` would start (an overdue loan nobody defaulted for two whole periods), entry points that need the new slot refuse with `PeriodBacklog` until someone calls `mark_default` and `close_period`. The web shows the overdue loan and offers both calls.

Forfeit is stored in the bitmap: `mark_default` clears the defaulter's paid bits for every unclaimed cycle and subtracts the counts from each affected live slot's `total_stamps` (a closed slot's `payout` is unchanged, so the remaining members' shares grow). Repaying after default closes the loan but does not restore stamps.

### Member status

| Status | Entered by | pay_dues | borrow | repay | claim_share | move | Effect on entry |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Active | `join`, `reinstate`, `join` of a Left address | yes | yes | yes | yes | yes | none |
| Suspended | `suspend` (Treasury) | yes | no | yes | yes | yes | none; `reinstate` returns to Active |
| Defaulted | `mark_default` | no | no | yes | no | yes | all unclaimed stamps forfeited (bits cleared) |
| Left | `leave` (no open loan) | no | no | yes | yes | yes | record kept; `join` reactivates it |
| Removed | `remove` (Treasury) | no | no | yes | yes | yes | `join` refused; only `reinstate` reopens |

None of these touch the badge or its vote; only `dao_transfer` does.

### Storage (storage-diet shape)

| Key | Class | Contents | Renewed by |
| --- | --- | --- | --- |
| `Config` | instance | treasury, token, payment_asset, manager, dues + social_fee (with pending values and effective cycle), max_loan_bps (with pending value and effective period), intake round {round, root, tree_uri}, cycle_secs, start_at, cycles_per_period, k, interest_bps, grace_secs, paused, and the period ring: 3 slots × {p, total_stamps, open_loans, cash, payout, claimed, closed} (~240 B) | every entry point |
| `LoanCount` | instance | next loan id | every entry point |
| `Member(Address)` | persistent | token_id, status, window_start_cycle, `paid: u128` (forfeits clear bits), open_loan: Option<u64>, last_claimed_period, cap_override | touch + sweep |
| `MemberPage(u32)` | persistent | up to 64 member addresses in join order (`move_membership` replaces in place) | touch + sweep |
| `Loan(u64)` | persistent | borrower, principal, interest_bps, outstanding, opened_cycle, period, due_at, state; deleted when closed, kept while Defaulted | touch + sweep |
| Token `Settings`, `TransferAgents` | instance (Token) | the three switches (`TokenSettings`) and the transfer-agent list, owned by `locked-tokens.md` | Token instance |

The bitmap is a sliding window of 128 cycles that slides to the member's oldest unclaimed period; if a payment cannot fit, `ClaimFirst`. `renewal_keys(cursor, limit)` walks `Config`, `LoanCount`, every `MemberPage` and the `Member` entries it lists, `Loan(0..LoanCount)` skipping deleted ids, and reports the payment asset as a held balance (the pot). The membership-models R3 e2e (listed keys against a ledger scan) runs for the Circle.

### Events

Module system: `ModuleCreated`, `ModuleRegistered`, `MintWithMinter`, `MintAllowanceChanged`. Token (`locked-tokens.md`): `TransfersLockChanged`, `MembersOnlyDelegationChanged`, `DaoRecoveryChanged`, `TransferAgentChanged`, `AgentTransfer{agent, from, to, token_id}`, `DaoTransfer{from, to, token_id, changed_by}`, and `settings` in the Token's initialisation event. Circle: `CircleLaunched`, `Joined{member, token_id, cycle}`, `DuesPaid{member, cycle, savings, social}`, `Donated`, `LoanDisbursed{loan_id, borrower, principal, interest_bps, due_at}`, `Repaid`, `LoanClosed`, `LoanDefaulted`, `MemberStatusChanged`, `MembershipMoved{old, new, by}`, `DuesChanged`, `SocialFeeChanged`, `CapChanged`, `InterestChanged`, `GraceChanged`, `Paused`, `Unpaused`, `CapOverrideSet`, `CapOverrideCleared`, `MaxLoanChanged`, `IntakeRoundSet{round, root, tree_uri}`, `PeriodClosed{p, payout, total_stamps}`, `ShareClaimed`, `PeriodExpired{p, rolled_over}`. Error block: to be assigned (7000-7999 is fully allocated; see [SECURITY_MODEL](../SECURITY_MODEL.md#error-codes)).

`pause` blocks `join`, `disburse`, and `donate`; dues, repayments, claims, and moves keep working. It exists for the wind-down before a replacement and for `launch(open = false)`.

### Indexer, database, web

- Goldsky: `dao_circles` and the `circle` role come from membership-models §7. This plan adds the Circle's and the Token's new events to `packages/goldsky/src/contract-events.mjs`, one fixture per event in `test/every-event.test.mjs`, and feed sentences.
- A new migration after the latest (today `0017_sale_gates.sql`), `00NN_circle_views.sql`, joined to `manager.module_events`: `circle_members`, `circle_payments`, `circle_loans`, `circle_periods`, `circle_claims`; the Token's switches, transfer agents, and `DaoTransfer` rows come from `locked-tokens.md`'s token views.
- Feed sentences: "Ama paid dues for October (stamp 14)", "The DAO lent Kofi 300 USDC from the circle, due 15 Jan", "Kofi repaid 100 USDC", "Period 1 closed: 1,200 USDC to share", "Ama moved her membership to a new wallet", and a prominent "The DAO moved a membership badge" for every `DaoTransfer`.
- Web: the Circle tab (pot, free cash, your passbook stamp strip, members, loans, badges left), "Pay dues", "Claim share", "Move my membership", the loan draft with the live cap, the attach draft, and in the create flow a "Locked membership" toggle and a "Savings circle" preset. Built from `apps/web/src/components/ui` primitives per DESIGN.md.

## Pilot and partners (2026-11-18)

**Why now.** The Circle's code dependencies have shipped, but nobody has yet shown that a real savings group will run its money through a tribe. The idea-validation pass (2026-10-15) said to prove that by hand before building: the onboarding wall (a wallet per member, XLM for fees and reserves, a USDC trustline, cash or mobile money in and out) sits outside the contract and may decide everything.

**Partners.** The pilot needs a partner with direct access to savings groups and their organisers. A first conversation with one took place on 2026-11-18. Partner terms are agreed outside this document.

**Pilot shape (proposed, to agree with the partner):**

| Item | Proposal |
|---|---|
| Circles | 1 to 5 groups that already save together, have a treasurer or organiser, and have members with smartphones who are willing to hold USDC |
| Product | Manual first: a tribe with locked membership and members-only delegation; dues as transfers to the treasury, loans as proposals, a shared passbook sheet, share-out by one proposal. Move a circle onto the Circle contract only once Wave 2 exists and the group wants it |
| Length | Three monthly cycles minimum, so on-time payment and one loan can be observed |
| Cost to the circle | Free during the pilot. The written pilot terms say what is free, for how long, and what comes after (creation fee and managed renewal at most; never a cut of savings, RV-2) |
| What we learn | Can members get USDC in and out? Do they pay on time? Does a loan go out and come back? Which step needed a person to help? |
| Go | A circle completes three cycles with most members paying on time, or an organiser asks to bring another group |
| Pivot | Groups want the shared passbook but not on-chain money: a read-only ledger product |
| Stop | Every group stalls on wallets or cash-out and the on-ramp would have to be built first |

## Open Questions

1. Arrears: can a member pay a missed cycle later? v1 pays the current cycle only.
2. `join` for an address that already holds a badge: mint anyway or skip? Same as membership-models Open Question 2.
3. Launch defaults: `k`, `interest_bps`, `grace_secs`, `cycles_per_period = 12`, `social_fee = 0`.
4. CEO-5: Treasury capital lent into the pot (part of the CEO-1 answer): when loans default, who loses first, the members' payout or the Treasury's capital, and when can the Treasury take it back? v1 ships `donate` only.
5. Should a share-out keep a governance-set fraction in the pot for the next period's loans, instead of sharing out the whole free pot?

## Success Criteria

- A savings-only, locked DAO is created with a Circle; five wallets join, pay three cycles; one is voted a loan at the cap and one above it fails; the loan is repaid with interest into the pot; one member defaults; `close_period` shares out the period's own cash, pro-rata, excluding the defaulter; every step appears in the feed.
- **Two pots hold:** no Treasury proposal can move pot funds (only `disburse` and claims move them); `pay_dues` with `social_fee > 0` sends exactly that part to the Treasury.
- **Locked tokens hold** (full criteria in `locked-tokens.md`): on the savings-only, locked DAO, holder-to-holder `transfer`, `approve` to a non-Treasury spender, and Marketplace `list` fail with `TransfersLocked`; `move_membership` moves the record and the badge together through `agent_transfer`; `dao_transfer` plus `recover_membership` recover a lost-key member when recovery is on and fail with `RecoveryOff` when it is off.
- **The allowance holds:** with an allowance of 5, the sixth `join` fails with `AllowanceExceeded` and no dues move.
- `cargo test -p circle` covers cap, override, interest, forfeit, close, claim, and slot-reuse arithmetic; `dao-e2e` runs a full period.
- **Overlapping periods stay exact:** p+1 dues and a p+1 loan before `close_period(p)` leave payout(p) equal to p's own savings plus repayments, to the unit; a share unclaimed when p+3 starts rolls into the open period; `PeriodBacklog` fires when p-1 is unclosed as p+2 starts.
- **Renewal:** `renewal_keys` matches a ledger scan (R3 e2e), including a second `MemberPage` and a deleted loan id.

## Distribution Plan

Contracts ship through the existing path: WASM in `releases/contracts.json`, the `circle` implementation registered in the Manager registry, the Token and Manager upgraded for locked tokens, testnet redeployed fresh. Web and database ship through the existing pipeline (the `00NN_circle_views.sql` migration, Goldsky regenerate and redeploy via `goldsky turbo` after emptying the landing tables).

## Next Steps

All of this starts after membership-models Phases 1–4 ship (SEQ-1). One PR per wave:

0. **Pilot first (2026-11-18):** run one to five founding circles by hand on today's tribe features (see Pilot and partners) and decide go, pivot, or stop before Wave 2.
1. **Wave 1, locked tokens: shipped (PR #45, #46). The Circle adds only:** `ModuleSpec::Circle` (so `transfer_agents` can name `circle` at `create_dao`) and the savings-only preset validation (locked, members-only delegation, the Circle as the only module with an allowance).
2. **Wave 2, Circle contract:** the Assignment first; then `join`, `pay_dues`, `donate`, `disburse` with the cap and override, `repay`, `mark_default`, statuses, `close_period`, `claim_share`, the period ring, `move_membership`, `recover_membership`, `DaoModule`; unit tests and dao-e2e (attach after launch, savings-only creation, full period, allowance cases, R3 renewal scan).
3. **Wave 3, indexer and database:** Circle decoder entries and fixtures, the `00NN_circle_views.sql` migration, feed sentences.
4. **Wave 4, web:** Circle tab, drafts, create-flow toggle and preset; attach a Circle to one testnet DAO and run the success-criteria script.

## The Assignment

Before any contract code, write the share-out and loan-cap arithmetic as a hand-computed table plus a pure arithmetic test that stays red until the contract exists (`dao-e2e` drives deployed contracts, so it comes later): five members, twelve cycles, one default at cycle seven, one loan at the cap and one with a cap override, both with interest, a social fee of 10%. Compute every payout by hand and assert it. If the table is hard to fill in by hand, the rules are too complicated for a group to trust.

## CEO Review (2026-10-13)

This review read the plan before membership-models shipped; its findings and reality rows record that state.

### 0A. Premise challenge

- **Real problem:** a savings group with no bank needs (1) its savings to be safe and come back to the members, and (2) credit when a member needs it. The plan delivers (2) with a capped, voted loan. It does not deliver (1): see CEO-1.
- **Do nothing:** Tribe Builder stays an auction/claim-list DAO factory; savings groups keep paper ledgers or app ledgers (DreamSave, Ledger Link) with no shared custody guarantees.
- **Finding CEO-1 (critical): members' savings are not theirs.** Premise 1 puts every member's dues in the DAO Treasury. The Treasury pays out whatever any passed proposal says, so (a) a majority can vote the pot to anything, and (b) a member gets their savings back only if a `fund_share_out` proposal passes; the plan explicitly lets a period "settle" claimable at zero when that vote never comes ("Periods, share-out, and forfeit"). In a real VSLA the share-out is the members' right, not a vote. A savings product where getting your own money back depends on a vote is not a savings product.
- **Finding CEO-2 (high): "emergency" loans take days.** Every loan is a full proposal: voting delay + voting period + queue delay, each 300 s to 30 days (`contracts/governor/src/contract.rs:402-420`), shared with every other proposal type, so a DAO cannot have fast loans and slow upgrades. The owner chose "Full DAO vote" before the cap existed; the cap now bounds what a fast path could lose. Reopened on changed assumptions, asked after CEO-1 because the answer depends on where the pot lives.

### 0B. Existing code leverage and reality rows

| Sub-problem | Reuse |
|---|---|
| Module creation, registration, allowance, upgrade | membership-models §1–§2: `register_module`, `increase_mint_allowance` (landed, `contracts/token/src/contract.rs:159,211`); `create_module`, `DaoModule` (not landed) |
| Pay-then-mint `join` | `Marketplace.buy_primary` shape (`contracts/marketplace/src/contract.rs:145` at 248d7a5) |
| Paged keys for renewal | Marketplace `PoolStock(pool_id, page)` pattern (membership-models §4, R8) |
| Escrow held by a module | ClaimMinter per-list escrow, release, and refund (membership-models §3) |
| Indexer allowlist and identity | membership-models §7 `dao_circles`, `manager.module_events` |

| Premise | Claim | Receipt | Verdict |
|---|---|---|---|
| P-1 | `circle` is a built-in module kind | `contracts/common/src/modules.rs:17,46` | verified |
| P-2 | one module per kind | `contracts/token/src/contract.rs:229` (`KindTaken`) | verified |
| P-3 | only `claims` mints before launch | `contracts/token/src/contract.rs:729` | verified |
| P-4 | at most 16 modules | `contracts/common/src/modules.rs:11` | verified |
| P-5 | `create_module` / `DaoModule` / `renewal_keys` exist | `grep` over `contracts/` finds only a doc comment (`contracts/token/src/contract.rs:202`) | false today (planned) |
| P-6 | a failing proposal action reverts the whole execution | `contracts/treasury/src/contract.rs` `execute` doc (at 248d7a5, line ~130) | verified |
| P-7 | the indexer drops a module's events after `ModuleUnregistered` | membership-models §7 only | unverified (design) |
| P-8 | Governor delays are 300 s to 30 days each | `contracts/governor/src/contract.rs:402-420`, `configs/testnet-builder-dao.json:2` | verified |
| P-9 | baseline migrations end at `0009_app_views.sql` | `ls db/migrations` | verified |


### 0C. Dream state

```
  CURRENT STATE                      THIS PLAN                          12-MONTH IDEAL
  Builder DAOs join by auction,  ->  a Circle module: dues, stamps,  ->  a savings group runs its whole
  claim list or pool; savings        capped voted loans, pledges,        year on a tribe: members cash in
  groups are not served; no          share-out, all in the feed;         and out through local anchors,
  member-owned pot                   pot in the DAO Treasury             savings are member-owned and come
                                                                         back automatically, small loans
                                                                         land in minutes, and the passbook
                                                                         is a portable credit record
```

The plan moves towards the ideal on loans and the passbook; it moves away from it on custody (CEO-1) and loan speed (CEO-2).

### Decision ledger

| ID and owner | Contract and evidence | Current | Proposed | Status | Exact approval and scope |
|---|---|---|---|---|---|
| CEO-1 (owner) | Premise 1; Module shape "What the Circle can and cannot touch"; Periods "settles ... including nothing" | Two pots: the Circle holds the members' pot (savings part of dues, repayments, interest, forfeits) and returns it at share-out by right; the Treasury keeps all DAO funds and may donate or lend into the pot, never withdraw; `fund_share_out`, settlement, and `sweep_residual` are removed | (approved) | approved | D2 answer (2026-10-13): "Two pots: members own the Circle pot (recommended)"; scope: custody and share-out only; loan approvers (CEO-4) and social fund (CEO-3) stay separate |
| CEO-3 (owner) | VSLA social fund; Open Question 5 (emergency grants) | Each payment = savings part (Circle pot) + governance-set social part (default 0) sent to the Treasury by `pay_dues`/`collect`/`join`; emergency grants are ordinary Treasury proposals | (approved) | approved | D3 answer (2026-10-13): "Social part goes to the Treasury (recommended)"; scope: payment split + grants path only |
| CEO-4 (owner) | Premise 2; Governor is token-weighted over every holder; Governor delays 300 s–30 days each (`contracts/governor/src/contract.rs:402-420`); CEO-1 makes the pot the members' | Every loan is a Governor proposal; the Treasury executes `circle.disburse(borrower, principal, due_at)`, which enforces the cap, pledges, and forfeit rules and pays from the Circle pot | (approved) | approved | D4 answer (2026-10-13): "full dao vote. but arent are circle members dao members and vice versa?"; scope: loan approval path only. Owner's premise recorded: Circle members ⊆ DAO members always; DAO members ⊆ Circle members only in a savings-only DAO (see Proposed scope candidate SC-1) |
| CEO-2 (owner) | Premise 2; Governor delay bounds | Every loan is a full proposal | merged into CEO-4 | approved (via CEO-4) | D4 answer (2026-10-13): full DAO vote; loan latency is the DAO's Governor settings |
| SC-1 (owner) | D4 reply: Circle members ⊆ DAO members, not the reverse; drift G1 other ways in, G2 transfers, G3 removed/defaulted keep badges, G4 token weight | G1: a savings-only DAO preset (the Circle is the only module with a mint allowance; founders join through the Circle; no custody modules in the preset; a general Manager refusal was superseded by SC-5). G2: a Token creation flag `transfers_locked` that blocks `transfer`, `transfer_from`, and approvals (a Token change, coordinated with membership-models). Residuals accepted: delegation still moves votes by the holder's choice (web shows it); Left/Removed/Defaulted members keep their badge and vote | (approved) | approved | D6 answer (2026-10-13): "G1: savings-only DAO preset (recommended), G2: locked badges (also recommended with A)"; G3 (recall) not selected → NOT in scope |
| RD-1 (owner) | 0G scope reduction; Premise 5; `collect` entry point | v1 members pay with `pay_dues` only; `collect` and the approve-with-expiry flow are deferred to TODOS.md | (deferred) | deferred | D7 answer (2026-10-13, asked again after a dismissal): "Defer to TODOS.md (recommended)" |
| RD-2 (owner) | 0G scope reduction; Pledges section; binding full-cycle decision (2026-10-12) | v1 cap = k x borrower's own open-period stamps x dues - outstanding; `pledge`, `withdraw_pledge`, `pledges_in`/`locks_out`, and guarantor forfeit deferred to TODOS.md | (deferred) | deferred | D11 answer (2026-10-13): "Defer pledges to TODOS.md (recommended)" |
| RD-3 (owner) | 0G scope reduction; cap override paragraph; Premise 4 exception path | `set_member_cap_override` / `clear_member_cap_override` stay in v1 (cap = override + 0 pledges - outstanding while pledges are deferred) | (kept) | approved | D12 answer (2026-10-13): "Keep the override in v1 (recommended)" |
| RD-4 (owner) | 0G scope reduction; Lane C (indexer, DB, web) | Kept in v1, shipped as follow-up PRs after the contract | (kept) | approved | D13 answer (2026-10-13): "Keep in v1. We will only implement circles after membership models is shipped as planned right now so plan accordingly." |
| SEQ-1 (owner) | D13 answer: Circle implementation starts only after membership-models ships as currently planned | All Circle work (including locked tokens) waits for membership-models Phases 1-4; no parallel Lane A | (approved) | approved | direct owner instruction in the D13 answer; membership-models is not amended by this plan |
| S1-1 (Section 1, owner) | Periods: payout from the shared balance mixes overlapping periods | A fixed 3-slot period ring in `Config` (slot = p % 3), each slot {p, total_stamps, open_loans, cash, payout, claimed, closed}; payout(p) = slot cash at close; `disburse` draws only from the open slot's cash; a late repayment goes to the open slot; reusing a slot expires its period and moves its unclaimed money into the open slot; `PeriodBacklog` when p-1 is still unclosed as p+2 starts; persistent `Period` keys, `unclaimed_total`, and `expire_share` removed | (approved) | approved | D15 answer (2026-10-13): "Fixed 3-slot ring in Config (recommended)" |
| S1-2 (Section 1, owner) | CEO-4; Governor `proposal_threshold` absolute votes | The savings-only preset fixes `proposal_threshold = 1`; the borrower proposes their own loan from the loan draft; e2e proves a one-badge member can propose | (approved) | approved | D16 answer (2026-10-13): "Preset fixes the threshold at 1 (recommended)" |
| S2-1 (Section 2, owner) | Classic payment assets need a receiver trustline | `join` fails for a member without a trustline; `join`, `disburse`, and `claim_share` call the asset with `try_transfer` and map failure to `NoTrustline`; the loan draft and claim button pre-check the trustline; unit tests for NoTrustline on all three | (approved) | approved | D17 answer (2026-10-13): "Enforce at join, pre-check everywhere (recommended)" |
| S3-1 (Section 3, owner) | `join` admission | Merkle intake rounds: a proposal calls `circle.set_intake(root, tree_uri)` (one live round; a new round replaces it); `join(member, proof)` verifies the leaf with ClaimMinter's leaf and proof format (amount fixed at 1); the `Member` record marks a used leaf; founders of a savings-only DAO come from the round in `CircleConfig` at creation; web fetches `tree_uri`, recomputes the root before offering `join` | (approved) | approved | D18 answer (2026-10-13): "Merkle intake rounds" |
| S3-2 (Section 3, owner) | RD-3 override unbounded; simple-majority loans | `max_loan_bps` (default 2,500) bounds every loan, override included (principal ≤ max_loan_bps × open period cash; `LoanTooLarge`); the Treasury changes it by proposal (`set_max_loan_bps`, event `MaxLoanChanged`) | (approved) | approved | D19 answer (2026-10-13): "max_loan_bps but configurable via proposal"; when a change takes effect is S3-3 |
| S3-3 (Section 3, owner) | S3-2 configurable ceiling | `set_max_loan_bps` stores a pending value effective when the next period starts (like dues); a raise-override-disburse proposal fails with `LoanTooLarge`; unit test for it | (approved) | approved | D20 answer (2026-10-13): "From the next period (recommended)" |
| CEO-5 (owner) | CEO-1 answer included "donate or lend into the pot" | v1 ships `donate` only | loss priority and withdrawal rule for Treasury capital | unresolved | deferred to Open Question 4; verify before any lend entry point |
| OQ-1 (owner) | Open Question 1 | current cycle only | arrears flag | unresolved | Open Question 1 |
| OQ-2 (owner, with membership-models) | Open Question 2 | undecided | mint or skip for existing holders | unresolved | Open Question 2 |
| OQ-3 (owner) | Open Question 3 | undecided | launch defaults | unresolved | Open Question 3 |
| OQ-5 (owner) | Open Question 5 | whole period cash shared out | retain fraction | unresolved | Open Question 5 |
| SC-2 (owner) | SC-1 G2 (locked badges); owner (2026-10-13): "Someone might want to change their address. so locked badges are a problem in that scenario" | Locked badges stay; `circle.move_membership(old, new)` signed by both addresses moves the Member record, its open loan and locks, and the badge; plus governance recovery for lost keys | (approved) | approved | D8 answer (2026-10-13): "2 ( A + governance recovery )"; recovery's power is confirmed separately in SC-4 |
| SC-3 (owner) | D8 answer (2026-10-13): "I like locked tokens even for daos that don't have circle ... Someone shouldn't be able to sell their tokens unless DAO approves it ... this is part of dao creation config." | A Token creation setting, `transfers_locked`, available to any DAO (Manager `InitialDaoConfigValues` + web create flow). Locked badges change hands only through DAO-controlled paths. Sales: the holder `approve`s the Treasury, then a proposal moves the badge (holder consent plus DAO consent). Supersedes SC-1 G2 (which was circle-only). Owner of the Token/Manager change: membership-models | (approved) | approved | direct owner instruction in the D8 answer; exact transfer-path rule pending (SC-5) |
| SC-4 (owner) | SC-2 recovery needs the Treasury to move a locked badge without the holder's signature; the same power is the recall declined in SC-1 (G3) | Admin-only `dao_transfer(from, to, token_id)` on locked tokens (event `DaoTransfer`); a passed proposal may move any locked badge: lost-key recovery and, by the same power, recall. SC-1's "G3 not in scope" is superseded: recall is possible through `dao_transfer`, but there is no Circle-triggered recall. The web flags every proposal containing `dao_transfer`; SECURITY_MODEL states the power | (approved) | approved | D9 answer (2026-10-13): "Accept: the DAO can move a locked badge by proposal (recommended)". Superseded in detail by `locked-tokens.md`: `dao_transfer(token_id, to)` takes the current owner and works only while `dao_recovery` is on, on locked and unlocked tokens |
| SC-5 (owner) | SC-3; membership-models custody modules; Marketplace secondary `list` | On a locked token a transfer succeeds only if (1) the Treasury is the caller or spender (`dao_transfer`, or `transfer_from` after the holder approved the Treasury), (2) `from` is the Treasury or a registered `non_voting` module (auction settlement, pool sale), or (3) the spender is the registered `circle` module running a both-signed `move_membership`. Every holder-initiated transfer, including Marketplace secondary `list`, is refused (`TransfersLocked`). The savings-only preset (SC-1 G1) still registers no custody modules, but the Manager no longer refuses them on locked tokens in general | (approved) | approved | D10 answer (2026-10-13): "Rule by path: DAO, custody-out and Circle moves only (recommended)" |

CEO-5 and OQ-1, OQ-2, OQ-3, and OQ-5 stay unresolved and out of accepted work (see Open Questions). The question-by-question record of this review is kept outside the repository. The decision ledger above holds every decision with the owner's answer.

## CEO Review Outputs (2026-10-13)

### NOT in scope

Deferred (in TODOS.md):
- **Automatic dues collection (`collect`)** (RD-1, D7 "Defer to TODOS.md (recommended)"): allowances expire silently; v1 members self-pay.
- **Guarantor pledges** (RD-2, D11 "Defer pledges to TODOS.md (recommended)"): the most intricate rules; the cap and ceiling protect v1.

Rejected:
- **Circle-triggered badge recall (G3)** (D6): not selected. Superseded in effect by SC-4: recall is possible only through a DAO `dao_transfer` proposal.
- **Free transfers of locked badges** (D8): option C not chosen.
- **Members approve loans inside the Circle / tiered / committee** (D4): the owner kept the full DAO vote.
- **One pot in the Treasury** (D2): two pots chosen.
- **Gating the next period; persistent Period keys** (D15): the period ring chosen.
- **Open join; invitations by proposal** (D18): merkle intake rounds chosen.
- **Immutable or immediate loan ceiling** (D19/D20): configurable, effective next period.

### What already exists

| Need | Existing code | Reused? |
|---|---|---|
| Module creation, registry, allowance | Token registry + allowances (`contracts/token/src/contract.rs:147-290`, landed); Manager `create_module` / `DaoModule` (membership-models, not landed) | yes |
| Join intake proofs | ClaimMinter merkle leaf/proof (`contracts/minter`) | yes, extracted to `common::merkle` |
| Voting units across custody | Token `voting_holder` + registry non_voting moves | yes, unchanged |
| Indexer allowlist and identity | membership-models §7 `dao_circles`, `manager.module_events` | yes |
| Pending-value parameter changes | dues "apply from the next cycle" pattern | yes (social fee, max_loan_bps) |
| Voting invariant property test | `contracts/e2e/src/voting_invariant.rs` | yes, extended with locked paths |

### Dream state delta

After v1: a savings group can run a full year on Tribe Builder with member-owned savings returned by right, voted loans bounded by savings and a ceiling, a social fund for emergencies, closed membership by intake rounds, and badges that change hands only with the DAO. Still missing against the 12-month ideal: cash in/out through local anchors (not in scope), minute-scale loans (loans take the DAO's Governor delays), auto-collect and pledges (TODOS), a portable credit record beyond the feed.

### Error & Rescue Registry

| Codepath | Failure | Error | Rescued | User sees |
|---|---|---|---|---|
| `join(member, proof)` | not in round / already member / paused / not live | NotInRound, AlreadyMember, Paused, NotLive | Y (revert) | named reason |
| `join` | allowance used up | AllowanceExceeded (Token) | Y | "No badges left; ask the DAO" |
| `join` / `disburse` / `claim_share` | no trustline | NoTrustline (mapped via `try_transfer`) | Y | "Add a USDC trustline" |
| `pay_dues` | already paid / slot backlog / window full | AlreadyPaid, PeriodBacklog, ClaimFirst | Y | named reason; backlog banner offers default + close |
| `disburse` | over cap / over ceiling / low cash / late due date / status | CapExceeded, LoanTooLarge, PotTooLow, DueAfterPeriod, StatusBlocked | Y (proposal stays Queued, retriable) | draft pre-check; failed-execution notice |
| `close_period` | too early / open loans / prior unclosed / closed | NotEnded, OpenLoans, PriorOpen, AlreadyClosed | Y | overdue-loan list |
| `claim_share` | defaulted / open loan / expired / out of order | Defaulted, OpenLoan, Expired, ClaimOrder | Y | claim deadline shown |
| `move_membership` / `recover_membership` | new is a member / missing auth | AlreadyMember, auth | Y | named reason |
| Token locked paths | holder transfer, approve, Marketplace list | TransfersLocked | Y | resale hidden on locked DAOs |
| `dao_transfer` | recovery off / not admin | RecoveryOff, auth | Y | proposal draft blocks |

### Failure Modes Registry

```
  CODEPATH            | FAILURE MODE                         | RESCUED? | TEST? | USER SEES?            | LOGGED?
  --------------------|--------------------------------------|----------|-------|-----------------------|--------
  close_period        | payout mixes overlapping periods     | Y (ring) | Y     | exact payout          | PeriodClosed
  slot reuse          | period left unclosed 2 periods       | Y        | Y     | PeriodBacklog banner  | event on fix
  join                | strangers join                       | Y (round)| Y     | NotInRound            | -
  disburse            | majority drains a period             | Y (ceiling, next-period changes) | Y | LoanTooLarge | MaxLoanChanged
  disburse            | borrower can't receive asset         | Y        | Y     | NoTrustline           | -
  dao_transfer        | majority recalls a badge             | by design| Y     | feed: DAO moved badge | DaoTransfer
  Circle upgrade      | hostile/buggy code reaches the pot   | DAO vote + approved hashes | n/a | upgrade proposal flagged | Upgraded
  locked flag         | DAO wants to unlock later            | Y (`set_transfers_locked(false)` by proposal) | n/a | create-flow warning | TransfersLockChanged
  claim window        | member misses claim before p+3       | rolls to open period | Y | deadline shown | PeriodExpired
```

No critical gaps remain: S1-1 and S3-1 resolved them.

### Diagrams

1. System architecture: "Two pots" in Recommended Approach.
2. Data flow: the period-ring money table in "Periods, share-out, and forfeit".
3. State machines:

```
 Member:  (none) --join(proof)--> Active <--reinstate-- Suspended / Removed
          Active --suspend--> Suspended ; Active --leave--> Left --join--> Active
          Active|Suspended --mark_default--> Defaulted --reinstate--> Active (stamps gone)
          Removed --join--> X (refused) ; Defaulted --claim--> X
 Loan:    disburse --> Open --repay to 0--> Closed (deleted)
          Open --due+grace, mark_default--> Defaulted --repay to 0--> Closed (stamps not restored)
 Slot:    Open --period ends+grace, no open loans, close--> Closed(payout) --reused at p+3--> Expired (rolls over)
```

4. Error flow: Error & Rescue Registry above (every failure reverts; the web maps codes).
5. Deployment sequence:

```
 membership-models P1..P4 shipped ─► Wave 1 Token/Manager (locked, preset) ─► testnet redeploy
   ─► Wave 2 Circle + e2e ─► register `circle` hash ─► Wave 3 indexer/views migration (empty landing tables, turbo apply)
   ─► Wave 4 web ─► attach a Circle to one testnet DAO, run success script
```

6. Rollback:

```
 Circle bug ─► proposal: circle.pause (claims/repay/move still work) ─► upgrade to fixed approved hash ─► unpause
 Indexer bug ─► redeploy previous pipeline + reset landing tables ; Web bug ─► revert deploy
 Token locked rule bug ─► Token upgrade by each DAO's proposal to an approved hash
```

## Implementation Tasks
Synthesised from this review's findings. Each task derives from a specific finding above. All start after membership-models Phases 1–4 ship (SEQ-1). Estimates are for one person.

- [x] **T1 (P1, ~3 days; done in PR #45 and #46)**: Token. Locked tokens: `transfers_locked` constructor flag, SC-5 transfer rule, `dao_transfer`, `agent_transfer` (generic transfer-agent hook), events
  - Surfaced by: SC-3, SC-4, SC-5 (D8–D10)
  - Files: contracts/token/src/{contract,storage,events,error}.rs, contracts/token/src/test.rs, contracts/e2e/src/voting_invariant.rs
  - Verify: `cargo test -p token`; voting invariant green with locked paths; TransfersLocked on holder transfer, approve, and Marketplace list
- [ ] **T2 (P1, ~1 day)**: Manager. `ModuleSpec::Circle`, `transfers_locked` in creation config, savings-only preset validation (Circle only allowance, threshold 1, no custody modules)
  - Surfaced by: SC-1, S1-2 (D6, D16)
  - Files: contracts/manager/src/{contract,storage}.rs, contracts/manager/src/test.rs
  - Verify: `cargo test -p manager`; e2e: one-badge member proposes a loan in a preset DAO
- [x] **T3 (P2, ~2 hours; done with private sales)**: common. Extract the merkle leaf and proof check to `common::merkle`, used by ClaimMinter and Circle
  - Surfaced by: Section 5 duplicated logic; S3-1
  - Files: contracts/common/src/{lib,merkle}.rs, the ClaimMinter crate
  - Verify: ClaimMinter tests unchanged and green
- [ ] **T4 (P1, ~3 days)**: Circle. Two pots, social split, `join(member, proof)` with intake rounds, allowance mint, trustline mapping
  - Surfaced by: CEO-1, CEO-3, S3-1, S2-1 (D2, D3, D18, D17)
  - Files: contracts/circle/src/{contract,storage,events,error}.rs, contracts/circle/Cargo.toml
  - Verify: unit tests: NotInRound, AllowanceExceeded with no dues moved, social part to Treasury, NoTrustline
- [ ] **T5 (P1, ~2 days)**: Circle. `disburse` with cap, override, ceiling (pending next period), `repay`, `mark_default`, statuses
  - Surfaced by: CEO-4, RD-3, S3-2, S3-3 (D4, D12, D19, D20)
  - Files: contracts/circle/src/contract.rs, contracts/circle/src/test.rs
  - Verify: raise-ceiling-override-disburse in one call fails with LoanTooLarge; cap and PotTooLow cases
- [ ] **T6 (P1, ~2 days)**: Circle. Period ring: per-slot cash, `close_period`, `claim_share`, slot-reuse expiry, PeriodBacklog
  - Surfaced by: S1-1 (D15)
  - Files: contracts/circle/src/{contract,storage}.rs, contracts/circle/src/test.rs
  - Verify: overlapping-period e2e asserts payout(p) to the unit; slot reuse rolls unclaimed; PeriodBacklog
- [ ] **T7 (P1, ~1 day)**: Circle. `move_membership` (both sign) and `recover_membership` (after `dao_transfer`)
  - Surfaced by: SC-2, SC-4 (D8, D9)
  - Files: contracts/circle/src/contract.rs, contracts/e2e/src/test.rs
  - Verify: record, open loan, and badge move together; new-already-member fails
- [ ] **T8 (P1, ~1 day)**: Circle. `DaoModule` (`launch`, `handoff`, `renewal_keys` with `MemberPage`)
  - Surfaced by: membership-models R3/R5; Storage section
  - Files: contracts/circle/src/contract.rs, contracts/e2e/src/test.rs
  - Verify: R3 e2e: listed keys equal a ledger scan, including a second MemberPage and a deleted loan id
- [ ] **T9 (P2, ~2 days)**: Indexer/DB. Circle and new Token events, fixtures, the `00NN_circle_views.sql` migration, feed sentences (Wave 3)
  - Surfaced by: RD-4 (D13)
  - Files: packages/goldsky/src/contract-events.mjs, packages/goldsky/test/every-event.test.mjs, a new `db/migrations/00NN_circle_views.sql` and its rollback, apps/web/prisma/schema.prisma
  - Verify: goldsky tests and the DB suite; every new event decodes
- [ ] **T10 (P2, ~4 days)**: Web. Circle tab, banners (overdue, close due, claim deadline, backlog), loan and attach drafts with pre-checks, create-flow locked toggle with a warning and savings preset (Wave 4)
  - Surfaced by: RD-4, Sections 8, 9, 11
  - Files: apps/web/src/app/dao/[daoId]/circle (to be created), apps/web/src/lib (to be determined)
  - Verify: web unit tests for pre-checks; a design review before the build and after it
- [ ] **T11 (P2, ~3 hours)**: Docs. SECURITY_MODEL (pot custody, `dao_transfer`, issuer-controlled assets in the pot), ARCHITECTURE, TTL_ECONOMICS (Circle keys, ring)
  - Surfaced by: Section 3 accepted trust changes
  - Files: docs/SECURITY_MODEL.md, docs/ARCHITECTURE.md, docs/TTL_ECONOMICS.md
  - Verify: doc review against the shipped contract

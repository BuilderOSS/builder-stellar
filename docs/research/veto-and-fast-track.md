# Research: veto powers and fast-tracked proposals

Status: research, 2026-12-05, with decisions recorded on 2026-12-06. Both outcomes are built on `dev`: the vetoer
(#225) and the supermajority fast track (#255, designed in
[`../designs/supermajority-fast-track.md`](../designs/supermajority-fast-track.md)).

Two questions about the Governor:

1. Should certain addresses be able to veto proposals?
2. Can a tribe pass some proposals, especially token swaps, faster than the usual five to seven days, perhaps with a
   higher bar that lets a proposal run early?

## Summary

- **Today nothing can stop a passed proposal.** The only cancel is the proposer's, and only before anyone votes.
  Once queued, a proposal runs unless it expires 14 days after its ETA. `SECURITY_MODEL.md` lists this as a known
  limitation ("No veto once a proposal is queued").
- **A veto is a small, self-contained Governor change.** Add an optional `vetoer` address that can cancel any
  proposal that has not run, including a queued one. Nouns Builder on Ethereum ships the same role. The DAO sets or
  removes the vetoer by proposal, and the vetoer can renounce it. "Certain addresses" fits in one `Address`: a
  Stellar multisig account or a contract account gives k-of-n without new contract logic.
- **The veto's real cost is trust, not code.** A vetoer can block any proposal, including one that removes the
  vetoer. Bound it with a sunset date stored on chain, and show it clearly in the app.
- **Early execution by a higher threshold is sound only above half the snapshot supply.** If For votes exceed 50% of
  the voting supply at the snapshot, no remaining votes can change the result, so the proposal can be queued at once.
  Below that, early execution changes the outcome rules. On its own this saves only the rest of the voting period;
  the queue delay still applies.
- **Swaps are better served without a faster Governor.** A swap module holding a bounded mandate (asset pairs, a
  per-period cap, maximum slippage against an oracle, output always to the Treasury) lets routine swaps run in
  minutes. One normal proposal sets the mandate. The value at risk is the cap and the slippage, not the treasury.
- **Recommendation.** Build the veto first (Governor only, closes a listed limitation). Then add a configurable
  supermajority fast track to the Governor (§7): a tribe sets a share of the voting supply, such as 80%, and an
  "urgent" proposal that reaches it can run within hours. This covers emergencies, not only swaps. A swap module
  (§4.3) remains a later option for frequent, routine swaps.
- **Decision, 2026-12-06.** Fast-tracking is needed for any urgent action, for example a response to members acting in
  bad faith, not only for swaps. It must be limited by a configurable supermajority. §7 holds the first design; the
  reviewed design is [`../designs/supermajority-fast-track.md`](../designs/supermajority-fast-track.md).

## Sources and method

Code was read on branch `docs/research-veto-fast-track`, cut from `origin/dev` at `775a0ce3` (2026-12-05).

- **[code]**: verified in this repository's contracts.
- **[web]**: read on a public page on 2026-12-05 (listed at the end).
- **[estimate]**: our own reasoning, not measured or tested.

No contract was changed or deployed, and no transaction was sent.

## 1. How a proposal moves today

| Stage                                 | Length                                      | Purpose                                         |
| ------------------------------------- | ------------------------------------------- | ----------------------------------------------- |
| `propose` → voting opens              | `voting_delay`, 300 s to 30 days            | Notice before votes count                       |
| Voting                                | `voting_period`, 300 s to 30 days           | Members vote                                    |
| Succeeded → `queue`                   | Anyone, any time within 14 days             | —                                               |
| `queue` → ETA                         | `queue_delay`, 300 s to 30 days             | Time to react before the actions run            |
| ETA → `Treasury.execute`              | Anyone, within 14 days of the ETA           | —                                               |

[code] `contracts/governor/src/storage.rs` (bounds), `contracts/governor/src/contract.rs` (`propose` line 1062,
`queue` line 965, `proposal_state_internal` line 845), `contracts/treasury/src/contract.rs` (`execute` line 252).

Points that matter for both questions:

- **A proposal succeeds only after voting closes.** `proposal_state_internal` returns `Active` while `now < vote_end`,
  whatever the tally. There is no early success. [code]
- **Every proposal uses the same timings.** Voting delay, voting period, queue delay, and quorum are per-tribe values;
  a proposal cannot carry its own. [code]
- **Quorum is fixed at `propose`** and stored on the proposal (`ProposalCoreTime.quorum`). The snapshot supply itself
  is not stored. [code]
- **Cancel is the proposer's alone**, in Pending or Active, and only while no vote has been cast. [code]
  `cancel`, line 1290.
- **The proposal record is a packed 49-byte layout** (`PACKED_PROPOSAL_LEN`). Adding a field to it means a storage
  version bump and a migration. A per-proposal flag can instead live in its own key, as `RecoveryProposal` already
  does. [code] `storage.rs` lines 173 and 307.
- **The state enum is OpenZeppelin's** (`stellar_governance::governor::ProposalState`): Pending, Active, Defeated,
  Succeeded, Queued, Expired, Executed, Canceled. We cannot add a `Vetoed` state without forking the type. [code]
- **No swap action exists.** The composer has no swap action (`docs/PROPOSAL_ACTIONS.md`). A swap today would be a
  `treasury-authorize` tree plus a raw call to an AMM router. [code]

The shipped presets use 300 s for every timing, which is for testing. A tribe with, say, a two-day delay, three-day
vote, and two-day queue delay waits seven days for anything, including a swap whose `min_out` was priced on day one.
[estimate]

## 2. Veto

### 2.1 Prior art

- **Nouns Builder** (the Ethereum protocol this project ports) has a `vetoer` set at deploy, `updateVetoer` to
  replace it, and `burnVetoer` to remove it for good. [web]
- **Nouns DAO** made vetoer changes two-step in its V2 upgrade after an audit called the one-step change risky. Some
  Nouns fork DAOs removed the vetoer and rely on members leaving with their share ("quit") instead. [web]
- **Member-level veto** (Lido's dual governance) lets holders who object lengthen or block a decision. It needs an
  escrow and an exit, which tribes do not have. Noted for completeness, not proposed. [estimate]

### 2.2 Proposed shape

Governor-only. No change to the Treasury, Token, or proposal record.

- `vetoer() -> Option<Address>` and `vetoer_until() -> Option<u64>`: new instance keys. An absent key reads as no
  vetoer, so existing tribes are unaffected until they upgrade and opt in.
- `veto(proposal_id)`: needs the vetoer's auth and `now < vetoer_until`. Allowed in Pending, Active, Succeeded, and
  Queued. Sets the state to `Canceled` (the OpenZeppelin enum has no `Vetoed`) and emits a new `ProposalVetoed`
  event, which the indexer uses to show "Vetoed" rather than "Cancelled". Taking an id rather than the actions is
  fine here: `veto` is our own function, not part of the OpenZeppelin trait.
- `set_vetoer(Option<Address>, until: Option<u64>)`: admin only, so the launch admin during setup and the Treasury,
  by proposal, once live. Optional two-step acceptance (`accept_vetoer`), following the Nouns V2 lesson.
- `renounce_vetoer()`: the vetoer gives up the role at once.
- `Treasury.execute` needs nothing new: `consume` already refuses anything but Queued, so a vetoed proposal cannot run.
- The Manager's launch config can take an optional vetoer and sunset, as Nouns Builder's deploy does.

[estimate] for the whole design. It is an outline, not a specification.

### 2.3 "Certain addresses"

One `Address` is enough for most needs:

- a **Stellar account with several signers**: Soroban's `require_auth` on an account checks its signers and
  thresholds, so a 2-of-3 council needs no new code;
- a **contract account** for richer rules (for example, any 3 of 5 named members);
- a **separate list** of vetoers, each able to veto alone, only if a tribe wants that. It adds storage and a page of
  views, and makes any single member a blocker. Not recommended. [estimate]

The multisig point should be checked against current Soroban account-auth behaviour before the design is
written up. [estimate]

### 2.4 Risks and choices

- **The vetoer can veto its own removal.** Choices: accept it and rely on the sunset (the Nouns approach); or make a
  proposal whose only action is `set_vetoer(None)` unvetoable. The second lets a majority remove the vetoer and then
  pass anything, two voting cycles later. Recommend the sunset, and leave removal vetoable. [estimate]
- **Censorship.** A vetoer can block treasury spending it dislikes. The app should show the vetoer, the sunset, and
  every veto on the proposal page and in Manage.
- **Recovery proposals.** While a migration is due, the vetoer can still veto a recovery proposal. That is probably
  right (the vetoer is meant to be a safety check), but it should be stated.
- **Founder takeover.** `SECURITY_MODEL.md` notes that a majority holder can push a proposal through soon after
  launch. A sunsetting vetoer held by someone other than the founders is a direct answer to that limitation.

### 2.5 What it touches

Governor (setter, view, `veto`, event, errors in the 75xx block), Manager launch config, bindings, indexer and
database (a new event and display state), web (proposal state label, Veto button for the vetoer, Manage panel, a
proposal action to set or remove the vetoer), and docs (`SECURITY_MODEL.md` known limitations,
`PROPOSAL_ACTIONS.md`, the governance guide). Existing tribes opt in by upgrading the Governor through a proposal.
The external audit targets 0.7.0, so this would land after it.

## 3. Fast-tracking: what the delays protect

| Delay          | What it protects                                                                  |
| -------------- | --------------------------------------------------------------------------------- |
| Voting delay   | Members see the proposal and can delegate or prepare before votes count            |
| Voting period  | Members who check in weekly still get to vote                                     |
| Queue delay    | Members (and a vetoer, if added) can react to a passed proposal before it runs     |

Shortening any of them for all proposals weakens those protections for every action, including transfers, mints,
and upgrades. So a fast track should be limited by **who agrees** (a higher threshold), **what it can do** (scope),
or both. For swaps there is a further cost of delay: the price moves, so `min_out` is either stale (the swap fails) or
set loosely (the tribe accepts a worse price). [estimate]

## 4. Fast-track options

### 4.1 Early decision (the higher threshold idea)

Let a proposal count as Succeeded before voting ends once its result cannot change.

- **The safe threshold is more than half the snapshot supply.** If For votes exceed 50% of the voting supply at the
  snapshot, Against can never catch up, and quorum is already met. A setting `early_decision_bps` (0 = off,
  otherwise 5,001 to 10,000) would decide this. A threshold below 5,001 changes the outcome rules: a proposal could
  run that would have been defeated had voting continued. [estimate]
- **Where the change sits.** `proposal_state_internal` would return Succeeded for an Active proposal past the
  threshold, and `queue` would set the ETA from that moment. The supply must be the same measure `propose` uses
  (`voting_supply_at_previous_ledger`), and since it is not stored on the proposal it would be read from the
  checkpoint at the snapshot, or stored in a side key at `propose`. [code] for the current logic, [estimate] for the
  change.
- **It saves only the rest of the voting period.** The voting delay and queue delay still apply. A separate, shorter
  queue delay for early-decided proposals would be needed to gain much, and that is where the risk sits. [estimate]
- **It is demanding.** More than half the whole supply voting For is rare in tribes where many members do not vote,
  which is also its strength: it only speeds up broad agreement. A founder with a majority, however, can use it
  alone. [estimate]

### 4.2 A scoped fast lane (Aave-style)

Aave runs two executors with different rules: a short one for routine changes (1-day timelock, lower quorum) and a
long one for governance changes (7-day timelock, much higher quorum and vote differential). [web]

For tribes: a proposal whose every action matches a DAO-set allowlist gets fast timings and a higher quorum, recorded
at `propose` in its own key (as `RecoveryProposal` is) so the proposal record does not change.

The hard part is the allowlist. Matching by target and function is not enough:

- `sac.transfer` or a router's `swap(..., to)` would let a fast proposal send value anywhere, so they cannot be listed;
- any `authorize` tree is a general grant of the Treasury's authority, so fast proposals must not contain one.

So the list could only name functions that cannot move value out of the tribe, which in practice means a DAO-owned
adapter that always pays the Treasury. Once that adapter exists, §4.3 makes the fast lane unnecessary for swaps.
[estimate]

### 4.3 A swap module with a mandate (recommended for swaps)

Instead of making the Governor faster, give a module a bounded standing permission, set by one normal proposal.

- **Prior art.** Nouns DAO's Payer and TokenBuyer contracts pay in USDC without a swap proposal each time: the DAO
  funds a buyer with ETH, which sells at an oracle price as needed. Its review flagged that the design trusts the
  stablecoin's peg. [web] Lido's Easy Track runs routine operations as motions that pass unless 0.5% of the supply
  objects within 72 hours, and anyone can then enact them. [web]
- **Shape.** A `swap` DAO module. A proposal approves it to spend up to an amount of an asset (a SAC `approve`, which
  expires at a ledger) and sets its mandate: allowed pairs, a cap per period, the maximum slippage against an oracle,
  and who may trigger a swap. Within the mandate a swap runs at once and its output always goes to the Treasury.
- **Bounded loss.** The worst case is the cap times the slippage limit, plus oracle error, not the treasury. The
  tribe can end the mandate by proposal, or a vetoer could pause it.
- **Fits what exists.** It is a module like the Auction or the Marketplace: created through the Manager, registered,
  renewed by the sweep, and upgraded by proposal. The Governor and Treasury do not change.
- **Optional objection window.** Swaps above a size could wait an Easy Track-style window (for example, 24 hours)
  during which members holding a set share of the supply can object.

To check in a spike, all [estimate] today:

- which Soroban AMMs (Soroswap, Aquarius, Phoenix) have useful depth for the pairs tribes hold (XLM, USDC), and their
  router interfaces;
- an oracle on Stellar (Reflector) for those pairs, its update frequency, and how stale is too stale;
- whether a SAC allowance with an expiry ledger is the cleanest way to cap what the module can spend, against holding
  the funds in the module;
- how to stop a trigger caller from sandwiching the swap (a tight slippage bound, and limiting who may trigger).

## 5. Recommendation and order

1. **Veto (Governor), next contracts release.** Optional vetoer with a sunset, cancellation through Queued, a
   `ProposalVetoed` event, and two-step handover. Small, contained, and it removes a listed limitation. It is also
   the backstop that makes any later fast path safer.
2. **Swap module spike.** Answer the questions in §4.3, then write a design note in `docs/designs/` if the
   liquidity and oracle are good enough.
3. **Governor fast path, only if needed.** If tribes still need speed for actions other than swaps, add early
   decision (§4.1) with a threshold above 50% and a separate queue delay of at least a day when a vetoer is set.
   Skip the general fast lane (§4.2) unless a concrete action list emerges.

Rough timings for a tribe on 2-day, 3-day, and 2-day settings [estimate]:

| Path                                             | Time to run a swap      |
| ------------------------------------------------ | ----------------------- |
| Today                                            | 7 days                  |
| Early decision, decided on day 2.5, 1-day queue  | about 3.5 days          |
| Fast lane (12 h, 1 d, 12 h)                      | about 2 days            |
| Swap module within its mandate                   | minutes                 |

§7 supersedes step 3 above: the supermajority fast track is the chosen direction, after the veto.

## 6. Open questions

1. Who would hold a veto in practice: founders, the platform, or a council the tribe elects? Holding it as the
   platform would contradict "after launch the Manager has no power over a DAO" in `SECURITY_MODEL.md`.
2. Should the Manager require a sunset for any vetoer, with a maximum length?
3. Is a vetoer offered in the launch flow, or only through a proposal after launch?
4. Which swaps do tribes actually need: occasional large rebalances (a proposal is fine) or frequent small ones (a
   module is better)?
5. Should early decision count abstentions? Counting only For keeps the "cannot change" argument simple.

## 7. Supermajority fast track (design, 2026-12-06)

**Superseded by [`../designs/supermajority-fast-track.md`](../designs/supermajority-fast-track.md),** reviewed on
2026-12-06 (gstack `/autoplan`: CEO, DX, and engineering phases, plus an outside-voice pass on the threat model). The
text below is the first design, kept as written; §7.7 records what the review changed and §7.6 now carries the
review's answers.

The aim is to let a tribe act within hours when most of it agrees, for example to pause sales, lock transfers, cut a
module's mint allowance, or ship a security upgrade while someone is working against the tribe. The limit is a
configurable share of the voting supply. Everything in this section is [estimate] unless marked [code].

### 7.1 Two ways in

- **Early decision for any proposal.** A normal proposal whose For votes reach the fast-track threshold succeeds at
  once, without waiting for voting to end, and gets the shorter fast queue delay.
- **Urgent proposals.** A new `propose_urgent` (OpenZeppelin's `propose` signature is fixed, so it is a separate
  entry point) uses short fast-track timings for notice and voting. An urgent proposal succeeds **only** if it
  reaches the threshold; otherwise it is Defeated when its short vote ends. This stops anyone from using the urgent
  flag to pass a simple-majority proposal with little notice.

### 7.2 Settings

All per tribe, changed by proposal, with the feature off until a tribe turns it on:

| Setting              | Meaning                                                    | Bounds                                     |
| -------------------- | ---------------------------------------------------------- | ------------------------------------------ |
| `fast_track_bps`     | For votes needed, as a share of the snapshot voting supply | 0 (off) or 5,001 to 10,000                 |
| `fast_voting_delay`  | Notice before an urgent proposal's vote opens              | 300 s up to the tribe's `voting_delay`     |
| `fast_voting_period` | Length of an urgent proposal's vote                        | 300 s up to the tribe's `voting_period`    |
| `fast_queue_delay`   | Queue delay for any proposal that reached the threshold    | 300 s up to the tribe's `queue_delay`      |

Why the floor is 5,001: above half the supply, no remaining votes can reverse the result, so ending the vote early
changes nothing about who wins. New quorum settings are capped at 5,000 bp [code] (`check_quorum_bps`), so a proposal at
the threshold has normally met quorum too. A tribe can still have a higher quorum stored by an earlier release
(`SECURITY_MODEL.md`), so the state rule should also check quorum rather than assume it. Each fast timing is capped by its normal counterpart, so "fast" can never be
slower than the normal path, and the 300 s floor is the existing minimum (`MIN_GOVERNANCE_DELAY`) [code].

### 7.3 Contract mechanics

- **Fix the target at `propose`.** When the feature is on, `propose` and `propose_urgent` compute
  `fast_votes = ceil(voting_supply * fast_track_bps / 10_000)` from the same supply read that fixes quorum
  (`voting_supply_at_previous_ledger`, available on every vote source, including the NQG adapter [code]). Storing it
  means a later change to the setting never affects a proposal already open, as with quorum.
- **Store it beside the proposal.** A new persistent key `FastTrack(proposal_id) -> { fast_votes, urgent }`, with the
  proposal's TTL, as `RecoveryProposal` already does [code]. The packed proposal record and `STORAGE_VERSION` do not
  change. The key is written only while the feature is on, so tribes that leave it off pay no extra rent.
- **State.** `proposal_state_internal` adds: an Active proposal with `for_votes >= fast_votes` and quorum met is Succeeded; an urgent
  proposal past its vote end below `fast_votes` is Defeated. Voting closes when a proposal is decided early, because
  `cast_vote` accepts only Active proposals [code]. The result can no longer change, but members who had not voted
  lose the chance to record a vote; the app should say so.
- **Queue.** `queue` uses `fast_queue_delay` when `for_votes >= fast_votes`, and `queue_delay` otherwise.
- **Unchanged.** Treasury, `consume`, the 14-day queue and execution windows, and the proposer's cancel rule.
- **Events.** A `FastTrackScheduled { proposal_id, fast_votes, urgent }` event at `propose`, so the indexer can show
  progress towards the threshold and mirror the new state rules.

### 7.4 What it defends against, and what it doesn't

- **A minority acting in bad faith.** If the members who agree hold at least the threshold, they can respond within
  hours: with every fast timing at the 300 s minimum, about 15 minutes plus the time to collect votes. A malicious
  proposal queued on the normal path cannot outrun that.
- **It can be blocked by `1 - threshold` of the supply.** At 80%, anyone holding or delegated more than 20%, or 20% of
  members who simply never vote, makes the fast track unreachable. That makes non-voters the real limit. The setting
  should follow observed turnout, and the app should show the highest share of the supply that has voted For on
  recent proposals next to the setting.
- **A holder above the threshold already controls the tribe,** and can now act within hours rather than days. This
  matters most at launch, when founders may hold most of the supply. Leave the feature off at launch by default, or
  pair it with a vetoer (§2) until the supply is spread out.
- **Vetoer interaction.** A vetoer can stop an urgent proposal. That is the backstop against a captured supermajority,
  but a hostile or absent vetoer could also block an emergency response. The sunset bounds this.
- **Cancelling a malicious proposal.** Today no proposal can cancel another [code]. A useful emergency action would be
  a Governor `cancel_by_dao(proposal_id)` that only the Treasury can call, so an urgent proposal can cancel a queued
  malicious one. The Governor is off the call stack during `Treasury.execute`, so the Treasury can call it, as it
  already calls the setters [code]. This could be part of the veto work (the vetoer or the Treasury may veto).

### 7.5 What it touches

Governor (four settings, setters and bounds, `propose_urgent`, the side key, state and queue rules, the event, and
75xx errors), bindings, indexer and database (urgent flag, `fast_votes`, decided-early state), web (an "Urgent" choice
in the composer, progress towards the threshold, Manage settings with the turnout hint, proposal actions for the four
setters), and docs (`SECURITY_MODEL.md` governance bounds and known limitations, `PROPOSAL_ACTIONS.md`, the
governance guide). It edits the same Governor functions as the veto, so build it after the veto PR merges rather than
alongside it.

Tests to include: the threshold exactly met and one vote short (rounding up), a setting change during an open
proposal, an urgent proposal Defeated below the threshold, a normal proposal decided early whose vote then closes,
the fast queue delay applied only when the threshold was reached, both expiry windows, the feature off (no side key
written), and the NQG adapter as vote source.

### 7.6 Open questions (answered in review; all decided by the owner, 2026-12-06)

1. **Threshold floor.** Decided: the contract floor is 5,001 bp (the mathematical bound), with an app default of 75%
   and a warning below 66.67% (design §11).
2. **Limit urgent proposals to certain actions?** Decided: no; the threshold is the limit. A lane for protective
   actions only (design §4 approach E) is the fallback if observed turnout shows the threshold is out of reach.
3. Decided 2026-12-06: the Treasury may call `veto` too, and this ships with the veto work. Once the fast track lands,
   a Treasury veto is allowed only when the calling proposal reached the fast-track threshold, while the fast track is
   on; with it off, any passed proposal may veto (owner, 2026-12-06: the members' veto is always on). Mechanism: a
   gate in `veto`'s Treasury branch, reading a `Running` key that `consume` writes on every execution (design §5.6).
4. **Count Abstain?** No: counting only For keeps the "cannot be reversed" argument true. Abstain still counts for
   quorum. Resolved in the design.

### 7.7 Review outcomes (2026-12-06)

What the review changed, in short. The design's §13 lists every finding with its disposition.

- **`cancel_by_dao` became a gate in `veto`.** The vetoer branch now takes `veto(proposal_id, caller)` with a Treasury
  branch; the fast track adds the threshold check there, bound to the running proposal by `Running`.
- **Two ways round the gate remain for a simple majority:** naming a vetoer who then cancels freely, and (only if the
  Manager approved such a pair) downgrading the Governor. The design states the real property instead: every
  simple-majority action takes one full normal cycle in which members at the threshold can cancel it. It adds a
  release rule against downgrades and an open question on gating `set_vetoer`.
- **Fixed at propose:** `fast_votes`, the urgent flag, and now the fast queue delay, so a later setting change cannot
  slow a response already in flight.
- **Hardening:** `propose_urgent` requires the `#proposer=` suffix (an id squat could otherwise block the urgent
  path), is refused while a migration is due, and the setting can be turned on only after launch.
- **The fast queue delay floor** cannot exceed the normal queue delay; members get at least `min(one hour, normal)`.
- **Strategic questions for the owner:** whether tribes can reach the threshold at all (measure first?), a
  protective-actions lane, a separate switch for early decision on normal proposals, and whether naming a vetoer by
  proposal should need the threshold.
- **Owner's decisions after the review (2026-12-06).** The fast track is off by default and can be left off or turned
  off at any time; it can be set before launch (Governor constructor, the Manager's launch config, the create flow,
  and presets) and appears in the launch setup checklist, which never blocks on it. The members' veto is always on:
  with the fast track off, a simple-majority proposal can cancel another, as in the vetoer release; with it on,
  cancelling needs the threshold.
- **Owner's answers to the remaining questions (2026-12-06).** Threshold floor 5,001 bp with an app default of 75%
  and a warning below 66.67%; no action limit on urgent proposals; a one-hour fast queue delay floor
  (`FAST_QUEUE_DELAY_MIN`), clamped to the normal delay; no gate on mainnet turnout data (the turnout hint is built
  with the web work and read on testnet); keep the supermajority design, with the protective-actions lane as the
  fallback; early decision for normal proposals as its own switch, off by default; naming a vetoer by proposal needs
  the threshold while the fast track is on, built in the fast-track work. The `Running` write ships with the fast
  track, not in the vetoer's PR. The design's §11 lists them.

## Web sources

- Nouns Builder governance (vetoer functions): [docs.zora.co](https://docs.zora.co/docs/smart-contracts/nouns-builder/governance)
- Nouns DAO V2 upgrade (two-step vetoer): [Nouns discourse archive](https://nounsdao.github.io/discourse-archive/t/nouns-dao-v2-upgrade/2536)
- Aave executors: [Aave governance process](https://docs.aave.com/governance/master/governance-process),
  [Aave help: proposals](https://aave.com/help/governance/proposals)
- Lido Easy Track: [Easy Track guide](https://docs.lido.fi/guides/easy-track-guide)
- Nouns token buyer: [security review](https://dev-reports-electisec.netlify.app/reports/10-2022-NounsDAO-Token-Buyer)

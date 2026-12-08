# Design: supermajority fast track

Status: merged into `dev` in #255 (2026-12-08), after the vetoer (#225). Built: the contracts, the read model,
and web part 1; not built: web part 2. The contracts are in no tagged release and are outside the contracts 0.7.0
audit, so they need their own audit before mainnet (§12 step 7). The contract work:
Governor, Manager launch config, bindings, Goldsky decoding, `pnpm deploy:dao` presets, and the docs below, with
Governor and Manager unit tests (`contracts/governor/src/test_fast_track.rs`) and e2e tests
(`contracts/e2e/src/fast_track.rs`: a tribe created on the fast track, an urgent cancellation that beats a queued
proposal, an NQG tribe, a 0.6.1 Governor upgraded and turned on in one proposal with a proposal in flight, the
network's default budget on each step, and a randomised check of the rules in place of a `voting_invariant.rs` clause).
The read model is built too (§7 database, §12 step 4): migration `0021_fast_track` with fixtures for each rule in
`packages/goldsky/test/read-model.integration.test.mjs`, and the web's proposal and settings reads carry the new
columns. Web part 1 (§12 step 5) is built too: the create flow's choice, the launch checklist row, the composer's
**Make this urgent** (and urgent by default for **Veto a proposal**), the proposal page's badges, progress, and
outcomes, the Manage card with its turnout hint, the `set-fast-track` action, and its review flag. Three departures
in it: progress shows counts ("For: 40 of 75 votes needed"), not percentages, because the supply at a proposal's
snapshot isn't indexed; the turnout hint measures recent For votes against today's supply, labelled an estimate; and
review flags every change that turns the fast track on as high risk, not only one that lowers it against the current
value (`isSensitiveFastTrackChange` is ready for that). Not yet built: web part 2 (§12 step 6, tracked in `TODOS.md`):
notices when an urgent proposal opens, the keeper queueing proposals that passed early, feed lines and share cards,
the warning about supply that can never vote, and the narrower review flag. A cancellation
queued under the vetoer release is tested by turning the fast track on before it runs, not with that release's wasm,
which has no fixture. Two departures from the text below, both forced by the SDK: the
Manager's `GovernanceConfig.fast_track` is an enum, `FastTrackSetting::Off | On(FastTrackConfig)`, not an `Option`
(an `Option` of a struct inside a contract type has no test conversions in this SDK); and the constructor emits
`FastTrackChanged` for a tribe that starts with a fast track, rather than adding a field to `GovernorInitialized`.
Research and the decision to build it: [`../research/veto-and-fast-track.md`](../research/veto-and-fast-track.md) §7.
Reviewed on 2026-12-06 with gstack `/autoplan` (CEO, DX, and engineering phases, plus an outside-voice pass on the
threat model); §13 lists every finding and whether it was applied or rejected, with the reason.

Line references are to `origin/dev` at `775a0ce3` (2026-12-05) unless marked `feat/governor-vetoer`.

## 1. Problem statement

Every proposal waits the voting delay, the voting period, and the queue delay. A tribe on two-day, three-day, and
two-day settings waits seven days for anything. No proposal can succeed before its vote ends:
`proposal_state_internal` returns Active while `now < vote_end`, whatever the tally
(`contracts/governor/src/contract.rs:877`). Every proposal uses the tribe's one set of timings
(`contract.rs:1127-1132`, `queue` at `contract.rs:987-990`).

A tribe sometimes needs to act within hours: to pause sales, lock transfers, cut a module's mint allowance, ship a
security upgrade, or cancel a queued proposal while members are acting in bad faith. Shortening the timings for all
proposals would remove the notice and reaction time that protect members on every other action. The owner's decision
(research note, 2026-12-06) is a fast path for any urgent action, limited by a configurable supermajority of the
voting supply.

No tribe has asked for this yet; it is a defensive feature chosen before mainnet, not a response to an incident. If
the schedule slips, it is among the first things to cut.

## 2. Constraints

- **Governor, plus the Manager's launch config.** The Treasury, Token, vote sources, and the packed proposal record
  (`PACKED_PROPOSAL_LEN`, `storage.rs:307`) do not change. The Manager's `GovernanceConfig` gains an optional fast
  track so a tribe can be created with it (§5.1). `STORAGE_VERSION` (`storage.rs:11`) stays 1: the new keys are additive and an
  absent key reads as "off".
- **OpenZeppelin's types stay.** The state enum (`stellar_governance::governor::ProposalState`) and the `propose`
  signature are the library's. There is no new state and no new argument to `propose`.
- **Off by default, and off is a complete choice** (owner, 2026-12-06: "make sure fast track planning ensures that
  DAOs can have this disabled if they dont want it"). Off means no `FastTrack` stored: no side key, no urgent route,
  and no early decision. A tribe chooses it at creation or before launch, and can turn it off by proposal at any time
  (§5.1). A tribe that leaves it off behaves exactly as today, and its members can still cancel a proposal by vote,
  by simple majority as the vetoer release allows (owner, 2026-12-06: the members' veto is "always on", §5.6).
  It pays no extra persistent rent. Two small costs fall on every tribe: one temporary entry written by every
  `treasury.execute` (`Running`, §5.6, with the network's minimum temporary TTL and its rent, and never cleared), and
  one read of a missing persistent key whenever a proposal's state is computed (§5.3).
- **After the vetoer and the audit.** The vetoer adds `veto(proposal_id, caller)`, `set_vetoer`, `accept_vetoer`,
  `renounce_vetoer`, and errors 7520-7525 (`feat/governor-vetoer`, `contracts/governor/src/error.rs`, uncommitted at
  2026-12-06). The fast track reserves 7526-7531 (§5.8).
- **Pre-mainnet.** Breaking changes are acceptable; testnet tribes upgrade their Governor by proposal or are
  redeployed.

## 3. Premises

1. **The threshold is above half the snapshot voting supply.** If For votes exceed half the supply at the snapshot,
   no remaining votes can reverse the result, so deciding early changes the timing, never the winner.
2. **Only For votes count towards it.** Abstain does not (§11, decision 4).
3. **The threshold is fixed when the proposal is made,** like the quorum (`contract.rs:1143`), so changing the setting
   never affects an open proposal.
4. **Fast never means slower.** Each fast timing is at most its normal counterpart.
5. **The vetoer is the backstop against a captured supermajority while it lasts** (research note §2), and its sunset
   bounds the opposite risk. After the sunset, the only protection left is the fast queue delay: the time members
   have to see a passed proposal before it runs. That is why the contract has a one-hour floor (§11 decision 6).
6. **Tribes can reach the threshold.** Not yet shown. Turnout in token-voting DAOs is usually well below half the
   supply [estimate], and testnet tribes use test accounts, so their turnout says nothing. The Manage turnout hint
   (§7) is the first measurement, read on testnet and showcase tribes, with Nouns Builder (Ethereum) turnout as an
   optional proxy. It does not gate the contract work (§11 decision 8).

## 4. Approaches considered

- **A. Early decision only.** Any proposal whose For votes pass the threshold succeeds at once and gets a shorter
  queue delay. Saves the rest of the voting period and part of the queue delay, but never the voting delay or the
  start of the voting period. Too slow on its own for an emergency on a tribe with long timings.
- **B. Urgent proposals only.** A separate entry point with short timings that passes only at the threshold. Fast, but
  a normal proposal that gathers overwhelming support still waits out its full vote.
- **C. Both (chosen).** Early decision for every proposal, plus `propose_urgent`. One threshold and one queue-delay
  setting serve both. This is §7 of the research note.
- **D. A scoped fast lane** (an allowlist of actions with fast timings, Aave-style). Rejected in research §4.2: no
  allowlist entry can move value safely.
- **E. A protective-actions lane (not weighed in the research; raised in the CEO review).** Fast timings and the
  normal quorum, but only for actions that restrict: pause sales, lock transfers, lower a mint allowance, cancel a
  queued proposal. Four of the five urgent actions in §1 are of this kind; anything it does can be undone by a
  normal proposal. It works at low turnout, where C may never be reachable. Costs: an allowlist of (target, function)
  pairs the Governor must keep in step with every module, a griefing risk (a small faction pausing sales or
  cancelling proposals over and over, which needs a cooldown), and no path for a security upgrade, which would stay
  on the normal path behind the vetoer. **Owner's decision (2026-12-06): keep C; E is the fallback** if observed
  turnout shows the threshold is out of reach (§11 decision 9).

Prior art [web, research note sources]:

| System | Fast or emergency path | Why tribes follow it or not |
| --- | --- | --- |
| Nouns DAO, Nouns Builder | Vetoer only; no fast path | Followed: the vetoer branch |
| Compound | Pause guardian: an address that can only pause | Like E, but held by one address; tribes prefer a vote |
| Aave | Short and long executors with different timelocks and quorums | Like D; rejected for value-moving actions |
| Arbitrum | Security Council (9 of 12) for emergencies; constitutional proposals need more time | A council is the vetoer pattern; tribes are too small for a council by default |
| Lido Easy Track | Motions pass unless 0.5% objects in 72 hours | An objection lane; suits routine, low-value actions, not emergencies |

## 5. Contract changes

### 5.1 Settings

One instance key, one setter, one event. A single struct keeps the values consistent: a proposal that changes
the threshold and the timings does it in one action, and the composer offers one "Fast track" action rather than
four.

```rust
#[contracttype]
pub struct FastTrack {
    pub threshold_bps: u32, // For votes needed, as basis points of the snapshot voting supply
    pub voting_delay: u32,  // notice before an urgent proposal's vote opens (seconds)
    pub voting_period: u32, // length of an urgent proposal's vote (seconds)
    pub queue_delay: u32,   // queue delay for any proposal that reached the threshold (seconds)
    pub early_decision: bool, // normal proposals may also pass early at the threshold; off by default
}

GovernorKey::FastTrack            // instance: FastTrack; absent = off
```

| Field           | Bounds when set                                     | Used as                                       |
| --------------- | --------------------------------------------------- | --------------------------------------------- |
| `threshold_bps` | `FAST_TRACK_MIN_BPS` (5,001) to `BPS_DENOMINATOR` (10,000), both in `common`; the app defaults to 7,500 and warns below 6,667 | `fast_votes` at `propose` |
| `voting_delay`  | `MIN_GOVERNANCE_DELAY` (300 s) to `MAX_GOVERNANCE_DELAY` (30 days) | `min(voting_delay, voting_delay())` |
| `voting_period` | `MIN_GOVERNANCE_DELAY` to `MAX_GOVERNANCE_DELAY`    | `min(voting_period, voting_period())`         |
| `queue_delay`   | `FAST_QUEUE_DELAY_MIN` (3,600 s, in `common`) to `MAX_GOVERNANCE_DELAY` | `min(queue_delay, queue_delay())` |
| `early_decision`| either; off by default in the composer, create flow, and presets | whether `propose` writes a side key for a normal proposal |

`early_decision` is off by default (owner, 2026-12-06): the urgent route already covers emergencies, early decision
closes voting on normal proposals so late voters cannot record dissent, a tribe should opt into that knowingly, and off
means fewer side keys to pay rent on. With it false, `propose`
writes no side key, so a normal proposal never decides early, keeps the normal queue delay, and cannot cancel another
proposal; `propose_urgent` always writes one. The effective fast queue delay is `min(queue_delay, queue_delay())`:
the floor never makes fast slower than normal, so on a tribe whose normal queue delay is under an hour the fast one is
too. Members always get at least `min(one hour, normal queue delay)`; a tribe on shorter normal timings already gives
every proposal less.

[code] for the existing bounds: `common/src/lib.rs:79-81`, `storage.rs:105-144`.

- `fast_track() -> Option<FastTrack>`: the stored setting; `fast_track_effective() -> Option<FastTrack>` the clamped one.
- `proposal_fast_track(proposal_id) -> Option<ProposalFastTrack>`: a proposal's stored threshold and urgent flag, so
  the keeper, SDK callers, and the web's fallback while the indexer lags can draw progress without the indexer.
- `set_fast_track(config: Option<FastTrack>)`: admin only, behind `require_current_layout`, like the other setters
  (`contract.rs:264-358`): the launch admin during setup, a passed proposal once live. An assurance drive's early
  handoff freezes it with the other settings (`handoff`, `contract.rs:54-68`). `None` turns it off. Emits
  `FastTrackChanged { changed_by, old, new }`.
- **Set before launch** (owner, 2026-12-06: "both should be possible to setup before launch"). Four ways, all with the
  same bounds, checked the same way as the other governance settings:
  - the Governor constructor takes `fast_track: Option<FastTrack>` beside the other settings and runs the same
    checks (`validate_params`, `contract.rs:696-709`); `GovernorInitialized` gains the field;
  - the Manager's `GovernanceConfig` (`manager/src/storage.rs:52-68`) gains `fast_track: Option<FastTrack>`, checked
    in the Manager's config validation beside the timing and quorum checks (`manager/src/contract.rs:2630-2641`,
    a new `InvalidFastTrack` error) and passed to the Governor constructor. The Manager needs it, since the create
    flow goes through `create_dao`;
  - the create-tribe flow's governance step (`apps/web/src/components/create-dao/GovernanceStep.tsx`) offers "Fast
    track: Off" by default, with "On" revealing the threshold and the three timings, prefilled with the app defaults;
  - presets take an optional `governance.fastTrack` object in `presets/*/dao.json`, validated by
    `scripts/deploy-dao.mjs` with the existing governance checks (`scripts/deploy-dao.mjs:188-193`) and passed through
    by `pnpm deploy:dao`. Every shipped preset leaves it off.

  The launch admin can also change or clear it with `set_fast_track` until launch.
- **Turning it off, and open proposals.** `set_fast_track(None)` stops new side keys, urgent proposals, and early
  decision at once. Proposals already open keep the rules they were made with (premise 3), so nothing is stranded:
  an urgent proposal still needs its stored `fast_votes` to pass and is Defeated below it at its vote end; it and any
  other proposal with a side key can still decide early and queue with its stored `fast_queue_delay`; a proposal
  without a side key is unaffected. The members' veto switches to the simple-majority rule for proposals executed
  after the change (§5.6).
- **Turning it on takes one proposal on an existing tribe:** `upgrade` to the fast-track release, then
  `set_fast_track`, as consecutive actions. The new code runs from the next call in the same transaction, as an
  upgrade followed by `migrate` already relies on (`contract.rs:165-167`), and `STORAGE_VERSION` does not change, so
  the setter is not behind a due migration. Tested in `contracts/e2e`. Until then a tribe needs two full normal cycles
  (upgrade, then switch on) before its first urgent proposal; the governance guide says so.
- **Each fast timing is clamped to its normal value when it is used, not when it is set.** Checking
  `fast ≤ normal` in the setters would make the order of actions in a proposal matter (lowering `voting_period` before
  or after `set_fast_track`), and would make `set_voting_period` fail on a tribe whose fast timing is longer than the
  new normal one. Clamping keeps every setter independent, and `fast_track_effective()` returns the clamped values for
  the app.

### 5.2 `propose_urgent`

`propose_urgent(targets, functions, args, description, proposer) -> BytesN<32>`: the same checks as `propose`
(`contract.rs:1062-1195`), through one shared internal function with an `urgent: bool`. It differs in three ways:

- it fails `FastTrackOff` when no `FastTrack` is stored;
- `vote_start = now + min(fast.voting_delay, voting_delay())`, `vote_end = vote_start + min(fast.voting_period,
  voting_period())`;
- the side key records `urgent: true`.

While a migration is due, `propose_urgent` is refused (`StorageVersionMismatch`): recovery proposals go through
`propose` with the normal timings. A recovery proposal can replace the Governor's or the Treasury's code, and while
a migration is due members cannot cancel anything by vote, because `treasury.execute` runs only `upgrade` and
`migrate` actions (`treasury/src/contract.rs:260-266`, `is_recovery`). A fast path to arbitrary code that nobody can
cancel by vote is the one combination to avoid (outside review). The vetoer can still stop a recovery proposal.

The proposal id is the same hash as for `propose` (`governor::hash_proposal`), so the urgent flag is not part of it.
`propose` and `propose_urgent` of the same actions and description collide (`ProposalAlreadyExists`,
`contract.rs:1119-1124`). The `#proposer=` suffix (`contract.rs:762-780`) stops anyone else from taking an id first,
but on chain it is opt-in: a CLI `propose_urgent` without it could be front-run by a `propose` of the same actions
and description, which takes the id as a normal proposal and leaves the responders without their urgent path.
`propose_urgent` therefore **requires** the suffix and fails `UrgentNeedsProposer` (7531) without it. The web adds it
already.

### 5.3 The per-proposal side key

```rust
GovernorKey::ProposalFastTrack(BytesN<32>) // persistent: ProposalFastTrack

#[contracttype]
pub struct ProposalFastTrack {
    pub fast_votes: u128,      // For votes needed, fixed at propose
    pub urgent: bool,          // made with propose_urgent
    pub fast_queue_delay: u32, // min(fast.queue_delay, queue_delay()) at propose
}
```

- Written by `propose_urgent`, and by `propose` when `early_decision` is true, only while a `FastTrack` is stored, from the same supply read that fixes
  the quorum (`voting_supply_at_previous_ledger`, `contract.rs:1091`):
  `fast_votes = max(1, ceil(voting_supply * threshold_bps / 10_000))`, through the same checked ceiling division as
  the quorum (`quorum_of`, `contract.rs:679-691`, `MathOverflow` on overflow), shared as one `bps_of` helper. The `max(1, …)` matters only for a supply of zero, which a proposer holding at least one
  vote (`threshold_for_supply`, `contract.rs:675-677`) makes impossible on a well-behaved vote source; without it, a
  zero `fast_votes` would make every Active proposal Succeeded with no votes.
- Its TTL is renewed with the proposal's: `extend_proposal_ttl` (`contract.rs:795-807`) extends it too when it exists.
  Unlike `RecoveryProposal` (read only while voting, `contract.rs:1151-1158`), it is read by `queue` and, through
  `consume`, by `veto` by the Treasury (§5.6), so it must live as long as the proposal.
- Tribes with the feature off never write it, so they pay no rent. They do pay one extra read of a missing key in
  every state computation, since the setting may have been on when an older proposal was made. With the feature on,
  urgent proposals write one entry each (about 60 bytes, proposer-paid, renewed with the proposal), and every normal
  proposal does too only if the tribe turns early decision on.

### 5.4 State rule

`proposal_state_internal` (`contract.rs:845-900`) changes only for a proposal with a side key, in its non-terminal
states. Today the Active branch returns before any tally read (`contract.rs:877-879`); the new rule sits inside that
branch, after `now >= vote_start`, reads the side key, and reads the tally only when the side key exists, so a
proposal without one keeps today's path apart from the one missing-key read:

1. Pending: unchanged (`now < vote_start`, `contract.rs:873`).
2. **Active, decided early:** `vote_start ≤ now < vote_end`, `for ≥ fast_votes`, and `for + abstain ≥ quorum` →
   Succeeded. The quorum check is kept because a tribe can still hold a quorum above 5,000 bp set by an earlier
   release (`set_quorum_bps` comment, `contract.rs:343`; `SECURITY_MODEL.md:105`), which may be above `fast_votes`.
3. Active otherwise: unchanged.
4. **Ended, urgent:** Succeeded only if `for ≥ fast_votes` and quorum is met; otherwise Defeated. An urgent proposal
   cannot pass by simple majority.
5. Ended, not urgent: unchanged (`contract.rs:881-899`).
6. Expiry of a Succeeded, unqueued proposal stays `vote_end + 14 days` (`contract.rs:890`). A proposal decided early
   therefore has up to one voting period longer to be queued; storing the decision time is not worth a write.

`for > against` holds whenever `for ≥ fast_votes`, because `fast_votes > supply / 2` and no voter's weight can be
counted twice (premise 1). That last point is a rule the vote source must keep (§8.7).

`cast_vote` accepts only Active proposals (`contract.rs:1232`), so voting closes when a proposal is decided early.
The proposer's `cancel` also accepts only Pending and Active (`contract.rs:1309-1312`); it already needs a proposal
with no votes, which an early-decided proposal never is, so the rule is unchanged in effect.
The vote that decides it early emits `FastTrackReached` (§6). On a tribe with a legacy quorum above `fast_votes`,
For can pass `fast_votes` while the proposal stays Active; the event waits for the vote that also meets quorum. Every vote after
the decision fails `ProposalNotActive`, including one in the same ledger, and votes made while the read model still
shows the proposal as active (it lags by seconds to minutes). The app re-reads the state on chain and, if it is
Succeeded, says: "Voting closed early: this proposal passed with 81% of all votes. Your vote was not recorded." It
adds "No fee was charged" when simulation refused the vote, or "The network fee was charged" when the transaction
failed on chain. It never shows the refused vote as a success.

### 5.5 Queue

`queue` (`contract.rs:965-1002`) sets `eta = now + fast_queue_delay` from the side key when it exists and
`for ≥ fast_votes`, whether or not the proposal was urgent or decided early; otherwise `now + queue_delay()` as today.
The fast queue delay is fixed when the proposal is made, like `fast_votes`: reading the setting at queue time would let
a simple-majority proposal that turns the fast track off, or lengthens its queue delay, slow down a response already
in flight (outside review). `queue` also renews the tally (`ProposalVote`) and the side key to the proposal's TTL,
since `veto` now reads both at execution time; today only `cast_vote` renews the tally (`contract.rs:1252-1256`).
`ProposalQueued` is unchanged.

### 5.6 Cancelling by vote needs the threshold

Decided (research note §7.6 Q3, and the owner on 2026-12-06: "Keep it always on"): the Treasury may call `veto`, so
members can always cancel a proposal by vote, on every tribe, and this ships with the veto work. On `feat/governor-vetoer` (uncommitted at 2026-12-06) `veto(proposal_id, caller)` takes the
caller explicitly, because Soroban gives a contract no caller address: `caller == treasury` is the tribe's branch
(`by_tribe`), with `caller.require_auth()` met when the Treasury is the direct invoker, no vetoer checks, and no
sunset; any other caller must be the vetoer (`NotVetoer`, `VetoerExpired`). Until the fast track lands, any passed
proposal may veto (its `TODO(fast-track)` comment). The rule is chosen at execution time by whether the fast track
is on, or was on when the running proposal was made (corrected after the December 2026 review, GOV-01: the first
build read only the live setting, which the same proposal, or a parallel one, could turn off first):

- **Fast track off:** any passed proposal may cancel another, by the tribe's normal rules (simple majority with
  quorum), exactly as the vetoer release does. Recommended to stay that way: the members' veto must exist on every
  tribe, and without the fast track there is no stored threshold to require. Its risk is a low-turnout faction
  cancelling a proposal that had broader support, which costs that faction a full normal cycle each time and can be
  answered by a new proposal; tribes that want a higher bar turn the fast track on.
- **Fast track on:** the gate below applies. Turning the fast track off is itself a simple-majority proposal, so a
  majority can lower the bar for cancelling back to the simple-majority rule; that proposal takes a full normal cycle,
  is flagged in review, and can be cancelled meanwhile by a proposal at the threshold.
- **Turned off since the proposal was made:** the gate still applies. `set_fast_track(None)` records the ledger
  (`FastTrackOffLedger`), and the gate also covers a running proposal whose `vote_snapshot` is before it. So a
  proposal that turns the fast track off and then calls `veto` or `set_vetoer(Some)`, or a proposal made in the same
  cycle as one that turns it off, still needs the threshold. Only proposals made after the fast track was off may
  cancel by simple majority. The app also refuses a draft that both changes the fast track and vetoes or names a
  vetoer, and marks every fast-track change high risk in review.

The same gate applies to `set_vetoer(Some)` called by the Treasury while the fast track is on (owner, 2026-12-06):
naming a vetoer by proposal needs a proposal that reached the threshold; removing one (`set_vetoer(None)`) stays a
normal proposal. It is built in the fast-track work, not in the vetoer's PR.

The gate in the `by_tribe` branch while the fast track is on:

- **The running proposal must have reached its threshold.** `veto` reads `Running`, then that proposal's
  `ProposalFastTrack` side key and its stored tally (`governor::get_proposal_vote_counts`) directly; it does not call
  `proposal_state_internal`, because the running proposal is already Executed. It requires `for ≥ fast_votes` and
  `for + abstain ≥` that proposal's stored `quorum`. Otherwise `VetoBelowThreshold`.
- **Missing pieces fail closed.** No `Running` entry, or a running proposal without a side key (made while the fast
  track was off, or a normal proposal with `early_decision` off), fails `VetoNotFastTrack`.
- **`Running` is written by `consume` on every call** (`contract.rs:377-412`): `GovernorKey::Running -> proposal_id`
  in temporary storage, after marking the proposal Executed. It has no getter, so nothing outside `veto` can come to
  depend on it. It is written with the network's minimum temporary TTL (`min_temp_entry_ttl`) and never extended;
  correctness does not depend on it expiring, because every `consume` overwrites it before any Treasury-authorised
  call. Writing only for proposals whose top-level actions call
  `veto` is not enough: an `authorize` tree can reach `veto` with the Treasury's authority, and would then read an id
  left by an earlier execution in the same ledger. Always writing makes `Running` the proposal now executing,
  however `veto` is reached. This is sound because `treasury.execute` calls `consume` first and then the actions in
  the same transaction (`treasury/src/contract.rs:252-300`), and the Treasury has no `__check_auth`: it can authorise
  a call only as the direct invoker, inside its own `execute`, so no other `consume` and no other Treasury-authorised
  call runs between them. A future Treasury with custom-account auth would break this binding (§8.6). An expired
  `Running` entry fails closed.
- **Events are the vetoer branch's:** OpenZeppelin `ProposalCancelled`, then `ProposalVetoed { proposal_id,
  vetoed_by, by_tribe }` with `by_tribe` true.

So on a tribe with the fast track on, cancelling by vote needs the threshold; on a tribe with it off, it needs a
simple majority, as in the vetoer release. The `Running` write in `consume` ships with the fast track, not with the
vetoer (owner, 2026-12-06): the fast track needs a Governor upgrade anyway, and writing it earlier would cost a storage
write on every execution for a feature not yet approved.

### 5.7 Unchanged

The Treasury, `consume`'s checks, the 14-day queue and execution windows (`storage.rs:101`), the proposer's cancel
rule (`contract.rs:1290-1325`), the vote source interface, and the packed record.

### 5.8 Errors

Codes reserved now, after the vetoer's 7520-7525 (renumber only if the vetoer's block changes before it merges), each
with an anchor on the `apps/docs` error-messages page and an entry in `apps/web/src/lib/contract-errors.ts`:

| Code | Error | When | Fix | Recovery |
| ---- | ----- | ---- | --- | -------- |
| 7526 | `FastTrackOff` | `propose_urgent` with no `FastTrack` stored | "The tribe's fast track is off. Turn it on with a Fast track proposal first, or make a normal proposal." | none; nothing written |
| 7527 | `InvalidFastTrackBps` | `threshold_bps` outside 5,001-10,000 | the composer names the value and the range before submitting | none |
| 7528 | `InvalidFastTrackTiming` | a fast timing outside its bounds | the composer names the field, the value, and its bounds before submitting | none |
| 7529 | `VetoNotFastTrack` | while the fast track is on, `veto` by the Treasury with no `Running` entry, or from a running proposal without a side key | "A proposal can cancel another only if it reached the fast-track threshold. This one was made without the fast track." | the proposal stays Queued until it expires; do not retry; make an urgent proposal with the same cancellation before the target's ETA |
| 7530 | `VetoBelowThreshold` | the running proposal's For is below its `fast_votes`, or For plus Abstain below its quorum | "This proposal reached 64% of all votes; cancelling needs 75%." (values from `proposal_fast_track` and the tally) | same as 7529 |
| 7531 | `UrgentNeedsProposer` | `propose_urgent` whose description does not end with `#proposer=<proposer>` | "Urgent proposals must end with #proposer= and your address, so nobody can submit the same proposal first." | none; nothing written |

A failed `treasury.execute` carries the Governor's error from the nested `veto` call; the execute screen decodes it,
names the running proposal, and shows its `fast_votes`, For, and quorum. Soroban errors carry no values, so the
composer and proposal review pre-validate every value against these bounds; the contract errors are the last line of
defence. `ProposalAlreadyExists` gains a case: a proposer who made a normal proposal and now wants the same one urgent
collides with it (§5.2). The composer warns before submitting: "Proposal #12 has the same actions and description.
Change the description, or cancel #12 if nobody has voted yet." If #12 has votes or was decided early, the warning
drops the cancel option.

## 6. Events

| Event                | Emitted by                         | Fields                                                     |
| -------------------- | ---------------------------------- | ---------------------------------------------------------- |
| `FastTrackChanged`   | `set_fast_track`                   | `changed_by` (topic), `old: Option<FastTrack>`, `new: Option<FastTrack>` |
| `ProposalFastTracked`  | `propose`, `propose_urgent` when the side key is written | `proposal_id` (topic), `fast_votes: u128`, `urgent: bool` |
| `FastTrackReached`   | the `cast_vote` that makes the proposal Succeeded early (For ≥ `fast_votes` **and** quorum met) | `proposal_id` (topic), `for_votes: u128`, `at: u64` |
| `ProposalVetoed`     | `veto` (the vetoer branch's event, unchanged) | `proposal_id` (topic), `vetoed_by`, `by_tribe` |

`ProposalScheduled` (`events.rs:39`) already carries the urgent proposal's shorter window. `FastTrackReached` is not
strictly needed (an indexer can sum `VoteCast`), but it gives the feed, notifications, and the keeper one event to
act on, and records when the vote closed.

## 7. Indexer, database, and web

- **Goldsky:** decode the three events, one fixture each in `test/every-event.test.mjs`. The views read events from
  the raw event rows, as 0020 does for the vetoer's event, so events emitted before the decoder update need no
  replay; this is to be confirmed against 0020 when built, and a fixture test inserts a `ProposalFastTracked` as a raw
  row from before the deploy and checks the resulting state in `governance.proposals`. If the confirmation fails, the
  migration includes a backfill.
- **Old Governor detection:** a tribe whose Governor predates the fast track has no `fast_track` function. The app
  simulates it once per Governor code hash (`wasm_hash`), caches the answer, as it probes `close_list` on older
  ClaimMinters, and hides every fast-track control when the call fails.
- **Database:** a new migration (the next after the vetoer's `0020_proposal_vetoed.sql`) that, like 0020,
  recreates the views rather than editing earlier migrations:
  - a `fast_track` CTE over `ProposalFastTracked` (`fast_votes`, `urgent`) and `FastTrackReached` (`reached_at`),
    joined to `governance.proposals` by `proposal_id`, adding those three columns;
  - the state `CASE` in `governance.proposals` (today `0016_condition_casts.sql:76-89`, which decides 'active' on
    time alone) mirrors `proposal_state_internal` in the same order: `executed`, `canceled` (including vetoed),
    `queued` and its expiry, `pending`; then "succeeded when `fast_votes` is set and `for_votes >= fast_votes` and
    `for_votes + abstain_votes >= quorum_votes`", expiring at `vote_end + 14 days` like any Succeeded proposal; then
    'active'; then, for an ended proposal, "defeated when `urgent` and `for_votes < fast_votes`" before the normal
    succeeded line. `fast_votes` is `numeric(78, 0)`, like the other u128 columns;
  - the tribe's current `FastTrack` (its values, or none) from `FastTrackChanged`, beside the other governor
    settings the read model keeps from `GovernorInitialized` and the `*Changed` events
    (`0004_governance_views.sql`);
  - `app.proposal_list` and `app.proposal_detail` add the new columns, as 0020 does.
- **Proposal state in the app** (`apps/web/src/lib/proposal-state.ts`): no new chain state. "Passed" covers an early
  decision; the proposal page adds "Passed early, with 81% of all votes" and "Voting closed early". An urgent
  proposal that ended below the threshold is "Didn't pass" like any other, with the reason beneath it: "Urgent
  proposals need 75% of all votes For. This one reached 64%."
- **Composer:** a "Make this urgent" choice, shown only when the tribe has the fast track on. It states the effective
  timings and the threshold in plain words: "This proposal passes only if members holding 75% of all votes vote For.
  Voting opens in 1 hour and closes 6 hours later." Below it: "Fast track: a supermajority proposal (DAO)".
- **Proposal page:** progress towards the threshold next to the tally (`VoteTally`), as "For: 61% of all votes, 75%
  needed to pass early". Every proposal with a side key, urgent or not, says "Can pass early" on lists and cards,
  so members who plan around the normal timings are not misled when a normal proposal can close early with the fast
  queue delay (outside review). Urgent proposals carry an "Urgent" badge (`Badge`, `warning` tone) on lists and cards.
- **After early decision:** "Queue now" appears at once. The NQG keeper cron could queue such proposals automatically
  later; not in scope.
- **Manage → Governance:** a "Fast track" panel with the values (early decision shown as on or off), their effective (clamped) values, and a turnout
  hint: the highest For share of the voting supply over the tribe's last ten proposals, next to the threshold. It
  warns when supply that can never vote For (delegations to DAO custody made before the delegatee became custody;
  NQG members who have left since the epoch was staged) is more than `10,000 − threshold_bps` of the supply, because
  then the threshold, and so cancelling by vote, is out of reach.
- **Veto a proposal (`veto-proposal`):** the vetoer branch's existing composer action calling `governor.veto(proposal_id,
  treasury)`, offered on every tribe. With the fast track off it is a normal proposal. With it on, "Make this urgent"
  is locked on. This is deliberate: the contract also accepts a normal proposal that reaches the threshold early, but a normal
  one that does not would pass, queue, and then fail `VetoBelowThreshold` at execution. Copy: "This proposal cancels proposal #12. It runs only if
  members holding 75% of all votes vote For."
- **Feed and share cards:** "Urgent proposal opened" only when `ProposalFastTracked.urgent` is true; "Passed early with
  81% of all votes" from `FastTrackReached`; "Proposal #12 was cancelled by vote" from `ProposalVetoed` with `by_tribe`. Share cards add the status words "Urgent" and "Passed early".
- **Proposal actions:** one composer action, `set-fast-track`, calling `governor.set_fast_track(Option<FastTrack>)`,
  prefilled with app defaults (not contract defaults): 75%, notice 1 hour, vote 6 hours, queue delay 1 hour, early
  decision off (a checkbox, "Let normal proposals pass early when they reach the threshold", with a line that
  voting then closes early). It warns below 66.67%. It and
  proposal review show the effective (clamped) values beside the entered ones, and "Queue now" shows the ETA it will
  set and why (fast or normal delay). The action is
  flagged in proposal review as a sensitive change, like the transfer lock (`SECURITY_MODEL.md:73`), whenever it
  turns the fast track on, lowers `threshold_bps`, or shortens a timing. The flag comes from the decoded call on the
  proposal page, so a proposal made from the CLI is flagged too.
- **Create-tribe flow:** the governance step's "Fast track" choice (§5.1), off by default, with early decision
  off by default when it is turned on, with one line under each
  option: Off, "Every proposal takes the full voting and queue times."; On, "Proposals that most members support can
  pass within hours." When On, the same turnout and founder-supply warnings as the launch checklist.
- **Launch setup checklist:** a "Fast track" review in the launch plan (`apps/web/src/lib/launch-steps.ts`, shown by
  `apps/web/src/components/launch/launch-setup.tsx`), beside the other optional reviews, never a blocker in
  `launchReadinessIssues` (`apps/web/src/components/create-dao/launch-readiness.ts:147-171`). It reads "Off: every
  proposal takes the full voting and queue times" or the threshold and timings, with a link to change it. "Off" is
  a complete answer. When on, it shows two warnings: turnout ("Members who don't vote count against the threshold;
  if more than 25% of votes are never cast, no proposal can use the fast track") and founder supply ("Founders hold
  80% of the votes, above the 75% threshold, so they can pass urgent proposals on their own"), from the founder
  share the launch page already reads. The vetoer uses the same pattern (PR #225).
- **Copy:** British English, the plain term first and the DAO term beneath (`DESIGN.md` Voice). Never "emergency"
  in the product name of the feature; "urgent" describes a proposal, "fast track" the setting.

## 8. Threat model

Each claim about today's behaviour cites the code.

### 8.1 A minority acting in bad faith

A minority that passes a proposal by simple majority at low turnout (quorum is 1 to 5,000 bp of the supply, For and
Abstain counting, `contract.rs:886-887`) has it queued with ETA `T = queue time + queue_delay`. To stop it, the
remaining members need `veto` by the Treasury (§5.6) from a proposal that reaches the threshold, executed before `T`.
With early decision, the response takes `fast voting delay + time to gather votes + fast queue delay`. The members
have the malicious proposal's whole voting period plus its queue delay to respond, so the response fits whenever
`fast voting delay + fast queue delay < voting_period + queue_delay` and the votes arrive in time. The Manage panel
warns when the fast voting delay plus the fast queue delay is not shorter than the normal queue delay. The warning
uses the queue delay alone, not the larger bound above, because members often notice a bad proposal only once it is
queued; from then on they have exactly `queue_delay`.

If the members who object cannot reach the threshold (§8.4), the fast track does not help, and only a vetoer can.

### 8.2 A captured supermajority

A holder or delegate with at least `fast_votes` already controls the tribe on the normal path; the fast track lets
them act in `fast voting delay + fast queue delay`, as little as ten minutes, instead of days. The members lose their
reaction time, including the time to sell before a hostile proposal runs (on an unlocked tribe).

- **Delegation concentrates it.** Votes delegated to one address count fully for that delegate; holders cannot take
  them back for a proposal already made, because votes are read at the ledger before `propose`
  (`contract.rs:1091-1095`, `SECURITY_MODEL.md:109`). A delegate holding 80% of delegations can pass an urgent
  proposal alone.
- **Early decision on normal proposals** gives the same speed without the "Urgent" signal; the "Can pass early"
  label (§7) is the mitigation, and early decision is off unless the tribe turns it on.
- **Mitigations.** The vetoer during the period when supply or delegation is concentrated, a fast queue delay long
  enough for the vetoer to act (the one-hour floor), and the sensitive-change flag on any proposal that turns the
  feature on or lowers its threshold.

### 8.3 Founders at launch

`SECURITY_MODEL.md:286` already records that a majority holder can propose, vote, queue, and execute about 15 minutes
after launch with minimum timings. The fast track adds nothing for a tribe on minimum timings. For a tribe with long
timings it removes the delay for a founder group at or above the threshold. Because the fast track can be set before
launch (owner's decision), this is a launch-time risk the members and bidders must be able to see: the launch
checklist warns the launch admin when founder supply is at or above the threshold, the tribe's governance page shows
the fast track and its threshold from day one, and `SECURITY_MODEL.md`'s founder-supply limitation gains a line that
founders above the threshold can use the fast track at launch. The one-hour fast queue delay floor is the remaining
reaction time.

### 8.4 Non-voters make the threshold unreachable

Anyone not voting For counts against the threshold: at 80%, more than 20% of the supply abstaining, voting Against,
or simply absent blocks it. Sources of supply that can never vote For:

- members who do not vote (the common case);
- delegations made before the delegatee became DAO custody, which stay in the voting supply but cannot be cast
  (`SECURITY_MODEL.md:108`; the Treasury may not vote, `contract.rs:1237`);
- on the NQG adapter, a member whose membership token has left their account since the epoch was staged: their power
  stays in the epoch total but reads 0 (`contracts/nqg-votes/src/contract.rs:736-746`), until a new epoch is
  activated.

This is the feature's limit, not a flaw: it is what makes "fast" mean broad agreement. The Manage turnout hint (§7)
is the mitigation.

### 8.5 Races between an urgent proposal and a queued malicious one

- The malicious proposal runs at `T` unless vetoed before. `treasury.execute` is permissionless, so the attacker runs
  it at `T` exactly. The response must execute in a ledger before that.
- The response cannot be front-run into failure: it cancels by id through `veto`, which accepts Pending, Active,
  Succeeded, and Queued proposals (`feat/governor-vetoer` `contract.rs:477-484`). If the target has already run, the
  response fails and reverts, which changes nothing.
- An attacker cannot slow the response with spam: other proposals do not affect its state, and its id is bound to its
  proposer.
- A majority acting in bad faith can first pass a proposal that lowers `queue_delay`, which shortens `T` for
  proposals queued after it (`set_queue_delay` comment, `contract.rs:262`). That proposal is itself visible for a full
  normal cycle and can be cancelled by `veto` by the Treasury.
- The bad-faith side cannot cancel the response unless it also holds the threshold; a hostile vetoer can (§8.2).

### 8.6 Cancelling by vote needs the threshold

With the fast track off, cancelling by vote is a simple-majority action by design (§5.6). With it on, or on when the
running proposal was made, the gate stops a simple majority from cancelling a proposal directly; turning the fast
track off in the same proposal, or in a parallel one, does not lift it (GOV-01, fixed with `FastTrackOffLedger`). It does not make every power to cancel need the
threshold. A simple majority keeps two indirect routes, found in the outside review:

- **Installing a vetoer.** `set_vetoer(Some(x))` needs only the admin, so one normal proposal can name a vetoer, who
  accepts and can then cancel anything with no threshold (`feat/governor-vetoer` `contract.rs:374-417`, `462-473`).
- **Downgrading the Governor.** A proposal that upgrades the Governor to code without the gate and then calls `veto`
  would run the second action on the old code. This needs the Manager to have approved that downgrade pair
  (`manager/src/contract.rs:654-677`: an explicit `UpgradeApproval(from, to)` and the same implementation name).

So the real property is: every simple-majority action, including naming a vetoer or changing code, takes one full
normal cycle, in which members at the threshold can cancel it. The design keeps that property by:

- flagging `set_vetoer(Some)` and Governor and Treasury `upgrade` as sensitive changes in proposal review, like
  `set-fast-track`;
- a release rule: the Manager never approves an upgrade from a fast-track Governor to one without the gate
  (the release promotion checklist in `docs/AGENT_WORKFLOW.md`, and `SECURITY_MODEL.md`). The registry does not
  enforce it; the December 2026 review (GOV-06) accepted that, with the rule as the control (owner, 2026-12-08);
- the threshold gate on `set_vetoer(Some)` by the Treasury while the fast track is on, or was on when the proposal
  was made (§5.6; owner, 2026-12-06; GOV-01);
- clearing a pending nomination when a passed proposal turns the fast track on, so a vetoer named by simple majority
  while it was off cannot accept once it is on (GOV-03).

The `Running` key (§5.6) binds the check to the running proposal, so a normal proposal cannot borrow the threshold of
an earlier fast one. Invariants for later releases, written into `SECURITY_MODEL.md`:

- the Treasury has no `__check_auth`; `execute` is not reentrant; and `consume` runs before any call the Treasury
  authorises, including the nested calls it pre-authorises with `authorize_as_current_contract`
  (`treasury/src/contract.rs:292`);
- the Treasury's code is trusted: a Treasury upgrade that adds another path to its authority voids the gate;
- one Treasury per Governor: the Governor's Treasury is fixed for its life (`contract.rs:433-443`), and a Treasury
  that later served another Governor would run proposals whose `consume` writes `Running` in that other Governor,
  so this one's gate fails closed.

If any of these changes, `Running` no longer identifies the proposal and the gate must be redesigned.

### 8.7 Vote sources and the NQG adapter

The premise "no remaining votes can reverse the result" needs **no voter's weight at a ledger to exceed what the
supply at that ledger counts for them,** so that the sum of all cast votes is at most the supply. The adapter
interface does not yet state this (`docs/designs/governance-adapter.md`, "Semantics an adapter must keep", rules 1-4).

- **Token:** holds. Each token is one voting unit, moving it into the Treasury or a non-voting module burns the unit,
  and the supply checkpoint counts the units (`contracts/token/src/contract.rs:28-44`, `699-718`).
- **NQG adapter:** holds. The epoch total is the sum of the staged powers (`nqg-votes/src/contract.rs:308`), pruning
  lowers both (`contract.rs:344-375`), and a vote reads at most the staged power (`contract.rs:736-746`). A token
  moved by a transfer agent during staging can give power to two accounts, but both powers are in the total.
- **Future adapters:** add rule 5 to the adapter design: "Bounded weights: the sum of `get_votes_at_checkpoint` over
  all accounts at a ledger never exceeds `get_total_supply_at_checkpoint` at that ledger."
- **NQG timing:** an epoch activated at ledger L is first seen by a proposal made after L
  (`nqg-votes/src/contract.rs:380-385`). An urgent proposal made just before an activation uses the old epoch,
  including members who have since left. The fast voting delay does not change this: the snapshot is at `propose`.

### 8.8 Quorum values above 5,000 bp

New quorums are capped at 5,000 bp (`check_quorum_bps`, `contract.rs:750-754`; `common/src/lib.rs:104`), but a
higher quorum stored by an earlier release is kept (`contract.rs:343`). The state rule checks quorum explicitly
(§5.4), so such a tribe's early decision needs both `fast_votes` and its quorum.

### 8.9 Delegation and snapshot timing

Votes, the voting supply, and so `fast_votes` are all read at the ledger before `propose` (`contract.rs:1091-1095`).
The fast voting delay is notice only; it never lets anyone add to their weight for that proposal.

**Decision (December 2026 review, VS-01): a vote counts the lesser of the voter's votes at the snapshot and at the
ledger before the vote.** With the snapshot alone, power held for one ledger (bought, borrowed, or delegated, then
handed back) counted for the whole vote, and with the fast track decided an urgent proposal. Options weighed:

- *Snapshot at the first ledger at or after `vote_start`, recorded by the first `cast_vote` or a permissionless
  `snapshot` call* (the review's suggestion). Rejected: whoever calls first chooses the ledger, so an attacker who
  rents at that ledger and calls is as strong as before, only later. It would also move the quorum and `fast_votes`
  off `propose`, which the read model (0021), the web's progress lines, and proposals in flight across an upgrade all
  rely on, and add an event and a migration.
- *The lowest votes at any ledger from the snapshot to the vote.* The only rule that makes power be held throughout.
  Not built (owner, 2026-12-08): it needs a new function in the vote-source interface, built in both the token and
  the NQG adapter, and a vote that walks the voter's checkpoints.
- *The lesser of the snapshot and the ledger before the vote* (chosen). Power held for one ledger around `propose` no
  longer counts; no single ledger decides the weight. It reads two ledgers, not every ledger between them, so an
  attacker who borrows the votes again for the ledger before they vote still counts in full: the attack takes two
  borrowings instead of one, and the second is visible during the voting delay
  (`vs01_votes_borrowed_again_before_the_vote_still_count` records it). Each
  weight is at most the voter's snapshot votes, so the sum of weights stays within the snapshot supply: the quorum,
  `fast_votes`, and the above-half premise are unchanged. One extra checkpoint read per vote, at the previous ledger
  (always live). Nothing changes in storage, events, the read model, or the gate, and proposals in flight across the
  upgrade simply use the new rule for votes cast after it.

Its cost: votes a member gives up after the snapshot (selling a token, delegating away) no longer count on proposals
they have not yet voted on, and votes received after the snapshot never did. Power held at both ledgers, or borrowed
twice, still counts; tribes with a market for memberships keep the vetoer or locked transfers as their answer to that. A short delay
does mean members have less time to notice, which matters for the minority who would vote Against: their Against
votes cannot stop a proposal that has reached the threshold, but they record dissent and feed the turnout hint.

### 8.10 While a migration is due

Only recovery proposals run (`upgrade` and `migrate`, `treasury/src/contract.rs:260-266`), so nobody can cancel
anything by vote, and a recovery proposal can install any approved code. The design refuses `propose_urgent` in this
state (§5.2), so a recovery proposal always takes the normal timings and the vetoer keeps its window.

### 8.11 Spam and griefing

`propose_urgent` needs the same proposer votes as `propose` (`contract.rs:1091-1098`). An urgent proposal that misses
the threshold is Defeated when its short vote ends and costs the tribe nothing but attention.

## 9. Tests

Contract (`contracts/governor/src/test.rs`):

- Settings: `set_fast_track` admin-only, behind the layout gate; `InvalidFastTrackBps` at 5,000 and
  10,001 and accepted at 5,001 and 10,000; `InvalidFastTrackTiming` at 299 s and 30 days + 1 s and accepted at 300 s and
  30 days; `None` turns it off; `FastTrackChanged` carries old and new; `fast_track_effective()` returns the clamped
  values.
- `ProposalFastTracked` emitted by `propose` and `propose_urgent` while on, with the right `fast_votes` and `urgent`,
  and not emitted while off.
- An early-decided proposal cannot be cancelled by its proposer (`ProposalNotCancellable`).
- `proposal_fast_track` returns the stored record, and `None` for a proposal made while off.
- One proposal that upgrades the Governor and then calls `set_fast_track` succeeds (`contracts/e2e`).
- The Treasury has no `__check_auth` (a spec check in `bindings-drift.test.ts` or the e2e crate), so the `Running`
  invariant (§8.6) cannot be broken silently.
- Worked example and dev seed: an e2e scenario `fast_track_tribe` that leaves one proposal in each state (Active near
  the threshold, Passed early, urgent Defeated, Queued with the fast ETA), with matching DB fixtures; one command runs
  it, and the governance guide links it.
- `fast_votes` rounding: threshold exactly met succeeds early; one vote short stays Active; supply 1 and 2 at 5,001 bp.
- The setting changed or turned off while a proposal is open: the stored `fast_votes`, `urgent`, and
  `fast_queue_delay` still apply.
- Urgent proposal: Defeated at its vote end below the threshold even with For > Against and quorum met; Succeeded
  early at the threshold; `propose_urgent` with the feature off fails `FastTrackOff`.
- Normal proposal decided early: `cast_vote` then fails `ProposalNotActive`; `FastTrackReached` emitted once.
- Fast queue delay applied only when the threshold was reached; normal delay otherwise.
- Clamping: fast timings above the normal ones use the normal ones; lowering a normal timing below a fast one in one
  proposal works in either order.
- Both expiry windows: Succeeded-early unqueued expires at `vote_end + 14 days`; Queued at `eta + 14 days`.
- Feature off: no side key written, every existing test unchanged; key guard test (`storage.rs:259`) updated for
  `FastTrack`, `ProposalFastTrack`, and `Running`.
- Legacy quorum above 5,000 bp: early decision needs the quorum too.
- `veto` by the Treasury: allowed from a proposal that reached the threshold, with and without a vetoer set; refused
  (`VetoBelowThreshold`) from one that did not, including when an earlier fast proposal ran in the same ledger and
  when `veto` is reached through an `authorize` tree; refused (`VetoNotFastTrack`) with no `Running` entry and for a running proposal
  made while the fast track was off; allowed for one that reached its threshold before the fast track was turned off;
  refused below a legacy quorum; emits `ProposalVetoed` with `by_tribe` true. The vetoer's own path is unchanged.
- `FastTrackReached` emitted only when the state flips: not when For passes `fast_votes` below a legacy quorum.
- Upgrade with an urgent proposal in flight: the next release reads `FastTrack`, `ProposalFastTrack`, and `Running`
  unchanged, and the urgent proposal can still be queued and executed (extends `contracts/e2e`).
- NQG adapter as vote source (`nqg-votes` testutils): early decision and urgent proposals.
- Invariant clause in `contracts/e2e/src/voting_invariant.rs`'s random sequences: no urgent proposal reaches Executed
  with For below its `fast_votes`, and no Treasury `veto` succeeds from a running proposal below its threshold.
- Budget: `cast_vote`, `proposal`, `proposal_ids` with a full page, `queue`, `consume`, and both `veto` branches stay
  within the resource limits with the extra reads; `cast_vote` reads the side key once and reuses it for the
  `FastTrackReached` check.
- Normal queue delay below the fast floor: the fast queue delay equals the normal one.
- The fast queue delay is fixed at propose: turning the fast track off, or raising its queue delay, after an urgent
  proposal is made does not change that proposal's ETA.
- `queue` renews the tally and the side key; `veto` after the longest lifecycle still reads them.
- Setup: the launch admin's `set_fast_track` with a value and with `None` succeeds; after an assurance drive's early
  handoff it fails for the launch admin; the constructor and the Manager's `create_dao` accept a valid `fast_track`
  and refuse each out-of-bounds field (`InvalidFastTrack` in the Manager), and `None` creates a tribe with it off.
- Turning it off with proposals open: an urgent proposal still needs its stored threshold and is Defeated below it; a
  proposal with a side key can still decide early and queues with its stored fast queue delay.
- The members' veto with the fast track off: a simple-majority proposal cancels another; with it on, the same
  proposal fails `VetoNotFastTrack`; after turning it off, the simple-majority rule applies again.
- `propose_urgent` while a migration is due fails `StorageVersionMismatch`; a recovery proposal through `propose`
  still runs.
- `early_decision` false (the default): a normal proposal writes no side key, never decides early, uses the normal
  queue delay, and cannot cancel another proposal; an urgent one still works. `early_decision` true: a normal
  proposal decides early at the threshold.
- `FAST_QUEUE_DELAY_MIN`: `set_fast_track` refuses a queue delay of 3,599 s and accepts 3,600 s; a tribe whose normal
  queue delay is 300 s (the test presets) still gets 300 s.
- `set_vetoer(Some)` by the Treasury while the fast track is on fails `VetoBelowThreshold` from a proposal below the
  threshold and succeeds from one that reached it; with the fast track off it succeeds from any passed proposal;
  `set_vetoer(None)` succeeds from any passed proposal.
- A Treasury `veto` proposal made under the vetoer release and executed after the upgrade still runs while the fast
  track is off, and fails `VetoNotFastTrack` if the tribe turned the fast track on in between (`contracts/e2e`); the
  release note says so.
- `propose_urgent` without the `#proposer=` suffix fails `UrgentNeedsProposer`; a `propose` of the same content
  cannot then take an urgent proposal's id.
- `fast_votes` near `u128::MAX / 10_000` fails `MathOverflow`, as the quorum does.
- `fast_votes` equal to the quorum, both met by the same vote: `FastTrackReached` emitted once.
- `veto` reached through an `authorize_as_current_contract` tree from a proposal below the threshold fails
  `VetoBelowThreshold`.
- A `Running` entry left by an earlier ledger's execution never satisfies the gate (it is overwritten first).
- A proposal that lowers the normal voting period below the fast one: an urgent proposal made after it uses the
  normal (shorter) period.

Web and indexer: the SQL state view against fixtures for each §5.4 rule and the ordering cases (decided early then
expired, decided early then queued, urgent with For > Against but below `fast_votes`); the composer's urgent choice hidden when
off; the decided-early race (`ProposalNotActive` shown as decided); `veto-proposal` is a normal proposal when the fast
track is off and cannot be proposed without urgent when it is on; the create flow defaults to Off (and early decision to off when
turned on) and validates the values; the composer defaults to 75% and warns below 66.67%; the Manage turnout hint
reads the highest For share of supply over recent proposals on testnet and showcase tribes; the launch checklist shows the fast-track review, never blocks on it, and shows the turnout and
founder-supply warnings only when it is on; presets with and without `fastTrack` pass `deploy-dao.mjs` validation; a vote refused after early decision shows "Your vote was not recorded"
with the right fee line, never success; the execute screen names the cause of 7529 and 7530; activity-feed fixtures for `ProposalFastTracked` (urgent and not), `FastTrackReached`, and a
`ProposalVetoed` with `by_tribe`.

## 10. Docs

`SECURITY_MODEL.md` (contract limits, governance execution path, known limitations, and the recovery-readable key
list at line 150, which gains `FastTrack`, `ProposalFastTrack`, and `Running`: every later release must keep them
readable, as it must the existing proposal keys), `PROPOSAL_ACTIONS.md` (`set-fast-track`, `veto-proposal`),
`TODOS.md` (notifications for urgent proposals; the keeper queuing early-decided proposals), the vetoer's
`apps/docs/content/reference/proposal-actions.mdx` row that says a simple majority can veto "for now" (rewritten to
the threshold rule), `apps/docs/content` (the governance guide with a "Turn
on the fast track" recipe and copy-paste stellar CLI and binding examples for `set_fast_track` with a value and with
`None`, `propose_urgent`, `fast_track_effective`, and `proposal_fast_track`; limits and timings; error messages with
the table in §5.8; the proposals concept page), the create guide's voting page and the setup guide's launch page (choosing the fast track, off by default, and the
checklist review), a release and upgrade note and a callout on the proposal-actions page: "On a tribe with the fast
track on, cancelling a proposal by vote needs the fast-track threshold; a cancellation proposal queued before the
fast track was turned on will fail", the QA walkthroughs (`docs/qa/WALKTHROUGHS.md`: create a tribe with the fast
track off and on, the launch checklist review, turning it off with an urgent proposal open), `presets/README.md`
(the optional `fastTrack` object), `docs/designs/governance-adapter.md` (rule 5), and the release checklist rule that the Manager never approves a
downgrade from a fast-track Governor to code without the gate.

## 11. Decisions

The owner decided every open question on 2026-12-06.

1. **Threshold floor.** Accepted: the contract floor is 5,001 bp (the mathematical bound); the app defaults to 7,500
   when a tribe turns the fast track on and warns below 6,667.
2. **Limit urgent proposals to certain actions?** Accepted: no limit. The urgent actions that matter (cancel a
   proposal, upgrade, lock transfers, cut an allowance) are the powerful ones, and the threshold is the limit.
3. **Cancelling by vote needs the threshold.** Decided (research note §7.6 Q3); mechanism in §5.6.
4. **Count Abstain?** No: counting only For keeps premise 1 true. Abstain still counts for quorum.
5. **Cancelling by vote when the fast track is off.** Decided: the members' veto is always on. With the fast track off
   it uses the simple-majority rule of the vetoer release (§5.6).
6. **Fast queue delay floor.** Accepted: `FAST_QUEUE_DELAY_MIN = 3_600` in the contract, still clamped to the normal
   queue delay, so test presets at 300 s keep working. Members get at least `min(one hour, normal queue delay)`.
7. **Set before launch.** Decided: yes, through the constructor, the Manager's config, the create flow, and presets,
   and part of the launch checklist (§5.1, §7).
8. **Measure turnout before the contract work?** Changed: no gate on mainnet data, which is far off. The turnout
   hint is built with the web work and read on testnet and showcase tribes; Nouns Builder (Ethereum) turnout is an
   optional proxy.
9. **C or E?** Accepted: keep C (§4). E, the protective-actions lane, is the fallback if observed turnout shows the
   threshold is out of reach.
10. **Early decision as its own switch.** Accepted, with the default changed to off (§5.1): the urgent route covers
    emergencies, early decision closes voting on normal proposals, a tribe should opt into that knowingly, and off
    means fewer side keys.
11. **Naming a vetoer needs the threshold while the fast track is on.** Accepted: the same gate on
    `set_vetoer(Some)` by the Treasury, built in the fast-track work, not in the vetoer's PR (#225). Removing a
    vetoer stays a normal proposal.
12. **`Running` in the vetoer's PR?** Rejected: it ships with the fast track's contract step (§12), since adding it
    early saves nothing and costs a storage write on every execution.

## 12. Build order

1. The vetoer merges (PR #225, `feat/governor-vetoer`), with `veto(proposal_id, caller)` and its Treasury branch, in
   which any passed proposal may cancel another. No `Running` write and no `set_vetoer` gate in it.
2. Contracts 0.7.0 audit closes.
3. Fast track contracts: settings (constructor, setter, and the Manager's `GovernanceConfig`), `propose_urgent` (suffix required, refused while a migration is due),
   side key with the fixed fast queue delay, `early_decision` (off by default), `FAST_QUEUE_DELAY_MIN`, state and
   queue rules, the `Running` write in `consume`, the threshold gate in `veto` and on `set_vetoer(Some)`, events,
   errors, tests. Bindings regenerated. Not gated on turnout data.
4. Indexer and database: events and the state view.
5. Web, part 1: the create flow's fast-track choice, the launch checklist review, presets, the composer's urgent
   choice, progress on the proposal page, the Manage panel and the turnout hint (read on testnet and showcase
   tribes), the
   `set-fast-track` action, the `veto-proposal` gate, and the review flag. Docs in the same pull requests.
6. Web, part 2, once a tribe has turned the fast track on: feed lines, share-card words, and badges.
7. Audit: the Governor changes (state rule, `veto` gate, `Running`, `consume`) are outside the 0.7.0 audit, which
   targets the tagged release. They need their own audit before mainnet, with the vetoer's changes if those are also
   after 0.7.0.
8. Testnet: upgrade one tribe's Governor by proposal, run an urgent proposal end to end, then the rest.

## 13. Review outcomes

Reviewed 2026-12-06 with gstack `/autoplan`. Codex was not installed, so every phase ran with Claude reviewers only;
there is no cross-model confirmation, and the strategic findings below are flagged for the owner rather than applied
as changes of direction. The design phase was skipped by the scope detector (no UI surface beyond the copy reviewed in
the DX phase). Full review record: `.gstack/tmp/autoplan/active-plan.md` (local, git-excluded).

| Review | Result |
| --- | --- |
| CEO (selective expansion) | 3 spec-review rounds (36 issues, all applied) and an independent CEO voice (9 findings, 2 critical) |
| DX (polish) | 26 findings (1 critical), overall DX 5/10 → 7/10; 24 applied, 1 rejected, 1 deferred |
| Engineering | Step 0 (5 findings), independent eng voice (14), outside voice on the threat model (8); all applied |

### Applied

| Source | Finding | Where |
| --- | --- | --- |
| Spec 1 | `veto` cannot tell the Treasury from the vetoer; the gate needs the running proposal | §5.6 (rebased on the vetoer's `veto(id, caller)`), `Running` |
| Spec 1 | `Running` must be written on every `consume`, since an `authorize` tree can reach `veto` | §5.6 |
| Spec 1 | `FastTrackReached` must fire only when the state flips (legacy quorum) | §5.4, §6, §9 |
| Spec 1 | New keys must stay readable by later releases | §10, §9 upgrade test |
| Spec 2 | Vetoer branch moved to `veto(id, caller)`, `NotVetoer` 7525, event `{ vetoed_by, by_tribe }` | §2, §5.6, §5.8, §6 |
| Spec 2 | Fail closed when `Running` or the side key is missing; read the tally directly | §5.6 |
| Spec 3 | Settings tests, cancel after early decision, migration shape, urgent-defeated copy, docs row | §9, §7, §10 |
| Spec 3 | The binding rests on the Treasury having no `__check_auth` | §5.6, §8.6, §9 |
| CEO V1 | The threshold may be unreachable; no turnout data | premise 6; turnout hint read on testnet (§11 Q8) |
| CEO V2 | Tribes with the fast track off would lose cancel-by-vote | Made explicit, then settled by the owner: the members' veto is always on (§5.6) |
| CEO V3 | A protective-actions lane was never weighed | §4 approach E, §11 decision 9 |
| CEO V4 | After the vetoer's sunset a captured supermajority has a 10-minute path | premise 5, §11 decision 6 |
| CEO V5 | The changes need their own audit | §12 step 7 |
| CEO V6 | Demand is assumed | §1 |
| CEO V7 | Web scope too wide for a first release | §12 web parts 1 and 2 |
| CEO V8 | Early decision closes dissent on normal proposals | §11 decision 10 |
| CEO V9 | Prior art thin | §4 table |
| DX F1 | A refused vote after early decision could read as success | §5.4 copy, §9 |
| DX F2-F5 | Veto recovery path, one code for four causes, fix text | §5.8 (7526-7531, split 7529/7530) |
| DX F7 | Error codes not reserved | §5.8 |
| DX F8-F10 | Pre-validation, clamp visibility, indexer behaviour | §5.8, §7 |
| DX GS1-GS3 | One-proposal switch-on, dev seed, composer defaults | §5.1, §9, §7 |
| DX API1-API4 | `proposal_fast_track` getter, named struct, names, CLI examples | §5.1, §5.3, §10 |
| DX D1-D3 | Examples, upgrade note, 75% copy | §10, §7 |
| DX E1, E3 | Urgent lock is deliberate; `__check_auth` guard test | §7, §9 |
| Eng step 0 | `early_decision` semantics, side-key rent, rule placement, invariant test, no `Running` getter | §5.1, §5.3, §5.4, §5.6, §9 |
| Eng 1 | The 1-hour floor claim was false because of the clamp | §5.1, §11 decision 6 |
| Eng 2 | `early_decision` missing from the spec | §5.1, §5.3, §9 |
| Eng 3 | A simple-majority veto queued before the upgrade fails after it | §9, §10 release note |
| Eng 4 | Urgent proposals could be front-run by an id squat | §5.2, 7531 `UrgentNeedsProposer` |
| Eng 5-6 | Raw-row backfill; SQL `CASE` order | §7 |
| Eng 7-8 | Checked `bps_of`; budget scope | §5.3, §9 |
| Eng 9-14 | Invariant scope, boundary test, `Running` TTL, probe caching, flag source, warning text | §5.6, §8.6, §9, §7, §5.8 |
| Outside O1 | A simple majority can name a vetoer, or downgrade, to cancel without the threshold | §8.6, §11 decision 11, release rule |
| Outside O2 | Reading the queue delay at queue time lets a majority slow a response | §5.3 `fast_queue_delay`, §5.5 |
| Outside O3 | Urgent recovery proposals during a due migration | §5.2, §8.10 |
| Outside O5 | Early decision hides urgency | §7 "Can pass early", §8.2 |
| Outside O6 | Unstated Treasury invariants | §8.6 |
| Outside O7 | Uncastable supply makes cancelling out of reach | §7 Manage warning |
| Outside O8 | Tally TTL at execution | §5.5 |

### Changed by the owner after the review (2026-12-06)

| Requirement | Effect on the design |
| --- | --- |
| "make sure fast track planning ensures that DAOs can have this disabled if they dont want it" | Off by default and a complete choice; turning it off never strands an open proposal (§2, §5.1) |
| "both should be possible to setup before launch" | Constructor, Manager `GovernanceConfig`, create flow, and presets (§5.1); reverses outside review O4 (Live only) |
| "And part of the checklists" | Launch checklist review that never blocks, with turnout and founder-supply warnings; QA and docs entries (§7, §9, §10) |
| Owner's answers to §11, "Yes, send them" | Q1, Q2, Q6, Q9, Q11 accepted; Q8 changed to no gate on mainnet data; Q10 accepted with early decision off by default; `Running` moved from the vetoer's PR to the fast-track contract step (§11, §12) |
| Members' veto: "Keep it always on" | Fast track off: simple-majority cancel, as in the vetoer release; on: the threshold gate. Reverses the review's §11 decision 5 recommendation and removes the breaking change (§2, §5.6) |

### Rejected or deferred

| Source | Finding | Outcome and reason |
| --- | --- | --- |
| DX F6 | One error code per timing field | Rejected: one code plus composer pre-validation that names the field gives members the same information with fewer codes; SDK callers have the bounds table |
| DX D4 | A reachability and timing calculator | Deferred: outside DX polish scope; the turnout hint and Manage warning cover the first need |
| CEO E2 | Notify members of urgent proposals | Deferred to `TODOS.md` with the build: no notification channel exists |
| CEO E3 | Keeper queues early-decided proposals | Deferred to `TODOS.md` with the build: queueing is one click |
| CEO V1, V3, V8; Outside O1 | Changes of direction (measure first, approach E, early-decision switch, gating `set_vetoer`) | Put to the owner as open questions 8-11; decided 2026-12-06 (§11): no measure-first gate, C kept with E as fallback, early decision off by default, `set_vetoer` gated |
| CEO V2; Eng 3 | No cancel-by-vote in the vetoer release | Rejected by the owner's decision that the members' veto is always on |
| Outside O4 | `set_fast_track(Some)` only after launch | Rejected by the owner's decision to allow setup before launch; mitigated by the launch checklist warnings (§8.3) |
| Eng (TODOS) | Write the TODO entries now | Not done: this is a research-only change; §10 lists them for the build pull request |

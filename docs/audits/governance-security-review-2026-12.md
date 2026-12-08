# Governance security review, December 2026

An internal, attacker-minded review of Tribe Builder's governance: token voting, the NQG adapter, the vetoer, the
members' veto by vote, and the supermajority fast track. It is written to feed the external audit being prepared
against 0.7.0, which does not cover the fast track (`docs/designs/supermajority-fast-track.md` §12 step 7).

## 1. Scope and method

**Commit.** `f82fba50` (`feat/supermajority-fast-track`, PR #255, open at the time of review). It contains every
commit on `dev` up to `3680f216` (#258); the one later `dev` commit, `0e79a3a0` (#261), changes only docs.

**Code read.**

| Area | Files |
| --- | --- |
| Governor | `contracts/governor/src/` (`contract.rs`, `storage.rs`, `error.rs`, `events.rs`, `test_fast_track.rs`) |
| Treasury | `contracts/treasury/src/contract.rs` (`execute`, `for_each_action`, the self-call allowlist, `authorize`) |
| Manager | `contracts/manager/src/contract.rs` (`create_dao`, `GovernanceConfig`, launch and handoff, vote-source and upgrade approval) |
| Shared | `contracts/common/src/` (`fast_track.rs`, `clients.rs`, `gate.rs`, `upgrade.rs`, `admin.rs`, `lifecycle.rs`) |
| Vote sources | `contracts/token/src/`, `contracts/nqg-votes/src/` |
| Read model | `db/migrations/0021_fast_track.sql` (with `0016` and `0020`), `packages/goldsky` |
| Web | the proposal composer, decoding and review, the proposal page, the fast-track and vetoer flows in `apps/web` |

**Method.** Code over docs: every claim below cites the code at the commit above. Each credible attack was tried as a
test where practical. Proof-of-concept tests assert the behaviour the design intends and fail on this code; they are
kept out of the normal run so CI stays green:

- Rust: `#[ignore]`d tests whose names start `audit_`, in `contracts/governor/src/test_fast_track.rs` (module
  `audit_2026_12`) and `contracts/governor/src/test.rs`. Run them with
  `cargo test -p governor --lib -- --ignored audit_`.
- Web: `it.fails` tests in `apps/web/src/lib/governance-audit-2026-12.test.ts`. They pass while the finding stands and
  fail once it is fixed, at which point they become plain `it` tests.

The review was split four ways: the Governor and Treasury, the vote sources, the Manager and upgrades, and the read
model and web. Every finding below was checked against the code by the author of this report, and each one with a
PoC was reproduced.

**Severity.** Critical: members' funds or control can be taken without a vote. High: a governance rule the tribe
chose can be bypassed by a minority or by fewer votes than the rule requires. Medium: a rule can be weakened under
preconditions the tribe controls, or members can be misled into approving a bypass. Low: a narrow or costly
weakness, or a liveness problem. Informational: a note for the record.

## 2. Summary

| ID | Severity | Finding | PoC |
| --- | --- | --- | --- |
| GOV-01 | High | The fast-track gate on cancelling by vote and on naming a vetoer is bypassed by turning the fast track off within the same execution, or by a parallel proposal | 3 Rust tests |
| GOV-02 | Medium | Proposal review shows the GOV-01 bypass without a warning: turning the fast track off is not high risk, and `veto` and `set_vetoer` have no review entry | 4 web tests |
| GOV-04 | Medium | With early decision on, a recovery proposal gets the fast path, which `propose_urgent` refuses by design | 1 Rust test |
| GOV-03 | Low | A vetoer nominated by simple majority while the fast track is off can still accept after it is turned on | 1 Rust test |
| GOV-05 | Low | The composer does not make a proposal that names a vetoer urgent on a fast-track tribe: it passes and then fails at execution | described |
| GOV-06 | Low | No code check stops the Manager approving a downgrade to Governor code without the gate | described |
| GOV-07 | Low | The proposal list's state comes from the read model and can disagree with the chain near boundaries | described |
| GOV-08 | Low | The fast-track progress line can read as met while a legacy quorum is not | described |
| GOV-09 | Low | Slugs can be taken first by another tribe (already a known `TODO(pricing)`) | described |
| VS-01 | Medium | Votes are read at the ledger before `propose`, a ledger the proposer chooses: power held for one ledger counts for the whole vote, and with the fast track decides an urgent proposal | 1 Rust test |
| VS-02 | Low | NQG reads membership at vote time, not at the snapshot, so a weight read for a past ledger can change | described |
| VS-03 | Low | An NQG double stage can survive a prune sweep that runs over several transactions | described |
| VS-04 | Low | A vote-source supply above about `u128::MAX / 10,000` makes every `propose` fail, including the one that would fix it | 1 Rust test |
| INFO-01 to INFO-10 | Informational | See §6 | — |

No Critical finding. GOV-01 was reported to the owner when it was found, before the rest of the review.

## 3. Threat model per governance mode

**Actors.** A holder or delegate; a minority faction with enough votes to pass a proposal at low turnout; a captured
supermajority; the vetoer; the launch admin (before launch); the Manager's admin (code and vote-source approvals);
the operators of the indexer and web app; anyone (permissionless calls: `queue`, `treasury.execute`, `migrate`,
`accept_vetoer` by the nominee).

**Token voting.** Votes and the voting supply are read at the ledger before `propose`, and the quorum and the
fast-track threshold are fixed then (`contract.rs:1369-1373`, `:1435`, `:1454-1461`). The assets are the Treasury and
the modules' admin powers, which only a passed proposal reaches, through `treasury.execute`. The threats are
borrowed or double-counted voting power, supply games that move the quorum, and a minority acting at low turnout.

**NQG adapter.** Power is staged per epoch; the epoch total is the supply, and a proposal sees an epoch only once it
is active at its snapshot. The threats are a power read from a different epoch than the supply, power counted twice
during staging, and members who have left still counting in the supply.

**Vetoer.** One address, named by the admin, that must accept, with a sunset at most 365 days ahead
(`contract.rs:482-549`, `:659-667`). It can cancel any proposal that has not run, including its own removal. Threats:
a puppet vetoer named by a minority, a vetoer colluding with a minority, a vetoer that cannot be removed in time.

**Members' veto by vote.** A passed proposal calls `veto(id, treasury)` (`contract.rs:574-611`). With the fast track
off it needs a simple majority; with it on, the running proposal must have reached its fast-track threshold
(`require_running_reached`, `:1061-1077`, reading `Running` written by `consume`, `:727-732`). Threats: a minority
cancelling a proposal that had broader support, and any route around the threshold.

**Supermajority fast track.** Urgent proposals with short timings that pass only at the threshold, early decision
for normal proposals, a fast queue delay (`contract.rs:396-459`, `:1249-1322`, `:1574-1637`). Threats: a captured
supermajority acting within hours, a minority passing an urgent proposal, the fast path reaching code changes while
members cannot cancel, and the gate being bypassed.

**Recovery.** While a migration is due only proposals made entirely of `upgrade` and `migrate` on the Governor or
Treasury may be made, voted on, queued and executed (`contract.rs:833-863`, `treasury/src/contract.rs:322-341`), and
nobody can cancel by vote. The vetoer can still veto. Threats: slipping other actions into a recovery proposal, and
fast paths to new code.

## 4. Findings

### GOV-01 (High): the fast-track gate is bypassed within one execution

**Where.** `contracts/governor/src/contract.rs:582` (`veto`) and `:491` (`set_vetoer`):

```rust
if Self::fast_track(e).is_some() {
    Self::require_running_reached(e);
}
```

Both decide whether the gate applies from the fast-track setting **at the moment of the call**, while the proposal's
actions are running. `set_fast_track` is admin-only, and the admin is the Treasury, so a passed proposal can change
the setting between its own actions (`treasury/src/contract.rs:277-299` runs them in order).

**Attack.** On a tribe with the fast track on, one normal proposal, passed by simple majority:

1. `governor.set_fast_track(None)`: the gate is now off;
2. `governor.veto(target, treasury)`, or `governor.set_vetoer(Some(puppet), until)`;
3. `governor.set_fast_track(Some(original))`: afterwards the setting reads as if it never changed.

A second form needs no toggle inside one proposal: two normal proposals made in the same cycle while the fast track
is on, one turning it off and one cancelling. The first to run turns the gate off for the second.

**Preconditions.** The fast track is on; the attacker can pass a normal proposal (a simple majority with quorum,
which at low turnout can be a small minority of the supply); the target is still Pending, Active, Succeeded or
Queued when the proposal runs (or, for the puppet vetoer, any later proposal).

**Impact.** The fast track's gate exists so that, once a tribe turns the fast track on, cancelling by vote and naming
a vetoer need the supermajority (design §5.6, §8.6; the owner's decision on design §11 Q11). With this, neither does.
A named puppet can then cancel any proposal, with no threshold, until its sunset (up to 365 days), including the
proposals that would remove it. The design's claim that turning the fast track off "takes a full normal cycle" before
a second proposal can cancel does not hold: both happen in one cycle. `docs/SECURITY_MODEL.md` (the "Veto by vote"
bullet and the "A proposal can be stopped after it passes" limitation) says that with the fast track on only a
proposal that reached the threshold can veto; that is not true on this code.

**Likelihood.** Medium: it needs a passed proposal, so a full normal cycle in public view, but no special access,
and the review screen does not flag it (GOV-02).

**PoC.** `audit_gov01_one_proposal_turns_the_gate_off_to_veto`,
`audit_gov01_one_proposal_turns_the_gate_off_to_name_a_vetoer`, and
`audit_gov01_a_parallel_proposal_turns_the_gate_off_first`: a tribe of ten one-vote members with the fast track at
7,500 bp and a 10% quorum; one member votes For. Each test expects `VetoNotFastTrack` (7529); each proposal executes
instead.

**Recommendation.** Decide whether the gate applies from the fast track **as it was when the running proposal was
made**, not from the live setting:

- `set_fast_track(None)` records the ledger it ran in (`FastTrackOffLedger`, instance storage, additive, so no layout
  change). The gate applies when the fast track is on now, or when the running proposal's `vote_snapshot` is below
  `FastTrackOffLedger` (it was made before the fast track was turned off). This stops both forms above. A proposal
  made while the fast track was off that runs after it is turned on still fails closed, as today.
- Snapshotting the setting into `Running` at `consume` is simpler but stops only the one-proposal form; the parallel
  form still works (the third PoC covers it).
- Update design §5.6 and §8.6 and `docs/SECURITY_MODEL.md` with the property that then holds: turning the fast
  track off by simple majority lowers the bar only for proposals made after that proposal runs.
- Until the fix, GOV-02's review flags are the only signal members get.

### GOV-02 (Medium): proposal review shows the bypass without a warning

**Where.**

- `apps/web/src/lib/proposal-action-inspection.ts:63-67`: "Turn the fast track off" carries a plain note, without
  "High risk". The note also states that cancelling by vote "then needs a simple majority", which is the bypass
  described as normal.
- `inspectProposalAdminCall` has no case for the Governor's `veto` or `set_vetoer` (or the other Governor setters):
  they fall through to `return null` (`:111`), so review shows only the label from `contract-call-labels.ts:32-34`
  ("Veto a proposal", "Name or remove the vetoer"), with no risk note, no named target proposal, and no difference
  between naming and removing a vetoer.
- In the composer, `isHighRiskProposalAction` leaves out `set-fast-track` with mode `off`
  (`apps/web/src/lib/proposal-action-identity.ts:208`); `isSensitiveFastTrackChange` (`lib/fast-track.ts:101`)
  returns `false` for "off" and is unused.
- Nothing looks at a proposal's actions together, so `[off, veto, on]` is not called out.

**Impact.** A GOV-01 proposal made from the CLI reads as "Turn the fast track off" (a calm note), "Veto a proposal",
and "Turn the fast track on at 75%". The only High-risk chip sits on the harmless last step. The page shows a normal
proposal's majority rule, so it looks like a routine change. Design §5.6 says the turn-off proposal "is flagged in
review", and §8.6 relies on flagging `set_vetoer(Some)` and `upgrade` as sensitive; neither is built. `TODOS.md`
("Fast track: web part 2") plans to flag a fast-track change only when it lowers the threshold or shortens a timing,
which would also leave out raising the threshold to a value members cannot reach (see INFO-03).

**PoC.** `apps/web/src/lib/governance-audit-2026-12.test.ts`: turning the fast track off is not high risk in review
(the note starts "Every proposal made after this…"), `veto` and `set_vetoer` return `null` from
`inspectProposalAdminCall`, and `isHighRiskProposalAction` is `false` for a fast-track "off" step.

**Recommendation.** Mark as "High risk" in review: `set_fast_track(None)` and any fast-track change, `veto` by the
Treasury (naming the target proposal by number and title, with its state), `set_vetoer(Some)` (naming the address and
sunset), and Governor and Treasury `upgrade`. Add a proposal-level warning when one proposal both changes the fast
track and calls `veto` or `set_vetoer`, and treat the same combination as an error in the composer. Reconcile the
`TODOS.md` item with design §5.6.

### GOV-04 (Medium): early decision gives recovery proposals the fast path

**Where.** `contracts/governor/src/contract.rs:1344-1352` refuses `propose_urgent` while a migration is due, so that
recovery proposals keep the normal timings. But `:1454-1461` writes a fast-track record for every proposal when
`early_decision` is on, recovery proposals included:

```rust
Some(config) if urgent || config.early_decision => Some(ProposalFastTrack { … })
```

The state rule then passes the proposal as soon as it reaches the threshold (`:1288-1294`), and `queue` uses the fast
queue delay (`:1598-1610`). `cast_vote` accepts votes on it while a migration is due (`:1733-1740`).

**Impact.** Design §5.2 and §8.10 refuse the fast path for recovery because a recovery proposal can install any
Manager-approved Governor or Treasury code, and while a migration is due nobody can cancel by vote. With early
decision on, holders at the threshold can still do it within the voting delay, the time to gather votes, and the fast
queue delay (as little as one hour, or the normal queue delay if shorter). The vetoer, if any, keeps less time to
react. This is narrower than GOV-01: it needs a migration to be due and the threshold to be reached.

**PoC.** `audit_gov04_a_recovery_proposal_takes_the_fast_path_with_early_decision`: the recovery proposal gets
`ProposalFastTrack { fast_votes: 8, urgent: false, fast_queue_delay: 3600 }`; the test expects none.

**Recommendation.** In `propose_internal`, write the record only when `urgent || (config.early_decision &&
!recovering)`, and add the test above as a regular test.

### GOV-03 (Low): a pending vetoer survives turning the fast track on

**Where.** `set_vetoer(Some)` records a pending nomination (`contract.rs:494-497`); `accept_vetoer` (`:515-534`)
needs only the nominee's auth and an unexpired sunset. Turning the fast track on (`set_fast_track`, `:396-411`) does
not clear a pending nomination.

**Impact.** A vetoer nominated by simple majority while the fast track was off, for a term up to 365 days, can accept
at any time after the tribe turns the fast track on, although naming a vetoer then needs the threshold. A faction
expecting the tribe to turn the fast track on can nominate first and wait. The nomination is public
(`VetoerNominated`, `pending_vetoer()`), and a normal proposal can clear it with `set_vetoer(None)`.

**PoC.** `audit_gov03_a_pending_vetoer_survives_turning_the_fast_track_on`.

**Recommendation.** Clear any pending nomination when `set_fast_track` turns the fast track on (emitting
`VetoerNominationCleared`), or give nominations a short acceptance deadline separate from the sunset.

### GOV-05 (Low): the composer does not make "name a vetoer" urgent

**Where.** `apps/web/src/app/dao/[daoId]/proposals/create/page.tsx:120-121` forces a proposal to be urgent only for
`veto-proposal`. The contract gates `set_vetoer(Some)` in the same way (`contract.rs:489-493`).

**Impact.** On a fast-track tribe, a proposal naming a vetoer goes to a normal vote, shows "Passed", "Queue" and
"Execute", and then fails every `treasury.execute` with `VetoNotFastTrack` until it expires: a wasted cycle, and a
page that shows as runnable a proposal that cannot run. The `set-vetoer` form has no note about the threshold.

**Recommendation.** Treat `set-vetoer` with a vetoer (not removal) like `veto-proposal` when deciding urgency, and
add the threshold note to its form.

### GOV-06 (Low): downgrades past the gate are stopped by policy only

**Where.** `manager/src/contract.rs:274-342` (`approve_upgrade`) checks that both hashes exist, the target is not
revoked, the implementation names match, and `from != to`; there is no ordering of versions. `is_upgrade_approved`
(`:654-677`), `common/src/upgrade.rs` (`apply`) and the Governor's `upgrade` (`contract.rs:197-201`) add nothing. The
Governor's `STORAGE_VERSION` is still 1, so a downgrade leaves the layout current and the old code runs fully.

**Impact.** Design §8.6 lists this route and closes it with a release rule ("the Manager never approves an upgrade
from a fast-track Governor to one without the gate"). If the Manager's admin approved such a pair, by mistake or
under pressure, one simple-majority proposal could `upgrade` to the old code and then `veto` in its next action; any
in-flight urgent proposal would also then pass by simple majority on the old code. Approvals are global, so one such
approval applies to every tribe.

**Recommendation.** Record in the Manager's implementation registry whether a Governor implementation has the gate (or
a monotonic version), and refuse an approval that goes from a gated implementation to an ungated one. Keep the release
rule as well.

### GOV-07 (Low): the proposal list's state can disagree with the chain

**Where.** `apps/web/src/app/api/dao/[daoId]/proposals/route.ts:67-72` returns the read model's `state`, which
compares against the database's `now()` rather than ledger time and tallies only indexed votes
(`db/migrations/0021_fast_track.sql:61-84`).

**Impact.** Near `vote_end` and expiry, the list can show "defeated" or "succeeded" a few seconds early, and until the
last votes are indexed it can show "active" for a proposal already decided early. The proposal page is not affected:
it reads the state from the chain, and queue, execute, vote and cancel require chain state and re-check it before
signing (`proposal-availability.ts:30`, `proposals/[proposalId]/page.tsx:317-325`).

**Recommendation.** Mark list states as indexed, or refresh rows close to a boundary.

### GOV-08 (Low): the progress line can read as met while a legacy quorum is not

**Where.** `apps/web/src/components/proposal/proposal-vote-summary.tsx:100` sets
`fastMet = forVotes >= fastVotes` and ignores the quorum; the contract's `reached` needs both
(`contract.rs:1044-1054`).

**Impact.** Only for a tribe still holding a quorum above 5,000 bp from an earlier release: the urgent line shows as
met while the proposal is still Active. New settings cap the quorum at 5,000 bp, below every threshold.

**Recommendation.** `fastMet = forVotes >= fastVotes && forVotes + abstainVotes >= quorum`.

### GOV-09 (Low): slugs can be taken first

**Where.** A pending tribe's slug is not reserved (`manager/src/contract.rs:933`, `create_dao`); it is claimed at
launch or when an assurance drive opens, and a live tribe can take a free slug with `change_slug` (`:1721`).

**Impact.** Someone watching can create and launch a tribe with the same slug first, at the cost of rent. It does not
affect governance; it is already tracked by the `TODO(pricing)` note in the Manager.

## 5. Vote-source findings

The fast track rests on one premise (design §3, premise 1; `SECURITY_MODEL.md`, "Why above half"): the votes that can
be cast at a snapshot never sum to more than the voting supply at that snapshot, so For at or above `fast_votes`
(more than half the supply) means For is above Against. **No path breaking it was found** for the Token, the NQG
adapter, or the mock adapter (§7). The findings below are about who holds the power at the snapshot, and about
liveness.

### VS-01 (Medium): power held for one ledger counts for the whole vote

**Where.** `contracts/governor/src/contract.rs:1369-1373` reads votes and the supply at `current_ledger - 1`, and
`:1429` fixes that snapshot when the proposal is made. `cast_vote` reads the weight at it (`:1755`).

**Attack.** On a tribe with transfers unlocked, an attacker who holds tokens, or delegations, at the close of one
ledger proposes in the next and hands the tokens back at once. They vote with full weight when voting opens; the
holders who got the tokens back cannot vote on that proposal (their weight at the snapshot was zero). The voting
delay is notice only and gives no protection: OpenZeppelin's and Compound's governors snapshot at the end of the
voting delay, this one at `propose`. With the fast track, renting the threshold for one ledger passes an urgent
proposal within the fast timings, and an urgent proposal at the threshold may cancel another proposal or name a
vetoer. Without the fast track, renting a majority of the turnout passes a normal proposal the same way.

**Preconditions.** Transfers unlocked (`TokenSettings.transfers_locked` false, the default) and a market or lender for
memberships, or holders willing to delegate for one ledger. With transfers locked, only delegation is left, and
`members_only_delegation` limits who can receive it. NQG power is set per epoch by scores, so it cannot be rented this
way (VS-02 covers its own edge).

**Impact.** The tribe's quorum and threshold measure power for one ledger, not ownership. The attack is visible: the
proposal, its proposer, and the transfers are public, and the vetoer (if any) can still cancel it.

**PoC.** `audit_vs01_power_held_for_one_ledger_decides_an_urgent_proposal`: eight of ten members lend their tokens to
an attacker at ledger 250; the attacker makes an urgent proposal at ledger 251, returns every token in the same
ledger, and decides the proposal alone when voting opens.

**Recommendation.** Consider taking the snapshot later than `propose`: for example, the first ledger at or after
`vote_start`, recorded by the first `cast_vote` (or by a permissionless `snapshot` call) and used for every vote,
the quorum, and `fast_votes`. Short of that, require the proposer's votes at an earlier ledger too, show tribes
with transfers unlocked that the snapshot is the propose ledger, and recommend locked transfers or the vetoer for
tribes with a market for their memberships.

### VS-02 (Low): NQG reads membership at vote time

**Where.** `contracts/nqg-votes/src/contract.rs:617-623` (`get_votes_at_checkpoint`) and `:736-745` (`power`): the
power for a past ledger is read from that ledger's epoch, but returns 0 if the account holds no membership token
**now**.

**Impact.** The adapter rule that a past ledger always reads the same value (`docs/designs/governance-adapter.md` §1,
rule 1) does not hold. A `dao_transfer` recall passed mid-vote removes the recalled members' weight from proposals
already open; one token passed by a transfer agent (or freely, if transfers are unlocked) between former members who
each still have a `Power` entry lets each of them vote in turn. Each account votes once with its fixed power, and the
epoch total is the sum of those powers, so the premise above still holds.

**Recommendation.** Either document this as the adapter's deliberate rule (members removed after the snapshot cannot
vote), with its effect on open proposals, or read membership as of the snapshot ledger.

### VS-03 (Low): a double stage can survive a prune sweep over several transactions

**Where.** `contracts/nqg-votes/src/contract.rs:344-378` (`prune`, at most 40 accounts a call, while the epoch is
staged) checks balances when called.

**Impact.** If a sweep runs over several transactions, colluders with a transfer agent can move one token to
whichever account the next batch checks, so each check sees a holder and both keep their staged power after
activation. This inflates the total along with their powers, so it makes the quorum and threshold harder to reach,
not easier.

**Recommendation.** Prune by token rather than by account, or check every account staged for one token in one call.

### VS-04 (Low): a very large supply makes `propose` fail

**Where.** `contracts/governor/src/contract.rs:1004-1016` (`quorum_of`, used for the quorum and for `fast_votes` at
`:1456`) multiplies before dividing and panics `MathOverflow` (4215) when `supply × bps` passes `u128::MAX`.

**Impact.** A vote source whose supply is above about `u128::MAX / 10,000` (3.4 × 10³⁴) blocks every proposal,
including the one that would replace the source. The Token cannot get there; an NQG epoch built from a broken or
hostile score source can (each score is scaled into a `u128` with no tighter bound, and the total is checked only against `u128`,
`nqg-votes/src/contract.rs:308`, `:855`). An NQG tribe's way out is a newer round, which anyone can open.

**PoC.** `audit_vs04_a_huge_vote_source_supply_blocks_every_proposal` (`contracts/governor/src/test.rs`).

**Recommendation.** Compute `ceil(supply × bps / 10,000)` without the full product (divide first and add the
remainder's share), and bound an NQG epoch's total when it is staged.


## 6. Informational

- **INFO-01. The fast queue delay's floor is not a floor.** The record uses `min(fast.queue_delay, queue_delay())`
  (`contract.rs:1458`), and the normal minimum is 300 seconds. This is documented ("the lesser of one hour and the
  normal queue delay"); the app's copy should not call it a one-hour minimum.
- **INFO-02. Turning the fast track on and cancelling in one proposal fails.** A proposal made while the fast track
  is off has no record, so `[set_fast_track(Some), veto(x)]` fails `VetoNotFastTrack` and reverts. This fails closed;
  the composer could warn.
- **INFO-03. A simple majority can make cancelling by vote unreachable.** `set_fast_track(Some)` with a threshold
  of 10,000 bp is a normal proposal; afterwards only proposals backed by every vote can cancel, and early decision and
  urgent proposals stop being usable. In-flight records keep their own threshold, so it cannot stop a response
  already made. It takes a full normal cycle, and review should flag raising the threshold as well as lowering it
  (GOV-02).
- **INFO-04. A vetoer can side with a minority.** The vetoer can cancel the members' urgent cancellation of a
  minority's queued proposal, and its own removal, until its sunset. This is the design's trade-off (sunset at most
  365 days); it is worth stating on the vetoer's Manage card.
- **INFO-05. The voting supply counts votes that can never be cast.** Delegations made before the delegatee became
  DAO custody stay counted (`token/src/contract.rs:1085-1098`, `:496-503`); NQG's total counts recalled or escrowed
  members until the next round. This only raises the quorum and the threshold.
- **INFO-06. Tokens held by the Treasury or the Auction shrink the denominator.** The threshold is a share of the
  voting supply, not of minted tokens (`token/src/contract.rs:689-717`). When the Treasury holds most tokens, a small
  share of all tokens reaches the fast track. By design; worth showing beside the threshold.
- **INFO-07. The bounded-weights rule is not part of the adapter interface.** `docs/designs/governance-adapter.md`
  rules 1-4 do not require the sum of weights at a ledger to be at most the supply, and `approve_vote_source`
  (`manager/src/contract.rs:452-485`) can only check that the calls answer. A misbehaving adapter with a supply of 0
  and a proposer with one vote would get a quorum of 0 and `fast_votes` of 1. Add the rule (design §8.7 already
  proposes it) and refuse `propose` when the voting supply is 0.
- **INFO-08. Module upgrades take effect without a Manager notice.** Approvals are global, reusable by every tribe,
  and revocable at any time (`manager/src/contract.rs:274-342`; `common/src/upgrade.rs`). The Manager's admin can
  approve a path just before a queued proposal that names it runs, or revoke one so a passed upgrade reverts. A
  proposal still needs a full cycle, so the admin cannot push code alone. The app could flag upgrade proposals whose
  path is not yet approved.
- **INFO-09. Setup choices persist.** A vetoer the launch admin names and that accepts before launch keeps the role
  (only a pending nomination lapses, `contract.rs:57`); a nomination pending when an assurance drive opens can be
  accepted during the drive. Founders above the threshold can use the fast track at launch (`SECURITY_MODEL.md`,
  founder supply). All of it is public before launch.
- **INFO-10. The read model fails open on malformed fast-track data.** If `fast_votes` or `urgent` fails to parse
  (`db/migrations/0021_fast_track.sql:139-140`), the view treats an urgent proposal as a normal one, and the
  settings view reads a malformed change as "off". Not reachable with the current decoder; return `unknown` instead.
- **Copy.** "A short safety delay follows" (`components/proposal/proposal-overview.tsx:77`) can be wrong: the normal
  queue delay can be 30 days. Recipient titles shorten addresses to their first and last four characters; the full
  address is shown beneath.


## 7. Ruled out

| Hypothesis | Why it fails | Evidence |
| --- | --- | --- |
| Borrowed power counted twice, through transfer, `dao_transfer` or `agent_transfer` after the snapshot | Every move goes through `move_token`, which self-delegates the recipient and moves voting units between delegates; weights are read at the fixed snapshot, and `HasVoted` stops a second vote | `token/src/contract.rs:1100-1111`, `:1228-1235`; `governor/src/contract.rs:1755` |
| Units with no delegate, adding votes with no supply | Every credit path self-delegates first; checkpoints archive rather than disappear | `token/src/contract.rs:738-760`, `:825-830` |
| Supply and weights read at different ledgers | `voting_supply_at_previous_ledger` equals a lookup at `current - 1`, as the weights use; NQG and the mock use the same lookup | `token/src/contract.rs:699-717`; `nqg-votes/src/contract.rs:643-648` |
| Checkpoint binary search returning a wrong value | OpenZeppelin's upper-bound search and NQG's lookup are correct; NQG allows one checkpoint per ledger and history is append-only | `nqg-votes/src/contract.rs:766-775`, `:871-898` |
| An archived checkpoint or proposal reading as zero | Persistent entries archive and must be restored to be read; nothing deletes them; the proposal, record, tally and `HasVoted` TTLs cover every window | `governor/src/storage.rs:24-66`; `contract.rs:1195-1211`, `:1619-1632` |
| An NQG activation changing an open proposal's power | A proposal keeps its snapshot's epoch; an activation is seen from the next ledger's snapshot | `nqg-votes/src/contract.rs:394-430` |
| Arithmetic overflow changing a result | All Governor arithmetic is checked and panics (VS-04 is the liveness form) | `contract.rs:1004-1016`, `:1044-1054`, `:1299-1302` |
| An unapproved or foreign vote source, Treasury, or Governor | Only the Token, a Manager-approved adapter, or a registered NQG adapter whose admin is this tribe's Treasury; every module is deployed fresh and checks its wired Treasury at launch | `manager/src/contract.rs:540-554`, `:572-588`, `:982-998`, `:2145-2155` |
| Governance settings or a fast track out of bounds at creation | The Manager and the Governor constructor both check them | `manager/src/contract.rs:2630-2650`; `governor/src/contract.rs:136-147` |
| The launch admin acting after launch or an assurance handoff | Admin moves to the Treasury; the pending tribe record is removed at launch; settings freeze at handoff | `common/src/admin.rs:63-80`; `manager/src/contract.rs` (`launch_pending`); `test_fast_track.rs` (`an_assurance_handoff_freezes_it_for_the_launch_admin`) |
| The Manager changing a live tribe directly, or one tribe affecting another | Every Manager-authorised module entry point is setup-only; `create_module` and `change_slug` need the named token's admin | `manager/src/contract.rs:1191-1197`, `:1733-1739` |
| Anyone forcing a migration-due state | `upgrade` is admin-only; `migrate` runs only the installed code's migration | `common/src/upgrade.rs:277-317` |
| Other actions inside a recovery proposal | Every action must be `upgrade` or `migrate` on the Governor or Treasury, `authorize` excluded, arguments parsed strictly | `governor/src/contract.rs:848-863`; `treasury/src/contract.rs:322-341`, `:428-445` |
| An urgent proposal during a migration | Refused (`StorageVersionMismatch`); GOV-04 is the early-decision gap | `contract.rs:1344-1349` |
| Stopping the vetoer during recovery | `veto` is outside the layout gate | `contract.rs:572-574` |
| Borrowing `Running` from an earlier execution | `consume` overwrites it on every call, before any Treasury-authorised call; a missing entry fails closed | `contract.rs:727-732`, `:1061-1077`; existing test `a_running_entry_from_an_earlier_fast_proposal_cannot_be_borrowed` |
| Reaching `veto` or `set_vetoer` with the Treasury's authority outside `execute` | The Treasury has no `__check_auth` and authorises only inside `execute`, after `consume`; `consume` cannot be reached from an action or an `authorize` tree | `treasury/src/contract.rs:252-302`, `:409-413`, `:509-513`; existing test `the_treasury_has_no_custom_account_auth` |
| Re-entering through `consume` or `treasury.execute` | Soroban forbids re-entry; the Governor is off the stack when actions run; a failing action reverts the Executed mark | `treasury/src/contract.rs:220-247` |
| A proposal vetoing itself | Its id commits to its own arguments and `consume` marks it Executed before its actions run | `contract.rs:563-566`, `:725-726` |
| A minority passing an urgent proposal | For at or above `fast_votes` (more than half the supply) is needed, during and after the vote | `contract.rs:1288-1306` |
| Threshold rounding at the edges | `fast_votes = max(1, ceil(S × bps / 10,000))` with bps ≥ 5,001 is above `S / 2` for every `S ≥ 1` | `contract.rs:1456`; existing test `threshold_rounds_up_and_is_at_least_one_vote` |
| A legacy quorum above 5,000 bp passing early on For alone | The early decision needs the quorum too | `contract.rs:1044-1054`; existing test `fast_track_reached_waits_for_a_legacy_quorum` |
| Front-running an urgent proposal's id | `propose_urgent` requires the `#proposer=` suffix, and `propose` refuses a suffix naming someone else | `contract.rs:1390-1395`, `:1166-1180` |
| Slowing an urgent response by turning the fast track off or lengthening its delay | `fast_votes` and the fast queue delay are fixed when the proposal is made | `contract.rs:1454-1461`, `:1598-1610`; existing test `turning_it_off_does_not_strand_an_open_urgent_proposal` |
| Urgent-proposal spam | It needs the same proposer votes as `propose`; an urgent proposal below the threshold is Defeated when its vote ends and affects no other proposal | `contract.rs:1369-1376` |
| The read model's state rule differing from the contract | The `CASE` in `0021_fast_track.sql` follows `proposal_state_internal` in the same order and with the same boundaries; one record per proposal; failed transactions are not indexed | `db/migrations/0021_fast_track.sql:61-84` |
| Script injection through descriptions, comments, vote reasons, or decoded arguments | Markdown is sanitised with no raw HTML and an allowlist of URL schemes; other text renders as React text | `apps/web/src/components/ui/markdown.tsx` |
| Arguments shown differently from what runs | The proposal page refuses to queue, execute, or cancel unless the re-encoded actions reproduce the proposal id, locally and on chain | `apps/web/src/app/dao/[daoId]/proposals/[proposalId]/page.tsx:270-273`, `:327-339` |
| The composer acting on stale fast-track settings | The fast track is read on chain, and `propose_urgent` fails `FastTrackOff` if it changed | `apps/web/src/lib/use-fast-track.ts:18-36` |


## 8. Residual risks

- **A captured supermajority acts within hours.** Holders or delegates at the threshold pass urgent proposals in the
  fast voting delay, the vote, and the fast queue delay (as little as about an hour). The vetoer, while it lasts, and
  the visibility of the fast track and its threshold are the protections (design §8.2).
- **The threshold may be out of reach.** Non-voters count against it, so on low-turnout tribes urgent proposals and
  cancelling by vote may never succeed (design §8.4). The Manage turnout hint is an estimate.
- **The Manager's admin is trusted.** It chooses which code and vote sources tribes may use, globally, and must never
  approve a downgrade past the fast-track gate (GOV-06, INFO-08).
- **The Treasury's code is trusted.** The gate's binding to the running proposal depends on the Treasury having no
  custom-account auth and authorising only inside `execute` after `consume`; a Treasury upgrade that changes this
  voids the gate (`SECURITY_MODEL.md`, "Supermajority fast track").
- **The vetoer.** Until its sunset, one address can cancel anything, including its removal and the members'
  responses (INFO-04).
- **Power at one ledger.** Until VS-01 changes, the snapshot measures power at the ledger before `propose`.
- **Off-chain lag.** Lists and feeds follow the read model, which trails the chain by seconds to minutes (GOV-07).
- **Not covered.** Web part 2 of the fast track (not built), a fresh resource-budget review, the NQG score source
  itself, and the parts of the 2,700-line Manager outside the governance, launch, approval, and upgrade paths. The
  Governor changes made after 0.7.0 (the vetoer and the fast track) still need their own external audit before
  mainnet (design §12 step 7).

## 9. Recommended order of fixes

1. GOV-01: decide the gate from the fast track when the running proposal was made; add the three PoCs as tests.
2. GOV-02 and GOV-05: High risk review notes for `set_fast_track(None)`, `veto`, `set_vetoer(Some)`, and `upgrade`,
   a combined warning, and urgency for naming a vetoer.
3. GOV-04: no fast-track record for recovery proposals.
4. VS-01: decide whether to move the snapshot, and in the meantime say so in the app for tribes with transfers
   unlocked.
5. GOV-03, VS-04, GOV-06, and the rest as they fit releases.

Each fix should turn its PoC into a regular test: remove `#[ignore]` (Rust) or change `it.fails` to `it` (web).


## 10. Fix status

Fixed on `fix/governance-audit-2026-12` (2026-12-08), each PoC now a regular test:

- **GOV-01:** `set_fast_track(None)` records `FastTrackOffLedger`; the gate in `veto` and `set_vetoer(Some)` by the
  Treasury applies while the fast track is on, or when the running proposal's `vote_snapshot` is before that ledger.
  The three PoCs pass, and a proposal made after the fast track is off still cancels by simple majority. Design §5.6
  and §8.6 and `SECURITY_MODEL.md` are corrected.
- **GOV-02:** review marks turning the fast track off, `veto`, `set_vetoer(Some)`, and `upgrade` as High risk;
  every `set-fast-track` step is high risk in the composer; a draft that changes the fast track and vetoes or names a
  vetoer is refused before review.
- **GOV-03:** a passed proposal that turns the fast track on clears a pending nomination (`VetoerNominationCleared`);
  the launch admin's nominations in setup are kept.
- **GOV-04:** a recovery proposal gets no fast-track record, with early decision on or off.
- **GOV-05:** the composer makes a proposal that names a vetoer urgent, and the form says why.
- **GOV-08:** the progress line reads as met only when For reaches the threshold and For + Abstain the quorum.

Fixed on `fix/governance-audit-remaining` (2026-12-08), stacked on the above:

- **VS-01 (reduced, not closed):** a vote counts the lesser of the voter's votes at the snapshot and at the ledger before
  the vote, so power held for one ledger no longer counts. Power borrowed again for the ledger before the vote still
  does: the attack needs two borrowings, the second visible during the voting delay. Requiring the power at every
  ledger between them was weighed and not built (it needs a new vote-source function). The review's suggestion (a snapshot taken by the first call after
  `vote_start`) was not built: the first caller would choose the ledger. Design §8.9 records the decision. The PoC
  now asserts the rented vote is refused (`ZeroVotingWeight`); `vs01_votes_borrowed_again_before_the_vote_still_count`
  records the accepted limit.
- **VS-04:** `quorum_of` computes `ceil(supply × bps / 10,000)` without the full product; an NQG epoch's staged total
  is at most `MAX_EPOCH_TOTAL`. The PoC passes; the old test asserting the overflow now asserts the exact quorum.
- **VS-02:** documented as the adapter's deliberate rule (`governance-adapter.md` §1 rule 6, `SECURITY_MODEL.md`).

Accepted (owner, 2026-12-08): GOV-06. The registry does not order versions; the release rule covers it instead: the
Manager never approves an upgrade from a gated Governor to code without the gate. It is checked at every release
promotion (`docs/AGENT_WORKFLOW.md`) and stated in `SECURITY_MODEL.md` and design §8.6.

Open: VS-03 (a sound fix stages by token rather than by account, which needs a token interface the adapter lacks
and reworks `stage` on live adapters; the impact only raises the total, and the keeper already prunes again just
before activation; recorded in `SECURITY_MODEL.md`), GOV-07, and GOV-09.

# NQG vote adapter (`nqg-votes`)

A Governor vote source whose weights are Neural Quorum Governance (NQG) scores. It implements
`common::clients::VoteSourceApi` with OpenZeppelin `Votes` semantics over an SCF-style NQG governance contract.
The design and its reasoning are in [docs/designs/nqg-compatibility.md](../../docs/designs/nqg-compatibility.md)
§4, and the interface it implements in [docs/designs/governance-adapter.md](../../docs/designs/governance-adapter.md).

NQG keeps only its current round, with no ledger history and no events, so the adapter keeps its own history as
**epochs**. Each epoch is a frozen copy of one NQG round:

1. `open_epoch(restage)` records NQG's round and a SHA-256 of its voting-power map.
2. `stage(epoch, max)` copies the next `max` entries in map order. Each score is clamped at 0, scaled from 18
   decimals to `decimals` (floor), and kept only if the account holds the membership token. The epoch's total is
   summed as it goes.
3. `prune(epoch, accounts)`, during the activation delay, removes the power of accounts that no longer hold the
   membership token, and lowers the epoch's total with it.
4. `activate(epoch)`, once the epoch's `activates_at` (staging end plus `activation_delay`) has passed, appends a
   `(ledger, epoch, total)` checkpoint. Reads at that ledger and later use the epoch.

All four are permissionless, so anyone can run the keeper. Every step re-checks NQG's round and map hash and fails
with `SourceChanged` if NQG recalculated or moved on, so an epoch is never a mix of two calculations.

```text
__constructor(source, membership_token, admin, decimals, activation_delay, name)

open_epoch(restage) -> u32        restage copies the same round again and abandons a pending epoch; it needs the
                                  admin once the Token is live or when an epoch is pending, otherwise anyone
stage(epoch, max) -> u32          entries remaining; max 1..=40
prune(epoch, accounts) -> u32     anyone, while the epoch is staged; up to 40 accounts; returns how many lost power
activate(epoch)                   one activation per ledger
abandon_epoch(epoch)              anyone once NQG changed under it or it staged empty; otherwise the admin, whose
                                  abandon also rejects the round: only the admin's restage copies it again
reinstate_epoch(epoch)            admin; an earlier epoch is active again from this ledger
set_source(source)                admin; abandons any pending epoch and forgets the last and the rejected round
set_activation_delay(seconds)     admin; 1 to 30 days, for epochs staged from now on
extend_storage()                  anyone; instance, the two latest checkpoints, and their epochs' records
extend_powers(epoch, accounts)    anyone; up to 80 accounts' power entries

get_votes(account); get_votes_at_checkpoint(account, ledger)
get_total_supply(); get_total_supply_at_checkpoint(ledger)
voting_supply_at_previous_ledger()  = get_total_supply_at_checkpoint(current - 1)
get_delegate(account) = Some(account); delegate(..) fails ActionNotSupported
decimals(); name(); membership_token(); admin(); config()
epoch(id); active_epoch(); pending_epoch(); checkpoint_count(); checkpoint(index)
```

## Deploying one for a tribe

One adapter serves one tribe: `membership_token` is the tribe's Token and `admin` its Treasury. The Manager deploys
it ([governance-adapter.md](../../docs/designs/governance-adapter.md) §4a):

- Once per platform, the Manager admin registers this WASM as `NqgVotes` and runs `set_current_nqg_votes(hash)`.
- A founder calls `create_dao` with `vote_source: Nqg { source, decimals, activation_delay }` and
  `token_settings.transfers_locked = true`. The Manager deploys the adapter at `predict_vote_adapter(deployer, nonce)`,
  wired to the new Token and Treasury, and makes it the Governor's vote source. No per-tribe approval is needed:
  launch accepts the adapter because it runs a registered, non-revoked `NqgVotes` implementation and its `admin()` is
  the tribe's Treasury.
- The first epoch is synced before launch: launch needs a nonzero total.

The Manager refuses a Token without locked transfers (`VoteSourceNeedsLockedToken`, 7150), `decimals` above 18, a
delay above 30 days or shorter than the Governor's voting delay, voting period and queue delay together plus one day,
and a `source` that doesn't answer `get_current_round` (`InvalidNqgConfig`, 7151). The adapter itself refuses a delay
outside 1 to 30 days (`InvalidActivationDelay`, 7903). An adapter
deployed by hand for predicted addresses and approved by address (`approve_vote_source`) also works; the Manager then
checks that it gates by the tribe's own Token (`VoteSourceWrongToken`, 7149).

`decimals` (9 matches SCF's own token) and `membership_token` never change, so every epoch is in the same units and
behind the same gate. The proposal threshold and quorum are in adapter units: with 9 decimals, `1_000_000_000` is a
score of 1.0.

## Keeper

[`scripts/nqg-keeper.mjs`](../../scripts/nqg-keeper.mjs) runs the permissionless calls: `sync` (open, stage, prune,
wait, activate, and abandon and reopen after `SourceChanged`), `extend` (storage for the active and previous epochs,
over every holder of the membership token), `status`, and `all`, the scheduled run: `sync` without waiting on every
launched NQG tribe ([docs/MONITORING.md](../../docs/MONITORING.md#maintenance-and-investigation)). The keeper only
ever opens with `restage = false`; restaging after a launch stays a DAO proposal. [`scripts/nqg-demo.mjs`](../../scripts/nqg-demo.mjs) runs a
whole tribe on testnet against SCF's own NQG contract; see [docs/DAO_DEPLOYMENT.md](../../docs/DAO_DEPLOYMENT.md).

## Guarantees and limits

- **Snapshots.** A proposal uses the epoch active at its snapshot ledger. An epoch activated during a vote affects only
  later proposals.
- **Membership.** Membership is checked twice. When an epoch is staged, only holders of the membership token get
  power, and the epoch's total (the quorum denominator) counts only them. When votes are read, an account that holds
  no membership token *now* reads 0, at any ledger, so a member removed during a vote can't vote on it. That read
  costs one balance call on the Token. Totals are not re-gated at read time: a removed member's score stays in the
  total until the next epoch. Staging checks membership per batch, and a transfer agent can move a token under the
  lock between batches, so one token could give power to two accounts; keepers call `prune` during the activation
  delay to remove accounts that no longer hold one. After admitting members, the DAO re-stages the same round
  (`open_epoch(true)`): before launch anyone may do this while nothing is pending, after launch it takes a proposal.
  Staging, activation and reinstating refuse while the Token's transfers are unlocked (`MembershipUnlocked`). The lock
  stops transfers between holders, not new memberships: an account that buys one in a primary sale just before a sync
  gets its score. The Token's sale gates are the control for that.
- **Trust.** NQG's admin decides the scores. `activation_delay` (at least a day, and at `create_dao` at least the
  Governor's whole cycle plus a day) gives members time to inspect a staged epoch and pass a proposal to
  `abandon_epoch` before it activates. That abandon rejects the round, so a keeper can't copy it again until NQG
  publishes a newer one (from 0.7.0; an older adapter has no such rejection). The Manager checks that once: a later change to the Governor's timings or to
  the delay is not checked against the other. A staged epoch keeps the activation time recorded when staging ended. If
  a bad epoch activates anyway, `reinstate_epoch` of the previous one restores it for later proposals, but proposals
  created while the bad epoch was active keep its weights until they close; only their proposer can cancel them.
- **Switching source.** `set_source` abandons any pending epoch itself, so nobody can block the switch by opening an
  epoch from the old source, and forgets the last activated round, so the new source's rounds may start lower.
- **Not upgradeable.** To change the code, a tribe would need a new adapter, and the vote source is fixed at creation.
- **Storage.** Every key is namespaced (`common::ns`). Epochs, checkpoints, and powers are persistent, extended to the
  network maximum when written. Each checkpoint is its own entry (`Checkpoint(index)`), counted by `CheckpointCount`
  in the instance, so history never grows one entry. Vote reads extend the instance, the checkpoint they use, and the
  voter's power. Members who never vote need a
  keeper: `extend_storage` and `extend_powers` (for the active and previous epochs) are permissionless. The DAO's
  renewal sweep (`apps/web/src/lib/chain-reads/renewal.ts`) renews the same entries directly with
  `ExtendFootprintTTL`: the instance, the two latest checkpoints and their epochs, and every member's power in the
  active epoch, and in the previous one while a live proposal snapshotted before the latest activation reads it.
- **Scale.** NQG keeps a round in one map entry, about 1,000 accounts at most. Each `stage` reads the whole map and
  costs a balance read and a write per member, so `max` is capped at 40, under the per-transaction write limit.
  Keepers should simulate first.

Errors are in block 7900 (`NqgVotesError`, [src/error.rs](src/error.rs)); `SourceUnchanged` (7916) is never returned.
Events: `EpochOpened`, `EpochStaged`, `EpochPruned`, `EpochActivated`, `EpochReinstated`, `EpochAbandoned`, `SourceSet`,
`ActivationDelaySet`.

## Tests

`cargo test -p nqg-votes` covers the sync, scaling, and gating, the activation boundary, recalculation mid-sync, round
rollback, delays and their bounds, overflow, reinstating an epoch, switching source over a pending epoch, pruning a
token counted twice, read-time membership, the checkpoint search, key namespacing, and storage extension. The `testutils` feature provides `NqgSourceMock`, which mirrors the NQG reads of SCF's
governance contract (`main` at `c9db8e8`), and a minimal membership token. The Manager's `*gated_source*` tests and
`contracts/e2e/src/nqg.rs` drive a tribe through the real Manager, Token, and Governor.

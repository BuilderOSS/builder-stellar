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
3. `activate(epoch)`, at least `activation_delay` seconds after staging ended, appends a
   `(ledger, epoch, total)` checkpoint. Reads at that ledger and later use the epoch.

All three are permissionless, so anyone can run the keeper. Every step re-checks NQG's round and map hash and fails
with `SourceChanged` if NQG recalculated or moved on, so an epoch is never a mix of two calculations.

```text
__constructor(source, membership_token, admin, decimals, activation_delay, name)

open_epoch(restage) -> u32        restage (same round again) needs the admin, and abandons a pending epoch
stage(epoch, max) -> u32          entries remaining; max 1..=40
activate(epoch)                   one activation per ledger
abandon_epoch(epoch)              anyone once NQG changed under it or it staged empty; otherwise the admin
reinstate_epoch(epoch)            admin; an earlier epoch is active again from this ledger
set_source(source)                admin; not while an epoch is pending
set_activation_delay(seconds)     admin; at most 30 days
extend_storage()                  anyone; instance, checkpoints, active and previous epoch records
extend_powers(epoch, accounts)    anyone; up to 80 accounts' power entries

get_votes(account); get_votes_at_checkpoint(account, ledger)
get_total_supply(); get_total_supply_at_checkpoint(ledger)
voting_supply_at_previous_ledger()  = get_total_supply_at_checkpoint(current - 1)
get_delegate(account) = Some(account); delegate(..) fails ActionNotSupported
decimals(); name(); membership_token(); admin(); config()
epoch(id); active_epoch(); pending_epoch(); checkpoints()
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

The Manager refuses a Token without locked transfers (`VoteSourceNeedsLockedToken`, 7150), `decimals` above 18 or a
delay above 30 days, and a `source` that doesn't answer `get_current_round` (`InvalidNqgConfig`, 7151). An adapter
deployed by hand for predicted addresses and approved by address (`approve_vote_source`) also works; the Manager then
checks that it gates by the tribe's own Token (`VoteSourceWrongToken`, 7149).

`decimals` (9 matches SCF's own token) and `membership_token` never change, so every epoch is in the same units and
behind the same gate. The proposal threshold and quorum are in adapter units: with 9 decimals, `1_000_000_000` is a
score of 1.0.

## Keeper

[`scripts/nqg-keeper.mjs`](../../scripts/nqg-keeper.mjs) runs the permissionless calls: `sync` (open, stage, wait,
activate, and abandon and reopen after `SourceChanged`), `extend` (storage for the active and previous epochs, over
every holder of the membership token), and `status`. [`scripts/nqg-demo.mjs`](../../scripts/nqg-demo.mjs) runs a
whole tribe on testnet against SCF's own NQG contract; see [docs/DAO_DEPLOYMENT.md](../../docs/DAO_DEPLOYMENT.md).

## Guarantees and limits

- **Snapshots.** A proposal uses the epoch active at its snapshot ledger. An epoch activated during a vote affects only
  later proposals.
- **Membership.** Membership is checked when an epoch is staged, not when votes are read. After admitting or removing
  members, the DAO re-stages the same round by proposal (`open_epoch(true)`). Staging and activation refuse while the
  Token's transfers are unlocked (`MembershipUnlocked`), since a membership bought before a sync would carry a score.
- **Trust.** NQG's admin decides the scores. `activation_delay` (72 hours suggested) gives members time to inspect a
  staged epoch. To reject it, a member proposes `abandon_epoch` or, if it may activate before the proposal runs,
  `reinstate_epoch` of the current epoch. Either way the proposal only has to be *created* while the epoch is staged:
  it counts votes at the ledger before its creation, so the bad epoch never decides it.
- **Not upgradeable.** To change the code, a tribe would need a new adapter, and the vote source is fixed at creation.
- **Storage.** Epochs, checkpoints, and powers are persistent, extended to the network maximum (about 180 days) when
  written. Vote reads extend the instance, the checkpoints, and the voter's power. Members who never vote need a
  keeper: `extend_storage` and `extend_powers` (for the active and previous epochs) are permissionless. Running them
  from the DAO sweep is a follow-up in [TODOS.md](../../TODOS.md).
- **Scale.** NQG keeps a round in one map entry, about 1,000 accounts at most. Each `stage` reads the whole map and
  costs a balance read and a write per member, so `max` is capped at 40, under the per-transaction write limit.
  Keepers should simulate first.

Errors are in block 7900 (`NqgVotesError`, [src/error.rs](src/error.rs)). Events: `EpochOpened`, `EpochStaged`,
`EpochActivated`, `EpochReinstated`, `EpochAbandoned`, `SourceSet`, `ActivationDelaySet`.

## Tests

`cargo test -p nqg-votes` covers the sync, scaling, and gating, the activation boundary, recalculation mid-sync, round
rollback, delays, overflow, reinstating an epoch, and storage extension. The `testutils` feature provides `NqgSourceMock`, which mirrors the NQG reads of SCF's
governance contract (`main` at `c9db8e8`), and a minimal membership token. The Manager's `*gated_source*` tests and
`contracts/e2e/src/nqg.rs` drive a tribe through the real Manager, Token, and Governor.

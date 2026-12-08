# Governor contract

Governor creates proposals, records checkpoint-weighted votes, evaluates quorum and majority, queues successful proposals, and consumes ready proposals for Treasury execution.

## Lifecycle and time

`Pending → Active → Succeeded/Defeated → Queued → Executed`, with cancellation and expiry where allowed. Voting windows and ETA use Unix seconds; voting weights and supply use the ledger before proposal creation, so the voting delay is a notice period, not a later snapshot.

Voting delay, voting period, and queue delay are each 300–2,592,000 seconds. Quorum is 1–5,000 bps (`common::MAX_QUORUM_BPS`, 50%) of the **voting supply** at the snapshot (the token excludes tokens held by the Treasury and every registered non-voting module, such as the Auction and the Marketplace), computed with ceiling division over For + Abstain. The bound keeps members who never vote (a lost key is enough) from blocking every proposal, including the one that would lower the quorum; a higher quorum stored by an earlier release is kept until changed. The proposal threshold is a positive vote count, checked when set against the voting supply at the previous ledger, the supply `propose` reads (once there is one). `propose` caps it at the voting supply at the previous ledger and never below 1, so a DAO whose supply is below its threshold can still propose; `votes_needed_to_propose()` returns that figure. Unqueued successful proposals expire 14 days after vote end; queued proposals expire 14 days after ETA.

A proposal has 1–20 actions. `propose` refuses an action that calls this Governor's `consume` (`CannotConsume`, 7516), and `mint` and `batch_mint` actions whose events could not all fit one `treasury.execute` (`MintsTooLarge`, 7517; see `common::EXECUTION_EVENT_BUDGET`). It then calls the Treasury's read-only `check_actions`, which applies the structural rules of `treasury.execute` without running anything (the order of `authorize` actions, each authorisation tree, the self-call allowlist and argument shapes, no `consume`), and fails with the Treasury's own error, such as `InvalidAuthorization` (7605) or `UnknownSelfCall` (7602). A proposal the Treasury would always refuse therefore never reaches a vote. A Treasury released before `check_actions` answers with a host error and is skipped.

A description that ends with `#proposer=<address>` (the 56-character strkey, 66 bytes in all) binds the proposal to that proposer: `propose` fails `ProposerMismatch` (7519) for anyone else. The proposal id is the hash of the actions and the description, not the proposer, so without the suffix someone else with enough votes could make the same proposal first. The suffix is part of the description and its hash. The web app adds it to every proposal it creates.

The Treasury can neither propose (`InsufficientProposerVotes`, 4202) nor vote (`ZeroVotingWeight`, 7512), even with votes delegated to it.

`propose` emits OpenZeppelin `ProposalCreated` and `ProposalScheduled { proposal_id, vote_start, vote_end, snapshot_ledger, quorum_votes }`; the quorum is final at proposal time: `ceil(voting_supply * quorum_bps / 10_000)` from the voting supply at the previous ledger (`token.voting_supply_at_previous_ledger`, the ledger votes are snapshotted at) and the current rate, stored on the proposal (`proposal(id).quorum`). `proposal_state`, `queue`, and `consume` use the stored value and never read historical checkpoints, so only the latest supply and quorum checkpoints need to stay live ([storage design](../../docs/STORAGE_DIET.md) D33). Tokens minted or escrowed in the proposing ledger change neither the quorum nor anyone's weight (both use the previous ledger), so escrowing tokens while proposing cannot lower the bar (D40). `quorum(ledger)` remains as a view for any past ledger.

## Vote source

Voting power comes from the Governor's **vote source**. That is the DAO's Token unless the DAO was created with an adapter the Manager approved ([governance adapter design](../../docs/designs/governance-adapter.md)). Every vote read goes through `common::clients::VoteSourceApi`:

- `get_votes_at_checkpoint` at propose and vote;
- `voting_supply_at_previous_ledger` for the quorum fixed at propose and the threshold cap;
- `get_total_supply_at_checkpoint` for the `quorum(ledger)` view;
- `voting_supply_at_previous_ledger` also for the threshold check in `set_proposal_threshold`.

The source is stored in OpenZeppelin's token-contract slot, which is set once, so it is fixed for the Governor's life. `vote_source()` returns it, and for an adapter DAO OZ's `get_token_contract()` returns the adapter, not the membership NFT. Thresholds and quorum are in the source's units.

## Main interface

```text
propose(targets, functions, args, description, proposer) -> proposal_id
cast_vote(proposal_id, vote_type, reason, voter) -> weight
queue(targets, functions, args, description_hash, eta, operator) -> proposal_id
cancel(targets, functions, args, description_hash, operator) -> proposal_id
consume(targets, functions, args, description_hash) -> proposal_id
comment(proposal_id, body, author)
proposal_state(id); proposal_snapshot(id); proposal_deadline(id); proposal_proposer(id)
proposal_count(); proposal_ids(start, limit) -> Vec<id>; proposal(id) -> ProposalInfo
quorum(ledger); quorum_bps(); has_voted(id, account); vote_source(); votes_needed_to_propose()
set_voting_delay(v); set_voting_period(v); set_queue_delay(v)
set_proposal_threshold(v); set_quorum_bps(v)
propose_urgent(targets, functions, args, description, proposer) -> proposal_id
set_fast_track(Option<FastTrack>); fast_track(); fast_track_effective(); proposal_fast_track(id)
admin(); treasury(); launch(treasury); handoff(treasury)
set_vetoer(Option<vetoer>, Option<until>); accept_vetoer(); renounce_vetoer(); veto(proposal_id, caller)
vetoer(); vetoer_until(); pending_vetoer()
upgrade(from_hash, to_hash); migrate(); version(); wasm_hash(); storage_version()
```

`targets` is `Vec<Address>`, `functions` is `Vec<Symbol>`, `args` is `Vec<Vec<Val>>`, and `description_hash` is `BytesN<32>`, the keccak-256 hash of the description bytes. `vote_type` is 0 against, 1 for, and 2 abstain.

Queue is permissionless: the inherited `eta` and `operator` arguments are ignored and ETA is now + queue delay. Only the proposer can `cancel`, while the proposal is Pending or Active and no vote (For, Against, or Abstain) has been cast; otherwise `cancel` fails `ProposalNotCancellable` (4209). `consume` is only authorisable by the stored Treasury; it fails with `ProposalNotReady` (7513) before the ETA. `execute(..., executor)` always rejects with `UseTreasuryExecute` (7507). A vote with zero weight at the snapshot fails with `ZeroVotingWeight` (7512); the Treasury, Auction, and Marketplace can never vote. `comment` is open to anyone and event-only (`ProposalCommented`); a comment body and a vote reason are each at most 8,192 bytes (`CommentTooLong`, 7515). `cast_vote` gives the vote tally the proposal's TTL and the voter's OpenZeppelin `HasVoted` record `HAS_VOTED_TTL` (31 days of ledgers, longer than the 30-day maximum voting period), so `has_voted` reads it without a restore while the vote is open.

## Vetoer

An optional vetoer may cancel any Pending, Active, Succeeded or Queued proposal with `veto(proposal_id, vetoer)`, until its sunset `vetoer_until` (unix seconds; `VetoerExpired`, 7521). The Treasury may also call `veto(proposal_id, treasury)`, so a passed proposal can veto another one; that path needs no vetoer and ignores the sunset. With the fast track off, a simple majority can do this; with it on, the proposal calling `veto` must have reached its fast-track threshold (`VetoNotFastTrack`, 7529; `VetoBelowThreshold`, 7530), and so must one that names a vetoer. The proposal is stored as `Canceled`, so `queue` and `consume` refuse it; `veto` emits OpenZeppelin's `ProposalCancelled` and then `ProposalVetoed { proposal_id, vetoed_by, by_tribe }`. Any other state fails `ProposalNotVetoable` (7522), no vetoer fails `NoVetoer` (7520), and any other caller fails `NotVetoer` (7525). The admin names a vetoer with `set_vetoer(Some(address), until)`, which records it as pending (`VetoerNominated`); the address takes the role only when it calls `accept_vetoer` (`NoPendingVetoer`, 7524). The sunset is required and at most `MAX_VETOER_TERM` (365 days) ahead when set, and still after now when accepted (`InvalidVetoerSunset`, 7523). `launch` clears a nomination that was not accepted, and `set_vetoer(None)` clears one too; both emit `VetoerNominationCleared`. `set_vetoer(None, _)` removes the vetoer at once, and `renounce_vetoer` lets the vetoer give the role up (outside the storage-layout gate, like `veto`); both emit `VetoerChanged` when there was a vetoer. The vetoer is stored in three instance keys (`Vetoer`, `VetoerUntil`, `PendingVetoer`); an absent key means none, so a Governor upgraded to this release has no vetoer until it names one. The proposal record and `STORAGE_VERSION` are unchanged. A proposal that removes the vetoer can itself be vetoed; the sunset bounds the role (docs/SECURITY_MODEL.md, "Vetoer").

## Supermajority fast track

The fast track ([design](../../docs/designs/supermajority-fast-track.md)) is off by default. A tribe can start with it (the constructor's `fast_track` argument, which the Manager passes from `GovernanceConfig.fast_track`) or turn it on, change it, or turn it off later with `set_fast_track(Option<FastTrack>)` (admin only, behind the storage-layout gate). `common::fast_track::FastTrack` holds:

- `threshold_bps`: For votes needed, 5,001–10,000 basis points of the voting supply at the snapshot (`InvalidFastTrackBps`, 7527);
- `voting_delay` and `voting_period` for urgent proposals, each 300–2,592,000 seconds, and `queue_delay` for a proposal that reached the threshold, 3,600–2,592,000 seconds (`InvalidFastTrackTiming`, 7528);
- `early_decision`: whether normal proposals can also pass early.

`fast_track()` returns the stored value; `fast_track_effective()` returns the timings proposals made now use, each capped at its normal counterpart, so fast is never slower than normal.

`propose_urgent` takes the arguments and checks of `propose` and uses the fast voting delay and period. It fails `FastTrackOff` (7526) while the fast track is off, `UrgentNeedsProposer` (7531) unless the description ends with the `#proposer=` suffix, and `StorageVersionMismatch` (7518) while a migration is due (recovery proposals take the normal timings).

`propose_urgent`, and `propose` while `early_decision` is on (except a recovery proposal made while a migration is due, which keeps the normal path), write a persistent `ProposalFastTrack(id)` record (`proposal_fast_track(id)`): `fast_votes` (`max(1, ceil(supply * threshold_bps / 10_000))`), `urgent`, and `fast_queue_delay`. The record is fixed when the proposal is made, so a later `set_fast_track`, including turning it off, never changes an open proposal. With a record:

- the proposal is Succeeded as soon as For reaches `fast_votes` and For + Abstain reaches the quorum, while voting is still open; the vote that does it emits `FastTrackReached`;
- an urgent proposal passes only that way: if For is below `fast_votes` when voting ends, it is Defeated, whatever the majority;
- a proposal that reached the threshold queues with `fast_queue_delay`; any other uses the normal queue delay.

While the fast track is on, the Treasury's `veto` and `set_vetoer(Some(..))` need the proposal now executing to have a record (`VetoNotFastTrack`, 7529) and to have reached it (`VetoBelowThreshold`, 7530). `consume` writes the running proposal's id to the temporary `Running` key for this check. Removing a vetoer stays a normal proposal.

Events: `FastTrackChanged { changed_by, old, new }` (constructor and `set_fast_track`), `ProposalFastTracked { proposal_id, fast_votes, urgent }` (when a record is written), and `FastTrackReached { proposal_id, for_votes, at }`. The proposal record and `STORAGE_VERSION` are unchanged.

## Events that differ from OpenZeppelin

- `queue` emits this crate's `ProposalQueued { proposal_id, eta }` with the same name as OpenZeppelin's event, but `eta` is a `u64` Unix timestamp in seconds, not OpenZeppelin's `u32` ledger number. Decode it with this contract's spec.
- `set_quorum_bps` emits `QuorumBpsChanged { changed_by, old_value, new_value }` (basis points, `u32`), and OpenZeppelin's `set_quorum` also emits `QuorumChanged { old_quorum, new_quorum }` with the same values as `u128`. One change produces both events; indexers should read one of them.
- OpenZeppelin's `ProposalCreated` carries the deadline in Unix seconds in its `vote_end` field; read the window from `ProposalScheduled`.

Setters are admin-only: the launch admin in setup, the Treasury (a passed proposal) after launch. Setter events carry the admin as the `changed_by` topic. Manager-only `launch(treasury)` hands the admin to the Treasury and marks the Governor Live; proposals can be made only after it. Manager-only `handoff(treasury)` (from `open_assurance`) hands the admin over early and stays in Setup, which freezes the settings until launch. Both fail `TreasuryMismatch` (7506) unless `treasury` is the one wired at construction. There is no ownership transfer, no admin renounce, and no mutable Treasury or vote-source wiring.

Proposals can be listed from chain state alone. `propose` writes `ProposalId(seq) -> id` (about 60 bytes, proposer-paid) and bumps an instance counter; the entry renews with the proposal core on every lifecycle call. `proposal_ids` returns at most 50 ids per call (`MAX_PROPOSAL_IDS_PAGE`). `proposal(id)` returns the stored window, eta, and sequence number with the state computed now. The payload is never stored: the proposer and indexer keep the preimage (docs/STORAGE_DIET.md D10). `name()` is a constant and `version()` is read from the Manager registry, so OpenZeppelin's `Name` and `Version` entries are never written.

## Upgrades and migration

`upgrade` is admin-only and needs the Manager's approval of `from_hash -> to_hash`. A proposal can run `upgrade` then `migrate` as consecutive actions. `migrate` is open to anyone. While the stored layout differs from the code's `STORAGE_VERSION`, gated entry points fail `StorageVersionMismatch` (7518), and only a recovery proposal (every action an `upgrade` or `migrate` on this Governor or its Treasury) can be proposed, cancelled, queued, and consumed. Votes are accepted only on a recovery proposal made while the migration is due. A release whose migration fails can therefore be replaced by fixed code. `upgrade`, `migrate`, and the views stay outside the gate.

Errors: block 7500 for custom errors; OpenZeppelin governor lifecycle errors keep their own codes (4200s from 0.7.0, 5000s before).

## Client encoding and state

Proposal vectors must preserve the exact ABI/XDR and description hash. See [web reference](../../apps/web/README.md#governance-and-receipts).

## Tests

`cargo test -p governor` (the fast track has its own suite, `src/test_fast_track.rs`); [in-memory integration tests](../e2e/README.md) cover Treasury consumption, atomicity, expiry, replay, voting with system-held tokens, Governor/Treasury upgrades, migration recovery, and the fast track. [Implementation](src/contract.rs) and [storage bounds](src/storage.rs) are authoritative.

import {ProposalInfo, FastTrack, PendingVetoer, ProposalState, ProposalFastTrack, ContractEvent} from './types.js';
import {Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

export interface Client {
  /**
   * A constant, not stored (D6): OZ would keep it in an instance entry.
   */
  name(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * Cancels a proposal that has not run, and returns nothing. `caller`
   * is either:
   *
   * - the vetoer, with its auth, before its sunset when one is set
   * (`NoVetoer` if there is none, `NotVetoer` for another address,
   * `VetoerExpired` at or after the sunset); or
   * - the Treasury, with its auth: a passed proposal whose action is
   * `veto` (the members cancel another proposal by vote). This works
   * whether or not a vetoer is set, and the sunset does not apply. While
   * the fast track is on, the proposal now executing must have reached
   * its fast-track threshold (`VetoNotFastTrack`, `VetoBelowThreshold`).
   *
   * The proposal must be Pending, Active, Succeeded or Queued
   * (`ProposalNotVetoable` otherwise; `ProposalNotFound` for an unknown
   * id). A proposal cannot veto itself: its id commits to its own
   * arguments, and `consume` marks it Executed before its actions run.
   *
   * The stored state becomes `Canceled`, so `queue` and `consume` refuse
   * it and `treasury.execute` cannot run it. Emits OpenZeppelin
   * `ProposalCancelled` and then `ProposalVetoed { vetoed_
   */
  veto({ proposal_id, caller }: { proposal_id: Uint8Array; caller: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * Module admin: the launch admin during setup, the Treasury once live.
   */
  admin(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * Queues a Succeeded proposal and returns its id. Anyone may call it;
   * `_eta` and `_operator` are ignored. Sets the ETA to now plus the queue
   * delay (the fast queue delay recorded at `propose`, for a proposal that
   * reached its fast-track threshold): `treasury.execute` can run the proposal from the ETA until 14
   * days after it (`PROPOSAL_EXPIRATION_PERIOD`). Fails
   * `ProposalAlreadyExecuted` for an Executed proposal and
   * `ProposalNotSuccessful` in any other state, including a Succeeded
   * proposal whose 14-day queue window has passed (Expired).
   *
   * Renews the proposal's TTL to `PROPOSAL_TTL_EXTEND_TO` unconditionally,
   * so it lives through the rest of its lifecycle (at most the 30-day
   * queue delay plus the 14-day execution window) without another touch.
   *
   * Emits this crate's `ProposalQueued { proposal_id, eta: u64 }`. It has
   * the same name as OpenZeppelin's event but its `eta` is a `u64` unix
   * timestamp in seconds, not OpenZeppelin's `u32` ledger number: decode it
   * with this contract's spec.
   */
  queue({ targets, functions, args, description_hash, eta, operator }: { targets: Array<string | Address>; functions: Array<string>; args: Array<Array<any>>; description_hash: Uint8Array; eta: number; operator: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Uint8Array>>;
  /**
   * Cancels a Pending or Active proposal on which no vote (For, Against or
   * Abstain) has been cast, and returns its id. Only its proposer, as
   * `operator` with auth; anyone else, any later state, or a proposal
   * with a vote fails `ProposalNotCancellable`. Once members have voted,
   * the proposer cannot withdraw the proposal. While a migration is due,
   * only a recovery proposal can be cancelled (`StorageVersionMismatch`).
   * Emits OpenZeppelin `ProposalCancelled`.
   */
  cancel({ targets, functions, args, description_hash, operator }: { targets: Array<string | Address>; functions: Array<string>; args: Array<Array<any>>; description_hash: Uint8Array; operator: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Uint8Array>>;
  /**
   * One-shot, Manager-only launch handoff (Setup -> Live).
   *
   * Hands the admin to `treasury`, marks the module live, and emits
   * `GovernorLaunched`. A second call panics with `AlreadyLive`;
   * `treasury` must be the Treasury wired at construction
   * (`TreasuryMismatch`). Proposals can be made only after this.
   *
   * A vetoer the launch admin named that has not accepted lapses here
   * (the pending nomination is cleared, emitting `VetoerNominationCleared`):
   * after launch only a vote names a vetoer. A vetoer that accepted keeps
   * the role.
   */
  launch({ treasury }: { treasury: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * For + Abstain votes a proposal snapshotted at `ledger` needs:
   * `ceil(voting_supply(ledger) * quorum_bps / 10_000)`. The voting supply
   * excludes tokens held by the Treasury, Auction and Marketplace (see the
   * token), so system-held tokens never inflate the requirement.
   *
   * A view for any past ledger. Proposals do not use it: each stores the
   * quorum it was created with. A lookup far in the past binary-searches
   * supply and quorum checkpoints, which may have archived (only the
   * latest of each is renewed by the DAO sweep); restore them to read.
   */
  quorum({ ledger }: { ledger: number }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * The vetoer, or `None`. A vetoer past its sunset (`vetoer_until`) is
   * still returned but can no longer veto.
   */
  vetoer(options?: MethodOptions): Promise<AssembledTransaction<string | null>>;
  /**
   * Posts a comment on an existing proposal, in any state. Anyone may
   * comment. Event-only: emits `ProposalCommented` and writes no storage.
   */
  comment({ proposal_id, body, author }: { proposal_id: Uint8Array; body: string; author: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * Marks a Queued proposal Executed and returns its id. Only callable by
   * the stored Treasury (`treasury.require_auth()`, satisfied when the
   * Treasury is the direct invoker). Called from `treasury.execute`, which
   * then dispatches the actions; if any of them fails the whole tx,
   * including this state change, reverts.
   *
   * The proposal must be Queued, unexpired and past its ETA
   * (`ProposalNotQueued`, `ProposalAlreadyExecuted`, `ProposalNotReady`).
   * A proposal can never reach this through one of its own actions:
   * `propose` refuses an action aimed at `consume` (`CannotConsume`) and
   * the Treasury refuses to dispatch or authorize one, so `ProposalExecuted`
   * is emitted only by the `treasury.execute` that runs the actions.
   *
   * Storage: one persistent proposal write. Its TTL is renewed only when
   * fewer than `PROPOSAL_TTL_THRESHOLD` ledgers remain (the TTL `queue`
   * set already covers the execution window). Emits the existing
   * `ProposalExecuted` event.
   */
  consume({ targets, functions, args, description_hash }: { targets: Array<string | Address>; functions: Array<string>; args: Array<Array<any>>; description_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Uint8Array>>;
  /**
   * Always fails. Execution is driven by `treasury.execute`, which calls
   * `consume` and then dispatches the actions with the Governor off the call
   * stack (Soroban forbids re-entry). Kept only to satisfy the OZ trait.
   */
  execute({ targets, functions, args, description_hash, executor }: { targets: Array<string | Address>; functions: Array<string>; args: Array<Array<any>>; description_hash: Uint8Array; executor: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Uint8Array>>;
  /**
   * Manager-only early handoff (`manager.open_assurance`): the admin moves
   * to the Treasury and the contract stays in Setup, so the governance
   * settings are frozen until launch. `treasury` must be the Treasury
   * wired at construction (`TreasuryMismatch`); fails `AlreadyLive` once
   * launched.
   */
  handoff({ treasury }: { treasury: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * Moves the stored data to the layout this code expects (`STORAGE_VERSION`)
   * and emits `Migrated`. Fails `NothingToMigrate` unless the stored layout
   * is older than the code's.
   *
   * Anyone may call it. It runs only the migration that the installed code
   * defines, which the Manager approved and the module admin installed, and
   * only once per layout. It stays open so that a migration that is due
   * never waits for a proposal: until it runs, the Governor accepts only
   * recovery proposals (`StorageVersionMismatch` for any other).
   */
  migrate(options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * Creates a proposal and returns its id (the hash of its actions and
   * description). Needs `proposer`'s auth and at least
   * `votes_needed_to_propose` votes at the previous ledger
   * (`InsufficientProposerVotes`). The Treasury may not propose
   * (`InsufficientProposerVotes`): votes delegated to it are not its to
   * use. Only once launched (`NotLive`).
   *
   * The proposal has 1 to `MAX_PROPOSAL_ACTIONS` actions
   * (`EmptyProposal`, `TooManyActions`), matching lengths
   * (`InvalidProposalLength`), a description up to OpenZeppelin's limit
   * (`DescriptionTooLong`), and an id not used before
   * (`ProposalAlreadyExists`). Its actions may not call `consume`
   * (`CannotConsume`), mint more than one execution can publish
   * (`MintsTooLarge`), or break a rule the Treasury's `execute` applies
   * (the Treasury's own error, such as `InvalidAuthorization` 7605); see
   * `check_actions`.
   *
   * A description that ends with `#proposer=<address>` (the 56-character
   * strkey) binds the proposal to that proposer: `propose` fails
   * `ProposerMismatch` unless it is `proposer`. The id ex
   */
  propose({ targets, functions, args, description, proposer }: { targets: Array<string | Address>; functions: Array<string>; args: Array<Array<any>>; description: string; proposer: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Uint8Array>>;
  /**
   * Replaces this Governor's code with `to_hash`. Admin only: the launch
   * admin during setup, the Treasury (a passed proposal) once live.
   *
   * `from_hash` must be the running code's hash and the Manager must
   * approve `from_hash -> to_hash` (`common::upgrade::apply`). Data is not
   * touched; if the new code expects a newer layout, call `migrate` next
   * (the same proposal may do it, as its next action; if that `migrate`
   * fails, the whole proposal reverts and the old code stays). Not behind
   * the storage-layout gate. Once live it is reached through a proposal;
   * while a migration is due, a recovery proposal (only `upgrade` and
   * `migrate` calls on this Governor or its Treasury) still runs, so a
   * release whose migration fails can be replaced by fixed code.
   */
  upgrade({ from_hash, to_hash }: { from_hash: Uint8Array; to_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * The registry version of the running code (D6), as for every module.
   * OZ would store it and need a sync after every upgrade.
   */
  version(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * The proposal's stored window, eta and sequence number, and its state
   * now. Panics `ProposalNotFound` for an unknown id.
   */
  proposal({ proposal_id }: { proposal_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<ProposalInfo>>;
  /**
   * The Treasury wired at construction: the only caller `consume`
   * accepts, and the admin once live. Fixed for the Governor's life.
   */
  treasury(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * Casts `voter`'s vote and returns its weight: 0 Against, 1 For,
   * 2 Abstain (`InvalidVoteType` otherwise). Needs `voter`'s auth, an
   * Active proposal (`ProposalNotActive`), nonzero weight at the
   * proposal's snapshot (`ZeroVotingWeight`), a reason up to
   * `MAX_PROPOSAL_COMMENT_LENGTH` (`CommentTooLong`), and no earlier vote
   * by `voter` on it (`AlreadyVoted`). The Treasury may not vote
   * (`ZeroVotingWeight`): votes delegated to it are not its to use.
   * Emits OpenZeppelin `VoteCast`.
   *
   * Gives the tally the proposal's TTL and the voter's `HasVoted` entry
   * `HAS_VOTED_TTL` (38 days, longer than the longest voting period even at 4-second ledgers), so
   * neither archives while the vote is open.
   */
  cast_vote({ proposal_id, vote_type, reason, voter }: { proposal_id: Uint8Array; vote_type: number; reason: string; voter: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Returns whether an account has voted on a proposal.
   *
   * # Arguments
   *
   * * `e` - Access to the Soroban environment.
   * * `proposal_id` - The unique identifier of the proposal.
   * * `account` - The address to check.
   */
  has_voted({ proposal_id, account }: { proposal_id: Uint8Array; account: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * WASM hash of the running code, as recorded by the last `upgrade`.
   */
  wasm_hash(options?: MethodOptions): Promise<AssembledTransaction<Uint8Array>>;
  /**
   * The fast track as set, or `None` when it is off.
   */
  fast_track(options?: MethodOptions): Promise<AssembledTransaction<FastTrack | null>>;
  /**
   * The quorum rate new proposals use, in basis points of the voting
   * supply. A proposal keeps the quorum fixed when it was made (`proposal`).
   */
  quorum_bps(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Names a vetoer or removes the current one. Admin only: the launch
   * admin during setup, a passed proposal once live.
   *
   * - `Some(vetoer)`: records it as pending, with sunset `until` (unix
   * seconds), which is required and at most `MAX_VETOER_TERM` (365 days)
   * ahead. Nothing changes until `vetoer` calls `accept_vetoer`, so a
   * mistyped address never becomes the vetoer. A later call replaces the
   * pending one. A nomination made in setup that is not accepted by
   * launch lapses there. Emits `VetoerNominated`.
   * - `None`: removes the vetoer, its sunset and any pending vetoer at
   * once (`until` is ignored). Emits `VetoerChanged` when there was a
   * vetoer to remove, and `VetoerNominationCleared` when there was a
   * pending one.
   *
   * A missing sunset, one at or before now, or one more than
   * `MAX_VETOER_TERM` ahead fails `InvalidVetoerSunset`. While the fast
   * track is on, `Some` from a passed proposal needs that proposal to have
   * reached its fast-track threshold (`VetoNotFastTrack`,
   * `VetoBelowThreshold`); removing a vetoer stays a normal proposal.
   */
  set_vetoer({ vetoer, until }: { vetoer: string | Address | null; until: bigint | null }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * Where this Governor's voting power comes from: the DAO's Token, or an
   * adapter the Manager approved when the DAO was created. Fixed for the
   * Governor's life (OZ's token-contract slot is set once).
   *
   * Stored in OpenZeppelin's token-contract slot, so OZ's
   * `get_token_contract()` returns the same address; for an adapter DAO it
   * is the adapter, not the membership NFT (find that through the Treasury
   * or the Manager).
   */
  vote_source(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * Ids of the proposals with sequence numbers `start..start + limit`, in
   * creation order. `limit` is capped at `MAX_PROPOSAL_IDS_PAGE`; the page
   * ends early at `proposal_count()`. An id entry archived after its
   * proposal ended must be restored before it can be read.
   */
  proposal_ids({ start, limit }: { start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Array<Uint8Array>>>;
  /**
   * The vetoer's sunset in unix seconds: `veto` works only before it.
   * `None` when there is no sunset (or no vetoer).
   */
  vetoer_until(options?: MethodOptions): Promise<AssembledTransaction<bigint | null>>;
  /**
   * Seconds between `propose` and the start of voting: a notice period.
   * Votes are read at the ledger before `propose`, so delegating or
   * transferring during the delay does not change that proposal's votes.
   */
  voting_delay(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * The pending vetoer named by `set_vetoer` takes the role, with the
   * sunset named with it, replacing any current vetoer. Needs the pending
   * vetoer's auth (`NoPendingVetoer` if none). Fails `InvalidVetoerSunset`
   * if that sunset has passed in the meantime. Emits `VetoerChanged`.
   */
  accept_vetoer(options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * Returns a symbol identifying the counting strategy.
   *
   * This function is expected to be used to display human-readable
   * information about the counting strategy, for example in UIs.
   *
   * For simple counting, this returns `"simple"`.
   *
   * # Arguments
   *
   * * `e` - Access to the Soroban environment.
   */
  counting_mode(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * Seconds voting stays open.
   */
  voting_period(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * The vetoer named by `set_vetoer` that has not yet accepted, if any.
   */
  pending_vetoer(options?: MethodOptions): Promise<AssembledTransaction<PendingVetoer | null>>;
  /**
   * Number of proposals ever created; ids have sequence numbers
   * `0..proposal_count()`.
   */
  proposal_count(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * The proposal's state now (Pending, Active, Defeated, Succeeded,
   * Queued, Expired, Executed or Canceled). Fails `ProposalNotFound` for
   * an unknown id.
   */
  proposal_state({ proposal_id }: { proposal_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<ProposalState>>;
  /**
   * Makes an urgent proposal: the checks and arguments of `propose`, with
   * the fast track's shorter voting delay and period (each capped at the
   * normal one). It passes only if its For votes reach the fast-track
   * threshold (and its For and Abstain votes the quorum); otherwise it is
   * Defeated when its vote ends. It passes as soon as it reaches them.
   *
   * Fails `FastTrackOff` while the fast track is off,
   * `UrgentNeedsProposer` unless the description ends with
   * `#proposer=<proposer>` (so nobody can take its id first with a normal
   * proposal), and `StorageVersionMismatch` while a migration is due
   * (recovery proposals take the normal timings). Emits what `propose`
   * emits, plus `ProposalFastTracked`.
   */
  propose_urgent({ targets, functions, args, description, proposer }: { targets: Array<string | Address>; functions: Array<string>; args: Array<Array<any>>; description: string; proposer: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Uint8Array>>;
  /**
   * Sets the supermajority fast track, or turns it off with `None`
   * (docs/designs/supermajority-fast-track.md). Admin only: the launch
   * admin during setup, a passed proposal once live. Bounds: the
   * threshold within `FAST_TRACK_MIN_BPS..=10_000` (`InvalidFastTrackBps`),
   * the voting delay and period within the governance timing bounds and the
   * queue delay within `FAST_QUEUE_DELAY_MIN..=MAX_QUEUE_DELAY`
   * (`InvalidFastTrackTiming`).
   *
   * Applies to proposals made after the change: each proposal keeps the
   * fast-track record it was made with, so turning it off never strands an
   * open urgent proposal. Emits `FastTrackChanged`.
   */
  set_fast_track({ config }: { config: FastTrack | null }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * Sets the quorum as basis points of the voting supply
   * (`1..=common::MAX_QUORUM_BPS`, 1 to 5,000; `InvalidQuorumBps`). Admin
   * only. Each proposal keeps the quorum fixed when it was made. A quorum
   * above 5,000 stored by an earlier release is kept until changed.
   *
   * Emits `QuorumBpsChanged` and, from OpenZeppelin's `set_quorum`, its
   * `QuorumChanged { old_quorum, new_quorum }` with the same values as
   * `u128`: two events for one change. Indexers should read one of them.
   */
  set_quorum_bps({ quorum_bps }: { quorum_bps: number }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * Returns the proposal ID computed from the proposal details.
   *
   * The proposal ID is a deterministic keccak256 hash of the XDR-serialized
   * targets, functions, args, and description hash. This allows anyone to
   * compute the ID without storing the full proposal data.
   *
   * The `description_hash` is computed as
   * `keccak256(description.to_bytes())`, i.e., a keccak256 hash of the
   * raw UTF-8 bytes of the description string. Off-chain clients can
   * reproduce this by hashing the raw string bytes directly — no XDR
   * encoding is required.
   *
   * # Arguments
   *
   * * `e` - Access to the Soroban environment.
   * * `targets` - The addresses of contracts to call.
   * * `functions` - The function names to invoke on each target.
   * * `args` - The arguments for each function call.
   * * `description_hash` - The keccak256 hash of the description's raw
   * bytes.
   */
  get_proposal_id({ targets, functions, args, description_hash }: { targets: Array<string | Address>; functions: Array<string>; args: Array<Array<any>>; description_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Uint8Array>>;
  /**
   * The vetoer gives up the role at once. Needs the vetoer's auth
   * (`NoVetoer` if none). A pending vetoer, if any, is kept and may still
   * accept. Emits `VetoerChanged`.
   *
   * Not behind the storage-layout gate, like `veto`: it only removes the
   * vetoer's keys, and a vetoer must be able to give up a power it can
   * still use while a migration is due.
   */
  renounce_vetoer(options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * Sets the delay between `queue` and the earliest `treasury.execute`
   * (seconds, `MIN_QUEUE_DELAY..=MAX_QUEUE_DELAY`). Admin only: the launch
   * admin during setup, a passed proposal once live. Applies to proposals
   * queued after the change. Emits `QueueDelayChanged`.
   */
  set_queue_delay({ queue_delay }: { queue_delay: number }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * Storage-layout version of the data held by this contract. While it
   * differs from the code's `STORAGE_VERSION`, every gated entry point
   * fails `StorageVersionMismatch` until `migrate` brings the two back in
   * step (or, during setup only, the launch admin upgrades again).
   */
  storage_version(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Sets the notice period between `propose` and the start of voting
   * (seconds, `MIN_VOTING_DELAY..=MAX_VOTING_DELAY`). Admin only. Applies
   * to proposals made after the change. Emits `VotingDelayChanged`.
   */
  set_voting_delay({ voting_delay }: { voting_delay: number }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * When voting ends, in unix seconds (not a ledger number, as
   * OpenZeppelin documents it).
   */
  proposal_deadline({ proposal_id }: { proposal_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * The account that made the proposal (the only one that may cancel it).
   */
  proposal_proposer({ proposal_id }: { proposal_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * The ledger the proposal reads votes at: the ledger before `propose`.
   */
  proposal_snapshot({ proposal_id }: { proposal_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Sets how long voting stays open (seconds,
   * `MIN_VOTING_PERIOD..=MAX_VOTING_PERIOD`). Admin only. Applies to
   * proposals made after the change. Emits `VotingPeriodChanged`.
   */
  set_voting_period({ voting_period }: { voting_period: number }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * Returns the address of the token contract that implements the Votes
   * trait.
   *
   * # Arguments
   *
   * * `e` - Access to the Soroban environment.
   *
   * # Errors
   *
   * * [`GovernorError::TokenContractNotSet`] - Occurs if the token contract
   * has not been set.
   */
  get_token_contract(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * Returns the minimum voting power required to create a proposal.
   *
   * # Arguments
   *
   * * `e` - Access to the Soroban environment.
   *
   * # Errors
   *
   * * [`GovernorError::ProposalThresholdNotSet`] - Occurs if the proposal
   * threshold has not been set.
   */
  proposal_threshold(options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * A proposal's fast-track record, fixed when it was made, or `None` for
   * a proposal made without one.
   */
  proposal_fast_track({ proposal_id }: { proposal_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<ProposalFastTrack | null>>;
  /**
   * The fast track as proposals made now use it: each timing capped at its
   * normal counterpart, so fast is never slower than normal. `None` when off.
   */
  fast_track_effective(options?: MethodOptions): Promise<AssembledTransaction<FastTrack | null>>;
  /**
   * Always true: a proposal must be queued, and wait out the queue delay,
   * before `treasury.execute` can run it.
   */
  proposals_need_queuing(options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * Sets the votes a proposer needs (nonzero). Admin only. In Setup it
   * may not be above the voting supply at the previous ledger once there
   * is one, the supply `propose` reads, as a check on the launch admin's
   * input. Once Live it is not compared with the supply: only a proposal
   * can call it then, and a holder could move tokens into custody before
   * each `execute` to make the check fail until the proposal expires
   * (audit 0.7.0, GOV-01). `propose` caps the threshold at the supply
   * (`votes_needed_to_propose`), so a higher one cannot lock governance.
   * Emits `ProposalThresholdChanged`.
   */
  set_proposal_threshold({ proposal_threshold }: { proposal_threshold: bigint }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * The votes a proposal made now needs: `proposal_threshold`, capped at
   * the voting supply at the previous ledger and never below 1 (the rule
   * `propose` applies). Front ends read this rather than recomputing it,
   * so a Governor without the cap (which lacks this view) is told apart.
   */
  votes_needed_to_propose(options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
}

export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAABAAAAOVHb3Zlcm5vci1zcGVjaWZpYyBlcnJvcnMgKGJsb2NrIGBjb21tb246OmVycm9yOjpjb2Rlczo6R09WRVJOT1JgKS4KTGlmZWN5Y2xlIGVycm9ycyBzaGFyZWQgd2l0aCBPcGVuWmVwcGVsaW4ncyBnb3Zlcm5vciAocHJvcG9zYWwgbm90IGZvdW5kLApub3QgYWN0aXZlLCBhbHJlYWR5IGV4ZWN1dGVkLCAuLi4pIGtlZXAgdGhlaXIgbGlicmFyeSBjb2RlcyAoNDIwMHM7IDUwMDBzIGJlZm9yZSAwLjcuMCkuAAAAAAAAAAAAABNDdXN0b21Hb3Zlcm5vckVycm9yAAAAAB8AAAAjUXVldWUgZGVsYXkgYmVsb3cgYE1JTl9RVUVVRV9ERUxBWWAAAAAAEUludmFsaWRRdWV1ZURlbGF5AAAAAAAdTQAAAE5Qcm9wb3NhbCB0aHJlc2hvbGQgaXMgemVybyBvciBleGNlZWRzIHRoZSB2b3Rpbmcgc3VwcGx5IGF0IHRoZQpwcmV2aW91cyBsZWRnZXIAAAAAABhJbnZhbGlkUHJvcG9zYWxUaHJlc2hvbGQAAB1OAAAARVF1b3J1bSBiYXNpcyBwb2ludHMgb3V0c2lkZSBgMS4uPWNvbW1vbjo6TUFYX1FVT1JVTV9CUFNgICgxIHRvIDUsMDAwKQAAAAAAABBJbnZhbGlkUXVvcnVtQnBzAAAdTwAAACVWb3RpbmcgZGVsYXkgYmVsb3cgYE1JTl9WT1RJTkdfREVMQVlgAAAAAAAAEkludmFsaWRWb3RpbmdEZWxheQAAAAAdUAAAACdWb3RpbmcgcGVyaW9kIGJlbG93IGBNSU5fVk9USU5HX1BFUklPRGAAAAAAE0ludmFsaWRWb3RpbmdQZXJpb2QAAAAdUQAAAEFgbGF1bmNoYCB0cmVhc3VyeSBkaWZmZXJzIGZyb20gdGhlIHRyZWFzdXJ5IHdpcmVkIGF0IGNvbnN0cnVjdGlvbgAAAAAAABBUcmVhc3VyeU1pc21hdGNoAAAdUgAAADZgZXhlY3V0ZWAgaXMgZGlzYWJsZWQ7IGNhbGwgYHRyZWFzdXJ5LmV4ZWN1dGVgIGluc3RlYWQAAAAAABJVc2VUcmVhc3VyeUV4ZWN1dGUAAAAAHVMAAAA1UHJvcG9zYWwgaGFzIG1vcmUgdGhhbiBgTUFYX1BST1BPU0FMX0FDVElPTlNgIGFjdGlvbnMAAAAAAAAOVG9vTWFueUFjdGlvbnMAAAAAHVQAAAAvVm90aW5nIGRlbGF5IGFib3ZlIGBNQVhfVk9USU5HX0RFTEFZYCAoMzAgZGF5cykAAAAAElZvdGluZ0RlbGF5VG9vTG9uZwAAAAAdVQAAADFWb3RpbmcgcGVyaW9kIGFib3ZlIGBNQVhfVk9USU5HX1BFUklPRGAgKDMwIGRheXMpAAAAAAAAE1ZvdGluZ1BlcmlvZFRvb0xvbmcAAAAdVgAAAC1RdWV1ZSBkZWxheSBhYm92ZSBgTUFYX1FVRVVFX0RFTEFZYCAoMzAgZGF5cykAAAAAAAARUXVldWVEZWxheVRvb0xvbmcAAAAAAB1XAAAANlRoZSB2b3RlciBoYWQgbm8gdm90aW5nIHBvd2VyIGF0IHRoZSBwcm9wb3NhbCBzbmFwc2hvdAAAAAAAEFplcm9Wb3RpbmdXZWlnaHQAAB1YAAAAN1RoZSBwcm9wb3NhbCBpcyBxdWV1ZWQgYnV0IGl0cyBFVEEgaGFzIG5vdCBiZWVuIHJlYWNoZWQAAAAAEFByb3Bvc2FsTm90UmVhZHkAAB1ZAAAAFUNvbW1lbnQgYm9keSBpcyBlbXB0eQAAAAAAAAxDb21tZW50RW1wdHkAAB1aAAAAQUNvbW1lbnQgYm9keSBvciB2b3RlIHJlYXNvbiBleGNlZWRzIGBNQVhfUFJPUE9TQUxfQ09NTUVOVF9MRU5HVEhgAAAAAAAADkNvbW1lbnRUb29Mb25nAAAAAB1bAAAAeEEgcHJvcG9zYWwgYWN0aW9uIGNhbGxzIHRoaXMgR292ZXJub3IncyBgY29uc3VtZWAuIE9ubHkKYHRyZWFzdXJ5LmV4ZWN1dGVgIGNvbnN1bWVzIGEgcHJvcG9zYWwsIGFuZCBvbmx5IHRoZSBvbmUgaXQgcnVucwAAAA1DYW5ub3RDb25zdW1lAAAAAAAdXAAAANNUaGUgcHJvcG9zYWwncyBgbWludGAgYW5kIGBiYXRjaF9taW50YCBhY3Rpb25zLCB3aXRoIGl0cyBvdGhlcgphY3Rpb25zLCB3b3VsZCBwdWJsaXNoIG1vcmUgY29udHJhY3QgZXZlbnRzIHRoYW4gb25lCmB0cmVhc3VyeS5leGVjdXRlYCBhbGxvd3MgKGBjb21tb246OkVYRUNVVElPTl9FVkVOVF9CVURHRVRgKTsgc3BsaXQKdGhlbSBvdmVyIHNldmVyYWwgcHJvcG9zYWxzAAAAAA1NaW50c1Rvb0xhcmdlAAAAAAAdXQAAAJFUaGUgc3RvcmVkIGRhdGEgbGF5b3V0IGRpZmZlcnMgZnJvbSB0aGUgb25lIHRoaXMgY29kZSBleHBlY3RzOiBhCm1pZ3JhdGlvbiBpcyBkdWUgKGFueW9uZSBtYXkgY2FsbCBgbWlncmF0ZWApLCBvciB0aGUgY29kZSBpcyBvbGRlcgp0aGFuIHRoZSBkYXRhAAAAAAAAFlN0b3JhZ2VWZXJzaW9uTWlzbWF0Y2gAAAAAHV4AAABZVGhlIGRlc2NyaXB0aW9uIGVuZHMgd2l0aCBgI3Byb3Bvc2VyPTxhZGRyZXNzPmAgbmFtaW5nIGFuIGFkZHJlc3MKb3RoZXIgdGhhbiB0aGUgcHJvcG9zZXIAAAAAAAAQUHJvcG9zZXJNaXNtYXRjaAAAHV8AAABDYHZldG9gIGJ5IHRoZSB2ZXRvZXIgcGF0aCwgb3IgYHJlbm91bmNlX3ZldG9lcmAsIHdpdGggbm8gdmV0b2VyIHNldAAAAAAITm9WZXRvZXIAAB1gAAAAN2B2ZXRvYCBhdCBvciBhZnRlciB0aGUgdmV0b2VyJ3Mgc3Vuc2V0IChgdmV0b2VyX3VudGlsYCkAAAAADVZldG9lckV4cGlyZWQAAAAAAB1hAAAATGB2ZXRvYCBvZiBhIHByb3Bvc2FsIHRoYXQgaXMgRGVmZWF0ZWQsIEV4cGlyZWQsIEV4ZWN1dGVkIG9yCmFscmVhZHkgQ2FuY2VsZWQAAAATUHJvcG9zYWxOb3RWZXRvYWJsZQAAAB1iAAAApGBzZXRfdmV0b2VyYCB3aXRoIGEgbWlzc2luZyBzdW5zZXQsIG9uZSBub3QgYWZ0ZXIgbm93LCBvciBvbmUgbW9yZSB0aGFuCmBNQVhfVkVUT0VSX1RFUk1gICgzNjUgZGF5cykgYWhlYWQ7IG9yIGBhY2NlcHRfdmV0b2VyYCBhZnRlciB0aGUKbm9taW5hdGVkIHN1bnNldCBoYXMgcGFzc2VkAAAAE0ludmFsaWRWZXRvZXJTdW5zZXQAAAAdYwAAADBgYWNjZXB0X3ZldG9lcmAgd2l0aCBubyB2ZXRvZXIgd2FpdGluZyB0byBhY2NlcHQAAAAPTm9QZW5kaW5nVmV0b2VyAAAAHWQAAABAYHZldG9gIGJ5IGFuIGFkZHJlc3MgdGhhdCBpcyBuZWl0aGVyIHRoZSB2ZXRvZXIgbm9yIHRoZSBUcmVhc3VyeQAAAAlOb3RWZXRvZXIAAAAAAB1lAAAALGBwcm9wb3NlX3VyZ2VudGAgd2hpbGUgdGhlIGZhc3QgdHJhY2sgaXMgb2ZmAAAADEZhc3RUcmFja09mZgAAHWYAAABfQSBmYXN0IHRyYWNrIHdob3NlIGB0aHJlc2hvbGRfYnBzYCBpcyBvdXRzaWRlCmBjb21tb246OmZhc3RfdHJhY2s6OkZBU1RfVFJBQ0tfTUlOX0JQUy4uPTEwXzAwMGAAAAAAE0ludmFsaWRGYXN0VHJhY2tCcHMAAAAdZwAAAK9BIGZhc3QgdHJhY2sgd2hvc2Ugdm90aW5nIGRlbGF5IG9yIHBlcmlvZCBpcyBvdXRzaWRlIHRoZSBnb3Zlcm5hbmNlCnRpbWluZyBib3VuZHMsIG9yIHdob3NlIHF1ZXVlIGRlbGF5IGlzIG91dHNpZGUKYGNvbW1vbjo6ZmFzdF90cmFjazo6RkFTVF9RVUVVRV9ERUxBWV9NSU4uLj1NQVhfUVVFVUVfREVMQVlgAAAAABZJbnZhbGlkRmFzdFRyYWNrVGltaW5nAAAAAB1oAAAAy1doaWxlIHRoZSBmYXN0IHRyYWNrIGlzIG9uLCBgdmV0b2Agb3IgYHNldF92ZXRvZXIoU29tZSlgIGJ5IHRoZQpUcmVhc3VyeSBmcm9tIGEgcHJvcG9zYWwgbWFkZSB3aXRob3V0IGEgZmFzdC10cmFjayByZWNvcmQgKG1hZGUgd2hpbGUKdGhlIGZhc3QgdHJhY2sgd2FzIG9mZiwgb3IgYSBub3JtYWwgcHJvcG9zYWwgd2l0aCBlYXJseSBkZWNpc2lvbiBvZmYpAAAAABBWZXRvTm90RmFzdFRyYWNrAAAdaQAAAL1XaGlsZSB0aGUgZmFzdCB0cmFjayBpcyBvbiwgYHZldG9gIG9yIGBzZXRfdmV0b2VyKFNvbWUpYCBieSB0aGUKVHJlYXN1cnkgZnJvbSBhIHByb3Bvc2FsIHdob3NlIEZvciB2b3RlcyBkaWQgbm90IHJlYWNoIGl0cyB0aHJlc2hvbGQsCm9yIHdob3NlIEZvciBhbmQgQWJzdGFpbiB2b3RlcyBkaWQgbm90IHJlYWNoIGl0cyBxdW9ydW0AAAAAAAASVmV0b0JlbG93VGhyZXNob2xkAAAAAB1qAAAAUWBwcm9wb3NlX3VyZ2VudGAgd2l0aCBhIGRlc2NyaXB0aW9uIHRoYXQgZG9lcyBub3QgZW5kIHdpdGgKYCNwcm9wb3Nlcj08cHJvcG9zZXI+YAAAAAAAABNVcmdlbnROZWVkc1Byb3Bvc2VyAAAAHWs=", "AAAABQAAAK9FbWl0dGVkIHdoZW5ldmVyIHRoZSBhY3RpdmUgdmV0b2VyIG9yIGl0cyBzdW5zZXQgY2hhbmdlczogYnkKYGFjY2VwdF92ZXRvZXJgLCBieSBgc2V0X3ZldG9lcihOb25lLCAuLilgIChyZW1vdmFsKSwgYW5kIGJ5CmByZW5vdW5jZV92ZXRvZXJgLiBgTm9uZWAgaXMgbm8gdmV0b2VyLCBvciBubyBzdW5zZXQuAAAAAAAAAAANVmV0b2VyQ2hhbmdlZAAAAAAAAAEAAAAOdmV0b2VyX2NoYW5nZWQAAAAAAAMAAAAAAAAACm9sZF92ZXRvZXIAAAAAA+gAAAATAAAAAAAAAAAAAAAKbmV3X3ZldG9lcgAAAAAD6AAAABMAAAAAAAAAAAAAAAV1bnRpbAAAAAAAA+gAAAAGAAAAAAAAAAI=", "AAAABQAAAa1FbWl0dGVkIGJ5IGBxdWV1ZWAuIGBldGFgIGlzIHRoZSB1bml4IHRpbWUgKHNlY29uZHMpIGZyb20gd2hpY2gKYHRyZWFzdXJ5LmV4ZWN1dGVgIGNhbiBydW4gdGhlIHByb3Bvc2FsLCB1bnRpbCAxNCBkYXlzIGFmdGVyIGl0LgoKVGhlIG5hbWUgaXMgT3BlblplcHBlbGluJ3MgKGBQcm9wb3NhbFF1ZXVlZCB7IHByb3Bvc2FsX2lkLCBldGE6IHUzMiB9YCwKYSBsZWRnZXIgbnVtYmVyKSwgYnV0IHRoaXMgZXZlbnQncyBgZXRhYCBpcyBhIGB1NjRgIHRpbWVzdGFtcCBpbgpzZWNvbmRzLiBPcGVuWmVwcGVsaW4ncyBldmVudCBpcyBuZXZlciBlbWl0dGVkIGJ5IHRoaXMgY29udHJhY3Q7IGRlY29kZQp0aGlzIG9uZSB3aXRoIHRoaXMgY29udHJhY3QncyBzcGVjLiBLZXB0IHJhdGhlciB0aGFuIHJlbmFtZWQsIGFzIGluZGV4ZXJzCmFscmVhZHkgcmVhZCBpdC4AAAAAAAAAAAAADlByb3Bvc2FsUXVldWVkAAAAAAABAAAAD3Byb3Bvc2FsX3F1ZXVlZAAAAAACAAAAAAAAAAtwcm9wb3NhbF9pZAAAAAPuAAAAIAAAAAEAAAAAAAAAA2V0YQAAAAAGAAAAAAAAAAI=", "AAAABQAAATBFbWl0dGVkIGJ5IGB2ZXRvYCwgYWZ0ZXIgT3BlblplcHBlbGluJ3MgYFByb3Bvc2FsQ2FuY2VsbGVkYCBmb3IgdGhlIHNhbWUKcHJvcG9zYWwuIFRoZSBzdG9yZWQgc3RhdGUgaXMgYENhbmNlbGVkYCAoT3BlblplcHBlbGluJ3Mgc3RhdGUgZW51bSBoYXMgbm8KYFZldG9lZGApOyBpbmRleGVycyB1c2UgdGhpcyBldmVudCB0byBzaG93IHRoZSBwcm9wb3NhbCBhcyB2ZXRvZWQuCmB2ZXRvZWRfYnlgIGlzIHRoZSB2ZXRvZXIsIG9yIHRoZSBUcmVhc3VyeSB3aGVuIGEgcGFzc2VkIHByb3Bvc2FsIHZldG9lZAppdCAoYGJ5X3RyaWJlYCkuAAAAAAAAAA5Qcm9wb3NhbFZldG9lZAAAAAAAAQAAAA9wcm9wb3NhbF92ZXRvZWQAAAAAAwAAAAAAAAALcHJvcG9zYWxfaWQAAAAD7gAAACAAAAABAAAAAAAAAAl2ZXRvZWRfYnkAAAAAAAATAAAAAAAAAAAAAAAIYnlfdHJpYmUAAAABAAAAAAAAAAI=", "AAAABQAAAIpFbWl0dGVkIGJ5IGBzZXRfdmV0b2VyYCB3aGVuIGl0IG5hbWVzIGEgdmV0b2VyLCB3aG8gbXVzdCB0aGVuIGNhbGwKYGFjY2VwdF92ZXRvZXJgLiBgdW50aWxgIGlzIHRoZSBzdW5zZXQgKHVuaXggc2Vjb25kcykgaXQgd291bGQgdGFrZSBvbi4AAAAAAAAAAAAPVmV0b2VyTm9taW5hdGVkAAAAAAEAAAAQdmV0b2VyX25vbWluYXRlZAAAAAMAAAAAAAAACmNoYW5nZWRfYnkAAAAAABMAAAABAAAAAAAAAAdwZW5kaW5nAAAAABMAAAAAAAAAAAAAAAV1bnRpbAAAAAAAA+gAAAAGAAAAAAAAAAI=", "AAAABQAAAH1FbWl0dGVkIHdoZW4gdGhlIGZhc3QgdHJhY2sgY2hhbmdlczogYnkgdGhlIGNvbnN0cnVjdG9yIHdoZW4gYSB0cmliZSBzdGFydHMKd2l0aCBvbmUsIGFuZCBieSBgc2V0X2Zhc3RfdHJhY2tgLiBgTm9uZWAgaXMgb2ZmLgAAAAAAAAAAAAAQRmFzdFRyYWNrQ2hhbmdlZAAAAAEAAAASZmFzdF90cmFja19jaGFuZ2VkAAAAAAADAAAAAAAAAApjaGFuZ2VkX2J5AAAAAAATAAAAAQAAAAAAAAADb2xkAAAAA+gAAAfQAAAACUZhc3RUcmFjawAAAAAAAAAAAAAAAAAAA25ldwAAAAPoAAAH0AAAAAlGYXN0VHJhY2sAAAAAAAAAAAAAAg==", "AAAABQAAAJFFbWl0dGVkIGJ5IHRoZSBgY2FzdF92b3RlYCB0aGF0IG1ha2VzIGEgcHJvcG9zYWwgcGFzcyBlYXJseTogRm9yIHJlYWNoZWQKaXRzIGBmYXN0X3ZvdGVzYCBhbmQgRm9yIHBsdXMgQWJzdGFpbiBpdHMgcXVvcnVtLiBWb3RpbmcgY2xvc2VzIHdpdGggaXQuAAAAAAAAAAAAABBGYXN0VHJhY2tSZWFjaGVkAAAAAQAAABJmYXN0X3RyYWNrX3JlYWNoZWQAAAAAAAMAAAAAAAAAC3Byb3Bvc2FsX2lkAAAAA+4AAAAgAAAAAQAAAAAAAAAJZm9yX3ZvdGVzAAAAAAAACgAAAAAAAAAAAAAAAmF0AAAAAAAGAAAAAAAAAAI=", "AAAABQAAAERFbWl0dGVkIG9uY2Ugd2hlbiB0aGUgTWFuYWdlciBsYXVuY2hlcyB0aGUgZ292ZXJub3IgKFNldHVwIC0+IExpdmUpLgAAAAAAAAAQR292ZXJub3JMYXVuY2hlZAAAAAEAAAARZ292ZXJub3JfbGF1bmNoZWQAAAAAAAABAAAAAAAAAAh0cmVhc3VyeQAAABMAAAABAAAAAg==", "AAAABQAAASBFbWl0dGVkIGJ5IGBzZXRfcXVvcnVtX2Jwc2AgKGJhc2lzIHBvaW50cykuIGBjaGFuZ2VkX2J5YCBpcyB0aGUgYWRtaW4uCgpPcGVuWmVwcGVsaW4ncyBgc2V0X3F1b3J1bWAsIHdoaWNoIHRoZSBzZXR0ZXIgY2FsbHMsIGFsc28gZW1pdHMgaXRzIG93bgpgUXVvcnVtQ2hhbmdlZCB7IG9sZF9xdW9ydW0sIG5ld19xdW9ydW0gfWAgd2l0aCB0aGUgc2FtZSB2YWx1ZXMgYXMgYHUxMjhgLApzbyBvbmUgY2hhbmdlIHByb2R1Y2VzIGJvdGggZXZlbnRzLiBJbmRleGVycyBzaG91bGQgcmVhZCBvbmUgb2YgdGhlbS4AAAAAAAAAEFF1b3J1bUJwc0NoYW5nZWQAAAABAAAAEnF1b3J1bV9icHNfY2hhbmdlZAAAAAAAAwAAAAAAAAAKY2hhbmdlZF9ieQAAAAAAEwAAAAEAAAAAAAAACW9sZF92YWx1ZQAAAAAAAAQAAAAAAAAAAAAAAAluZXdfdmFsdWUAAAAAAAAEAAAAAAAAAAI=", "AAAABQAAAH1FbWl0dGVkIGJ5IGBjb21tZW50YDogYSBjb21tZW50IG9uIGEgcHJvcG9zYWwsIGJ5IGFuIGF1dGhvciB3aG8KYXV0aG9yaXplZCBpdC4gRXZlbnQtb25seTogdGhlIGJvZHkgaXMgbmV2ZXIgc3RvcmVkIG9uLWNoYWluLgAAAAAAAAAAAAARUHJvcG9zYWxDb21tZW50ZWQAAAAAAAABAAAAEnByb3Bvc2FsX2NvbW1lbnRlZAAAAAAAAwAAAAAAAAALcHJvcG9zYWxfaWQAAAAD7gAAACAAAAABAAAAAAAAAAZhdXRob3IAAAAAABMAAAABAAAAAAAAAARib2R5AAAAEAAAAAAAAAAC", "AAAABQAAAVpFbWl0dGVkIGJ5IGBwcm9wb3NlYCBuZXh0IHRvIE9wZW5aZXBwZWxpbidzIGBQcm9wb3NhbENyZWF0ZWRgLgoKYHZvdGVfc3RhcnRgIC8gYHZvdGVfZW5kYCBhcmUgdW5peCB0aW1lc3RhbXBzIChzZWNvbmRzKTsgYHNuYXBzaG90X2xlZGdlcmAKaXMgdGhlIGxlZGdlciB2b3RpbmcgcG93ZXIgYW5kIHZvdGluZyBzdXBwbHkgYXJlIHJlYWQgYXQ7IGBxdW9ydW1fdm90ZXNgIGlzCnRoZSBGb3IgKyBBYnN0YWluIHRvdGFsIHRoZSBwcm9wb3NhbCBuZWVkcy4gUXVvcnVtIGlzIGZ1bGx5IGRldGVybWluZWQgYXQKcHJvcG9zYWwgdGltZSBiZWNhdXNlIHRoZSBzbmFwc2hvdCBwcmVjZWRlcyB0aGUgcHJvcG9zYWwuAAAAAAAAAAAAEVByb3Bvc2FsU2NoZWR1bGVkAAAAAAAAAQAAABJwcm9wb3NhbF9zY2hlZHVsZWQAAAAAAAUAAAAAAAAAC3Byb3Bvc2FsX2lkAAAAA+4AAAAgAAAAAQAAAAAAAAAKdm90ZV9zdGFydAAAAAAABgAAAAAAAAAAAAAACHZvdGVfZW5kAAAABgAAAAAAAAAAAAAAD3NuYXBzaG90X2xlZGdlcgAAAAAEAAAAAAAAAAAAAAAMcXVvcnVtX3ZvdGVzAAAACgAAAAAAAAAC", "AAAABQAAAEJFbWl0dGVkIGJ5IGBzZXRfcXVldWVfZGVsYXlgIChzZWNvbmRzKS4gYGNoYW5nZWRfYnlgIGlzIHRoZSBhZG1pbi4AAAAAAAAAAAARUXVldWVEZWxheUNoYW5nZWQAAAAAAAABAAAAE3F1ZXVlX2RlbGF5X2NoYW5nZWQAAAAAAwAAAAAAAAAKY2hhbmdlZF9ieQAAAAAAEwAAAAEAAAAAAAAACW9sZF92YWx1ZQAAAAAAAAQAAAAAAAAAAAAAAAluZXdfdmFsdWUAAAAAAAAEAAAAAAAAAAI=", "AAAABQAAAENFbWl0dGVkIGJ5IGBzZXRfdm90aW5nX2RlbGF5YCAoc2Vjb25kcykuIGBjaGFuZ2VkX2J5YCBpcyB0aGUgYWRtaW4uAAAAAAAAAAASVm90aW5nRGVsYXlDaGFuZ2VkAAAAAAABAAAAFHZvdGluZ19kZWxheV9jaGFuZ2VkAAAAAwAAAAAAAAAKY2hhbmdlZF9ieQAAAAAAEwAAAAEAAAAAAAAACW9sZF92YWx1ZQAAAAAAAAQAAAAAAAAAAAAAAAluZXdfdmFsdWUAAAAAAAAEAAAAAAAAAAI=", "AAAABQAAAI1FbWl0dGVkIG9uY2UsIGJ5IHRoZSBjb25zdHJ1Y3Rvciwgd2l0aCBldmVyeSBzZXR0aW5nIHRoZSBHb3Zlcm5vciBzdGFydHMKd2l0aC4gYHRva2VuX2NvbnRyYWN0YCBpcyB0aGUgdm90ZSBzb3VyY2UgKHRoZSBUb2tlbiBvciBhbiBhZGFwdGVyKS4AAAAAAAAAAAAAE0dvdmVybm9ySW5pdGlhbGl6ZWQAAAAAAQAAABRnb3Zlcm5vcl9pbml0aWFsaXplZAAAAAgAAAAAAAAABWFkbWluAAAAAAAAEwAAAAEAAAAAAAAADnRva2VuX2NvbnRyYWN0AAAAAAATAAAAAAAAAAAAAAARdHJlYXN1cnlfY29udHJhY3QAAAAAAAATAAAAAAAAAAAAAAAMdm90aW5nX2RlbGF5AAAABAAAAAAAAAAAAAAADXZvdGluZ19wZXJpb2QAAAAAAAAEAAAAAAAAAAAAAAALcXVldWVfZGVsYXkAAAAABAAAAAAAAAAAAAAAEnByb3Bvc2FsX3RocmVzaG9sZAAAAAAACgAAAAAAAAAAAAAACnF1b3J1bV9icHMAAAAAAAQAAAAAAAAAAg==", "AAAABQAAAMZFbWl0dGVkIGJ5IGBwcm9wb3NlYCBhbmQgYHByb3Bvc2VfdXJnZW50YCB3aGVuIHRoZXkgd3JpdGUgYSBmYXN0LXRyYWNrCnJlY29yZDogdGhlIEZvciB2b3RlcyB0aGUgcHJvcG9zYWwgbmVlZHMgdG8gcGFzcyBlYXJseSwgYW5kIHdoZXRoZXIgaXQgaXMKdXJnZW50ICh1cmdlbnQgcHJvcG9zYWxzIHBhc3Mgb25seSBhdCB0aGUgdGhyZXNob2xkKS4AAAAAAAAAAAATUHJvcG9zYWxGYXN0VHJhY2tlZAAAAAABAAAAFXByb3Bvc2FsX2Zhc3RfdHJhY2tlZAAAAAAAAAMAAAAAAAAAC3Byb3Bvc2FsX2lkAAAAA+4AAAAgAAAAAQAAAAAAAAAKZmFzdF92b3RlcwAAAAAACgAAAAAAAAAAAAAABnVyZ2VudAAAAAAAAQAAAAAAAAAC", "AAAABQAAAERFbWl0dGVkIGJ5IGBzZXRfdm90aW5nX3BlcmlvZGAgKHNlY29uZHMpLiBgY2hhbmdlZF9ieWAgaXMgdGhlIGFkbWluLgAAAAAAAAATVm90aW5nUGVyaW9kQ2hhbmdlZAAAAAABAAAAFXZvdGluZ19wZXJpb2RfY2hhbmdlZAAAAAAAAAMAAAAAAAAACmNoYW5nZWRfYnkAAAAAABMAAAABAAAAAAAAAAlvbGRfdmFsdWUAAAAAAAAEAAAAAAAAAAAAAAAJbmV3X3ZhbHVlAAAAAAAABAAAAAAAAAAC", "AAAABQAAALlFbWl0dGVkIHdoZW4gYSBwZW5kaW5nIG5vbWluYXRpb24gaXMgY2xlYXJlZCB3aXRob3V0IGJlaW5nIGFjY2VwdGVkOiBieQpgbGF1bmNoYCAoYSBzZXR1cCBub21pbmF0aW9uIGxhcHNlcyB0aGVyZSkgb3IgYnkgYHNldF92ZXRvZXIoTm9uZSlgLgpgdmV0b2VyYCBpcyB0aGUgYWRkcmVzcyB0aGF0IGhhZCBiZWVuIG5hbWVkLgAAAAAAAAAAAAAXVmV0b2VyTm9taW5hdGlvbkNsZWFyZWQAAAAAAQAAABl2ZXRvZXJfbm9taW5hdGlvbl9jbGVhcmVkAAAAAAAAAQAAAAAAAAAGdmV0b2VyAAAAAAATAAAAAAAAAAI=", "AAAABQAAAEdFbWl0dGVkIGJ5IGBzZXRfcHJvcG9zYWxfdGhyZXNob2xkYCAodm90ZXMpLiBgY2hhbmdlZF9ieWAgaXMgdGhlIGFkbWluLgAAAAAAAAAAGFByb3Bvc2FsVGhyZXNob2xkQ2hhbmdlZAAAAAEAAAAacHJvcG9zYWxfdGhyZXNob2xkX2NoYW5nZWQAAAAAAAMAAAAAAAAACmNoYW5nZWRfYnkAAAAAABMAAAABAAAAAAAAAAlvbGRfdmFsdWUAAAAAAAAKAAAAAAAAAAAAAAAJbmV3X3ZhbHVlAAAAAAAACgAAAAAAAAAC", "AAAAAQAAADxgcHJvcG9zYWwoaWQpYDogdGhlIHN0b3JlZCBjb3JlIHBsdXMgdGhlIHN0YXRlIGNvbXB1dGVkIG5vdy4AAAAAAAAADFByb3Bvc2FsSW5mbwAAAAkAAABGVW5peCBzZWNvbmRzIGZyb20gd2hpY2ggYHRyZWFzdXJ5LmV4ZWN1dGVgIGNhbiBydW4gaXQ7IDAgdW50aWwgcXVldWVkLgAAAAAAA2V0YQAAAAAGAAAAOVRoZSBwcm9wb3NhbCBpZDogdGhlIGhhc2ggb2YgaXRzIGFjdGlvbnMgYW5kIGRlc2NyaXB0aW9uLgAAAAAAAAJpZAAAAAAD7gAAACAAAAAjVGhlIGFjY291bnQgdGhhdCBtYWRlIHRoZSBwcm9wb3NhbC4AAAAACHByb3Bvc2VyAAAAEwAAADtGb3IgKyBBYnN0YWluIHZvdGVzIHRoZSBwcm9wb3NhbCBuZWVkcyAoZml4ZWQgYXQgY3JlYXRpb24pLgAAAAAGcXVvcnVtAAAAAAAKAAAALENyZWF0aW9uIG9yZGVyIChgcHJvcG9zYWxfaWRzYCBsaXN0cyBieSBpdCkuAAAAA3NlcQAAAAAEAAAAPFRoZSBzdGF0ZSBub3csIGNvbXB1dGVkIGZyb20gdGhlIHN0b3JlZCBzdGF0ZSBhbmQgdGhlIGNsb2NrLgAAAAVzdGF0ZQAAAAAAB9AAAAANUHJvcG9zYWxTdGF0ZQAAAAAAACBVbml4IHNlY29uZHMgd2hlbiB2b3RpbmcgY2xvc2VzLgAAAAh2b3RlX2VuZAAAAAYAAABGVGhlIGxlZGdlciB2b3RlcyBhbmQgdGhlIHF1b3J1bSBzdXBwbHkgYXJlIHJlYWQgYXQgKGJlZm9yZSBgcHJvcG9zZWApLgAAAAAADXZvdGVfc25hcHNob3QAAAAAAAAEAAAAH1VuaXggc2Vjb25kcyB3aGVuIHZvdGluZyBvcGVucy4AAAAACnZvdGVfc3RhcnQAAAAAAAY=", "AAAAAQAAAEVBIHZldG9lciBuYW1lZCBieSB0aGUgYWRtaW4gYW5kIHdhaXRpbmcgdG8gYWNjZXB0IChgcGVuZGluZ192ZXRvZXJgKS4AAAAAAAAAAAAADVBlbmRpbmdWZXRvZXIAAAAAAAACAAAATlRoZSBzdW5zZXQgaXQgdGFrZXMgb24gd2hlbiBpdCBhY2NlcHRzLCBpbiB1bml4IHNlY29uZHM7IGBOb25lYCBmb3IKbm8gc3Vuc2V0LgAAAAAABXVudGlsAAAAAAAD6AAAAAYAAAArVGhlIGFkZHJlc3MgdGhhdCBtdXN0IGNhbGwgYGFjY2VwdF92ZXRvZXJgLgAAAAAGdmV0b2VyAAAAAAAT", "AAAAAQAAAE5BIHByb3Bvc2FsJ3MgZmFzdC10cmFjayByZWNvcmQsIGZpeGVkIHdoZW4gaXQgaXMgbWFkZQooYHByb3Bvc2FsX2Zhc3RfdHJhY2tgKS4AAAAAAAAAAAARUHJvcG9zYWxGYXN0VHJhY2sAAAAAAAADAAAAalF1ZXVlIGRlbGF5IGlmIGl0IHJlYWNoZXMgdGhlIHRocmVzaG9sZDogdGhlIGZhc3QgcXVldWUgZGVsYXksIGNhcHBlZAphdCB0aGUgbm9ybWFsIG9uZSwgd2hlbiBpdCB3YXMgbWFkZS4AAAAAABBmYXN0X3F1ZXVlX2RlbGF5AAAABAAAAHVGb3Igdm90ZXMgbmVlZGVkIHRvIHBhc3MgZWFybHk6IGBtYXgoMSwgY2VpbChzdXBwbHkgKiB0aHJlc2hvbGRfYnBzIC8KMTBfMDAwKSlgIG9mIHRoZSB2b3Rpbmcgc3VwcGx5IGF0IHRoZSBzbmFwc2hvdC4AAAAAAAAKZmFzdF92b3RlcwAAAAAACgAAADlNYWRlIHdpdGggYHByb3Bvc2VfdXJnZW50YDogcGFzc2VzIG9ubHkgYXQgdGhlIHRocmVzaG9sZC4AAAAAAAAGdXJnZW50AAAAAAAB", "AAAAAAAAAENBIGNvbnN0YW50LCBub3Qgc3RvcmVkIChENik6IE9aIHdvdWxkIGtlZXAgaXQgaW4gYW4gaW5zdGFuY2UgZW50cnkuAAAAAARuYW1lAAAAAAAAAAEAAAAQ", "AAAAAAAABABDYW5jZWxzIGEgcHJvcG9zYWwgdGhhdCBoYXMgbm90IHJ1biwgYW5kIHJldHVybnMgbm90aGluZy4gYGNhbGxlcmAKaXMgZWl0aGVyOgoKLSB0aGUgdmV0b2VyLCB3aXRoIGl0cyBhdXRoLCBiZWZvcmUgaXRzIHN1bnNldCB3aGVuIG9uZSBpcyBzZXQKKGBOb1ZldG9lcmAgaWYgdGhlcmUgaXMgbm9uZSwgYE5vdFZldG9lcmAgZm9yIGFub3RoZXIgYWRkcmVzcywKYFZldG9lckV4cGlyZWRgIGF0IG9yIGFmdGVyIHRoZSBzdW5zZXQpOyBvcgotIHRoZSBUcmVhc3VyeSwgd2l0aCBpdHMgYXV0aDogYSBwYXNzZWQgcHJvcG9zYWwgd2hvc2UgYWN0aW9uIGlzCmB2ZXRvYCAodGhlIG1lbWJlcnMgY2FuY2VsIGFub3RoZXIgcHJvcG9zYWwgYnkgdm90ZSkuIFRoaXMgd29ya3MKd2hldGhlciBvciBub3QgYSB2ZXRvZXIgaXMgc2V0LCBhbmQgdGhlIHN1bnNldCBkb2VzIG5vdCBhcHBseS4gV2hpbGUKdGhlIGZhc3QgdHJhY2sgaXMgb24sIHRoZSBwcm9wb3NhbCBub3cgZXhlY3V0aW5nIG11c3QgaGF2ZSByZWFjaGVkCml0cyBmYXN0LXRyYWNrIHRocmVzaG9sZCAoYFZldG9Ob3RGYXN0VHJhY2tgLCBgVmV0b0JlbG93VGhyZXNob2xkYCkuCgpUaGUgcHJvcG9zYWwgbXVzdCBiZSBQZW5kaW5nLCBBY3RpdmUsIFN1Y2NlZWRlZCBvciBRdWV1ZWQKKGBQcm9wb3NhbE5vdFZldG9hYmxlYCBvdGhlcndpc2U7IGBQcm9wb3NhbE5vdEZvdW5kYCBmb3IgYW4gdW5rbm93bgppZCkuIEEgcHJvcG9zYWwgY2Fubm90IHZldG8gaXRzZWxmOiBpdHMgaWQgY29tbWl0cyB0byBpdHMgb3duCmFyZ3VtZW50cywgYW5kIGBjb25zdW1lYCBtYXJrcyBpdCBFeGVjdXRlZCBiZWZvcmUgaXRzIGFjdGlvbnMgcnVuLgoKVGhlIHN0b3JlZCBzdGF0ZSBiZWNvbWVzIGBDYW5jZWxlZGAsIHNvIGBxdWV1ZWAgYW5kIGBjb25zdW1lYCByZWZ1c2UKaXQgYW5kIGB0cmVhc3VyeS5leGVjdXRlYCBjYW5ub3QgcnVuIGl0LiBFbWl0cyBPcGVuWmVwcGVsaW4KYFByb3Bvc2FsQ2FuY2VsbGVkYCBhbmQgdGhlbiBgUHJvcG9zYWxWZXRvZWQgeyB2ZXRvZWRfAAAABHZldG8AAAACAAAAAAAAAAtwcm9wb3NhbF9pZAAAAAPuAAAAIAAAAAAAAAAGY2FsbGVyAAAAAAATAAAAAA==", "AAAAAAAAAERNb2R1bGUgYWRtaW46IHRoZSBsYXVuY2ggYWRtaW4gZHVyaW5nIHNldHVwLCB0aGUgVHJlYXN1cnkgb25jZSBsaXZlLgAAAAVhZG1pbgAAAAAAAAAAAAABAAAAEw==", "AAAAAAAAA9VRdWV1ZXMgYSBTdWNjZWVkZWQgcHJvcG9zYWwgYW5kIHJldHVybnMgaXRzIGlkLiBBbnlvbmUgbWF5IGNhbGwgaXQ7CmBfZXRhYCBhbmQgYF9vcGVyYXRvcmAgYXJlIGlnbm9yZWQuIFNldHMgdGhlIEVUQSB0byBub3cgcGx1cyB0aGUgcXVldWUKZGVsYXkgKHRoZSBmYXN0IHF1ZXVlIGRlbGF5IHJlY29yZGVkIGF0IGBwcm9wb3NlYCwgZm9yIGEgcHJvcG9zYWwgdGhhdApyZWFjaGVkIGl0cyBmYXN0LXRyYWNrIHRocmVzaG9sZCk6IGB0cmVhc3VyeS5leGVjdXRlYCBjYW4gcnVuIHRoZSBwcm9wb3NhbCBmcm9tIHRoZSBFVEEgdW50aWwgMTQKZGF5cyBhZnRlciBpdCAoYFBST1BPU0FMX0VYUElSQVRJT05fUEVSSU9EYCkuIEZhaWxzCmBQcm9wb3NhbEFscmVhZHlFeGVjdXRlZGAgZm9yIGFuIEV4ZWN1dGVkIHByb3Bvc2FsIGFuZApgUHJvcG9zYWxOb3RTdWNjZXNzZnVsYCBpbiBhbnkgb3RoZXIgc3RhdGUsIGluY2x1ZGluZyBhIFN1Y2NlZWRlZApwcm9wb3NhbCB3aG9zZSAxNC1kYXkgcXVldWUgd2luZG93IGhhcyBwYXNzZWQgKEV4cGlyZWQpLgoKUmVuZXdzIHRoZSBwcm9wb3NhbCdzIFRUTCB0byBgUFJPUE9TQUxfVFRMX0VYVEVORF9UT2AgdW5jb25kaXRpb25hbGx5LApzbyBpdCBsaXZlcyB0aHJvdWdoIHRoZSByZXN0IG9mIGl0cyBsaWZlY3ljbGUgKGF0IG1vc3QgdGhlIDMwLWRheQpxdWV1ZSBkZWxheSBwbHVzIHRoZSAxNC1kYXkgZXhlY3V0aW9uIHdpbmRvdykgd2l0aG91dCBhbm90aGVyIHRvdWNoLgoKRW1pdHMgdGhpcyBjcmF0ZSdzIGBQcm9wb3NhbFF1ZXVlZCB7IHByb3Bvc2FsX2lkLCBldGE6IHU2NCB9YC4gSXQgaGFzCnRoZSBzYW1lIG5hbWUgYXMgT3BlblplcHBlbGluJ3MgZXZlbnQgYnV0IGl0cyBgZXRhYCBpcyBhIGB1NjRgIHVuaXgKdGltZXN0YW1wIGluIHNlY29uZHMsIG5vdCBPcGVuWmVwcGVsaW4ncyBgdTMyYCBsZWRnZXIgbnVtYmVyOiBkZWNvZGUgaXQKd2l0aCB0aGlzIGNvbnRyYWN0J3Mgc3BlYy4AAAAAAAAFcXVldWUAAAAAAAAGAAAAAAAAAAd0YXJnZXRzAAAAA+oAAAATAAAAAAAAAAlmdW5jdGlvbnMAAAAAAAPqAAAAEQAAAAAAAAAEYXJncwAAA+oAAAPqAAAAAAAAAAAAAAAQZGVzY3JpcHRpb25faGFzaAAAA+4AAAAgAAAAAAAAAANldGEAAAAABAAAAAAAAAAIb3BlcmF0b3IAAAATAAAAAQAAA+4AAAAg", "AAAAAAAAAcJDYW5jZWxzIGEgUGVuZGluZyBvciBBY3RpdmUgcHJvcG9zYWwgb24gd2hpY2ggbm8gdm90ZSAoRm9yLCBBZ2FpbnN0IG9yCkFic3RhaW4pIGhhcyBiZWVuIGNhc3QsIGFuZCByZXR1cm5zIGl0cyBpZC4gT25seSBpdHMgcHJvcG9zZXIsIGFzCmBvcGVyYXRvcmAgd2l0aCBhdXRoOyBhbnlvbmUgZWxzZSwgYW55IGxhdGVyIHN0YXRlLCBvciBhIHByb3Bvc2FsCndpdGggYSB2b3RlIGZhaWxzIGBQcm9wb3NhbE5vdENhbmNlbGxhYmxlYC4gT25jZSBtZW1iZXJzIGhhdmUgdm90ZWQsCnRoZSBwcm9wb3NlciBjYW5ub3Qgd2l0aGRyYXcgdGhlIHByb3Bvc2FsLiBXaGlsZSBhIG1pZ3JhdGlvbiBpcyBkdWUsCm9ubHkgYSByZWNvdmVyeSBwcm9wb3NhbCBjYW4gYmUgY2FuY2VsbGVkIChgU3RvcmFnZVZlcnNpb25NaXNtYXRjaGApLgpFbWl0cyBPcGVuWmVwcGVsaW4gYFByb3Bvc2FsQ2FuY2VsbGVkYC4AAAAAAAZjYW5jZWwAAAAAAAUAAAAAAAAAB3RhcmdldHMAAAAD6gAAABMAAAAAAAAACWZ1bmN0aW9ucwAAAAAAA+oAAAARAAAAAAAAAARhcmdzAAAD6gAAA+oAAAAAAAAAAAAAABBkZXNjcmlwdGlvbl9oYXNoAAAD7gAAACAAAAAAAAAACG9wZXJhdG9yAAAAEwAAAAEAAAPuAAAAIA==", "AAAAAAAAAgNPbmUtc2hvdCwgTWFuYWdlci1vbmx5IGxhdW5jaCBoYW5kb2ZmIChTZXR1cCAtPiBMaXZlKS4KCkhhbmRzIHRoZSBhZG1pbiB0byBgdHJlYXN1cnlgLCBtYXJrcyB0aGUgbW9kdWxlIGxpdmUsIGFuZCBlbWl0cwpgR292ZXJub3JMYXVuY2hlZGAuIEEgc2Vjb25kIGNhbGwgcGFuaWNzIHdpdGggYEFscmVhZHlMaXZlYDsKYHRyZWFzdXJ5YCBtdXN0IGJlIHRoZSBUcmVhc3VyeSB3aXJlZCBhdCBjb25zdHJ1Y3Rpb24KKGBUcmVhc3VyeU1pc21hdGNoYCkuIFByb3Bvc2FscyBjYW4gYmUgbWFkZSBvbmx5IGFmdGVyIHRoaXMuCgpBIHZldG9lciB0aGUgbGF1bmNoIGFkbWluIG5hbWVkIHRoYXQgaGFzIG5vdCBhY2NlcHRlZCBsYXBzZXMgaGVyZQoodGhlIHBlbmRpbmcgbm9taW5hdGlvbiBpcyBjbGVhcmVkLCBlbWl0dGluZyBgVmV0b2VyTm9taW5hdGlvbkNsZWFyZWRgKToKYWZ0ZXIgbGF1bmNoIG9ubHkgYSB2b3RlIG5hbWVzIGEgdmV0b2VyLiBBIHZldG9lciB0aGF0IGFjY2VwdGVkIGtlZXBzCnRoZSByb2xlLgAAAAAGbGF1bmNoAAAAAAABAAAAAAAAAAh0cmVhc3VyeQAAABMAAAAA", "AAAAAAAAAhdGb3IgKyBBYnN0YWluIHZvdGVzIGEgcHJvcG9zYWwgc25hcHNob3R0ZWQgYXQgYGxlZGdlcmAgbmVlZHM6CmBjZWlsKHZvdGluZ19zdXBwbHkobGVkZ2VyKSAqIHF1b3J1bV9icHMgLyAxMF8wMDApYC4gVGhlIHZvdGluZyBzdXBwbHkKZXhjbHVkZXMgdG9rZW5zIGhlbGQgYnkgdGhlIFRyZWFzdXJ5LCBBdWN0aW9uIGFuZCBNYXJrZXRwbGFjZSAoc2VlIHRoZQp0b2tlbiksIHNvIHN5c3RlbS1oZWxkIHRva2VucyBuZXZlciBpbmZsYXRlIHRoZSByZXF1aXJlbWVudC4KCkEgdmlldyBmb3IgYW55IHBhc3QgbGVkZ2VyLiBQcm9wb3NhbHMgZG8gbm90IHVzZSBpdDogZWFjaCBzdG9yZXMgdGhlCnF1b3J1bSBpdCB3YXMgY3JlYXRlZCB3aXRoLiBBIGxvb2t1cCBmYXIgaW4gdGhlIHBhc3QgYmluYXJ5LXNlYXJjaGVzCnN1cHBseSBhbmQgcXVvcnVtIGNoZWNrcG9pbnRzLCB3aGljaCBtYXkgaGF2ZSBhcmNoaXZlZCAob25seSB0aGUKbGF0ZXN0IG9mIGVhY2ggaXMgcmVuZXdlZCBieSB0aGUgREFPIHN3ZWVwKTsgcmVzdG9yZSB0aGVtIHRvIHJlYWQuAAAAAAZxdW9ydW0AAAAAAAEAAAAAAAAABmxlZGdlcgAAAAAABAAAAAEAAAAK", "AAAAAAAAAGpUaGUgdmV0b2VyLCBvciBgTm9uZWAuIEEgdmV0b2VyIHBhc3QgaXRzIHN1bnNldCAoYHZldG9lcl91bnRpbGApIGlzCnN0aWxsIHJldHVybmVkIGJ1dCBjYW4gbm8gbG9uZ2VyIHZldG8uAAAAAAAGdmV0b2VyAAAAAAAAAAAAAQAAA+gAAAAT", "AAAAAAAAAIdQb3N0cyBhIGNvbW1lbnQgb24gYW4gZXhpc3RpbmcgcHJvcG9zYWwsIGluIGFueSBzdGF0ZS4gQW55b25lIG1heQpjb21tZW50LiBFdmVudC1vbmx5OiBlbWl0cyBgUHJvcG9zYWxDb21tZW50ZWRgIGFuZCB3cml0ZXMgbm8gc3RvcmFnZS4AAAAAB2NvbW1lbnQAAAAAAwAAAAAAAAALcHJvcG9zYWxfaWQAAAAD7gAAACAAAAAAAAAABGJvZHkAAAAQAAAAAAAAAAZhdXRob3IAAAAAABMAAAAA", "AAAAAAAAA6RNYXJrcyBhIFF1ZXVlZCBwcm9wb3NhbCBFeGVjdXRlZCBhbmQgcmV0dXJucyBpdHMgaWQuIE9ubHkgY2FsbGFibGUgYnkKdGhlIHN0b3JlZCBUcmVhc3VyeSAoYHRyZWFzdXJ5LnJlcXVpcmVfYXV0aCgpYCwgc2F0aXNmaWVkIHdoZW4gdGhlClRyZWFzdXJ5IGlzIHRoZSBkaXJlY3QgaW52b2tlcikuIENhbGxlZCBmcm9tIGB0cmVhc3VyeS5leGVjdXRlYCwgd2hpY2gKdGhlbiBkaXNwYXRjaGVzIHRoZSBhY3Rpb25zOyBpZiBhbnkgb2YgdGhlbSBmYWlscyB0aGUgd2hvbGUgdHgsCmluY2x1ZGluZyB0aGlzIHN0YXRlIGNoYW5nZSwgcmV2ZXJ0cy4KClRoZSBwcm9wb3NhbCBtdXN0IGJlIFF1ZXVlZCwgdW5leHBpcmVkIGFuZCBwYXN0IGl0cyBFVEEKKGBQcm9wb3NhbE5vdFF1ZXVlZGAsIGBQcm9wb3NhbEFscmVhZHlFeGVjdXRlZGAsIGBQcm9wb3NhbE5vdFJlYWR5YCkuCkEgcHJvcG9zYWwgY2FuIG5ldmVyIHJlYWNoIHRoaXMgdGhyb3VnaCBvbmUgb2YgaXRzIG93biBhY3Rpb25zOgpgcHJvcG9zZWAgcmVmdXNlcyBhbiBhY3Rpb24gYWltZWQgYXQgYGNvbnN1bWVgIChgQ2Fubm90Q29uc3VtZWApIGFuZAp0aGUgVHJlYXN1cnkgcmVmdXNlcyB0byBkaXNwYXRjaCBvciBhdXRob3JpemUgb25lLCBzbyBgUHJvcG9zYWxFeGVjdXRlZGAKaXMgZW1pdHRlZCBvbmx5IGJ5IHRoZSBgdHJlYXN1cnkuZXhlY3V0ZWAgdGhhdCBydW5zIHRoZSBhY3Rpb25zLgoKU3RvcmFnZTogb25lIHBlcnNpc3RlbnQgcHJvcG9zYWwgd3JpdGUuIEl0cyBUVEwgaXMgcmVuZXdlZCBvbmx5IHdoZW4KZmV3ZXIgdGhhbiBgUFJPUE9TQUxfVFRMX1RIUkVTSE9MRGAgbGVkZ2VycyByZW1haW4gKHRoZSBUVEwgYHF1ZXVlYApzZXQgYWxyZWFkeSBjb3ZlcnMgdGhlIGV4ZWN1dGlvbiB3aW5kb3cpLiBFbWl0cyB0aGUgZXhpc3RpbmcKYFByb3Bvc2FsRXhlY3V0ZWRgIGV2ZW50LgAAAAdjb25zdW1lAAAAAAQAAAAAAAAAB3RhcmdldHMAAAAD6gAAABMAAAAAAAAACWZ1bmN0aW9ucwAAAAAAA+oAAAARAAAAAAAAAARhcmdzAAAD6gAAA+oAAAAAAAAAAAAAABBkZXNjcmlwdGlvbl9oYXNoAAAD7gAAACAAAAABAAAD7gAAACA=", "AAAAAAAAANJBbHdheXMgZmFpbHMuIEV4ZWN1dGlvbiBpcyBkcml2ZW4gYnkgYHRyZWFzdXJ5LmV4ZWN1dGVgLCB3aGljaCBjYWxscwpgY29uc3VtZWAgYW5kIHRoZW4gZGlzcGF0Y2hlcyB0aGUgYWN0aW9ucyB3aXRoIHRoZSBHb3Zlcm5vciBvZmYgdGhlIGNhbGwKc3RhY2sgKFNvcm9iYW4gZm9yYmlkcyByZS1lbnRyeSkuIEtlcHQgb25seSB0byBzYXRpc2Z5IHRoZSBPWiB0cmFpdC4AAAAAAAdleGVjdXRlAAAAAAUAAAAAAAAAB3RhcmdldHMAAAAD6gAAABMAAAAAAAAACWZ1bmN0aW9ucwAAAAAAA+oAAAARAAAAAAAAAARhcmdzAAAD6gAAA+oAAAAAAAAAAAAAABBkZXNjcmlwdGlvbl9oYXNoAAAD7gAAACAAAAAAAAAACGV4ZWN1dG9yAAAAEwAAAAEAAAPuAAAAIA==", "AAAAAAAAARpNYW5hZ2VyLW9ubHkgZWFybHkgaGFuZG9mZiAoYG1hbmFnZXIub3Blbl9hc3N1cmFuY2VgKTogdGhlIGFkbWluIG1vdmVzCnRvIHRoZSBUcmVhc3VyeSBhbmQgdGhlIGNvbnRyYWN0IHN0YXlzIGluIFNldHVwLCBzbyB0aGUgZ292ZXJuYW5jZQpzZXR0aW5ncyBhcmUgZnJvemVuIHVudGlsIGxhdW5jaC4gYHRyZWFzdXJ5YCBtdXN0IGJlIHRoZSBUcmVhc3VyeQp3aXJlZCBhdCBjb25zdHJ1Y3Rpb24gKGBUcmVhc3VyeU1pc21hdGNoYCk7IGZhaWxzIGBBbHJlYWR5TGl2ZWAgb25jZQpsYXVuY2hlZC4AAAAAAAdoYW5kb2ZmAAAAAAEAAAAAAAAACHRyZWFzdXJ5AAAAEwAAAAA=", "AAAAAAAAAgFNb3ZlcyB0aGUgc3RvcmVkIGRhdGEgdG8gdGhlIGxheW91dCB0aGlzIGNvZGUgZXhwZWN0cyAoYFNUT1JBR0VfVkVSU0lPTmApCmFuZCBlbWl0cyBgTWlncmF0ZWRgLiBGYWlscyBgTm90aGluZ1RvTWlncmF0ZWAgdW5sZXNzIHRoZSBzdG9yZWQgbGF5b3V0CmlzIG9sZGVyIHRoYW4gdGhlIGNvZGUncy4KCkFueW9uZSBtYXkgY2FsbCBpdC4gSXQgcnVucyBvbmx5IHRoZSBtaWdyYXRpb24gdGhhdCB0aGUgaW5zdGFsbGVkIGNvZGUKZGVmaW5lcywgd2hpY2ggdGhlIE1hbmFnZXIgYXBwcm92ZWQgYW5kIHRoZSBtb2R1bGUgYWRtaW4gaW5zdGFsbGVkLCBhbmQKb25seSBvbmNlIHBlciBsYXlvdXQuIEl0IHN0YXlzIG9wZW4gc28gdGhhdCBhIG1pZ3JhdGlvbiB0aGF0IGlzIGR1ZQpuZXZlciB3YWl0cyBmb3IgYSBwcm9wb3NhbDogdW50aWwgaXQgcnVucywgdGhlIEdvdmVybm9yIGFjY2VwdHMgb25seQpyZWNvdmVyeSBwcm9wb3NhbHMgKGBTdG9yYWdlVmVyc2lvbk1pc21hdGNoYCBmb3IgYW55IG90aGVyKS4AAAAAAAAHbWlncmF0ZQAAAAAAAAAAAA==", "AAAAAAAABABDcmVhdGVzIGEgcHJvcG9zYWwgYW5kIHJldHVybnMgaXRzIGlkICh0aGUgaGFzaCBvZiBpdHMgYWN0aW9ucyBhbmQKZGVzY3JpcHRpb24pLiBOZWVkcyBgcHJvcG9zZXJgJ3MgYXV0aCBhbmQgYXQgbGVhc3QKYHZvdGVzX25lZWRlZF90b19wcm9wb3NlYCB2b3RlcyBhdCB0aGUgcHJldmlvdXMgbGVkZ2VyCihgSW5zdWZmaWNpZW50UHJvcG9zZXJWb3Rlc2ApLiBUaGUgVHJlYXN1cnkgbWF5IG5vdCBwcm9wb3NlCihgSW5zdWZmaWNpZW50UHJvcG9zZXJWb3Rlc2ApOiB2b3RlcyBkZWxlZ2F0ZWQgdG8gaXQgYXJlIG5vdCBpdHMgdG8KdXNlLiBPbmx5IG9uY2UgbGF1bmNoZWQgKGBOb3RMaXZlYCkuCgpUaGUgcHJvcG9zYWwgaGFzIDEgdG8gYE1BWF9QUk9QT1NBTF9BQ1RJT05TYCBhY3Rpb25zCihgRW1wdHlQcm9wb3NhbGAsIGBUb29NYW55QWN0aW9uc2ApLCBtYXRjaGluZyBsZW5ndGhzCihgSW52YWxpZFByb3Bvc2FsTGVuZ3RoYCksIGEgZGVzY3JpcHRpb24gdXAgdG8gT3BlblplcHBlbGluJ3MgbGltaXQKKGBEZXNjcmlwdGlvblRvb0xvbmdgKSwgYW5kIGFuIGlkIG5vdCB1c2VkIGJlZm9yZQooYFByb3Bvc2FsQWxyZWFkeUV4aXN0c2ApLiBJdHMgYWN0aW9ucyBtYXkgbm90IGNhbGwgYGNvbnN1bWVgCihgQ2Fubm90Q29uc3VtZWApLCBtaW50IG1vcmUgdGhhbiBvbmUgZXhlY3V0aW9uIGNhbiBwdWJsaXNoCihgTWludHNUb29MYXJnZWApLCBvciBicmVhayBhIHJ1bGUgdGhlIFRyZWFzdXJ5J3MgYGV4ZWN1dGVgIGFwcGxpZXMKKHRoZSBUcmVhc3VyeSdzIG93biBlcnJvciwgc3VjaCBhcyBgSW52YWxpZEF1dGhvcml6YXRpb25gIDc2MDUpOyBzZWUKYGNoZWNrX2FjdGlvbnNgLgoKQSBkZXNjcmlwdGlvbiB0aGF0IGVuZHMgd2l0aCBgI3Byb3Bvc2VyPTxhZGRyZXNzPmAgKHRoZSA1Ni1jaGFyYWN0ZXIKc3Rya2V5KSBiaW5kcyB0aGUgcHJvcG9zYWwgdG8gdGhhdCBwcm9wb3NlcjogYHByb3Bvc2VgIGZhaWxzCmBQcm9wb3Nlck1pc21hdGNoYCB1bmxlc3MgaXQgaXMgYHByb3Bvc2VyYC4gVGhlIGlkIGV4AAAAB3Byb3Bvc2UAAAAABQAAAAAAAAAHdGFyZ2V0cwAAAAPqAAAAEwAAAAAAAAAJZnVuY3Rpb25zAAAAAAAD6gAAABEAAAAAAAAABGFyZ3MAAAPqAAAD6gAAAAAAAAAAAAAAC2Rlc2NyaXB0aW9uAAAAABAAAAAAAAAACHByb3Bvc2VyAAAAEwAAAAEAAAPuAAAAIA==", "AAAAAAAAAuNSZXBsYWNlcyB0aGlzIEdvdmVybm9yJ3MgY29kZSB3aXRoIGB0b19oYXNoYC4gQWRtaW4gb25seTogdGhlIGxhdW5jaAphZG1pbiBkdXJpbmcgc2V0dXAsIHRoZSBUcmVhc3VyeSAoYSBwYXNzZWQgcHJvcG9zYWwpIG9uY2UgbGl2ZS4KCmBmcm9tX2hhc2hgIG11c3QgYmUgdGhlIHJ1bm5pbmcgY29kZSdzIGhhc2ggYW5kIHRoZSBNYW5hZ2VyIG11c3QKYXBwcm92ZSBgZnJvbV9oYXNoIC0+IHRvX2hhc2hgIChgY29tbW9uOjp1cGdyYWRlOjphcHBseWApLiBEYXRhIGlzIG5vdAp0b3VjaGVkOyBpZiB0aGUgbmV3IGNvZGUgZXhwZWN0cyBhIG5ld2VyIGxheW91dCwgY2FsbCBgbWlncmF0ZWAgbmV4dAoodGhlIHNhbWUgcHJvcG9zYWwgbWF5IGRvIGl0LCBhcyBpdHMgbmV4dCBhY3Rpb247IGlmIHRoYXQgYG1pZ3JhdGVgCmZhaWxzLCB0aGUgd2hvbGUgcHJvcG9zYWwgcmV2ZXJ0cyBhbmQgdGhlIG9sZCBjb2RlIHN0YXlzKS4gTm90IGJlaGluZAp0aGUgc3RvcmFnZS1sYXlvdXQgZ2F0ZS4gT25jZSBsaXZlIGl0IGlzIHJlYWNoZWQgdGhyb3VnaCBhIHByb3Bvc2FsOwp3aGlsZSBhIG1pZ3JhdGlvbiBpcyBkdWUsIGEgcmVjb3ZlcnkgcHJvcG9zYWwgKG9ubHkgYHVwZ3JhZGVgIGFuZApgbWlncmF0ZWAgY2FsbHMgb24gdGhpcyBHb3Zlcm5vciBvciBpdHMgVHJlYXN1cnkpIHN0aWxsIHJ1bnMsIHNvIGEKcmVsZWFzZSB3aG9zZSBtaWdyYXRpb24gZmFpbHMgY2FuIGJlIHJlcGxhY2VkIGJ5IGZpeGVkIGNvZGUuAAAAAAd1cGdyYWRlAAAAAAIAAAAAAAAACWZyb21faGFzaAAAAAAAA+4AAAAgAAAAAAAAAAd0b19oYXNoAAAAA+4AAAAgAAAAAA==", "AAAAAAAAAHpUaGUgcmVnaXN0cnkgdmVyc2lvbiBvZiB0aGUgcnVubmluZyBjb2RlIChENiksIGFzIGZvciBldmVyeSBtb2R1bGUuCk9aIHdvdWxkIHN0b3JlIGl0IGFuZCBuZWVkIGEgc3luYyBhZnRlciBldmVyeSB1cGdyYWRlLgAAAAAAB3ZlcnNpb24AAAAAAAAAAAEAAAAQ", "AAAAAAAAAHZUaGUgcHJvcG9zYWwncyBzdG9yZWQgd2luZG93LCBldGEgYW5kIHNlcXVlbmNlIG51bWJlciwgYW5kIGl0cyBzdGF0ZQpub3cuIFBhbmljcyBgUHJvcG9zYWxOb3RGb3VuZGAgZm9yIGFuIHVua25vd24gaWQuAAAAAAAIcHJvcG9zYWwAAAABAAAAAAAAAAtwcm9wb3NhbF9pZAAAAAPuAAAAIAAAAAEAAAfQAAAADFByb3Bvc2FsSW5mbw==", "AAAAAAAAAH5UaGUgVHJlYXN1cnkgd2lyZWQgYXQgY29uc3RydWN0aW9uOiB0aGUgb25seSBjYWxsZXIgYGNvbnN1bWVgCmFjY2VwdHMsIGFuZCB0aGUgYWRtaW4gb25jZSBsaXZlLiBGaXhlZCBmb3IgdGhlIEdvdmVybm9yJ3MgbGlmZS4AAAAAAAh0cmVhc3VyeQAAAAAAAAABAAAAEw==", "AAAAAAAAAqRDYXN0cyBgdm90ZXJgJ3Mgdm90ZSBhbmQgcmV0dXJucyBpdHMgd2VpZ2h0OiAwIEFnYWluc3QsIDEgRm9yLAoyIEFic3RhaW4gKGBJbnZhbGlkVm90ZVR5cGVgIG90aGVyd2lzZSkuIE5lZWRzIGB2b3RlcmAncyBhdXRoLCBhbgpBY3RpdmUgcHJvcG9zYWwgKGBQcm9wb3NhbE5vdEFjdGl2ZWApLCBub256ZXJvIHdlaWdodCBhdCB0aGUKcHJvcG9zYWwncyBzbmFwc2hvdCAoYFplcm9Wb3RpbmdXZWlnaHRgKSwgYSByZWFzb24gdXAgdG8KYE1BWF9QUk9QT1NBTF9DT01NRU5UX0xFTkdUSGAgKGBDb21tZW50VG9vTG9uZ2ApLCBhbmQgbm8gZWFybGllciB2b3RlCmJ5IGB2b3RlcmAgb24gaXQgKGBBbHJlYWR5Vm90ZWRgKS4gVGhlIFRyZWFzdXJ5IG1heSBub3Qgdm90ZQooYFplcm9Wb3RpbmdXZWlnaHRgKTogdm90ZXMgZGVsZWdhdGVkIHRvIGl0IGFyZSBub3QgaXRzIHRvIHVzZS4KRW1pdHMgT3BlblplcHBlbGluIGBWb3RlQ2FzdGAuCgpHaXZlcyB0aGUgdGFsbHkgdGhlIHByb3Bvc2FsJ3MgVFRMIGFuZCB0aGUgdm90ZXIncyBgSGFzVm90ZWRgIGVudHJ5CmBIQVNfVk9URURfVFRMYCAoMzggZGF5cywgbG9uZ2VyIHRoYW4gdGhlIGxvbmdlc3Qgdm90aW5nIHBlcmlvZCBldmVuIGF0IDQtc2Vjb25kIGxlZGdlcnMpLCBzbwpuZWl0aGVyIGFyY2hpdmVzIHdoaWxlIHRoZSB2b3RlIGlzIG9wZW4uAAAACWNhc3Rfdm90ZQAAAAAAAAQAAAAAAAAAC3Byb3Bvc2FsX2lkAAAAA+4AAAAgAAAAAAAAAAl2b3RlX3R5cGUAAAAAAAAEAAAAAAAAAAZyZWFzb24AAAAAABAAAAAAAAAABXZvdGVyAAAAAAAAEwAAAAEAAAAK", "AAAAAAAAAMlSZXR1cm5zIHdoZXRoZXIgYW4gYWNjb3VudCBoYXMgdm90ZWQgb24gYSBwcm9wb3NhbC4KCiMgQXJndW1lbnRzCgoqIGBlYCAtIEFjY2VzcyB0byB0aGUgU29yb2JhbiBlbnZpcm9ubWVudC4KKiBgcHJvcG9zYWxfaWRgIC0gVGhlIHVuaXF1ZSBpZGVudGlmaWVyIG9mIHRoZSBwcm9wb3NhbC4KKiBgYWNjb3VudGAgLSBUaGUgYWRkcmVzcyB0byBjaGVjay4AAAAAAAAJaGFzX3ZvdGVkAAAAAAAAAgAAAAAAAAALcHJvcG9zYWxfaWQAAAAD7gAAACAAAAAAAAAAB2FjY291bnQAAAAAEwAAAAEAAAAB", "AAAAAAAAAEFXQVNNIGhhc2ggb2YgdGhlIHJ1bm5pbmcgY29kZSwgYXMgcmVjb3JkZWQgYnkgdGhlIGxhc3QgYHVwZ3JhZGVgLgAAAAAAAAl3YXNtX2hhc2gAAAAAAAAAAAAAAQAAA+4AAAAg", "AAAAAAAAADBUaGUgZmFzdCB0cmFjayBhcyBzZXQsIG9yIGBOb25lYCB3aGVuIGl0IGlzIG9mZi4AAAAKZmFzdF90cmFjawAAAAAAAAAAAAEAAAPoAAAH0AAAAAlGYXN0VHJhY2sAAAA=", "AAAAAAAAAIlUaGUgcXVvcnVtIHJhdGUgbmV3IHByb3Bvc2FscyB1c2UsIGluIGJhc2lzIHBvaW50cyBvZiB0aGUgdm90aW5nCnN1cHBseS4gQSBwcm9wb3NhbCBrZWVwcyB0aGUgcXVvcnVtIGZpeGVkIHdoZW4gaXQgd2FzIG1hZGUgKGBwcm9wb3NhbGApLgAAAAAAAApxdW9ydW1fYnBzAAAAAAAAAAAAAQAAAAQ=", "AAAAAAAABABOYW1lcyBhIHZldG9lciBvciByZW1vdmVzIHRoZSBjdXJyZW50IG9uZS4gQWRtaW4gb25seTogdGhlIGxhdW5jaAphZG1pbiBkdXJpbmcgc2V0dXAsIGEgcGFzc2VkIHByb3Bvc2FsIG9uY2UgbGl2ZS4KCi0gYFNvbWUodmV0b2VyKWA6IHJlY29yZHMgaXQgYXMgcGVuZGluZywgd2l0aCBzdW5zZXQgYHVudGlsYCAodW5peApzZWNvbmRzKSwgd2hpY2ggaXMgcmVxdWlyZWQgYW5kIGF0IG1vc3QgYE1BWF9WRVRPRVJfVEVSTWAgKDM2NSBkYXlzKQphaGVhZC4gTm90aGluZyBjaGFuZ2VzIHVudGlsIGB2ZXRvZXJgIGNhbGxzIGBhY2NlcHRfdmV0b2VyYCwgc28gYQptaXN0eXBlZCBhZGRyZXNzIG5ldmVyIGJlY29tZXMgdGhlIHZldG9lci4gQSBsYXRlciBjYWxsIHJlcGxhY2VzIHRoZQpwZW5kaW5nIG9uZS4gQSBub21pbmF0aW9uIG1hZGUgaW4gc2V0dXAgdGhhdCBpcyBub3QgYWNjZXB0ZWQgYnkKbGF1bmNoIGxhcHNlcyB0aGVyZS4gRW1pdHMgYFZldG9lck5vbWluYXRlZGAuCi0gYE5vbmVgOiByZW1vdmVzIHRoZSB2ZXRvZXIsIGl0cyBzdW5zZXQgYW5kIGFueSBwZW5kaW5nIHZldG9lciBhdApvbmNlIChgdW50aWxgIGlzIGlnbm9yZWQpLiBFbWl0cyBgVmV0b2VyQ2hhbmdlZGAgd2hlbiB0aGVyZSB3YXMgYQp2ZXRvZXIgdG8gcmVtb3ZlLCBhbmQgYFZldG9lck5vbWluYXRpb25DbGVhcmVkYCB3aGVuIHRoZXJlIHdhcyBhCnBlbmRpbmcgb25lLgoKQSBtaXNzaW5nIHN1bnNldCwgb25lIGF0IG9yIGJlZm9yZSBub3csIG9yIG9uZSBtb3JlIHRoYW4KYE1BWF9WRVRPRVJfVEVSTWAgYWhlYWQgZmFpbHMgYEludmFsaWRWZXRvZXJTdW5zZXRgLiBXaGlsZSB0aGUgZmFzdAp0cmFjayBpcyBvbiwgYFNvbWVgIGZyb20gYSBwYXNzZWQgcHJvcG9zYWwgbmVlZHMgdGhhdCBwcm9wb3NhbCB0byBoYXZlCnJlYWNoZWQgaXRzIGZhc3QtdHJhY2sgdGhyZXNob2xkIChgVmV0b05vdEZhc3RUcmFja2AsCmBWZXRvQmVsb3dUaHJlc2hvbGRgKTsgcmVtb3ZpbmcgYSB2ZXRvZXIgc3RheXMgYSBub3JtYWwgcHJvcG9zYWwuAAAACnNldF92ZXRvZXIAAAAAAAIAAAAAAAAABnZldG9lcgAAAAAD6AAAABMAAAAAAAAABXVudGlsAAAAAAAD6AAAAAYAAAAA", "AAAAAAAAAZhXaGVyZSB0aGlzIEdvdmVybm9yJ3Mgdm90aW5nIHBvd2VyIGNvbWVzIGZyb206IHRoZSBEQU8ncyBUb2tlbiwgb3IgYW4KYWRhcHRlciB0aGUgTWFuYWdlciBhcHByb3ZlZCB3aGVuIHRoZSBEQU8gd2FzIGNyZWF0ZWQuIEZpeGVkIGZvciB0aGUKR292ZXJub3IncyBsaWZlIChPWidzIHRva2VuLWNvbnRyYWN0IHNsb3QgaXMgc2V0IG9uY2UpLgoKU3RvcmVkIGluIE9wZW5aZXBwZWxpbidzIHRva2VuLWNvbnRyYWN0IHNsb3QsIHNvIE9aJ3MKYGdldF90b2tlbl9jb250cmFjdCgpYCByZXR1cm5zIHRoZSBzYW1lIGFkZHJlc3M7IGZvciBhbiBhZGFwdGVyIERBTyBpdAppcyB0aGUgYWRhcHRlciwgbm90IHRoZSBtZW1iZXJzaGlwIE5GVCAoZmluZCB0aGF0IHRocm91Z2ggdGhlIFRyZWFzdXJ5Cm9yIHRoZSBNYW5hZ2VyKS4AAAALdm90ZV9zb3VyY2UAAAAAAAAAAAEAAAAT", "AAAAAAAAAQRJZHMgb2YgdGhlIHByb3Bvc2FscyB3aXRoIHNlcXVlbmNlIG51bWJlcnMgYHN0YXJ0Li5zdGFydCArIGxpbWl0YCwgaW4KY3JlYXRpb24gb3JkZXIuIGBsaW1pdGAgaXMgY2FwcGVkIGF0IGBNQVhfUFJPUE9TQUxfSURTX1BBR0VgOyB0aGUgcGFnZQplbmRzIGVhcmx5IGF0IGBwcm9wb3NhbF9jb3VudCgpYC4gQW4gaWQgZW50cnkgYXJjaGl2ZWQgYWZ0ZXIgaXRzCnByb3Bvc2FsIGVuZGVkIG11c3QgYmUgcmVzdG9yZWQgYmVmb3JlIGl0IGNhbiBiZSByZWFkLgAAAAxwcm9wb3NhbF9pZHMAAAACAAAAAAAAAAVzdGFydAAAAAAAAAQAAAAAAAAABWxpbWl0AAAAAAAABAAAAAEAAAPqAAAD7gAAACA=", "AAAAAAAAAHBUaGUgdmV0b2VyJ3Mgc3Vuc2V0IGluIHVuaXggc2Vjb25kczogYHZldG9gIHdvcmtzIG9ubHkgYmVmb3JlIGl0LgpgTm9uZWAgd2hlbiB0aGVyZSBpcyBubyBzdW5zZXQgKG9yIG5vIHZldG9lcikuAAAADHZldG9lcl91bnRpbAAAAAAAAAABAAAD6AAAAAY=", "AAAAAAAAAMhTZWNvbmRzIGJldHdlZW4gYHByb3Bvc2VgIGFuZCB0aGUgc3RhcnQgb2Ygdm90aW5nOiBhIG5vdGljZSBwZXJpb2QuClZvdGVzIGFyZSByZWFkIGF0IHRoZSBsZWRnZXIgYmVmb3JlIGBwcm9wb3NlYCwgc28gZGVsZWdhdGluZyBvcgp0cmFuc2ZlcnJpbmcgZHVyaW5nIHRoZSBkZWxheSBkb2VzIG5vdCBjaGFuZ2UgdGhhdCBwcm9wb3NhbCdzIHZvdGVzLgAAAAx2b3RpbmdfZGVsYXkAAAAAAAAAAQAAAAQ=", "AAAAAAAABABJbml0aWFsaXplcyB0aGUgZ292ZXJub3IgY29udHJhY3Qgd2l0aCBnb3Zlcm5hbmNlIHBhcmFtZXRlcnMuCgpTZXRzIHRoZSB2b3Rpbmcgc2V0dGluZ3MgYW5kIHdpcmVzIHRoZSB2b3RlIHNvdXJjZSwgVHJlYXN1cnkgYW5kCk1hbmFnZXIuIFRoZSB2b3Rpbmcgc2V0dGluZ3MgKGRlbGF5cywgcGVyaW9kLCB0aHJlc2hvbGQgYW5kIHF1b3J1bSkKY2FuIGJlIGNoYW5nZWQgbGF0ZXIgYnkgdGhlIGFkbWluOiB0aGUgbGF1bmNoIGFkbWluIGR1cmluZyBzZXR1cCwgYQpwYXNzZWQgcHJvcG9zYWwgb25jZSBsaXZlLiBUaGUgdm90ZSBzb3VyY2UsIFRyZWFzdXJ5IGFuZCBNYW5hZ2VyIGFyZQpmaXhlZCBmb3IgdGhlIEdvdmVybm9yJ3MgbGlmZS4KCiMgQXJndW1lbnRzCgoqIGBhZG1pbmAgLSBTZXR1cC1waGFzZSBhZG1pbiAodGhlIGxhdW5jaCBhZG1pbik7IGJlY29tZXMgdGhlIFRyZWFzdXJ5IGF0IGxhdW5jaAoqIGB0b2tlbl9jb250cmFjdGAgLSBUaGUgdm90ZSBzb3VyY2U6IHRoZSBEQU8ncyBUb2tlbiwgb3IgYW4gYXBwcm92ZWQKYWRhcHRlciBpbXBsZW1lbnRpbmcgYGNvbW1vbjo6Y2xpZW50czo6Vm90ZVNvdXJjZUFwaWAuIFBlcm1hbmVudC4KKiBgdHJlYXN1cnlfY29udHJhY3RgIC0gVGhlIHRyZWFzdXJ5IGNvbnRyYWN0IHRoYXQgZXhlY3V0ZXMgYXBwcm92ZWQgcHJvcG9zYWxzCiogYHZvdGluZ19kZWxheWAgLSBEZWxheSBpbiBzZWNvbmRzIGJldHdlZW4gcHJvcG9zYWwgY3JlYXRpb24gYW5kIHZvdGUgc3RhcnQKKiBgdm90aW5nX3BlcmlvZGAgLSBEdXJhdGlvbiBpbiBzZWNvbmRzIHRoYXQgdm90aW5nIHJlbWFpbnMgb3BlbgoqIGBxdWV1ZV9kZWxheWAgLSBEZWxheSBpbiBzZWNvbmRzIGJldHdlZW4gYXBwcm92YWwgYW5kIGV4ZWN1dGlvbiAobWluaW11bSA1IG1pbnV0ZXMpCiogYHByb3Bvc2FsX3RocmVzaG9sZGAgLSBNaW5pbXVtIHZvdGluZyBwb3dlciByZXF1aXJlZCB0byBjcmVhdGUgcHJvcG9zYWxzCiogYHF1b3J1bV9icHNgIC0gTWluaW11bSBwYXJ0aWNpcGF0aW9uIGluIGJhc2lzAAAADV9fY29uc3RydWN0b3IAAAAAAAALAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAADnRva2VuX2NvbnRyYWN0AAAAAAATAAAAAAAAABF0cmVhc3VyeV9jb250cmFjdAAAAAAAABMAAAAAAAAADHZvdGluZ19kZWxheQAAAAQAAAAAAAAADXZvdGluZ19wZXJpb2QAAAAAAAAEAAAAAAAAAAtxdWV1ZV9kZWxheQAAAAAEAAAAAAAAABJwcm9wb3NhbF90aHJlc2hvbGQAAAAAAAoAAAAAAAAACnF1b3J1bV9icHMAAAAAAAQAAAAAAAAAB21hbmFnZXIAAAAAEwAAAAAAAAAMY3VycmVudF9oYXNoAAAD7gAAACAAAAAAAAAACmZhc3RfdHJhY2sAAAAAA+gAAAfQAAAACUZhc3RUcmFjawAAAAAAAAA=", "AAAAAAAAARBUaGUgcGVuZGluZyB2ZXRvZXIgbmFtZWQgYnkgYHNldF92ZXRvZXJgIHRha2VzIHRoZSByb2xlLCB3aXRoIHRoZQpzdW5zZXQgbmFtZWQgd2l0aCBpdCwgcmVwbGFjaW5nIGFueSBjdXJyZW50IHZldG9lci4gTmVlZHMgdGhlIHBlbmRpbmcKdmV0b2VyJ3MgYXV0aCAoYE5vUGVuZGluZ1ZldG9lcmAgaWYgbm9uZSkuIEZhaWxzIGBJbnZhbGlkVmV0b2VyU3Vuc2V0YAppZiB0aGF0IHN1bnNldCBoYXMgcGFzc2VkIGluIHRoZSBtZWFudGltZS4gRW1pdHMgYFZldG9lckNoYW5nZWRgLgAAAA1hY2NlcHRfdmV0b2VyAAAAAAAAAAAAAAA=", "AAAAAAAAARhSZXR1cm5zIGEgc3ltYm9sIGlkZW50aWZ5aW5nIHRoZSBjb3VudGluZyBzdHJhdGVneS4KClRoaXMgZnVuY3Rpb24gaXMgZXhwZWN0ZWQgdG8gYmUgdXNlZCB0byBkaXNwbGF5IGh1bWFuLXJlYWRhYmxlCmluZm9ybWF0aW9uIGFib3V0IHRoZSBjb3VudGluZyBzdHJhdGVneSwgZm9yIGV4YW1wbGUgaW4gVUlzLgoKRm9yIHNpbXBsZSBjb3VudGluZywgdGhpcyByZXR1cm5zIGAic2ltcGxlImAuCgojIEFyZ3VtZW50cwoKKiBgZWAgLSBBY2Nlc3MgdG8gdGhlIFNvcm9iYW4gZW52aXJvbm1lbnQuAAAADWNvdW50aW5nX21vZGUAAAAAAAAAAAAAAQAAABE=", "AAAAAAAAABpTZWNvbmRzIHZvdGluZyBzdGF5cyBvcGVuLgAAAAAADXZvdGluZ19wZXJpb2QAAAAAAAAAAAAAAQAAAAQ=", "AAAAAAAAAENUaGUgdmV0b2VyIG5hbWVkIGJ5IGBzZXRfdmV0b2VyYCB0aGF0IGhhcyBub3QgeWV0IGFjY2VwdGVkLCBpZiBhbnkuAAAAAA5wZW5kaW5nX3ZldG9lcgAAAAAAAAAAAAEAAAPoAAAH0AAAAA1QZW5kaW5nVmV0b2VyAAAA", "AAAAAAAAAFJOdW1iZXIgb2YgcHJvcG9zYWxzIGV2ZXIgY3JlYXRlZDsgaWRzIGhhdmUgc2VxdWVuY2UgbnVtYmVycwpgMC4ucHJvcG9zYWxfY291bnQoKWAuAAAAAAAOcHJvcG9zYWxfY291bnQAAAAAAAAAAAABAAAABA==", "AAAAAAAAAJNUaGUgcHJvcG9zYWwncyBzdGF0ZSBub3cgKFBlbmRpbmcsIEFjdGl2ZSwgRGVmZWF0ZWQsIFN1Y2NlZWRlZCwKUXVldWVkLCBFeHBpcmVkLCBFeGVjdXRlZCBvciBDYW5jZWxlZCkuIEZhaWxzIGBQcm9wb3NhbE5vdEZvdW5kYCBmb3IKYW4gdW5rbm93biBpZC4AAAAADnByb3Bvc2FsX3N0YXRlAAAAAAABAAAAAAAAAAtwcm9wb3NhbF9pZAAAAAPuAAAAIAAAAAEAAAfQAAAADVByb3Bvc2FsU3RhdGUAAAA=", "AAAAAAAAAqxNYWtlcyBhbiB1cmdlbnQgcHJvcG9zYWw6IHRoZSBjaGVja3MgYW5kIGFyZ3VtZW50cyBvZiBgcHJvcG9zZWAsIHdpdGgKdGhlIGZhc3QgdHJhY2sncyBzaG9ydGVyIHZvdGluZyBkZWxheSBhbmQgcGVyaW9kIChlYWNoIGNhcHBlZCBhdCB0aGUKbm9ybWFsIG9uZSkuIEl0IHBhc3NlcyBvbmx5IGlmIGl0cyBGb3Igdm90ZXMgcmVhY2ggdGhlIGZhc3QtdHJhY2sKdGhyZXNob2xkIChhbmQgaXRzIEZvciBhbmQgQWJzdGFpbiB2b3RlcyB0aGUgcXVvcnVtKTsgb3RoZXJ3aXNlIGl0IGlzCkRlZmVhdGVkIHdoZW4gaXRzIHZvdGUgZW5kcy4gSXQgcGFzc2VzIGFzIHNvb24gYXMgaXQgcmVhY2hlcyB0aGVtLgoKRmFpbHMgYEZhc3RUcmFja09mZmAgd2hpbGUgdGhlIGZhc3QgdHJhY2sgaXMgb2ZmLApgVXJnZW50TmVlZHNQcm9wb3NlcmAgdW5sZXNzIHRoZSBkZXNjcmlwdGlvbiBlbmRzIHdpdGgKYCNwcm9wb3Nlcj08cHJvcG9zZXI+YCAoc28gbm9ib2R5IGNhbiB0YWtlIGl0cyBpZCBmaXJzdCB3aXRoIGEgbm9ybWFsCnByb3Bvc2FsKSwgYW5kIGBTdG9yYWdlVmVyc2lvbk1pc21hdGNoYCB3aGlsZSBhIG1pZ3JhdGlvbiBpcyBkdWUKKHJlY292ZXJ5IHByb3Bvc2FscyB0YWtlIHRoZSBub3JtYWwgdGltaW5ncykuIEVtaXRzIHdoYXQgYHByb3Bvc2VgCmVtaXRzLCBwbHVzIGBQcm9wb3NhbEZhc3RUcmFja2VkYC4AAAAOcHJvcG9zZV91cmdlbnQAAAAAAAUAAAAAAAAAB3RhcmdldHMAAAAD6gAAABMAAAAAAAAACWZ1bmN0aW9ucwAAAAAAA+oAAAARAAAAAAAAAARhcmdzAAAD6gAAA+oAAAAAAAAAAAAAAAtkZXNjcmlwdGlvbgAAAAAQAAAAAAAAAAhwcm9wb3NlcgAAABMAAAABAAAD7gAAACA=", "AAAAAAAAAmJTZXRzIHRoZSBzdXBlcm1ham9yaXR5IGZhc3QgdHJhY2ssIG9yIHR1cm5zIGl0IG9mZiB3aXRoIGBOb25lYAooZG9jcy9kZXNpZ25zL3N1cGVybWFqb3JpdHktZmFzdC10cmFjay5tZCkuIEFkbWluIG9ubHk6IHRoZSBsYXVuY2gKYWRtaW4gZHVyaW5nIHNldHVwLCBhIHBhc3NlZCBwcm9wb3NhbCBvbmNlIGxpdmUuIEJvdW5kczogdGhlCnRocmVzaG9sZCB3aXRoaW4gYEZBU1RfVFJBQ0tfTUlOX0JQUy4uPTEwXzAwMGAgKGBJbnZhbGlkRmFzdFRyYWNrQnBzYCksCnRoZSB2b3RpbmcgZGVsYXkgYW5kIHBlcmlvZCB3aXRoaW4gdGhlIGdvdmVybmFuY2UgdGltaW5nIGJvdW5kcyBhbmQgdGhlCnF1ZXVlIGRlbGF5IHdpdGhpbiBgRkFTVF9RVUVVRV9ERUxBWV9NSU4uLj1NQVhfUVVFVUVfREVMQVlgCihgSW52YWxpZEZhc3RUcmFja1RpbWluZ2ApLgoKQXBwbGllcyB0byBwcm9wb3NhbHMgbWFkZSBhZnRlciB0aGUgY2hhbmdlOiBlYWNoIHByb3Bvc2FsIGtlZXBzIHRoZQpmYXN0LXRyYWNrIHJlY29yZCBpdCB3YXMgbWFkZSB3aXRoLCBzbyB0dXJuaW5nIGl0IG9mZiBuZXZlciBzdHJhbmRzIGFuCm9wZW4gdXJnZW50IHByb3Bvc2FsLiBFbWl0cyBgRmFzdFRyYWNrQ2hhbmdlZGAuAAAAAAAOc2V0X2Zhc3RfdHJhY2sAAAAAAAEAAAAAAAAABmNvbmZpZwAAAAAD6AAAB9AAAAAJRmFzdFRyYWNrAAAAAAAAAA==", "AAAAAAAAAc1TZXRzIHRoZSBxdW9ydW0gYXMgYmFzaXMgcG9pbnRzIG9mIHRoZSB2b3Rpbmcgc3VwcGx5CihgMS4uPWNvbW1vbjo6TUFYX1FVT1JVTV9CUFNgLCAxIHRvIDUsMDAwOyBgSW52YWxpZFF1b3J1bUJwc2ApLiBBZG1pbgpvbmx5LiBFYWNoIHByb3Bvc2FsIGtlZXBzIHRoZSBxdW9ydW0gZml4ZWQgd2hlbiBpdCB3YXMgbWFkZS4gQSBxdW9ydW0KYWJvdmUgNSwwMDAgc3RvcmVkIGJ5IGFuIGVhcmxpZXIgcmVsZWFzZSBpcyBrZXB0IHVudGlsIGNoYW5nZWQuCgpFbWl0cyBgUXVvcnVtQnBzQ2hhbmdlZGAgYW5kLCBmcm9tIE9wZW5aZXBwZWxpbidzIGBzZXRfcXVvcnVtYCwgaXRzCmBRdW9ydW1DaGFuZ2VkIHsgb2xkX3F1b3J1bSwgbmV3X3F1b3J1bSB9YCB3aXRoIHRoZSBzYW1lIHZhbHVlcyBhcwpgdTEyOGA6IHR3byBldmVudHMgZm9yIG9uZSBjaGFuZ2UuIEluZGV4ZXJzIHNob3VsZCByZWFkIG9uZSBvZiB0aGVtLgAAAAAAAA5zZXRfcXVvcnVtX2JwcwAAAAAAAQAAAAAAAAAKcXVvcnVtX2JwcwAAAAAABAAAAAA=", "AAAAAAAAAyhSZXR1cm5zIHRoZSBwcm9wb3NhbCBJRCBjb21wdXRlZCBmcm9tIHRoZSBwcm9wb3NhbCBkZXRhaWxzLgoKVGhlIHByb3Bvc2FsIElEIGlzIGEgZGV0ZXJtaW5pc3RpYyBrZWNjYWsyNTYgaGFzaCBvZiB0aGUgWERSLXNlcmlhbGl6ZWQKdGFyZ2V0cywgZnVuY3Rpb25zLCBhcmdzLCBhbmQgZGVzY3JpcHRpb24gaGFzaC4gVGhpcyBhbGxvd3MgYW55b25lIHRvCmNvbXB1dGUgdGhlIElEIHdpdGhvdXQgc3RvcmluZyB0aGUgZnVsbCBwcm9wb3NhbCBkYXRhLgoKVGhlIGBkZXNjcmlwdGlvbl9oYXNoYCBpcyBjb21wdXRlZCBhcwpga2VjY2FrMjU2KGRlc2NyaXB0aW9uLnRvX2J5dGVzKCkpYCwgaS5lLiwgYSBrZWNjYWsyNTYgaGFzaCBvZiB0aGUKcmF3IFVURi04IGJ5dGVzIG9mIHRoZSBkZXNjcmlwdGlvbiBzdHJpbmcuIE9mZi1jaGFpbiBjbGllbnRzIGNhbgpyZXByb2R1Y2UgdGhpcyBieSBoYXNoaW5nIHRoZSByYXcgc3RyaW5nIGJ5dGVzIGRpcmVjdGx5IOKAlCBubyBYRFIKZW5jb2RpbmcgaXMgcmVxdWlyZWQuCgojIEFyZ3VtZW50cwoKKiBgZWAgLSBBY2Nlc3MgdG8gdGhlIFNvcm9iYW4gZW52aXJvbm1lbnQuCiogYHRhcmdldHNgIC0gVGhlIGFkZHJlc3NlcyBvZiBjb250cmFjdHMgdG8gY2FsbC4KKiBgZnVuY3Rpb25zYCAtIFRoZSBmdW5jdGlvbiBuYW1lcyB0byBpbnZva2Ugb24gZWFjaCB0YXJnZXQuCiogYGFyZ3NgIC0gVGhlIGFyZ3VtZW50cyBmb3IgZWFjaCBmdW5jdGlvbiBjYWxsLgoqIGBkZXNjcmlwdGlvbl9oYXNoYCAtIFRoZSBrZWNjYWsyNTYgaGFzaCBvZiB0aGUgZGVzY3JpcHRpb24ncyByYXcKYnl0ZXMuAAAAD2dldF9wcm9wb3NhbF9pZAAAAAAEAAAAAAAAAAd0YXJnZXRzAAAAA+oAAAATAAAAAAAAAAlmdW5jdGlvbnMAAAAAAAPqAAAAEQAAAAAAAAAEYXJncwAAA+oAAAPqAAAAAAAAAAAAAAAQZGVzY3JpcHRpb25faGFzaAAAA+4AAAAgAAAAAQAAA+4AAAAg", "AAAAAAAAAU9UaGUgdmV0b2VyIGdpdmVzIHVwIHRoZSByb2xlIGF0IG9uY2UuIE5lZWRzIHRoZSB2ZXRvZXIncyBhdXRoCihgTm9WZXRvZXJgIGlmIG5vbmUpLiBBIHBlbmRpbmcgdmV0b2VyLCBpZiBhbnksIGlzIGtlcHQgYW5kIG1heSBzdGlsbAphY2NlcHQuIEVtaXRzIGBWZXRvZXJDaGFuZ2VkYC4KCk5vdCBiZWhpbmQgdGhlIHN0b3JhZ2UtbGF5b3V0IGdhdGUsIGxpa2UgYHZldG9gOiBpdCBvbmx5IHJlbW92ZXMgdGhlCnZldG9lcidzIGtleXMsIGFuZCBhIHZldG9lciBtdXN0IGJlIGFibGUgdG8gZ2l2ZSB1cCBhIHBvd2VyIGl0IGNhbgpzdGlsbCB1c2Ugd2hpbGUgYSBtaWdyYXRpb24gaXMgZHVlLgAAAAAPcmVub3VuY2VfdmV0b2VyAAAAAAAAAAAA", "AAAAAAAAAQNTZXRzIHRoZSBkZWxheSBiZXR3ZWVuIGBxdWV1ZWAgYW5kIHRoZSBlYXJsaWVzdCBgdHJlYXN1cnkuZXhlY3V0ZWAKKHNlY29uZHMsIGBNSU5fUVVFVUVfREVMQVkuLj1NQVhfUVVFVUVfREVMQVlgKS4gQWRtaW4gb25seTogdGhlIGxhdW5jaAphZG1pbiBkdXJpbmcgc2V0dXAsIGEgcGFzc2VkIHByb3Bvc2FsIG9uY2UgbGl2ZS4gQXBwbGllcyB0byBwcm9wb3NhbHMKcXVldWVkIGFmdGVyIHRoZSBjaGFuZ2UuIEVtaXRzIGBRdWV1ZURlbGF5Q2hhbmdlZGAuAAAAAA9zZXRfcXVldWVfZGVsYXkAAAAAAQAAAAAAAAALcXVldWVfZGVsYXkAAAAABAAAAAA=", "AAAAAAAAAQpTdG9yYWdlLWxheW91dCB2ZXJzaW9uIG9mIHRoZSBkYXRhIGhlbGQgYnkgdGhpcyBjb250cmFjdC4gV2hpbGUgaXQKZGlmZmVycyBmcm9tIHRoZSBjb2RlJ3MgYFNUT1JBR0VfVkVSU0lPTmAsIGV2ZXJ5IGdhdGVkIGVudHJ5IHBvaW50CmZhaWxzIGBTdG9yYWdlVmVyc2lvbk1pc21hdGNoYCB1bnRpbCBgbWlncmF0ZWAgYnJpbmdzIHRoZSB0d28gYmFjayBpbgpzdGVwIChvciwgZHVyaW5nIHNldHVwIG9ubHksIHRoZSBsYXVuY2ggYWRtaW4gdXBncmFkZXMgYWdhaW4pLgAAAAAAD3N0b3JhZ2VfdmVyc2lvbgAAAAAAAAAAAQAAAAQ=", "AAAAAAAAAMZTZXRzIHRoZSBub3RpY2UgcGVyaW9kIGJldHdlZW4gYHByb3Bvc2VgIGFuZCB0aGUgc3RhcnQgb2Ygdm90aW5nCihzZWNvbmRzLCBgTUlOX1ZPVElOR19ERUxBWS4uPU1BWF9WT1RJTkdfREVMQVlgKS4gQWRtaW4gb25seS4gQXBwbGllcwp0byBwcm9wb3NhbHMgbWFkZSBhZnRlciB0aGUgY2hhbmdlLiBFbWl0cyBgVm90aW5nRGVsYXlDaGFuZ2VkYC4AAAAAABBzZXRfdm90aW5nX2RlbGF5AAAAAQAAAAAAAAAMdm90aW5nX2RlbGF5AAAABAAAAAA=", "AAAAAAAAAFZXaGVuIHZvdGluZyBlbmRzLCBpbiB1bml4IHNlY29uZHMgKG5vdCBhIGxlZGdlciBudW1iZXIsIGFzCk9wZW5aZXBwZWxpbiBkb2N1bWVudHMgaXQpLgAAAAAAEXByb3Bvc2FsX2RlYWRsaW5lAAAAAAAAAQAAAAAAAAALcHJvcG9zYWxfaWQAAAAD7gAAACAAAAABAAAABA==", "AAAAAAAAAEVUaGUgYWNjb3VudCB0aGF0IG1hZGUgdGhlIHByb3Bvc2FsICh0aGUgb25seSBvbmUgdGhhdCBtYXkgY2FuY2VsIGl0KS4AAAAAAAARcHJvcG9zYWxfcHJvcG9zZXIAAAAAAAABAAAAAAAAAAtwcm9wb3NhbF9pZAAAAAPuAAAAIAAAAAEAAAAT", "AAAAAAAAAERUaGUgbGVkZ2VyIHRoZSBwcm9wb3NhbCByZWFkcyB2b3RlcyBhdDogdGhlIGxlZGdlciBiZWZvcmUgYHByb3Bvc2VgLgAAABFwcm9wb3NhbF9zbmFwc2hvdAAAAAAAAAEAAAAAAAAAC3Byb3Bvc2FsX2lkAAAAA+4AAAAgAAAAAQAAAAQ=", "AAAAAAAAAKhTZXRzIGhvdyBsb25nIHZvdGluZyBzdGF5cyBvcGVuIChzZWNvbmRzLApgTUlOX1ZPVElOR19QRVJJT0QuLj1NQVhfVk9USU5HX1BFUklPRGApLiBBZG1pbiBvbmx5LiBBcHBsaWVzIHRvCnByb3Bvc2FscyBtYWRlIGFmdGVyIHRoZSBjaGFuZ2UuIEVtaXRzIGBWb3RpbmdQZXJpb2RDaGFuZ2VkYC4AAAARc2V0X3ZvdGluZ19wZXJpb2QAAAAAAAABAAAAAAAAAA12b3RpbmdfcGVyaW9kAAAAAAAABAAAAAA=", "AAAAAAAAAOhSZXR1cm5zIHRoZSBhZGRyZXNzIG9mIHRoZSB0b2tlbiBjb250cmFjdCB0aGF0IGltcGxlbWVudHMgdGhlIFZvdGVzCnRyYWl0LgoKIyBBcmd1bWVudHMKCiogYGVgIC0gQWNjZXNzIHRvIHRoZSBTb3JvYmFuIGVudmlyb25tZW50LgoKIyBFcnJvcnMKCiogW2BHb3Zlcm5vckVycm9yOjpUb2tlbkNvbnRyYWN0Tm90U2V0YF0gLSBPY2N1cnMgaWYgdGhlIHRva2VuIGNvbnRyYWN0CmhhcyBub3QgYmVlbiBzZXQuAAAAEmdldF90b2tlbl9jb250cmFjdAAAAAAAAAAAAAEAAAAT", "AAAAAAAAAOVSZXR1cm5zIHRoZSBtaW5pbXVtIHZvdGluZyBwb3dlciByZXF1aXJlZCB0byBjcmVhdGUgYSBwcm9wb3NhbC4KCiMgQXJndW1lbnRzCgoqIGBlYCAtIEFjY2VzcyB0byB0aGUgU29yb2JhbiBlbnZpcm9ubWVudC4KCiMgRXJyb3JzCgoqIFtgR292ZXJub3JFcnJvcjo6UHJvcG9zYWxUaHJlc2hvbGROb3RTZXRgXSAtIE9jY3VycyBpZiB0aGUgcHJvcG9zYWwKdGhyZXNob2xkIGhhcyBub3QgYmVlbiBzZXQuAAAAAAAAEnByb3Bvc2FsX3RocmVzaG9sZAAAAAAAAAAAAAEAAAAK", "AAAAAAAAAGJBIHByb3Bvc2FsJ3MgZmFzdC10cmFjayByZWNvcmQsIGZpeGVkIHdoZW4gaXQgd2FzIG1hZGUsIG9yIGBOb25lYCBmb3IKYSBwcm9wb3NhbCBtYWRlIHdpdGhvdXQgb25lLgAAAAAAE3Byb3Bvc2FsX2Zhc3RfdHJhY2sAAAAAAQAAAAAAAAALcHJvcG9zYWxfaWQAAAAD7gAAACAAAAABAAAD6AAAB9AAAAARUHJvcG9zYWxGYXN0VHJhY2sAAAA=", "AAAAAAAAAJBUaGUgZmFzdCB0cmFjayBhcyBwcm9wb3NhbHMgbWFkZSBub3cgdXNlIGl0OiBlYWNoIHRpbWluZyBjYXBwZWQgYXQgaXRzCm5vcm1hbCBjb3VudGVycGFydCwgc28gZmFzdCBpcyBuZXZlciBzbG93ZXIgdGhhbiBub3JtYWwuIGBOb25lYCB3aGVuIG9mZi4AAAAUZmFzdF90cmFja19lZmZlY3RpdmUAAAAAAAAAAQAAA+gAAAfQAAAACUZhc3RUcmFjawAAAA==", "AAAAAAAAAGtBbHdheXMgdHJ1ZTogYSBwcm9wb3NhbCBtdXN0IGJlIHF1ZXVlZCwgYW5kIHdhaXQgb3V0IHRoZSBxdWV1ZSBkZWxheSwKYmVmb3JlIGB0cmVhc3VyeS5leGVjdXRlYCBjYW4gcnVuIGl0LgAAAAAWcHJvcG9zYWxzX25lZWRfcXVldWluZwAAAAAAAAAAAAEAAAAB", "AAAAAAAAAkBTZXRzIHRoZSB2b3RlcyBhIHByb3Bvc2VyIG5lZWRzIChub256ZXJvKS4gQWRtaW4gb25seS4gSW4gU2V0dXAgaXQKbWF5IG5vdCBiZSBhYm92ZSB0aGUgdm90aW5nIHN1cHBseSBhdCB0aGUgcHJldmlvdXMgbGVkZ2VyIG9uY2UgdGhlcmUKaXMgb25lLCB0aGUgc3VwcGx5IGBwcm9wb3NlYCByZWFkcywgYXMgYSBjaGVjayBvbiB0aGUgbGF1bmNoIGFkbWluJ3MKaW5wdXQuIE9uY2UgTGl2ZSBpdCBpcyBub3QgY29tcGFyZWQgd2l0aCB0aGUgc3VwcGx5OiBvbmx5IGEgcHJvcG9zYWwKY2FuIGNhbGwgaXQgdGhlbiwgYW5kIGEgaG9sZGVyIGNvdWxkIG1vdmUgdG9rZW5zIGludG8gY3VzdG9keSBiZWZvcmUKZWFjaCBgZXhlY3V0ZWAgdG8gbWFrZSB0aGUgY2hlY2sgZmFpbCB1bnRpbCB0aGUgcHJvcG9zYWwgZXhwaXJlcwooYXVkaXQgMC43LjAsIEdPVi0wMSkuIGBwcm9wb3NlYCBjYXBzIHRoZSB0aHJlc2hvbGQgYXQgdGhlIHN1cHBseQooYHZvdGVzX25lZWRlZF90b19wcm9wb3NlYCksIHNvIGEgaGlnaGVyIG9uZSBjYW5ub3QgbG9jayBnb3Zlcm5hbmNlLgpFbWl0cyBgUHJvcG9zYWxUaHJlc2hvbGRDaGFuZ2VkYC4AAAAWc2V0X3Byb3Bvc2FsX3RocmVzaG9sZAAAAAAAAQAAAAAAAAAScHJvcG9zYWxfdGhyZXNob2xkAAAAAAAKAAAAAA==", "AAAAAAAAARNUaGUgdm90ZXMgYSBwcm9wb3NhbCBtYWRlIG5vdyBuZWVkczogYHByb3Bvc2FsX3RocmVzaG9sZGAsIGNhcHBlZCBhdAp0aGUgdm90aW5nIHN1cHBseSBhdCB0aGUgcHJldmlvdXMgbGVkZ2VyIGFuZCBuZXZlciBiZWxvdyAxICh0aGUgcnVsZQpgcHJvcG9zZWAgYXBwbGllcykuIEZyb250IGVuZHMgcmVhZCB0aGlzIHJhdGhlciB0aGFuIHJlY29tcHV0aW5nIGl0LApzbyBhIEdvdmVybm9yIHdpdGhvdXQgdGhlIGNhcCAod2hpY2ggbGFja3MgdGhpcyB2aWV3KSBpcyB0b2xkIGFwYXJ0LgAAAAAXdm90ZXNfbmVlZGVkX3RvX3Byb3Bvc2UAAAAAAAAAAAEAAAAK", "AAAAAQAAAFtBIHRyaWJlJ3MgZmFzdCB0cmFjay4gQWJzZW50IChgTm9uZWApIG1lYW5zIG9mZjogbm8gdXJnZW50IHByb3Bvc2FscyBhbmQgbm8KZWFybHkgZGVjaXNpb24uAAAAAAAAAAAJRmFzdFRyYWNrAAAAAAAABQAAAHxXaGV0aGVyIGEgbm9ybWFsIHByb3Bvc2FsIHRoYXQgcmVhY2hlcyB0aGUgdGhyZXNob2xkIGFsc28gcGFzc2VzIGF0Cm9uY2UuIE9mZiBieSBkZWZhdWx0IGluIHRoZSBhcHA6IGl0IGNsb3NlcyB2b3RpbmcgZWFybHkuAAAADmVhcmx5X2RlY2lzaW9uAAAAAAABAAAAZFF1ZXVlIGRlbGF5IGZvciBhIHByb3Bvc2FsIHRoYXQgcmVhY2hlZCB0aGUgdGhyZXNob2xkLCBpbiBzZWNvbmRzCihhdCBsZWFzdCBgRkFTVF9RVUVVRV9ERUxBWV9NSU5gKS4AAAALcXVldWVfZGVsYXkAAAAABAAAAHJGb3Igdm90ZXMgbmVlZGVkLCBpbiBiYXNpcyBwb2ludHMgb2YgdGhlIHZvdGluZyBzdXBwbHkgYXQgdGhlIHByb3Bvc2FsJ3MKc25hcHNob3QgKGBGQVNUX1RSQUNLX01JTl9CUFMuLj0xMF8wMDBgKS4AAAAAAA10aHJlc2hvbGRfYnBzAAAAAAAABAAAADpOb3RpY2UgYmVmb3JlIGFuIHVyZ2VudCBwcm9wb3NhbCdzIHZvdGUgb3BlbnMsIGluIHNlY29uZHMuAAAAAAAMdm90aW5nX2RlbGF5AAAABAAAADBMZW5ndGggb2YgYW4gdXJnZW50IHByb3Bvc2FsJ3Mgdm90ZSwgaW4gc2Vjb25kcy4AAAANdm90aW5nX3BlcmlvZAAAAAAAAAQ=", "AAAABQAAAKtFbWl0dGVkIGJ5IFtgaGFuZG9mZmBdLiBUaGUgZW1pdHRpbmcgY29udHJhY3QgYWRkcmVzcyBpcyB0aGUgZXZlbnQncyBjb250cmFjdCBpZC4KClNhbWUgc2hhcGUgYXMgdGhlIE1hbmFnZXIncyBvd24gYEFkbWluQ2hhbmdlZGAsIHNvIGluZGV4ZXJzIGRlY29kZSBib3RoCndpdGggb25lIHNjaGVtYS4AAAAAAAAAAAxBZG1pbkNoYW5nZWQAAAABAAAADWFkbWluX2NoYW5nZWQAAAAAAAACAAAAMFRoZSBhZG1pbiBiZWZvcmUgdGhlIGhhbmRvZmYgKHRoZSBsYXVuY2ggYWRtaW4pLgAAAAlvbGRfYWRtaW4AAAAAAAATAAAAAQAAACJUaGUgYWRtaW4gYWZ0ZXIgaXQgKHRoZSBUcmVhc3VyeSkuAAAAAAAJbmV3X2FkbWluAAAAAAAAEwAAAAEAAAAC", "AAAABAAAAD5FcnJvcnMgc2hhcmVkIGJ5IGFsbCBtb2R1bGUgY29udHJhY3RzIChibG9jayBgY29kZXM6OkNPTU1PTmApLgAAAAAAAAAAAAtDb21tb25FcnJvcgAAAAAOAAAANE9wZXJhdGlvbiByZXF1aXJlcyB0aGUgbW9kdWxlIHRvIGJlIGxpdmUgKGxhdW5jaGVkKS4AAAAHTm90TGl2ZQAAABtZAAAAQU9wZXJhdGlvbiBpcyBvbmx5IHZhbGlkIGR1cmluZyBzZXR1cDsgdGhlIG1vZHVsZSBpcyBhbHJlYWR5IGxpdmUuAAAAAAAAC0FscmVhZHlMaXZlAAAAG1oAAAAlTWFuYWdlciBhZGRyZXNzIG1pc3NpbmcgZnJvbSBzdG9yYWdlLgAAAAAAAA1NYW5hZ2VyTm90U2V0AAAAAAAbWwAAACNgQ3VycmVudEhhc2hgIG1pc3NpbmcgZnJvbSBzdG9yYWdlLgAAAAARQ3VycmVudEhhc2hOb3RTZXQAAAAAABtcAAAANGBmcm9tX2hhc2hgIGRvZXMgbm90IGVxdWFsIHRoZSBzdG9yZWQgYEN1cnJlbnRIYXNoYC4AAAAMSGFzaE1pc21hdGNoAAAbXQAAACpNYW5hZ2VyIGRpZCBub3QgYXBwcm92ZSB0aGlzIHVwZ3JhZGUgcGF0aC4AAAAAABJVcGdyYWRlTm90QXBwcm92ZWQAAAAAG14AAAA1TWFuYWdlciBoYXMgbm8gcmVnaXN0cnkgZW50cnkgZm9yIHRoZSByZXF1ZXN0ZWQgaGFzaC4AAAAAAAAWSW1wbGVtZW50YXRpb25Ob3RGb3VuZAAAAAAbXwAAACJNb2R1bGUgYWRtaW4gbWlzc2luZyBmcm9tIHN0b3JhZ2UuAAAAAAALQWRtaW5Ob3RTZXQAAAAbYAAAAD9UaGUgTWFuYWdlcidzIG93biBgQ3VycmVudE1hbmFnZXJWZXJzaW9uYCBtaXNzaW5nIGZyb20gc3RvcmFnZS4AAAAADVZlcnNpb25Ob3RTZXQAAAAAABthAAAAJlRyZWFzdXJ5IGFkZHJlc3MgbWlzc2luZyBmcm9tIHN0b3JhZ2UuAAAAAAAOVHJlYXN1cnlOb3RTZXQAAAAAG2IAAAAmR292ZXJub3IgYWRkcmVzcyBtaXNzaW5nIGZyb20gc3RvcmFnZS4AAAAAAA5Hb3Zlcm5vck5vdFNldAAAAAAbYwAAADxgbWlncmF0ZWAgY2FsbGVkIHdoaWxlIHRoZSBzdG9yZWQgbGF5b3V0IGlzIGFscmVhZHkgY3VycmVudC4AAAAQTm90aGluZ1RvTWlncmF0ZQAAG2QAAAAmYFN0b3JhZ2VWZXJzaW9uYCBtaXNzaW5nIGZyb20gc3RvcmFnZS4AAAAAABRTdG9yYWdlVmVyc2lvbk5vdFNldAAAG2UAAACCYG1pZ3JhdGVgIGNhbGxlZCBvbiBhIHN0b3JlZCBsYXlvdXQgb2xkZXIgdGhhbiB0aGUgcnVubmluZyBjb2RlIGNhbgptaWdyYXRlIGZyb20gKG1vcmUgdGhhbiBvbmUgc3RlcCBiYWNrIGZvciBgdXBncmFkZTo6bWlncmF0ZWApLgAAAAAAFE1pZ3JhdGlvblVuc3VwcG9ydGVkAAAbZg==", "AAAABQAAAHZFbWl0dGVkIGJ5IFtgbWlncmF0ZWBdIHdoZW4gdGhlIHN0b3JlZCBsYXlvdXQgbW92ZXMgZm9yd2FyZC4gVGhlIGVtaXR0aW5nCmNvbnRyYWN0IGFkZHJlc3MgaXMgdGhlIGV2ZW50J3MgY29udHJhY3QgaWQuAAAAAAAAAAAACE1pZ3JhdGVkAAAAAQAAAAhtaWdyYXRlZAAAAAIAAAAoVGhlIGxheW91dCB2ZXJzaW9uIGJlZm9yZSB0aGUgbWlncmF0aW9uLgAAABRmcm9tX3N0b3JhZ2VfdmVyc2lvbgAAAAQAAAAAAAAAO1RoZSBsYXlvdXQgdmVyc2lvbiBhZnRlciBpdCAodGhlIGNvZGUncyBgU1RPUkFHRV9WRVJTSU9OYCkuAAAAABJ0b19zdG9yYWdlX3ZlcnNpb24AAAAAAAQAAAAAAAAAAg==", "AAAABQAAAE1FbWl0dGVkIGJ5IGBhcHBseWAuIFRoZSBlbWl0dGluZyBjb250cmFjdCBhZGRyZXNzIGlzIHRoZSBldmVudCdzIGNvbnRyYWN0IGlkLgAAAAAAAAAAAAAIVXBncmFkZWQAAAABAAAACHVwZ3JhZGVkAAAAAwAAACFUaGUgY29kZSBoYXNoIGJlZm9yZSB0aGUgdXBncmFkZS4AAAAAAAAJZnJvbV9oYXNoAAAAAAAD7gAAACAAAAABAAAAF1RoZSBjb2RlIGhhc2ggYWZ0ZXIgaXQuAAAAAAd0b19oYXNoAAAAA+4AAAAgAAAAAQAAAC1UaGUgcmVnaXN0cnkncyByZWxlYXNlIHZlcnNpb24gZm9yIGB0b19oYXNoYC4AAAAAAAAHdmVyc2lvbgAAAAAQAAAAAAAAAAI=", "AAAABQAAACJFdmVudCBlbWl0dGVkIHdoZW4gYSB2b3RlIGlzIGNhc3QuAAAAAAAAAAAACFZvdGVDYXN0AAAAAQAAAAl2b3RlX2Nhc3QAAAAAAAAFAAAAAAAAAAV2b3RlcgAAAAAAABMAAAABAAAAAAAAAAtwcm9wb3NhbF9pZAAAAAPuAAAAIAAAAAEAAAAWVGhlIHR5cGUgb2Ygdm90ZSBjYXN0LgAAAAAACXZvdGVfdHlwZQAAAAAAAAQAAAAAAAAAFlRoZSB2b3RpbmcgcG93ZXIgdXNlZC4AAAAAAAZ3ZWlnaHQAAAAAAAoAAAAAAAAAJ1RoZSB2b3RlcidzIGV4cGxhbmF0aW9uIGZvciB0aGVpciB2b3RlLgAAAAAGcmVhc29uAAAAAAAQAAAAAAAAAAI=", "AAAABAAAAC1FcnJvcnMgdGhhdCBjYW4gb2NjdXIgaW4gZ292ZXJub3Igb3BlcmF0aW9ucy4AAAAAAAAAAAAADUdvdmVybm9yRXJyb3IAAAAAAAAYAAAAG1RoZSBwcm9wb3NhbCB3YXMgbm90IGZvdW5kLgAAAAAQUHJvcG9zYWxOb3RGb3VuZAAAEGgAAAAcVGhlIHByb3Bvc2FsIGFscmVhZHkgZXhpc3RzLgAAABVQcm9wb3NhbEFscmVhZHlFeGlzdHMAAAAAABBpAAAAL1RoZSBwcm9wb3NlciBkb2VzIG5vdCBoYXZlIGVub3VnaCB2b3RpbmcgcG93ZXIuAAAAABlJbnN1ZmZpY2llbnRQcm9wb3NlclZvdGVzAAAAAAAQagAAACFUaGUgcHJvcG9zYWwgY29udGFpbnMgbm8gYWN0aW9ucy4AAAAAAAANRW1wdHlQcm9wb3NhbAAAAAAAEGsAAABAVGhlIHRhcmdldHMsIGZ1bmN0aW9ucywgYW5kIGFyZ3MgdmVjdG9ycyBoYXZlIGRpZmZlcmVudCBsZW5ndGhzLgAAABVJbnZhbGlkUHJvcG9zYWxMZW5ndGgAAAAAABBsAAAAKFRoZSBwcm9wb3NhbCBpcyBub3QgaW4gdGhlIGFjdGl2ZSBzdGF0ZS4AAAARUHJvcG9zYWxOb3RBY3RpdmUAAAAAABBtAAAAH1RoZSBwcm9wb3NhbCBoYXMgbm90IHN1Y2NlZWRlZC4AAAAAFVByb3Bvc2FsTm90U3VjY2Vzc2Z1bAAAAAAAEG4AAAAhVGhlIHByb3Bvc2FsIGhhcyBub3QgYmVlbiBxdWV1ZWQuAAAAAAAAEVByb3Bvc2FsTm90UXVldWVkAAAAAAAQbwAAACdUaGUgcHJvcG9zYWwgaGFzIGFscmVhZHkgYmVlbiBleGVjdXRlZC4AAAAAF1Byb3Bvc2FsQWxyZWFkeUV4ZWN1dGVkAAAAEHAAAABSVGhlIHByb3Bvc2FsIGlzIGluIGEgbm9uLWNhbmNlbGxhYmxlIHN0YXRlIChgQ2FuY2VsZWRgLCBgRXhwaXJlZGAsIG9yCmBFeGVjdXRlZGApLgAAAAAAFlByb3Bvc2FsTm90Q2FuY2VsbGFibGUAAAAAEHEAAAAiVGhlIHZvdGluZyBkZWxheSBoYXMgbm90IGJlZW4gc2V0LgAAAAAAEVZvdGluZ0RlbGF5Tm90U2V0AAAAAAAQcgAAACNUaGUgdm90aW5nIHBlcmlvZCBoYXMgbm90IGJlZW4gc2V0LgAAAAASVm90aW5nUGVyaW9kTm90U2V0AAAAABBzAAAAKFRoZSBwcm9wb3NhbCB0aHJlc2hvbGQgaGFzIG5vdCBiZWVuIHNldC4AAAAXUHJvcG9zYWxUaHJlc2hvbGROb3RTZXQAAAAQdAAAABpUaGUgbmFtZSBoYXMgbm90IGJlZW4gc2V0LgAAAAAACk5hbWVOb3RTZXQAAAAAEHUAAAAdVGhlIHZlcnNpb24gaGFzIG5vdCBiZWVuIHNldC4AAAAAAAANVmVyc2lvbk5vdFNldAAAAAAAEHYAAAAdQXJpdGhtZXRpYyBvdmVyZmxvdyBvY2N1cnJlZC4AAAAAAAAMTWF0aE92ZXJmbG93AAAQdwAAAC9UaGUgYWNjb3VudCBoYXMgYWxyZWFkeSB2b3RlZCBvbiB0aGlzIHByb3Bvc2FsLgAAAAAMQWxyZWFkeVZvdGVkAAAQeAAAAC5UaGUgdm90ZSB0eXBlIGlzIGludmFsaWQgKG11c3QgYmUgMCwgMSwgb3IgMikuAAAAAAAPSW52YWxpZFZvdGVUeXBlAAAAEHkAAAAcVGhlIHF1b3J1bSBoYXMgbm90IGJlZW4gc2V0LgAAAAxRdW9ydW1Ob3RTZXQAABB6AAAAR1RoZSB0b2tlbiBjb250cmFjdCBoYXMgYWxyZWFkeSBiZWVuIHNldCAoY2FuIG9ubHkgYmUgaW5pdGlhbGl6ZWQgb25jZSkuAAAAABdUb2tlbkNvbnRyYWN0QWxyZWFkeVNldAAAABB7AAAAJFRoZSB0b2tlbiBjb250cmFjdCBoYXMgbm90IGJlZW4gc2V0LgAAABNUb2tlbkNvbnRyYWN0Tm90U2V0AAAAEHwAAAA8VGhlIHByb3Bvc2FsIGRlc2NyaXB0aW9uIGV4Y2VlZHMgdGhlIG1heGltdW0gYWxsb3dlZCBsZW5ndGguAAAAEkRlc2NyaXB0aW9uVG9vTG9uZwAAAAAQfQAAAClRdWV1aW5nIGlzIG5vdCBlbmFibGVkIGZvciB0aGlzIGdvdmVybm9yLgAAAAAAAA9RdWV1ZU5vdEVuYWJsZWQAAAAQfgAAAEZUaGUgdm90aW5nIHBlcmlvZCBpcyB6ZXJvLCB3aGljaCB3b3VsZCBsZWF2ZSBldmVyeSBwcm9wb3NhbCB1bnZvdGFibGUuAAAAAAATSW52YWxpZFZvdGluZ1BlcmlvZAAAABB/", "AAAAAwAABABUaGUgc3RhdGUgb2YgYSBwcm9wb3NhbCBpbiBpdHMgbGlmZWN5Y2xlLgoKU3RhdGVzIGFyZSBkaXZpZGVkIGludG8gdHdvIGNhdGVnb3JpZXM6CgojIyBUaW1lLWJhc2VkIHN0YXRlcyAoZGVyaXZlZCwgbmV2ZXIgc3RvcmVkIGV4cGxpY2l0bHkpCgpUaGVzZSBhcmUgY29tcHV0ZWQgYnkgW2BnZXRfcHJvcG9zYWxfc3RhdGUoKWBdIGZyb20gdGhlIGN1cnJlbnQgbGVkZ2VyCnJlbGF0aXZlIHRvIHRoZSBwcm9wb3NhbCdzIHZvdGluZyBzY2hlZHVsZS4gVGhleSBhcmUgb25seSByZXR1cm5lZCB3aGVuCm5vIGV4cGxpY2l0IHN0YXRlIGhhcyBiZWVuIHNldC4KCi0gW2BQZW5kaW5nYF0oUHJvcG9zYWxTdGF0ZTo6UGVuZGluZykg4oCUIHZvdGluZyBoYXMgbm90IHN0YXJ0ZWQgeWV0LgotIFtgQWN0aXZlYF0oUHJvcG9zYWxTdGF0ZTo6QWN0aXZlKSDigJQgdm90aW5nIGlzIG9uZ29pbmcuCi0gW2BEZWZlYXRlZGBdKFByb3Bvc2FsU3RhdGU6OkRlZmVhdGVkKSDigJQgdm90aW5nIGVuZGVkICoqd2l0aG91dCoqIHRoZQpjb3VudGluZyBsb2dpYyBtYXJraW5nIHRoZSBwcm9wb3NhbCBhcyBgU3VjY2VlZGVkYC4KCiMjIEV4cGxpY2l0IHN0YXRlcwoKU2V0IGV4cGxpY2l0bHkgYnkgdGhlIEdvdmVybm9yIG9yIGl0cyBleHRlbnNpb25zIGFuZCBwZXJzaXN0ZWQgaW4Kc3RvcmFnZS4gT25jZSBzZXQsIHRoZXkgdGFrZSBwcmVjZWRlbmNlIG92ZXIgYW55IHRpbWUtYmFzZWQgZGVyaXZhdGlvbi4KCi0gW2BDYW5jZWxlZGBdKFByb3Bvc2FsU3RhdGU6OkNhbmNlbGVkKSDigJQgc2V0IGJ5IHRoZSBHb3Zlcm5vci4KLSBbYFN1Y2NlZWRlZGBdKFByb3Bvc2FsU3RhdGU6OlN1Y2NlZWRlZCkg4oCUIHNldCBieSB0aGUgY291bnRpbmcgbG9naWMuCi0gW2BRdWV1ZWRgXShQcm9wb3NhbFN0YXRlOjpRdWV1ZWQpIC8gW2BFeHBpcmVkYF0oUHJvcG9zYWxTdGF0ZTo6RXhwaXJlZCkg4oCUCnNldCBieSBleHRlbnNpb25zIGxpa2UgYFRpbWVsb2NrQ29udHJvbGAuCi0gW2BFeGVjdXRlZGBdKFByb3Bvc2FsU3RhdGU6OkV4ZWN1AAAAAAAAAA1Qcm9wb3NhbFN0YXRlAAAAAAAACAAAADdUaGUgcHJvcG9zYWwgaXMgcGVuZGluZyBhbmQgdm90aW5nIGhhcyBub3Qgc3RhcnRlZCB5ZXQuAAAAAAdQZW5kaW5nAAAAAAAAAAAtVGhlIHByb3Bvc2FsIGlzIGFjdGl2ZSBhbmQgdm90aW5nIGlzIG9uZ29pbmcuAAAAAAAABkFjdGl2ZQAAAAAAAQAAAMhUaGUgcHJvcG9zYWwgd2FzIGRlZmVhdGVkIChkaWQgbm90IG1lZXQgcXVvcnVtIG9yIG1ham9yaXR5KS4gVGhpcyBpcwp0aGUgZGVmYXVsdCBvdXRjb21lIHdoZW4gdm90aW5nIGVuZHMgYW5kIHRoZSBjb3VudGluZyBsb2dpYyBoYXMKbm90IG1hcmtlZCB0aGUgcHJvcG9zYWwgYXMgW2BTdWNjZWVkZWRgXShQcm9wb3NhbFN0YXRlOjpTdWNjZWVkZWQpLgAAAAhEZWZlYXRlZAAAAAIAAAA1VGhlIHByb3Bvc2FsIGhhcyBiZWVuIGNhbmNlbGxlZC4gU2V0IGJ5IHRoZSBHb3Zlcm5vci4AAAAAAAAIQ2FuY2VsZWQAAAADAAAA3lRoZSBwcm9wb3NhbCBzdWNjZWVkZWQgYW5kIGNhbiBiZSBleGVjdXRlZC4gU2V0IGJ5IHRoZSBjb3VudGluZwpsb2dpYyB3aGVuIHRoZSBwcm9wb3NhbCBtZWV0cyB0aGUgcmVxdWlyZWQgcXVvcnVtIGFuZCB2b3RlCnRocmVzaG9sZHMuIElmIGEgcXVldWluZyBleHRlbnNpb24gaXMgZW5hYmxlZCwgdGhpcyBzdGF0ZSBtZWFucyB0aGUKcHJvcG9zYWwgaXMgcmVhZHkgdG8gYmUgcXVldWVkLgAAAAAACVN1Y2NlZWRlZAAAAAAAAAQAAABPVGhlIHByb3Bvc2FsIGlzIHF1ZXVlZCBmb3IgZXhlY3V0aW9uLiBTZXQgYnkgZXh0ZW5zaW9ucyBsaWtlCmBUaW1lbG9ja0NvbnRyb2xgLgAAAAAGUXVldWVkAAAAAAAFAAAAYVRoZSBwcm9wb3NhbCBoYXMgZXhwaXJlZCBhbmQgY2FuIG5vIGxvbmdlciBiZSBleGVjdXRlZC4gU2V0IGJ5CmV4dGVuc2lvbnMgbGlrZSBgVGltZWxvY2tDb250cm9sYC4AAAAAAAAHRXhwaXJlZAAAAAAGAAAANFRoZSBwcm9wb3NhbCBoYXMgYmVlbiBleGVjdXRlZC4gU2V0IGJ5IHRoZSBHb3Zlcm5vci4AAAAIRXhlY3V0ZWQAAAAH", "AAAABQAAAC9FdmVudCBlbWl0dGVkIHdoZW4gdGhlIHF1b3J1bSB2YWx1ZSBpcyBjaGFuZ2VkLgAAAAAAAAAADVF1b3J1bUNoYW5nZWQAAAAAAAABAAAADnF1b3J1bV9jaGFuZ2VkAAAAAAACAAAAAAAAAApvbGRfcXVvcnVtAAAAAAAKAAAAAAAAAAAAAAAKbmV3X3F1b3J1bQAAAAAACgAAAAAAAAAC", "AAAABQAAAClFdmVudCBlbWl0dGVkIHdoZW4gYSBwcm9wb3NhbCBpcyBjcmVhdGVkLgAAAAAAAAAAAAAPUHJvcG9zYWxDcmVhdGVkAAAAAAEAAAAQcHJvcG9zYWxfY3JlYXRlZAAAAAgAAAAAAAAAC3Byb3Bvc2FsX2lkAAAAA+4AAAAgAAAAAQAAAAAAAAAIcHJvcG9zZXIAAAATAAAAAQAAAAAAAAAHdGFyZ2V0cwAAAAPqAAAAEwAAAAAAAAAAAAAACWZ1bmN0aW9ucwAAAAAAA+oAAAARAAAAAAAAAAAAAAAEYXJncwAAA+oAAAPqAAAAAAAAAAAAAAAAAAAADXZvdGVfc25hcHNob3QAAAAAAAAEAAAAAAAAAAAAAAAIdm90ZV9lbmQAAAAEAAAAAAAAAAAAAAALZGVzY3JpcHRpb24AAAAAEAAAAAAAAAAC", "AAAABQAAACpFdmVudCBlbWl0dGVkIHdoZW4gYSBwcm9wb3NhbCBpcyBleGVjdXRlZC4AAAAAAAAAAAAQUHJvcG9zYWxFeGVjdXRlZAAAAAEAAAARcHJvcG9zYWxfZXhlY3V0ZWQAAAAAAAABAAAAAAAAAAtwcm9wb3NhbF9pZAAAAAPuAAAAIAAAAAEAAAAC", "AAAABQAAACtFdmVudCBlbWl0dGVkIHdoZW4gYSBwcm9wb3NhbCBpcyBjYW5jZWxsZWQuAAAAAAAAAAARUHJvcG9zYWxDYW5jZWxsZWQAAAAAAAABAAAAEnByb3Bvc2FsX2NhbmNlbGxlZAAAAAAAAQAAAAAAAAALcHJvcG9zYWxfaWQAAAAD7gAAACAAAAABAAAAAg=="]),
      options
    );
  }

   static deploy<T = Client>({ admin, token_contract, treasury_contract, voting_delay, voting_period, queue_delay, proposal_threshold, quorum_bps, manager, current_hash, fast_track }: { admin: string | Address; token_contract: string | Address; treasury_contract: string | Address; voting_delay: number; voting_period: number; queue_delay: number; proposal_threshold: bigint; quorum_bps: number; manager: string | Address; current_hash: Uint8Array; fast_track: FastTrack | null }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy({ admin, token_contract, treasury_contract, voting_delay, voting_period, queue_delay, proposal_threshold, quorum_bps, manager, current_hash, fast_track }, options);
  }
  public readonly fromJson = {
    name : this.txFromJson<string>,  veto : this.txFromJson<void>,  admin : this.txFromJson<string>,  queue : this.txFromJson<Uint8Array>,  cancel : this.txFromJson<Uint8Array>,  launch : this.txFromJson<void>,  quorum : this.txFromJson<bigint>,  vetoer : this.txFromJson<string | null>,  comment : this.txFromJson<void>,  consume : this.txFromJson<Uint8Array>,  execute : this.txFromJson<Uint8Array>,  handoff : this.txFromJson<void>,  migrate : this.txFromJson<void>,  propose : this.txFromJson<Uint8Array>,  upgrade : this.txFromJson<void>,  version : this.txFromJson<string>,  proposal : this.txFromJson<ProposalInfo>,  treasury : this.txFromJson<string>,  cast_vote : this.txFromJson<bigint>,  has_voted : this.txFromJson<boolean>,  wasm_hash : this.txFromJson<Uint8Array>,  fast_track : this.txFromJson<FastTrack | null>,  quorum_bps : this.txFromJson<number>,  set_vetoer : this.txFromJson<void>,  vote_source : this.txFromJson<string>,  proposal_ids : this.txFromJson<Array<Uint8Array>>,  vetoer_until : this.txFromJson<bigint | null>,  voting_delay : this.txFromJson<number>,  accept_vetoer : this.txFromJson<void>,  counting_mode : this.txFromJson<string>,  voting_period : this.txFromJson<number>,  pending_vetoer : this.txFromJson<PendingVetoer | null>,  proposal_count : this.txFromJson<number>,  proposal_state : this.txFromJson<ProposalState>,  propose_urgent : this.txFromJson<Uint8Array>,  set_fast_track : this.txFromJson<void>,  set_quorum_bps : this.txFromJson<void>,  get_proposal_id : this.txFromJson<Uint8Array>,  renounce_vetoer : this.txFromJson<void>,  set_queue_delay : this.txFromJson<void>,  storage_version : this.txFromJson<number>,  set_voting_delay : this.txFromJson<void>,  proposal_deadline : this.txFromJson<number>,  proposal_proposer : this.txFromJson<string>,  proposal_snapshot : this.txFromJson<number>,  set_voting_period : this.txFromJson<void>,  get_token_contract : this.txFromJson<string>,  proposal_threshold : this.txFromJson<bigint>,  proposal_fast_track : this.txFromJson<ProposalFastTrack | null>,  fast_track_effective : this.txFromJson<FastTrack | null>,  proposals_need_queuing : this.txFromJson<boolean>,  set_proposal_threshold : this.txFromJson<void>,  votes_needed_to_propose : this.txFromJson<bigint>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

  /**
   * Parse a raw contract event (topics + data) into a typed {@link ContractEvent}.
   */
  parseEvent(topics: xdr.ScVal[] | string[], data: xdr.ScVal | string): ContractEvent | undefined {
    return this.spec.parseEvent(topics, data) as ContractEvent | undefined;
  }
  /**
   * Build a topics filter row for the "VetoerChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  vetoerChangedEventFilter(): string[] {
    return this.spec.eventTopicFilter("VetoerChanged");
  }
  /**
   * Build a topics filter row for the "ProposalQueued" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  proposalQueuedEventFilter(topicValues?: { proposal_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("ProposalQueued", topicValues);
  }
  /**
   * Build a topics filter row for the "ProposalVetoed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  proposalVetoedEventFilter(topicValues?: { proposal_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("ProposalVetoed", topicValues);
  }
  /**
   * Build a topics filter row for the "VetoerNominated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  vetoerNominatedEventFilter(topicValues?: { changed_by?: string | Address }): string[] {
    return this.spec.eventTopicFilter("VetoerNominated", topicValues);
  }
  /**
   * Build a topics filter row for the "FastTrackChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  fastTrackChangedEventFilter(topicValues?: { changed_by?: string | Address }): string[] {
    return this.spec.eventTopicFilter("FastTrackChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "FastTrackReached" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  fastTrackReachedEventFilter(topicValues?: { proposal_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("FastTrackReached", topicValues);
  }
  /**
   * Build a topics filter row for the "GovernorLaunched" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  governorLaunchedEventFilter(topicValues?: { treasury?: string | Address }): string[] {
    return this.spec.eventTopicFilter("GovernorLaunched", topicValues);
  }
  /**
   * Build a topics filter row for the "QuorumBpsChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  quorumBpsChangedEventFilter(topicValues?: { changed_by?: string | Address }): string[] {
    return this.spec.eventTopicFilter("QuorumBpsChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "ProposalCommented" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  proposalCommentedEventFilter(topicValues?: { proposal_id?: Uint8Array; author?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ProposalCommented", topicValues);
  }
  /**
   * Build a topics filter row for the "ProposalScheduled" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  proposalScheduledEventFilter(topicValues?: { proposal_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("ProposalScheduled", topicValues);
  }
  /**
   * Build a topics filter row for the "QueueDelayChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  queueDelayChangedEventFilter(topicValues?: { changed_by?: string | Address }): string[] {
    return this.spec.eventTopicFilter("QueueDelayChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "VotingDelayChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  votingDelayChangedEventFilter(topicValues?: { changed_by?: string | Address }): string[] {
    return this.spec.eventTopicFilter("VotingDelayChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "GovernorInitialized" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  governorInitializedEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("GovernorInitialized", topicValues);
  }
  /**
   * Build a topics filter row for the "ProposalFastTracked" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  proposalFastTrackedEventFilter(topicValues?: { proposal_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("ProposalFastTracked", topicValues);
  }
  /**
   * Build a topics filter row for the "VotingPeriodChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  votingPeriodChangedEventFilter(topicValues?: { changed_by?: string | Address }): string[] {
    return this.spec.eventTopicFilter("VotingPeriodChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "VetoerNominationCleared" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  vetoerNominationClearedEventFilter(): string[] {
    return this.spec.eventTopicFilter("VetoerNominationCleared");
  }
  /**
   * Build a topics filter row for the "ProposalThresholdChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  proposalThresholdChangedEventFilter(topicValues?: { changed_by?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ProposalThresholdChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "AdminChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  adminChangedEventFilter(topicValues?: { old_admin?: string | Address; new_admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("AdminChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "Migrated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  migratedEventFilter(): string[] {
    return this.spec.eventTopicFilter("Migrated");
  }
  /**
   * Build a topics filter row for the "Upgraded" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  upgradedEventFilter(topicValues?: { from_hash?: Uint8Array; to_hash?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("Upgraded", topicValues);
  }
  /**
   * Build a topics filter row for the "VoteCast" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  voteCastEventFilter(topicValues?: { voter?: string | Address; proposal_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("VoteCast", topicValues);
  }
  /**
   * Build a topics filter row for the "QuorumChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  quorumChangedEventFilter(): string[] {
    return this.spec.eventTopicFilter("QuorumChanged");
  }
  /**
   * Build a topics filter row for the "ProposalCreated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  proposalCreatedEventFilter(topicValues?: { proposal_id?: Uint8Array; proposer?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ProposalCreated", topicValues);
  }
  /**
   * Build a topics filter row for the "ProposalExecuted" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  proposalExecutedEventFilter(topicValues?: { proposal_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("ProposalExecuted", topicValues);
  }
  /**
   * Build a topics filter row for the "ProposalCancelled" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  proposalCancelledEventFilter(topicValues?: { proposal_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("ProposalCancelled", topicValues);
  }
}
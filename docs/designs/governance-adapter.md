# Design: governance adapter (the Governor's vote source)

Status: built. The NQG option (§4a) shipped with contracts 0.6.0; §4a notes what changed in contracts 0.6.1.

This document covers the governance adapter interface and its configuration schema: the interface is documented and exercised with at least one mock governor, and a DAO's configuration for advanced governors is visible in the UI.

The Governor no longer assumes that its voting power is the DAO's NFT. It reads votes from a **vote source**. By default that is the DAO's Token (token-weighted voting). It can instead be an adapter the platform approved, for example a mock in tests, or Neural Quorum Governance (NQG) once an NQG adapter exists. The Token remains the DAO's identity and its membership and auction NFT either way.

Related: [`nqg-compatibility.md`](nqg-compatibility.md) specifies the NQG adapter that plugs into this interface.

## 1. The interface

A vote source implements `common::clients::VoteSourceApi` (`contracts/common/src/clients.rs`):

```rust
fn get_votes_at_checkpoint(e, account: Address, ledger: u32) -> u128; // weight at a past ledger
fn get_total_supply_at_checkpoint(e, ledger: u32) -> u128;           // total at a past ledger
fn get_total_supply(e) -> u128;                                       // total now
fn voting_supply_at_previous_ledger(e) -> u128;                       // total at current - 1
fn decimals(e) -> u32;                                                // decimal places of one vote
```

| Method | Who calls it | Where |
|---|---|---|
| `get_votes_at_checkpoint` | Governor | `propose` (the proposer's weight at `seq - 1`) and `cast_vote` (the voter's weight at the proposal snapshot) |
| `voting_supply_at_previous_ledger` | Governor | `propose`, which fixes the proposal's quorum (`quorum_now`) |
| `get_total_supply_at_checkpoint` | Governor | the `quorum(ledger)` view only |
| `get_total_supply` | Governor, Manager | `set_proposal_threshold` (a threshold above the supply is refused); the Manager's approval probe and its launch check |
| `decimals` | Manager, web | the approval probe; clients display power as `units / 10^decimals`. The Governor never calls it |

The first three methods are OpenZeppelin's `Votes` reads, with the same names and signatures. `voting_supply_at_previous_ledger` is the Token's own extension. That means the Token implements the interface unchanged, except for `decimals`, which nobody asks the Token for.

### Semantics an adapter must keep

1. **Ledger-keyed and past-only.** Every read describes the state at the end of `ledger`. A read at the current or a future ledger panics, as OZ `FutureLookup` does. An adapter with rounds or epochs, as NQG has, maps each ledger to the epoch active at that ledger and keeps its own snapshots for that purpose (`nqg-compatibility.md` §4).
2. **One supply.** `voting_supply_at_previous_ledger()` must equal `get_total_supply_at_checkpoint(current_ledger - 1)`. The Governor fixes a proposal's quorum from the first and weighs each voter with the second (D40). If the two describe different supplies, a proposal could pass a quorum that its own voters never reached.
3. **Unsigned, bounded units.** Weights and supply are `u128`. Clamp anything negative to 0 and scale fixed-point scores to `decimals()`. Thresholds and quorum are stated in these units: a threshold of `1 * 10^9` means a score of 1.0 at 9 decimals.
4. **No delegation contract.** The Governor never calls `delegate` or `get_delegate`. An adapter that has no delegation leaves it out, and the web then hides token delegation for that tribe.
5. **Weights never exceed the supply.** The weights of all voters at a ledger must sum to at most the supply at that ledger. The supermajority fast track ([`supermajority-fast-track.md`](supermajority-fast-track.md)) decides a proposal early once its For votes pass a threshold above half the supply, which is safe only because no later votes can then outweigh them. The Token and the NQG adapter keep this rule.
6. **Membership is checked when the vote is read (NQG, by decision).** The NQG adapter gives a past ledger the power of that ledger's epoch, but only to an account that holds a membership token at the time of the read. So a member removed after a proposal's snapshot (by a `dao_transfer` recall, or a membership passed on by a transfer agent) can't vote on proposals already open, even though rule 1 alone would let them. This is deliberate (December 2026 review, VS-02): a member who has left keeps no say. It never adds power, so rule 5 still holds. The Governor also reads each voter at the ledger before the vote and counts the lower of the two (VS-01), which has the same effect for every source.

**Why `voting_supply_at_previous_ledger` and not `get_total_supply_at_checkpoint(seq - 1)`.** Both give the same number (rule 2). On the Token, though, the checkpoint read binary-searches supply history, and the renewal sweep lets that history archive (D33). `voting_supply_at_previous_ledger` reads only the latest one or two checkpoints, which stay live. Keeping one call for every source means the Governor has a single code path. An adapter implements it as its own previous-ledger lookup; the NQG spec's adapter exposes both.

## 2. Configuration schema

| Where | Field | Values |
|---|---|---|
| Manager `create_dao` | `GovernanceConfig.vote_source: VoteSource` | `Token`, or `Approved(address)` (the DAO's own predicted token is token-weighted), or `Nqg(NqgVoteConfig { source, decimals, activation_delay })`: the Manager deploys the DAO's NQG adapter (§4a) |
| Governor | the OZ token-contract slot, read through `vote_source()` (and OZ `get_token_contract()`) | the token or the adapter |
| `GovernorInitialized` event | `token_contract` | the vote source (the field keeps its OZ name) |
| Read model | `governance.settings.vote_source` | the vote source; equals `dao_id` for a token-weighted tribe (migration 0011) |
| Web draft | `governance.voteSource` | `''` for the token, else the adapter's `C…` address; older drafts are token-weighted |
| CLI (`scripts/deploy-dao.mjs`) | `governance.voteSource`, or `governance.nqg` | an optional approved `C…` address, or `{ source, decimals, activationDelay }` for NQG (the two are exclusive) |

**Storage.** The source sits in the Governor's existing OpenZeppelin token-contract slot. The Manager passes the token, the approved source, or the NQG adapter it just deployed as the constructor's `token_contract` argument. That gives three properties:

- No new key, no constructor change, and no event change, and default tribes store nothing extra (`docs/STORAGE_DIET.md` rule 2).
- OZ's `set_token_contract` refuses a second write, so the source is permanent at no cost.
- Governors already on testnet (0.4.0) hold their token in that slot, so upgraded ones behave exactly as before. There is no storage-version bump and no `migrate` step.

The slot's OZ name now misleads, so the Governor's docs say it. For an adapter tribe `get_token_contract()` returns the adapter, and the membership NFT is found through the Manager or the Treasury. Nothing in the repository read the slot for anything except votes before this change.

## 3. Permanence: why a proposal can't change it

There is no setter, and `migrate()` takes no arguments, so only a platform release (a Manager-registered Governor implementation with an approved upgrade path) could rewrite the slot. That is deliberate:

- The technical plan fixes the governance type at creation.
- A captured majority could switch in a source that grants it permanent control. That removes the minority's exit, which today is selling or leaving before a bad proposal runs.
- Open proposals carry quorums and voter weights from the old source. Switching mid-flight would make their tallies incoherent.

A tribe that needs a different source creates a new tribe.

## 4. Who may name a source: the Manager allowlist

Because the source is permanent and is consulted on every proposal and vote, an unreviewed adapter is a single point of failure for the tribe. If its own admin can rewrite weights, that admin controls the tribe. If its code is swapped for code that panics, the tribe freezes for good: no proposal can pass, not even one to recover the Treasury. So the Manager keeps an allowlist (owner decision, 2026-11-18):

- `approve_vote_source(source, approved, name)`, Manager admin only. Approving probes every read the Governor makes, plus `decimals` (the two checkpoint reads at `seq - 1`), and fails with `InvalidVoteSource` when any of them doesn't answer. Launch reads the source's `get_total_supply` through `try_`, so a source that stops answering fails launch with `InvalidVoteSource`, not a trap. Each call emits `VoteSourceApproved { #[topic] source, approved, name }`. The approval is a persistent `ApprovedVoteSource(source) -> name` record, which `scripts/renew-code-ttl.mjs` renews (with `--vote-source` or the indexer's `manager.vote_sources`).
- `is_vote_source_approved(source)` is the chain's answer.
- `create_dao` refuses an unapproved source with `VoteSourceNotApproved`.
- A source that gives power only to members answers `membership_token()` (`common::clients::GatedVoteSourceApi`; the NQG adapter does). The Manager probes it with `try_`: if it answers, it must name the DAO's own Token (`VoteSourceWrongToken`, 7149) and that Token must have `transfers_locked` (`VoteSourceNeedsLockedToken`, 7150). `create_dao` checks the requested settings and launch checks the Token's current lock, since the launch admin can change it in Setup. A source that doesn't answer is ungated and passes, as the mock does.
- `launch_pending`, which every launch path goes through, re-checks approval and requires the source's `get_total_supply() > 0`, next to the Token's own supply check, which stays. A withdrawn approval therefore stops pending tribes from launching too. An assurance drive in that position fails at its deadline and refunds, as for any other launch-time revert. Tribes already launched keep their source.
- A Governor older than `vote_source()` (0.4.0) is treated as token-weighted at launch.

### 4a. NQG adapters the Manager deploys

An NQG adapter (`contracts/nqg-votes`) belongs to one tribe: it gates by that tribe's Token and is governed by its Treasury. Approving each one by address would put the platform admin in every NQG tribe's creation. So the Manager deploys it instead (owner decision, 2026-12-03):

- `register_implementation("NqgVotes", version, hash)` then `set_current_nqg_votes(hash)`, both Manager admin only. The hash must be registered under `NqgVotes` and not revoked (`ImplementationNotFound`, `InvalidImplementationName`). `current_nqg_votes()` reads it, and `CurrentNqgVotesUpdated` records the change. This is what a platform does once to offer NQG.
- `create_dao` with `VoteSource::Nqg { source, decimals, activation_delay }` refuses an unlocked Token (`VoteSourceNeedsLockedToken`, 7150). It also refuses `decimals` above 18, a delay below 1 day, below the Governor's voting delay plus voting period plus queue delay plus 1 day, or above 30 days, or a `source` that does not answer `get_current_round` (`InvalidNqgConfig`, 7151), and refuses when no `NqgVotes` implementation is current (`CurrentImplementationsNotSet`). Otherwise it deploys the adapter at `predict_vote_adapter(deployer, nonce)` with `(source, token, treasury, decimals, activation_delay, token_name)` and emits `NqgVotesDeployed { #[topic] token_address, adapter, source, wasm_hash }`.
- Launch accepts a source that is approved **or** is an NQG adapter for this tribe: it runs a registered, non-revoked `NqgVotes` implementation, as the host reports its code (`executable()`), and its `admin()` is the tribe's Treasury. The admin check means a hand-deployed adapter with another admin, approved and then withdrawn, can't launch on its code alone (e2e `launch_refuses_nqg_code_with_another_admin`). The membership-gate check and the nonzero total still apply. Revoking the `NqgVotes` hash therefore stops new NQG tribes and pending ones, just as a withdrawn approval does. Tribes already launched keep their adapter.
- What members trust is the NQG contract (`source`), whose admin sets every score. The Manager doesn't vet it. The create flow names it, with its current round and how many accounts it scored, before the founder signs. SCF's NQG contract has no view of its admin, so the create flow says that the contract's administrator sets every score instead of naming them (nqg-compatibility.md §7).

**Changed in contracts 0.6.1.** Two deliberate changes, recorded here because code cites this section:

- `create_dao` now refuses an `activation_delay` below 1 day, or below the Governor's voting delay plus voting period plus queue delay plus 1 day (`InvalidNqgConfig`, 7151), as the second bullet above says. In 0.6.0 only the 30-day upper bound applied.
- `open_assurance` refuses a drive for an NQG tribe whose adapter has no voting power yet unless the deadline is later than now plus the adapter's `activation_delay` plus 1 day (`NqgDriveTooShort`, 7154), so a drive that is Met can still launch.

Error codes are listed in [SECURITY_MODEL](../SECURITY_MODEL.md#error-codes).

**Approval policy.** Approval names an address, not the code behind it. Approve only sources that meet three conditions:

1. No single party can rewrite weights arbitrarily.
2. Upgrades, if any, are gated by this Manager or by the tribe itself (its Treasury as admin).
3. The renewal story is known (§6).

The mock adapter is approved on testnet and local networks only, never on mainnet.

## 5. Writing an adapter

The reference implementation is [`contracts/vote-adapter-mock`](../../contracts/vote-adapter-mock). It holds admin-set weights with `(ledger, votes)` checkpoints per account and in total, overwriting within a ledger.

Checklist:

1. Implement the five methods with the exact signatures in §1. A `#[contractimpl]` with those names is enough, and no trait import is needed.
2. Keep ledger-keyed snapshots: a past ledger must always read the same value afterwards.
3. Meet the one-supply invariant (§1, rule 2), and test that `governor.quorum_now` equals `governor.quorum(snapshot)` when weights change in the same ledger and across ledgers (`governor` tests `adapter_quorum_matches_the_snapshot_*`).
4. Return `u128` units at your `decimals()`.
5. Make the admin the tribe's Treasury, or have none, so that configuration changes go through proposals.
6. Keep your own storage alive (§6), or document who renews it.
7. Get it approved by the Manager admin, then create tribes with `vote_source: Approved(address)`. An NQG tribe doesn't need this step: the Manager deploys its adapter (§4a).

Tests that drive the interface end to end: the `governor` tests `adapter_*`, the `manager` tests `*vote_source*`, and `contracts/e2e/src/vote_adapter.rs`, where a tribe is created through the Manager on the built WASMs with the mock as its source and passes and executes a proposal on adapter weights alone.

## 6. Renewal

The DAO sweep (`lib/chain-reads/renewal.ts`) renews the adapter's **instance**, read from the Governor's token-contract slot, together with the DAO's own keys. Code and the `ApprovedVoteSource` record are platform state (`renew-code-ttl.mjs`). An adapter's per-voter and epoch storage is the adapter's own concern. A shared adapter serving many tribes is renewed by whoever runs it, and a per-tribe adapter may expose `renewal_keys(cursor, limit)` like an external module. For NQG this means keeping the active epoch and the previous one alive (`nqg-compatibility.md` §4.3). A tribe's own NQG adapter is the exception: the sweep reads its checkpoint count and renews its two latest checkpoints, their epochs, and members' power ([TTL economics](../TTL_ECONOMICS.md#nqg-vote-adapter)).

## 7. Flow

```
create_dao(GovernanceConfig { vote_source })
  │  Token, or Approved(predicted token) ──────► token-weighted
  │  Approved(adapter): is_vote_source_approved? ─no─► VoteSourceNotApproved
  │  Nqg { … } ──────────────────────────────────► deploy the tribe's adapter (§4a)
  ▼
Governor __constructor(…, token_contract = vote_source, …)   (OZ slot, set once)
  ▼
launch_pending:  token.total_supply() > 0
                 and, for an adapter: still approved and get_total_supply() > 0
  ▼
propose   ─► votes(e).get_votes_at_checkpoint(proposer, seq - 1) ≥ threshold
          ─► quorum = ceil(votes(e).voting_supply_at_previous_ledger() × bps)
cast_vote ─► votes(e).get_votes_at_checkpoint(voter, snapshot) > 0
                │
                ▼ VoteSourceClient
         Token (default)  │  approved adapter (mock, NQG)
```

## 8. Web

- **Create flow, Voting step.** "How are votes counted?" offers **Token-weighted** (the default) and **Neural Quorum Governance (NQG)**. NQG can be chosen for locked memberships once the Manager has a current `NqgVotes` implementation; until then it is shown disabled with "Coming once NQG is available on this network." When the Manager has approved sources, Advanced settings lists them. The list comes from the indexer's `manager.vote_sources` and is re-checked with `is_vote_source_approved`; when nothing is approved, nothing is shown. Choosing a source shows that it is permanent, and Review names it. The `create_dao` simulation re-checks approval before signing.
- **Governance page.** A "How votes are counted" card reads `governor.vote_source()`.
- **Voting power.** `useVoteSource` feeds voting power, proposal eligibility, the vote panel, the you sheet, the membership card, and the member pages. They read the source and format by its `decimals()`, and token delegation is hidden for adapter tribes. Only a Governor without `vote_source()` counts as token-weighted: any other read failure is an error, and delegation stays hidden until the source is known. The create flow takes the proposal threshold in whole votes and scales it by the chosen source's `decimals()`. The create flow offers NQG only on locked Tokens, once the Manager has a current `NqgVotes` implementation, and sends `Nqg { source, decimals: 9, activation_delay }`. The launch checklist reads the source's `get_total_supply` and, while it is zero, offers **Bring in scores**: the keeper's sync run from the founder's wallet (`apps/web/src/lib/nqg-sync.ts`), stopping at the activation delay. After launch, the vote source card on Manage → Voting rules offers the same for each new NQG round. Showing the epoch's age is left for later.

## 9. Rollout (record)

Carried out by [the contracts 0.6.0 plan](../plans/release-dev-contracts-0.6.0.md).

The Governor's constructor is unchanged, but `GovernanceConfig` changes its XDR, so the web app and the Manager must match:

1. Apply migration 0011 to the read model before the new web app goes out (its Prisma views read `vote_source` and `manager.vote_sources`). Redeploy the Goldsky pipeline, whose decoder now names `VoteSourceApproved`'s topic.
2. Pause the factory (`pause_factory`). Upgrade the Manager, register and make current the new Governor WASM, and deploy the web app. Then unpause.
3. Upgrade existing tribes' Governors by proposal whenever convenient. They stay token-weighted.
4. To demo an adapter tribe: deploy `vote_adapter_mock` (testnet only), approve it, and create a tribe that picks it under Advanced settings.

**The NQG option (`VoteSource::Nqg`).** It changes `GovernanceConfig` again: `vote_source` goes from `Option<Address>` to the `VoteSource` enum. The web app, `scripts/deploy-dao.mjs`, and the Manager must again ship together, behind a paused factory. The Manager adds an instance key (`CurrentNqgVotesWasm`) that old data simply lacks, so there is no storage-version bump. To offer NQG, the release then uploads `nqg_votes.wasm`, runs `register_implementation("NqgVotes", …)` and `set_current_nqg_votes`, and adds `nqg_votes` to the release manifests (`releases/contracts.json`, `releases/hashes.json`). Until it does, NQG tribes are refused with `CurrentImplementationsNotSet`, and nothing else changes. `scripts/nqg-demo.mjs` does these steps on a throwaway testnet Manager.

## 10. Follow-ups

- **The NQG adapter** is built: [`contracts/nqg-votes`](../../contracts/nqg-votes/README.md) (`nqg-compatibility.md` §4). The create flow offers it (§9), the app syncs it, the DAO sweep renews its epochs and members' power, and the keeper's Vercel Cron job (`/api/cron/nqg-keeper`, or `nqg-keeper.mjs all` by hand) brings in new rounds on a schedule ([monitoring](../MONITORING.md#maintenance-and-investigation)).
- **Approval by code hash** is done for NQG: the Manager deploys each tribe's adapter from the current `NqgVotes` implementation (§4a). Other adapter kinds still need an address approval.

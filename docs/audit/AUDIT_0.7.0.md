# Internal audit 0.7.0

An internal security review of the Soroban contracts on `dev` at commit `8fff8847` (5 December 2026), before
contracts 0.7.0 are tagged. 0.7.0 moves OpenZeppelin `stellar-contracts` from `fbfde38` to `v0.8.0` and
soroban-sdk from 27.0.6 to 28.0.0 ([dev plan](../plans/release-dev-contracts-0.7.0.md), [OpenZeppelin
pin](../OPENZEPPELIN_PIN.md)). It follows the method of the internal audit of `contracts-0.6.0` (audit 0.6.0,
[fixes](README.md#audit-060-fixes)): every invariant and state machine in this folder checked against the
code, each finding with a severity, a location, a failure scenario, and a fix, proved by a failing test where
one can be written.

This is an internal review, not an external audit. It does not certify a deployment.

## Summary

| Severity | Count | Findings |
| --- | --- | --- |
| Critical | 0 | |
| High | 0 | |
| Medium | 1 | NQG-01 |
| Low | 5 | GOV-01, MKT-01, MGR-01, NQG-02, SDK-01 |
| Informational | 7 | GOV-02, TOK-01, TRS-01, MGR-02, COM-01, NQG-03, SDK-02 |

No finding comes from the OpenZeppelin or soroban-sdk move itself: the library change is behaviour-preserving
for the contracts, and the SDK changes are handled. NQG-01, GOV-01, MKT-01, MGR-01, NQG-02 and the
informational items other than SDK-02 are in code that 0.6.1 already runs. SDK-01 is a protocol 28 change that
applies to deployed code as much as to 0.7.0.

Fixed in the code before the tag: NQG-01 ([pull request 210](https://github.com/BuilderOSS/builder-stellar/pull/210)), GOV-01, GOV-02, TOK-01, MKT-01 and SDK-02 ([pull request 212](https://github.com/BuilderOSS/builder-stellar/pull/212)). The
others are documented as accepted behaviour (this PR): [KI-26](KNOWN_ISSUES.md#ki-26-a-bad-nqg-epoch-must-be-stopped-before-it-activates),
[KI-27](KNOWN_ISSUES.md#ki-27-nqg-membership-is-checked-at-staging-and-at-read-time-not-continuously),
[KI-11](KNOWN_ISSUES.md#ki-11-manager-admin-trust), [KI-25](KNOWN_ISSUES.md#ki-25-revoking-code-a-drive-frozen-dao-runs-ends-the-drive-in-refunds),
[KI-07](KNOWN_ISSUES.md#ki-07-opaque-upgrade-hashes-and-authorisation-trees), and the new
[KI-32](KNOWN_ISSUES.md#ki-32-executable-references-look-like-wasm-code) and
[KI-33](KNOWN_ISSUES.md#ki-33-contract-arguments-ignore-unknown-fields).

**Ready to tag?** Once both fix pull requests are merged, `releases/hashes.json` is rebuilt in the container,
and the full suite passes on that commit, 0.7.0 has no open finding above Low. The fixes change the Governor,
Token, Marketplace and NqgVotes hashes, so the tag must come after them
([dev plan](../plans/release-dev-contracts-0.7.0.md#phase-2-tag-approval)).

## Scope

All nine contracts in `contracts/` (Manager, Token, Governor, Treasury, Metadata, Auction, Marketplace,
ClaimMinter, NqgVotes), `contracts/common`, `vote-adapter-mock` (only whether it can be accepted where it
matters), the calls between them, and the OpenZeppelin modules they call, at `v0.8.0` (`ddc327e`). The indexer
(`packages/goldsky`), the read model (`db/`), and the app were read only where a contract change reaches them
(events, error codes, code-hash checks).

From `contracts-0.6.1` the contract source changes only in the SDK 28 deploy and update calls (Manager,
`common::upgrade`), `Base::mint` (Token), `sparse = false` on `AuctionSettled` and `ListOpened`, and comments.
The review covered the whole source, not only that diff.

## Medium

### NQG-01: a round the DAO rejected can be copied straight back

**Location.** `contracts/nqg-votes/src/contract.rs`: `abandon_epoch` and `drop_pending` record nothing about the
rejected round; `open_epoch` compares NQG's round only with `LastRound`, which only `activate` sets.
`scripts/nqg-keeper.mjs` reopens the current round after an abandon.

**Scenario.** NQG publishes a bad round R (the last activated round is R-1). Anyone opens and stages it. The DAO
passes a proposal that calls `abandon_epoch`, its documented defence ([KI-26](KNOWN_ISSUES.md#ki-26-a-bad-nqg-epoch-must-be-stopped-before-it-activates)).
In the same or the next ledger, anyone, or the project's own keeper on its schedule, calls `open_epoch(false)`:
R is still newer than R-1 and nothing is pending, so the same round stages again with a new `activates_at`. The
DAO must pass another proposal within each `activation_delay`, which the Manager sizes at the Governor's cycle
plus one day. One missed quorum and the round it rejected activates, permissionlessly.

**Fix.** The admin's `abandon_epoch` records the epoch's round as rejected (`RejectedRound`); `open_epoch`
without `restage` refuses that round or an older one (`RoundNotNewer`, which the keeper already reads as "up to
date"). The admin can still restage it on purpose, and `set_source` forgets it with `LastRound`. Test:
`a_round_the_admin_abandoned_is_not_reopened_without_the_admin` fails before the fix (the reopen returns a new
epoch id) and passes after it; `only_the_admins_abandon_rejects_a_round`.

**Status.** Fixed in [pull request 210](https://github.com/BuilderOSS/builder-stellar/pull/210), for adapters deployed from 0.7.0. Adapters cannot be upgraded, so an NQG tribe
created before 0.7.0 keeps the behaviour; KI-26 says how such a tribe rejects a round lastingly (two
`set_source` proposals).

## Low

### GOV-01: execution of a threshold change can be blocked by shrinking the voting supply

**Location.** `contracts/governor/src/contract.rs` `set_proposal_threshold`: the check against
`voting_supply_at_previous_ledger()` runs when the proposal executes, not when it is proposed.

**Scenario.** Supply 4; a proposal to set the threshold to 4 passes and is queued. A holder lists a token on the
Marketplace or sends it to the Treasury (both custody, so no votes): supply 3. Every `treasury.execute` now fails
with `InvalidProposalThreshold` (7502) until the proposal expires. The check gives no protection: `propose`
already caps the threshold at the snapshot supply, so a threshold above the supply cannot lock governance.

**Fix.** The supply comparison is removed; the nonzero check stays. Test:
`a_threshold_change_is_not_blocked_by_shrinking_the_supply`.

**Status.** Fixed in [pull request 212](https://github.com/BuilderOSS/builder-stellar/pull/212). KI-02 and INV-17 updated.

### MKT-01: one `sweep_pool` call walks every empty stock page

**Location.** `contracts/marketplace/src/contract.rs` `sweep_pool`: the outer loop stops at `MAX_SWEEP` moved
tokens or no pages, but an empty page moves nothing and still costs a read and a removal.

**Scenario.** A large pool sells out from the front (the app buys from the first non-empty page). After it
closes, the last sweep call must remove every empty page in one transaction. Past about 180 empty pages (some
11,500 tokens sold from one pool) it exceeds the 200 write entries a transaction may have, on every retry. The
last unsold tokens stay in the Marketplace, the pool holds one of the eight open-pool slots for good,
`recover_token` fails with `PoolOpen`, and the Marketplace can never be unregistered (`ModuleHoldsTokens`).

**Fix.** A call visits at most `MAX_SWEEP_PAGES` (25) pages, empty or not, and returns the pages left, so the
sweep always progresses. Test: `a_sweep_visits_a_bounded_number_of_pages`.

**Status.** Fixed in [pull request 212](https://github.com/BuilderOSS/builder-stellar/pull/212).

### MGR-01: withdrawing a vote source ends every open drive that uses it

**Location.** `contracts/manager/src/contract.rs` `check_launchable`, called by `launch_when_ready`;
`approve_vote_source(_, false, _)`; `is_nqg_adapter`.

**Scenario.** A DAO with an approved vote source, or an NQG adapter, opens a drive, which freezes it. The drive is
Met. The Manager admin withdraws the source, or revokes the `NqgVotes` hash the adapter runs. `launch_when_ready`
fails with `VoteSourceNotApproved`, nothing can be changed, and the drive ends in refunds at its deadline.

**Assessment.** Within the Manager admin's trust ([KI-11](KNOWN_ISSUES.md#ki-11-manager-admin-trust)), and no funds
are lost, but the docs listed only pausing and revoking a module's code as ways for the admin to end a drive. A
platform-wide withdrawal, for example of a compromised source, should stop launches, so the behaviour is kept.

**Status.** Documented in KI-11 and KI-25, and in SECURITY_MODEL's Manager admin trust.

### NQG-02: before launch, an unwanted pending epoch cannot be dropped

**Location.** `contracts/nqg-votes/src/contract.rs` `open_epoch` (a restage over a pending epoch needs the admin)
and `abandon_epoch` (the admin, unless the epoch is empty or NQG changed). The admin is the Treasury, which cannot
act before launch.

**Scenario.** During a drive, anyone opens and stages a restage. Members who claim afterwards are not in it, and
nobody can drop or replace it until it activates, at least `activation_delay` later. A Met drive launches
permissionlessly, so the latest claimers can reach launch with no voting power; after launch, scoring them
needs a restage proposal decided by the members already scored.

**Assessment.** The same happens without an attacker when launch comes before a restage activates. Letting the
launch admin restage before launch would need the adapter to learn the launch admin, and adapters cannot be
upgraded. Kept and documented.

**Status.** Documented in KI-27.

### SDK-01: executable references look like Wasm code

**Location.** Every `Address::executable()` check: `manager/src/contract.rs` `is_nqg_adapter`,
`require_active_code`, `require_drive_code`; `token/src/contract.rs` `register_module`.

**Behaviour.** Protocol 28 (CAP-85, soroban-sdk 28) adds executable references: a contract whose code is read,
on each call, from a persistent entry another contract owns, which that owner can point at new code at any time.
`executable()` resolves the reference and returns `Executable::Wasm(hash)`, the same as for a contract with its
own code. A contract cannot tell the two apart. This is host behaviour, so it applies to 0.6.1 contracts on chain
as soon as the network runs protocol 28.

**Assessment.** The Manager pins code only on contracts it deployed itself with `ContractExecutable::Wasm`, which
upgrade only along approved paths that also install plain Wasm, so a reference cannot get in there. The one
outside address the Manager trusts by its code is a vote source: `approve_vote_source` is the Manager admin's
judgement, and a reference-backed source could pass a hash check and be repointed after approval. The app's
drive check reads the instance entry and accepts only plain Wasm (`apps/web/src/lib/minter/drive-code.ts`).

**Status.** Documented as [KI-32](KNOWN_ISSUES.md#ki-32-executable-references-look-like-wasm-code): before
approving a vote source, check its ledger instance entry and require `ContractExecutable::Wasm`.

## Informational

- **GOV-02: `HasVoted` TTL at 4-second ledgers.** `HAS_VOTED_TTL` (31 days of 5-second ledgers) was asserted only
  for 5-second ledgers; at 4 seconds it covers about 24.8 days, less than the 30-day maximum voting period, which
  broke INV-42 as stated (an archived record is restored, never read as absent, so no double vote). Fixed in
  [pull request 212](https://github.com/BuilderOSS/builder-stellar/pull/212): 38 days, asserted at 4 seconds as the proposal TTLs are.
- **TOK-01: transfer agents were not frozen at handoff.** `set_transfer_agent` used `require_registrar`, not
  `require_registry_open`, so between handoff and launch the Manager could still change transfer agents. Only new
  Manager code could reach it (KI-11), but it contradicted INV-12 and the HandedOff row in
  [STATE_MACHINES.md](STATE_MACHINES.md). Fixed in [pull request 212](https://github.com/BuilderOSS/builder-stellar/pull/212).
- **TRS-01: authorisation trees may carry unknown fields.** Under soroban-sdk 28 an `AuthNode` map with extra keys
  decodes with them dropped. They are part of the proposal id and shown to voters, but have no effect. Front ends
  should decode trees against the contract spec and flag unknown keys ([KI-07](KNOWN_ISSUES.md#ki-07-opaque-upgrade-hashes-and-authorisation-trees),
  [KI-33](KNOWN_ISSUES.md#ki-33-contract-arguments-ignore-unknown-fields)).
- **MGR-02: Manager arguments ignore unknown fields.** No argument struct the contracts take has an `Option`
  field, so a missing field still fails; an extra field is dropped silently. A newer client sending a field an
  older Manager does not know gets no error ([KI-33](KNOWN_ISSUES.md#ki-33-contract-arguments-ignore-unknown-fields)).
- **COM-01: an approval made while a notice reduction is pending gets the reduced notice.** `notice_passed` uses
  the notice in force when it is checked. The reduction itself waited out the old notice and was public, and the
  public-network floor still applies, so INV-21 holds as written. Documented in
  [SECURITY_MODEL.md](../SECURITY_MODEL.md#known-limitations) (Manager admin trust).
- **NQG-03: the NQG membership gate uses the raw balance.** An NQG-scored Treasury or non-voting module would get
  power that counts in the total. The Governor refuses the Treasury as voter and proposer, modules cannot sign, and
  NQG's operator is trusted. INV-02 now says it holds for the Token as vote source.
- **SDK-02: `scripts/e2e-testnet.mjs` expected error 5008.** After 0.7.0 `ProposalAlreadyExecuted` is 4208. Fixed in
  [pull request 212](https://github.com/BuilderOSS/builder-stellar/pull/212) (either code).

## Checks after the dependency move

**OpenZeppelin `fbfde38` to `v0.8.0`**, read from the upstream source of both commits:

- `governor`: the `GovernorError` renumbering (5000-5023 to 4200-4223) is the only code change; storage keys and
  `ProposalState` numbering unchanged, so stored 0.6.1 proposals decode. No contract matches on a numeric
  library code; the Governor's Treasury check filters on `ScErrorType::Contract`. The app maps both numberings
  (`apps/web/src/lib/contract-errors.ts`).
- `non_fungible`: `Base::mint` is byte for byte the old `sequential_mint` (counter, `update`, `Mint` event);
  `mint_with_id` is unused. `get_approved` now checks the owner first, which the Token's `get_approved` already did,
  and `transfer_from` fails with the same `NonExistentToken` for a missing token. Storage keys and events
  unchanged.
- `votes`, `pausable`, and the macros: comments only.
- Every OpenZeppelin `v0.8.0` error code (100-412, 1000-6001 ranges) is outside the project's 7000-7999 blocks
  (INV-32).

**soroban-sdk 28**, read from its source and migration notes:

- `contracttype` unpacking: absent keys become void, which only `Option`, `()` and `Val` fields accept; extra keys
  are dropped. No argument struct the contracts take has an `Option`, `()` or `Val` field, so no check can be
  skipped by leaving a field out; extra fields are inert (MGR-02, TRS-01). Stored structs are written in full and
  their layout is unchanged since 0.6.1; the stored `Option` fields (`DaoAddresses`, `DaoWasmHashes`, `PendingDao`,
  `AuctionState`) are always written.
- Events: map-format events drop void fields. Only `AuctionSettled.winner` and `ListOpened.assurance` have
  top-level `Option` fields, and both keep `sparse = false`. OpenZeppelin's `DelegateChanged` drops
  `from_delegate` on a first delegation; the indexer reads it by key (`pick`) and the views by `->>`, which read a
  missing key as empty. Nested structs in events (`DaoCreated.modules`) are packed in full.
- `deploy_contract(ContractExecutable::Wasm(..))` and `update_current_contract(ContractExecutable::Wasm(..))` call
  the same host functions as `deploy_v2` and `update_current_contract_wasm`. Salts, auth, and the predicted
  addresses are unchanged.
- Spec shaking: the built Token is 60,660 bytes, under the 128 KiB limit.
- No contract takes a raw `Val` and uses it as a storage key, so an `ExecutableTag` value passed in cannot collide
  with an executable reference entry.

**The upgrade path.** Every module and the Manager stay on storage version 1, as they have been since before
0.4.0, so no path needs `migrate()`. `release_0_7_0.rs` replays the release from the 0.6.1 code both networks run.
`release_0_5_0.rs`, `release_0_6_0.rs` and `release_0_6_1.rs` upgrade their fixtures (production's Governor and
Metadata 0.4.0, dev's 0.4.0 and 0.6.0 modules) to this checkout's build, so the direct paths from 0.4.0 and 0.6.0
to 0.7.0 are rehearsed too. Interfaces are unchanged, and only the Governor's library error numbers differ, so a
tribe with some modules on 0.6.1 and others on 0.7.0 works in either order; Treasury before Governor still applies
only to the Governor's `check_actions` call, which both releases have.

**The 0.6.0 and 0.6.1 fixes** still hold: each has its tests in the suite, which passes on this commit with the
WASMs built (`stellar contract build`, then `cargo test --locked`).

## Checked and sound

Each invariant in [INVARIANTS.md](INVARIANTS.md) and each transition in [STATE_MACHINES.md](STATE_MACHINES.md) was
checked against the code. Apart from the findings above, they match:

- **Votes and supply (INV-01 to INV-04):** voting units move only in `move_token`, `mint` and `batch_mint`;
  custody holds no units and cannot be delegated to; the quorum is stored at `propose` and votes are read at the
  ledger before it; one vote per account, cancel only by the proposer before any vote.
- **Minting (INV-05 to INV-07, INV-38):** allowances, the registry, custody entry, and the batch budget.
- **Authority and lifecycle (INV-08 to INV-14):** one admin, two-step handover for the Manager, one-shot launch,
  all-or-nothing launch, Live-only entry points, the handoff freeze (TOK-01 aside), the launch checks, and the
  factory pause.
- **Governance (INV-15 to INV-19, INV-34, INV-42, INV-43):** execution only through the Treasury once, self-call
  allowlist and authorisation trees (depth 4, 16 nodes, no `consume`), threshold and parameter bounds, expiry,
  recovery proposals, and `propose` applying the Treasury's rules.
- **Upgrades (INV-20, INV-21, INV-36, INV-37, INV-40, INV-41):** approved paths by name, revocation, the stored
  `from` check, the Manager's notice from the later of approval and announcement, the layout check on every
  state-changing entry point, drive code, notice bounds, and one-step migrations.
- **Escrow and payments (INV-22 to INV-29, INV-35, INV-39, INV-44, INV-45):** drive escrow, release or refund but
  never both, claims, recovery upgrades, auction settlement and parked refunds, listings and their 180-day cap,
  pools (MKT-01 aside), Stellar Asset Contract checks, the uncapped extension, and sale gates checked on entry.
- **Other (INV-30 to INV-33):** membership switches and transfer agents, slugs, unique error codes, and namespaced
  keys with their TTLs.
- **Manager:** salts (creator strkey, nonce, distinct labels) and deployments only through
  `with_current_contract`; auth on every entry point from the stored launch admin, not an argument;
  `recover_claims` timing.
- **Metadata:** every stored string is checked for JSON-breaking characters and URL schemes; the mint hook cannot
  block a mint; every loop is bounded.
- **NQG adapter:** epoch transitions, round monotonicity, checkpoint search at and between checkpoints, the snapshot
  at the ledger before a proposal, and score scaling.

## Doc corrections made with this report

The fix pull requests correct the sweep docs (MKT-01), the threshold rule (GOV-01), and `designs/nqg-compatibility.md` (no `allow_same_round` parameter exists; a rolled-back round is always refused). This report's pull request corrects:

- `STATE_MACHINES.md`: the Create row also refuses a slug held by another DAO's open drive; the claim row refuses a
  zero leaf amount.
- `SECURITY_MODEL.md`: an NQG source is any contract answering `get_current_round`, whose admin is the trust root.
- `contracts/manager/README.md`: `upgrade_manager` needs the latest pointer and the notice.
- KI-25: withdrawing a vote source, or revoking the `NqgVotes` code an adapter runs, also ends a drive (MGR-01).
- `contracts/governor/README.md`: the voting supply excludes every non-voting module.
- `metadata/src/json.rs`: the token name is checked when the URI is rendered.
- KI-01: a permissionless `treasury.execute` of a mint or `regenerate` proposal is another caller-triggered mint.

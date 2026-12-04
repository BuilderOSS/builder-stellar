# Release plan: contracts 0.6.0 on dev.tribes.build

Status: **phases 1 to 5 done on 2026-12-04; phase 6 (the proof) replaced by the 0.6.1 plan's phase 6**
(`docs/plans/release-dev-contracts-0.6.1.md`). dev.tribes.build runs `dev` @ `5b23d99c` on the
dev Manager (`CDZOPJBW…26RTYY`), now 0.6.0. Records: `deploys/dev-release-0.6.0/`. Every step marked **(approval)** is
outward-facing and waits for an explicit go-ahead at the time it runs. tribes.build is unchanged until release 2
(`docs/plans/release-main-2.md`), which waits for contracts 0.6.1 on dev.tribes.build.

## What ships

Every contract change on `dev` since the dev Manager's code (`185983e7`, all eight contracts 0.4.0), plus the
NQG pull requests #154, #156, #158 and #159, which merge with this release (see "Cut-over"). All eight contracts change,
and one is new.

| Contract | dev today | Main changes |
| --- | --- | --- |
| Manager | `ab1d0d17…` (0.4.0) | **`create_dao`'s vote source argument changes** (`Option<Address>` becomes the `VoteSource` enum: `Token`, `Approved`, `Nqg`), and the Manager deploys a tribe's NQG adapter. Payment-asset checks in `create_dao`, `create_module` and `open_assurance`. Launch checks each contract's code, and that a membership-gated vote source gates by the tribe's own locked token. A drive opens only on current or announced ClaimMinter code. Recovery upgrades wait out the upgrade notice. A storage-layout gate with `storage_version` and `migrate`. New errors 7146 to 7151 |
| Governor | `8bc3a922…` (0.4.0) | Proposal threshold capped at the voting supply, and `votes_needed_to_propose()`. Proposal lifetime covers the queue window. `consume` refused as an action. Mint-event estimate at `propose`. Storage-layout gate with recovery proposals |
| Treasury | `597a9e04…` (0.4.0) | Storage-layout gate with recovery proposals. `consume` refused |
| Token | `3f36abc9…` (0.4.0) | A module can't be unregistered while it holds tokens (7222). Only a non-voting module takes tokens into its own custody. Storage-layout gate |
| Auction | `8130c851…` (0.4.0) | Stellar Asset Contract check. Settles and pauses when its allowance is cut. `recover_token`. Private sales: `set_gate`, and `create_bid` takes a proof. Storage-layout gate |
| Marketplace | `f28ebc99…` (0.4.0) | Stellar Asset Contract check. `recover_token`, `return_listing`. Private sales: a gate per pool and one for resales, and `buy_from_pool` and `buy` take a proof. Storage-layout gate |
| ClaimMinter | `e1c18db9…` (0.4.0) | `close_list` and `ListClosed`. Assurance threshold checked against the list total. Storage-layout gate with a `migrate` anyone may run |
| Metadata | `a378c228…` (0.4.0) | Storage-layout gate. Rustdoc and property tests |
| **NqgVotes** (new) | none | The NQG vote adapter (`contracts/nqg-votes`). Not a module: the Manager deploys one per NQG tribe from the code `set_current_nqg_votes` names |

**No storage layout changes:** every module stays on storage version 1, so there is no `migrate()` step.

**One Manager argument change.** After the Manager upgrade, a client still sending `vote_source` as
`Option<Address>` is refused, and before it, a client sending the enum is refused
(`release_0_6_0.rs` checks the first). The web app that sends the enum is #154 onwards, so the web deploy
and the Manager upgrade happen together (see "Cut-over").

Already live on `dev`: the web app with fallbacks for the 0.4.0 modules (private sales builds old modules
from their on-chain spec). Migrations 0012 to 0017 must be on the Neon `dev` branch (phase 4 checks).

## Decisions

1. **Versions:** all nine contracts 0.6.0 in `releases/contracts.json`, NqgVotes (`nqg_votes`) included.
   Versions are registry labels. The dev Manager records today's hashes as 0.4.0, and records are write-once.
2. **Release everything merged**, NQG and private sales included, as one release.
3. **Announce every module as latest**, so each dev tribe sees the upgrades in Manage → Contract upgrades.
   Set all seven as current for new tribes, and NqgVotes as current for NQG tribes.
4. **Proof tribes:** upgrade one launched dev tribe we run ourselves, by proposal, and create one NQG tribe.
5. **Leave out the `e2e-w16` fixture**, which runs Metadata 0.4.1 on storage version 2. The new Metadata is
   on storage version 1, so no path from `d243d792…` is approved.
6. **Tag the release PR's head commit**, not a merge commit, so the Manager's first run and its notice
   happen before anything merges (see "Cut-over").

## Phase 1: prepare (this PR, stacked on #159)

1. All nine contracts set to 0.6.0 in `releases/contracts.json`. Release notes for members in
   `apps/web/src/lib/release-notes.ts`, and the changelog.
2. The dev Manager's deployed WASM in `contracts/e2e/fixtures/` (read-only), recorded in its README.
3. `contracts/e2e/src/release_0_6_0.rs` replays the release against the deployed code:
   - the Manager upgrade, refused before its 720-ledger notice and done after it;
   - stored tribes and slugs still read;
   - all seven modules registered, approved and made current;
   - a tribe in setup upgrades directly, then launches;
   - a live tribe upgrades every module but the Treasury in one proposal, then the Treasury in a second one;
   - the new behaviour works afterwards (for example, `votes_needed_to_propose`);
   - a client sending the old vote source argument is refused, and a new tribe is created on the new code;
   - NqgVotes is registered and made current, and an NQG tribe is created, brings a round in and launches.
4. `scripts/register-nqg-votes.mjs` registers NqgVotes and sets it current, with the upload script's
   provenance checks. `scripts/renew-code-ttl.mjs` renews the current NqgVotes code.
5. The release built in the pinned container: `node scripts/build-wasm.mjs --write-hashes`. Then
   `releases/hashes.json` committed.

## Phase 2: tag (approval)

Once #154 to #159 and this PR are reviewed and green, push the tag `contracts-0.6.0` on this PR's head commit.
The Contract release build workflow rebuilds the tag twice and fails unless both builds match
`releases/hashes.json`. `scripts/upgrade-contract.mjs` refuses to upload from anything but a pushed release tag.
The commit stays in `dev`'s history when the PRs merge with merge commits.

## Phase 3: record the dev Manager's state (read-only)

`current_implementations`, the latest pointers, `upgrade_delay`, and every dev tribe's module hashes
(each module's `version()`), saved to `deploys/dev-release-0.6.0/pre-release-state.json` as the rollback
reference.

## Phase 4: database and indexer (approval)

1. Check that migrations 0012 to 0017 are on the Neon `dev` branch, and apply any that are missing with
   `./db/migrate.sh` and `./db/grant-permissions.sh` (owner URL, direct host).
2. Apply the dev pipeline in place, from `packages/goldsky`:
   `GOLDSKY_ENV_FILE=dev.env ./scripts/deploy.sh deploy`. It adds the new events, so no replay is needed.

## Phase 5: contracts on the dev Manager (testnet-admin, each step an **approval**)

All runs from the `contracts-0.6.0` tag, with `WASM_DIR=target/wasm-build/<built-commit>/wasm`.

1. Manager 0.6.0, first run: uploads, registers, approves and announces, and prints the ledger its notice ends.
   Nothing changes for dev.tribes.build yet.
   `LEGACY_MANAGER_VERSION=0.4.0 DEPLOY_IDENTITY=testnet-admin node scripts/upgrade-contract.mjs manager configs/testnet-dev-manager.json ab1d0d172f65f47cdcb2e11391e34745a65ec9635f735df9e9a06289ffb7d853`
2. Wait out the 720-ledger notice (about an hour).
3. **Cut-over**, back to back:
   1. Merge #154, #156, #158, #159 and this PR into `dev`, in stack order, with merge commits. dev.tribes.build
      starts building the new web app.
   2. Once the dev build is live, the Manager's second run (the same command) upgrades it.
   Between the two, creating a tribe on dev.tribes.build fails; everything else keeps working.
4. Each module, with a launched dev tribe's config, from its current hash. The script uploads, registers and
   approves, and writes a proposal payload, but sends nothing to the tribe.
5. `set_latest_implementation` for all seven module names, then `set_current_implementations` with the seven
   module hashes.
6. NqgVotes: `DEPLOY_IDENTITY=testnet-admin node scripts/register-nqg-votes.mjs configs/testnet-dev-manager.json`.
7. Verify, read-only: the Manager's `version` and `wasm_hash`, the latest pointers, `current_implementations`,
   `current_nqg_votes`, and `get_dao_by_slug` for a few dev tribes.

## Phase 6: prove it on dev.tribes.build

1. Manage → Contract upgrades on a dev tribe lists the 0.6.0 upgrades with their release notes.
2. The proof tribe upgrades by proposal: every module but the Treasury in one proposal, then the Treasury
   alone. After that, the new behaviour works: votes needed to propose, close a claim list, and the payment
   asset check.
3. Create one token-weighted tribe with the new code, and launch it.
4. Create one NQG tribe against a testnet NQG contract (the demo's), bring its scores in from the launch
   checklist, and launch it once they count.

## Release record (2026-12-04)

| Step | Result |
| --- | --- |
| 1 | #165 merged as phase 1; `releases/hashes.json` from the pinned container build of `da46bbc0` |
| 2 | Tag `contracts-0.6.0` on `1765eeaa`; the Contract release build rebuilt it natively and in the container, both matching |
| 3 | **Not run before the upgrade.** `pre-release-state.json` was reconstructed afterwards from the deploy artifact and the tribes' module versions, which nothing had changed; the latest pointers before the release weren't recorded |
| 4 | Neon `dev` had migrations to 0016 (0011 to 0016 matching the files); 0017 applied in one transaction with its ledger row. Pipeline `builder-stellar-testnet-dev` applied in place |
| 5.1 | Manager 0.6.0 (`76937cc1…`) uploaded, registered, approved at ledger 6065119 and announced |
| 5.3 | After the notice: #154, #156, #158, #159 and #165 merged (03:27 UTC), the dev build went live, and the Manager upgraded (03:30 UTC). Creating a tribe was unavailable for about two minutes |
| 5.4 | The seven modules registered and approved from their 0.4.0 hashes, with `e2e-w09`'s config. Its proposal payloads are in `deploys/dev-release-0.6.0/`; the claims one targets `e2e-w03-drive-ready-301`'s ClaimMinter (no launched tribe with an artifact has one), so it isn't a usable proposal |
| 5.5 | All seven announced as latest and set current |
| 5.6 | NqgVotes 0.6.0 (`d4c94eef…`) registered and current |
| 5.7 | `version` 0.6.0, storage version 1, tribes and slugs resolve; the indexer shows each new Manager event, `current_nqg_votes_updated` included; `/api/health` healthy |
| 6 | To do: needs a wallet |

Code TTL extensions cost about 1,100 testnet XLM, almost all on the first extension of each new contract.

## Rollback

| Failure | Response |
| --- | --- |
| Manager upgrade fails before `upgrade_manager` | Nothing has changed on chain. Fix, then retry |
| Manager misbehaves after the upgrade | Approve the reverse path to `ab1d0d17…` and upgrade back (no storage change), and revert the web merges on `dev` |
| A bad module release | `set_latest_implementation` back to the 0.4.0 hash, then `revoke_implementation` the 0.6.0 hash. Tribes already on it upgrade back by proposal (no storage change) |
| A bad NqgVotes release | `revoke_implementation` its hash: new and pending NQG tribes stop, launched ones keep their adapter |
| Indexer problem | Reapply the previous pipeline from `dev`'s history |

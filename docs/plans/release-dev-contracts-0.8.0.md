# Release plan: contracts 0.8.0 on dev.tribes.build

Status: **phase 1 (this pull request).** Contracts 0.8.0 release the Governor's vetoer and veto by vote
(pull request 225), the supermajority fast track (pull request 255), the governance review's fixes (pull
request 263), and the vote-weighing and quorum fixes (pull request 265) to the dev Manager. dev.tribes.build
runs contracts 0.7.0 since 5 December 2026 (`docs/plans/release-dev-contracts-0.7.0.md`), and its web app
already offers the vetoer and the fast track, which read as unavailable until a tribe's Governor runs 0.8.0.
tribes.build is not part of this plan: it gets 0.8.0 with a later release promotion, with its own plan. Every
step marked **(approval)** is outward-facing and waits for an explicit go-ahead at the time it runs.

## What ships

Three contracts change. The other six are byte for byte the 0.7.0 code and keep their version.

| Contract    | 0.7.0 (dev today) | 0.8.0 (container build of `eca7cd1d`)                                | Bytes  | Changes |
| ----------- | ----------------- | -------------------------------------------------------------------- | ------ | ------- |
| Governor    | `d59ccab1…`       | `f9eda63d901749abc2e718e6fe175d19e2b12a1a39b74a792624ea701b4c4c8c`   | 71,851 | The vetoer (`set_vetoer`, `accept_vetoer`, `renounce_vetoer`, `veto`) and veto by vote through the Treasury; the fast track (`set_fast_track`, `propose_urgent`, early decision, `fast_track_effective`, `proposal_fast_track`); the fast-track gate (GOV-01 to GOV-05, GOV-08); a vote counts the lower of the voter's power at the snapshot and at the ledger before the vote (VS-01) |
| Manager     | `71213cf3…`       | `7781f004b47d313acb246d9636acf0ea2df212be9ed824eebf629ca338170f02`   | 95,401 | `GovernanceConfig.fast_track` (`Off` or `On`), passed to the new Governor's constructor; `InvalidFastTrack` (7155) |
| NqgVotes    | `60a0c929…`       | `3466b449ff7203fa17775d7a0ada259753d6f68f4e321dc941a9291386ce8cf8`   | 30,984 | An epoch's total is at most `u128::MAX / 10_000`, so the quorum and threshold maths stay bounded (VS-04) |
| Token, Metadata, Auction, Treasury, Marketplace, ClaimMinter | unchanged | unchanged | | None: same hashes as 0.7.0 |

**No storage layout changes:** every module stays on storage version 1, so there is no `migrate()` step. The
Governor's new keys are absent on a Governor upgraded from 0.7.0, which reads as no vetoer and the fast track
off; the constructor does not run again. The Manager stores no `GovernanceConfig`, so tribes created on 0.7.0
and still in setup read as before.

**Manager argument change:** `create_dao` takes `governance.fast_track`. The web app on `dev` already sends it.

**NQG tribes already created** keep their 0.7.0 (or 0.6.1) adapter, which can't be upgraded. New NQG tribes get
0.8.0.

**The release rule (GOV-06).** Never approve a Governor path from code with the fast-track gate (0.8.0,
`f9eda63d…`) to code without it (any earlier hash): that removes the threshold on cancelling by vote
([contract upgrades](../CONTRACT_UPGRADES.md#rolling-back), `docs/AGENT_WORKFLOW.md`). This plan approves only
paths into 0.8.0.

**Audit.** The 0.7.0 audit target is unchanged; these features are outside it and need their own review before
mainnet ([audit package](../audit/README.md#contract-changes-on-dev-after-070)). `docs/audit/SCOPE.md` stays on
0.7.0 until a new target is set.

## Decisions

1. **Version 0.8.0** for the Governor, the Manager, and NqgVotes in `releases/contracts.json`; the other six stay
   0.7.0 (decided 9 December 2026).
2. **Announce the Governor as latest and make it current**, and NqgVotes current for new NQG tribes.
3. **One approved Governor path, from 0.7.0.** Tribes on older Governors upgrade to 0.7.0 first.
4. **Proof tribe:** `e2e-w09` (on 0.7.0 throughout) upgrades its Governor by proposal.

## Phase 1: prepare (this pull request)

1. `releases/contracts.json`: Governor, Manager, and NqgVotes at 0.8.0.
2. `releases/hashes.json` from the pinned-container build (`node scripts/build-wasm.mjs`); the release commit
   changes no contract input, so its build gives the same hashes.
3. The Governor's release note in `apps/web/src/lib/release-notes.ts`, and the changelog.
4. The 0.7.0 code dev runs in `contracts/e2e/fixtures/`, and `contracts/e2e/src/release_0_8_0.rs` replaying the
   release against it: the Manager upgrade after its notice, the Governor approved from 0.7.0, a live tribe
   upgrading its Governor by proposal with a proposal open across the upgrade, then turning the fast track on and
   naming a vetoer by vote, NqgVotes 0.8.0, and new tribes created with the fast track on and off.
   `contracts/e2e/src/release_0_8_0_paths.rs` proves the same Governor upgrade from the older builds (see phase 5).

## Phase 2: tag (approval)

After this pull request merges and CI is green: push `contracts-0.8.0` (annotated) on the merge commit. The
Contract release build workflow must rebuild it to `releases/hashes.json`.

## Phase 3: record the dev Manager's state (read-only)

`version`, `wasm_hash`, `current_implementations`, the latest pointers, `current_nqg_votes`, `upgrade_delay`, and
every dev tribe's Governor version, saved to `deploys/dev-release-0.8.0/pre-release-state.json`.

## Phase 4: indexer and read model

The Governor's new events are decoded by the dev pipeline's current definition only once it is applied from
`dev`. In this order:

1. Migrations `0020_proposal_vetoed` and `0021_fast_track` on the Neon branch `dev`: `./db/migrate.sh` then
   `./db/grant-permissions.sh` with the dev owner URL ([dev deployment](../DEV_DEPLOYMENT.md#2-database-neon-branch-dev)).
   Views only; no replay. **Done 9 December 2026**, ahead of the release, because the web on `dev` already reads
   their columns: without them every proposal list on dev.tribes.build fell back to the chain, with no titles or vote
   totals.
2. The pipeline (**approval**): `GOLDSKY_ENV_FILE=dev.env pnpm generate` and
   `GOLDSKY_ENV_FILE=dev.env ./scripts/deploy.sh deploy` in `packages/goldsky`. No 0.8.0 event exists on chain
   before phase 5, so nothing needs a replay.

## Phase 5: contracts on the dev Manager (testnet-admin, each step an **approval**)

All runs from the `contracts-0.8.0` tag, with `WASM_DIR=target/wasm-build/<built-commit>/wasm`.

1. Manager 0.8.0, first run: uploads, registers, approves and announces, and prints the ledger the notice ends
   (720 ledgers, about an hour):
   `DEPLOY_IDENTITY=testnet-admin node scripts/upgrade-contract.mjs manager configs/testnet-dev-manager.json 71213cf34f7b4827619af6e17a59cba1f3d49f810ce5a8d0fdee04f09e967cd0`
2. After the notice, the same command upgrades the Manager. Tribe creation keeps working throughout.
3. Governor from 0.7.0, with `e2e-w09`'s config: uploads, registers 0.8.0, approves `d59ccab1… → f9eda63d…`, and
   writes a proposal payload to `deploys/dev-release-0.8.0/`, sending nothing to the tribe.
   **Older Governors.** `release_0_8_0_paths.rs` also proves Governor 0.8.0 in place from every earlier build:
   0.4.0 (`8bc3a922…`, the dev Manager's, and `41ad48e8…`, production's before release 0.5.0), 0.6.0
   (`4e9764a2…`), and 0.6.1 (`0772f78c…`), including an NQG tribe created on 0.6.1. Each test builds a tribe on its
   release's code with an executed proposal, a defeated one, and one open with votes cast, walks its Manager through
   every later release to 0.8.0, and upgrades only the Governor by proposal through the tribe's own Treasury. The
   old proposals keep their state and tally, the open one passes on 0.8.0, the settings hold, the fast track and
   the vetoer read as unset, and the tribe then turns the fast track on, passes an urgent proposal, and names a
   vetoer who vetoes. So these can be approved as additional `approve_upgrade` steps, each into `f9eda63d…`:
   `8bc3a922… → f9eda63d…`, `4e9764a2… → f9eda63d…`, and `0772f78c… → f9eda63d…` on the dev Manager, and
   `41ad48e8… → f9eda63d…` only on a Manager that registers `41ad48e8…` (`approve_upgrade` needs both hashes
   registered). They change no other step, and like the 0.7.0 path they lead only into 0.8.0 (GOV-06).
4. `set_latest_implementation` for the Governor, then `set_current_implementations` with the 0.8.0 Governor and
   the six unchanged 0.7.0 hashes.
5. NqgVotes: `DEPLOY_IDENTITY=testnet-admin node scripts/register-nqg-votes.mjs configs/testnet-dev-manager.json`.
6. Verify read-only and record `deploys/dev-release-0.8.0/post-release-state.json`; commit it with
   `deploys/dev-testnet-manager.json`.

## Phase 6: prove it on dev.tribes.build

1. Manage → Contract upgrades on `e2e-w09` lists Governor 0.7.0 → 0.8.0 with its release note; the tribe upgrades
   by proposal.
2. The walkthroughs (`docs/qa/WALKTHROUGHS.md`), including the vetoer and fast-track flows, on tribes created on
   0.8.0 and on `e2e-w09` after its upgrade.

## Rollback

| Failure                                        | Response |
| ---------------------------------------------- | -------- |
| Manager upgrade fails before `upgrade_manager` | Nothing changed on chain. Fix, then retry |
| Manager misbehaves after the upgrade           | Approve the reverse path to `71213cf3…` and upgrade back (no storage change). Tribes created with the fast track on keep it: the Governor holds it |
| A bad Governor release                         | `set_latest_implementation` and `set_current_implementations` back to `d59ccab1…`, then `revoke_implementation` the 0.8.0 hash, which also closes any older path approved into it (phase 5, step 3). Never approve 0.8.0 → 0.7.0 or any older Governor (GOV-06): a tribe already on 0.8.0 waits for a fixed 0.8.x |
| A bad NqgVotes release                         | `set_current_nqg_votes` back to `60a0c929…` and `revoke_implementation` the 0.8.0 hash |

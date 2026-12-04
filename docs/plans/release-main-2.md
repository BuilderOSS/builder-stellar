# Release plan: promote `dev` to `main` (release 2)

Status: **on hold.** Production waits for the security audit fixes (`fix/audit-0.6.0`), which change every contract
and ship as a contract release after 0.6.0. They go to dev.tribes.build first, then to production with this
release, so the contract version below becomes that release's, and this plan is revised with it. Contracts 0.6.0
are on dev since 2026-12-04 (`docs/plans/release-dev-contracts-0.6.0.md`). Every step marked **(approval)** is
outward-facing and waits for an explicit go-ahead at the time it runs; the `testnet-admin` key signs only those.

## What ships

| Piece | `main` today (www.tribes.build) | After the release |
|---|---|---|
| Web app | `builder-stellar-web`, `main` @ release 1 (`f1b07fb`) | `dev` @ the release commit |
| Manager `CCLBJAC5…EK72ZD` | `ab1d0d17…` (0.5.0) | 0.6.0, from the `contracts-0.6.0` tag |
| Governor, Metadata | `8bc3a922…`, `a378c228…` (0.5.0) | 0.6.0, announced; tribes upgrade by vote |
| Token, Auction, Treasury, Marketplace, ClaimMinter | `3f36abc9…`, `8130c851…`, `597a9e04…`, `f28ebc99…`, `e1c18db9…` (0.4.0) | 0.6.0, announced; tribes upgrade by vote |
| NqgVotes | none | 0.6.0, current for new NQG tribes |
| Database (Neon `production`) | migrations to 0011 | + 0012 to 0017 |
| Goldsky `builder-stellar-testnet` | release 1's pipeline | `dev`'s (`prod.env`), with the new events |
| Docs (docs.tribes.build) | already from `dev` | unchanged |

**Production starts from dev's code.** The production Manager runs `ab1d0d17…`, the same code the dev Manager
runs, and its current modules are dev's 0.4.0 hashes (`deploys/release-1/post-release-state.json`). So
`contracts/e2e/src/release_0_6_0.rs`, which starts from that code, rehearses production too. Only the version
labels differ: production records `ab1d0d17…` as Manager 0.5.0, so the Manager script needs no
`LEGACY_MANAGER_VERSION`.

**The contract changes** are those of 0.6.0 (the dev plan's "What ships"): payment-asset checks, the storage
gates, private sales, the locked-token gate and NQG. No storage layout changes, so no `migrate()` step.
`create_dao`'s vote source argument changes, so the factory is paused from before the Manager upgrade until
the new web app is live.

**The web app** brings everything merged into `dev` since release 1: private sales (who can join), NQG, Flag
it, and the white-label stack (#155, #160, #157) if merged by then. White-label showcase sites point at
production tribes, so they first work on tribes.build with this release. Flag it stays off on production
until `APP_WRITER_DATABASE_URL` is set there (`docs/FLAG_IT.md`); it isn't part of this release.

## Decisions needed before phase 3

1. **When.** A window of about 1.5 hours with the factory paused (the Manager's 720-ledger notice plus the
   deploy). Existing tribes keep working throughout.
2. **Migrations 0012 to 0017 on the production database.** Confirm they may be applied (phase 4).
3. **Existing production tribes** upgrade each module by their own vote, whenever they choose. Recommended:
   upgrade `builder-auctions` ourselves as the first proof, as in release 1.
4. **The white-label stack.** Ship it in this promotion if it has merged into `dev` and been checked on
   dev.tribes.build; otherwise in the next.

## Phase 1: ready on `dev`

1. Contracts 0.6.0 released and proven on dev.tribes.build (the dev plan, phases 1 to 6).
2. `MANAGER_DEPLOYMENT_FILE=deploys/builder-testnet-manager.json` is still set on `builder-stellar-web`
   (Production), from release 1. It's sensitive and can't be read back: phase 6 checks the build log instead.
3. Docs on `dev`: the changelog's "Next release" section becomes this release's entry, and `TODOS.md`.

## Phase 2: production checks (read-only)

| Piece | Check |
|---|---|
| Contracts | The production Manager's `wasm_hash` is `ab1d0d17…` and `current_implementations` matches `post-release-state.json`. Every tribe's module versions (each module's `version()`), for the `approve_upgrade` paths in phase 5 |
| Database | Migrations 0001 to 0011 on `production`, with checksums matching `dev`'s files |
| Goldsky | The pipeline generated from `prod.env` on `dev` differs from the running one only by added events, so no replay |
| Vercel | Any variable `dev` reads that `builder-stellar-web` lacks (compare with `docs/DEV_DEPLOYMENT.md`) |

## Phase 3: freeze window opens

1. Announce the window. Merge nothing else into `dev` until phase 6 ends.
2. Snapshot the production database (a Neon branch from `production`) **(approval)**.
3. Record the production Manager's state in `deploys/release-2/pre-release-state.json`: `version`,
   `wasm_hash`, `current_implementations`, latest pointers, `upgrade_delay`, and every tribe's module versions.
   This is the rollback reference.

## Phase 4: database and indexer (indexer first, so the first new event is decoded)

1. Apply 0012 to 0017 and refresh grants on `production` **(approval)**:
   `./db/migrate.sh` and `./db/grant-permissions.sh` with the production owner URL (direct host).
2. Apply the pipeline in place **(approval)**, from `packages/goldsky`:
   `GOLDSKY_ENV_FILE=prod.env ./scripts/deploy.sh deploy`. It only adds events, so no replay.
3. Check `/api/health` on www.tribes.build stays healthy (the current app ignores the new views).

## Phase 5: contracts on the production Manager (testnet-admin, each **approval**)

All runs from the `contracts-0.6.0` tag, with `WASM_DIR=target/wasm-build/<built-commit>/wasm`.

1. Pause: `stellar contract invoke --id $MGR --network testnet --source-account testnet-admin -- pause_factory`.
   Check: simulating `create_dao` fails with 7111. Existing tribes keep working.
2. Manager 0.6.0, run twice, the second time after 720 ledgers (the first run prints the ledger):
   `DEPLOY_IDENTITY=testnet-admin node scripts/upgrade-contract.mjs manager configs/testnet-manager.json ab1d0d172f65f47cdcb2e11391e34745a65ec9635f735df9e9a06289ffb7d853`.
   Check: `version` is `0.6.0`, and tribes and slugs still resolve.
3. Each of the seven modules, with a launched tribe's config (`configs/testnet-builder-dao-1.json`,
   `builder-auctions`), from its current hash. The script uploads, registers, approves, and writes a proposal
   payload, but sends nothing to the tribe. Approve any other `from` hash found in phase 2.
4. `set_latest_implementation` for all seven, then `set_current_implementations` with the seven 0.6.0 hashes.
5. NqgVotes: `DEPLOY_IDENTITY=testnet-admin node scripts/register-nqg-votes.mjs configs/testnet-manager.json`.
6. Verify read-only: `version`, `wasm_hash`, the latest pointers, `current_implementations`,
   `current_nqg_votes`, and `get_dao_by_slug` for a few tribes. Record `deploys/release-2/post-release-state.json`.

## Phase 6: promote the web app, then reopen

1. Open the `dev` → `main` PR (a release promotion) **(approval to merge)**. `main` needs one review, so it is
   merged by the user or a reviewer. Vercel deploys www.tribes.build from `main`; the build log must say
   "Web deployment set to manager:CCLBJAC5… (builder-testnet-manager.json)".
2. Smoke test on www.tribes.build: sign in, a tribe page, a proposal page, Market, and Manage → Contract
   upgrades showing the 0.6.0 upgrades with their release notes.
3. `unpause_factory` **(approval)**, then prove `create_dao` by simulation with the new argument (no permanent
   test tribe on production), token-weighted and NQG.
4. Release check (`docs/qa/WALKTHROUGHS.md`): Freighter on a real device, sign in, vote, sign out.
5. Upgrade `builder-auctions` by proposal: every module but the Treasury in one proposal, then the Treasury
   alone.

## Rollback

| Failure | Response |
|---|---|
| Phase 4 breaks the current app | `./db/rollback.sh --steps 6`; reapply release 1's pipeline |
| Manager upgrade fails before `upgrade_manager` | Nothing changed on chain; keep the factory paused, fix, retry |
| Manager misbehaves after the upgrade | Approve the reverse path to `ab1d0d17…` and upgrade back (no storage change); keep the factory paused, since the old Manager takes the old vote source argument |
| A bad module release | `set_latest_implementation` back to the previous hashes and `revoke_implementation` the 0.6.0 hash; tribes already on it upgrade back by proposal |
| A bad NqgVotes release | `revoke_implementation` its hash: new and pending NQG tribes stop, launched ones keep their adapter |
| Web build broken | Revert the merge on `main` and keep the factory paused until the app and the Manager agree again |

## Not in this release

- Mainnet. This release stays on Stellar testnet.
- Flag it on production (needs `APP_WRITER_DATABASE_URL` and the appdata migrations there).

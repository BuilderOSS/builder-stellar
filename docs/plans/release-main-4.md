# Release plan: promote `dev` to `main` (release 4)

Status: **planned (11 December 2026).** Production (tribes.build) goes from contracts 0.7.0 (release 3,
`docs/plans/release-main-3.md`) to 0.8.0: the vetoer and veto by vote, the supermajority fast track, the
governance review's fixes (GOV-01 to GOV-05, GOV-08), and the vote-weighing and quorum fixes (VS-01, VS-04).
Contracts 0.8.0 were proven first on dev.tribes.build (`docs/plans/release-dev-contracts-0.8.0.md`; the
walkthrough round in `docs/qa/walkthroughs-2026-12-veto-fast-track.md`), and `contracts-0.8.0` is tagged on
`1c16c592` (#268), rebuilt by the Contract release build workflow to `releases/hashes.json`. Every step marked
**(approval)** is outward-facing and waits for an explicit go-ahead at the time it runs; the `testnet-admin`
key signs only those.

## What ships

| Piece | `main` today (www.tribes.build) | After the release |
|---|---|---|
| Web app | `builder-stellar-web`, `main` @ release 3 (#229) | `dev` @ the release commit |
| Manager `CCLBJAC5…EK72ZD` | 0.7.0 `71213cf3…` | 0.8.0 `7781f004…`, from the `contracts-0.8.0` tag |
| Governor | 0.7.0 `d59ccab1…` current; tribes on 0.7.0 (`builder-auctions`, `builder-nqg`) and 0.4.0 `41ad48e8…` (the other eight) | 0.8.0 `f9eda63d…` latest and current; tribes upgrade by vote |
| Token, Metadata, Auction, Treasury, Marketplace, ClaimMinter | 0.7.0 current | unchanged: the same hashes as 0.7.0 |
| NqgVotes | 0.7.0 `60a0c929…` current | 0.8.0 `3466b449…` current for new NQG tribes. Adapters can't be upgraded, so `builder-nqg` keeps 0.7.0 |
| Database (Neon `production`) | migrations to 0019, appdata to 0003 | + 0020 (vetoed proposals) and 0021 (the fast track), views only, and appdata 0004 (the shared cache) |
| Goldsky `builder-stellar-testnet` | release 3's pipeline | + the seven Governor events of 0.8.0 (`packages/goldsky/pipelines/builder-stellar-events.yaml`) |
| Vercel `builder-stellar-web` | release 3's variables | unchanged: nothing new is read |
| Docs (docs.tribes.build) | already from `dev` | `reference/contract-addresses` and the changelog after phase 6 |

**The web app** brings everything merged into `dev` since release 3 (40 commits), including:
- the vetoer and veto by vote (#225), and the supermajority fast track (#255, #263, #265);
- the 0.8.0 polish and the walkthrough follow-ups (#271, #272, #274): plain error messages, accurate fast-track
  copy, a check before Execute, member counts without the tribe's contracts, and claim payments with their currency;
- the dependency updates (#244 to #257): Next 16, Prisma 7, TypeScript 6, Panda CSS 2, ESLint 10, Vitest 5,
  pnpm 12, and Node 26;
- Freighter renamed Varial (#242).

The changelog's "On dev.tribes.build, next for tribes.build" section lists them all.

**The window.** The Manager 0.8.0's `create_dao` takes `governance.fast_track`, which only the new app sends, and
passes it to the new Governor's constructor, which only Governor 0.8.0 takes. So from the Manager upgrade (phase 5,
step 2) until both the Governor is current (step 4) and the new app is live (phase 6), nobody can create a tribe.
Keep that window short: steps 3 to 6 take minutes, then promote. Existing tribes keep working throughout.

**The release rule (GOV-06).** Approve only Governor paths into 0.8.0 (`f9eda63d…`), never from it to earlier code
([contract upgrades](../CONTRACT_UPGRADES.md#rolling-back), `docs/AGENT_WORKFLOW.md`).

## Decisions needed before phase 3

1. **When.** About 1.5 hours: the Manager's 720-ledger notice plus the deploy.
2. **Governor paths.** 0.7.0 `d59ccab1… → f9eda63d…` and 0.4.0 `41ad48e8… → f9eda63d…` (every production tribe
   runs one of the two). Optionally 0.6.1 `0772f78c… → f9eda63d…`, which is registered from release 2 and proven
   (`contracts/e2e/src/release_0_8_0_paths.rs`, #270), though no tribe runs it now. 0.6.0 was never registered on
   production, so it has no path.
3. **A first upgrade by proposal**, as in release 3: `builder-auctions` from Governor 0.7.0 to 0.8.0.

## Phase 1: ready on `dev`

1. Contracts 0.8.0 released and proven on dev.tribes.build (the 0.8.0 dev plan, phases 3 to 6), and the
   walkthrough round passed (`docs/qa/walkthroughs-2026-12-veto-fast-track.md`).
2. `contracts-0.8.0` tagged on `1c16c592`, and its release build green.
3. Appdata 0004 on `dev` (10 December 2026) and the shared Platform → Tribes cache checked there.
4. The placeholder check (`docs/AGENT_WORKFLOW.md`): no unresolved documentation placeholders. Every `example.com`
   match is an intended example (the SEP-0002 name format, the design catalogue's sample links).

## Phase 2: production checks (read-only)

| Piece | Check | 11 December 2026 |
|---|---|---|
| Contracts | The production Manager's `wasm_hash` and `current_implementations` match `deploys/release-3/post-release-state.json`; every tribe's Governor version | `version` 0.7.0, `wasm_hash` `71213cf3…`, `current_implementations` and `current_nqg_votes` `60a0c929…` as recorded; `upgrade_delay` 720. Governors: `builder-auctions` and `builder-nqg` 0.7.0 `d59ccab1…`; the other eight 0.4.0 `41ad48e8…` |
| Database | Migrations 0001 to 0019 and appdata 0001 to 0003 on `production` | 0019 and appdata 0003 are the latest applied |
| Goldsky | The pipeline generated from `prod.env` on `main` matches the running one | Before phase 4 |
| Vercel | No new variables: `APP_DATABASE_URL` and `APP_WRITER_DATABASE_URL` are set on `builder-stellar-web` (Production) | Before phase 4 |

## Phase 3: freeze window opens

1. Announce the window. Merge nothing else into `dev` until phase 6 ends.
2. Snapshot the production database (a Neon branch from `production`, `snapshot-release-4-<date>`) **(approval)**.
3. Record the production Manager's state in `deploys/release-4/pre-release-state.json`: the rollback reference.

## Phase 4: database and indexer

1. Apply 0020, 0021, and appdata 0004, and refresh grants on `production` **(approval)**: `./db/migrate.sh`,
   `./db/appdata/migrate.sh`, and `./db/grant-permissions.sh` with the production owner URL (direct host). All three
   are safe before the new app: release 3's app doesn't read them. Check `/api/health` on www.tribes.build stays
   healthy.
2. The pipeline **(approval)**: `GOLDSKY_ENV_FILE=prod.env pnpm generate` and
   `GOLDSKY_ENV_FILE=prod.env ./scripts/deploy.sh deploy` in `packages/goldsky`. No 0.8.0 event exists on the
   production Manager's tribes before phase 5, so nothing needs a replay.

## Phase 5: contracts on the production Manager (testnet-admin, each **approval**)

All runs from the `contracts-0.8.0` tag, with `WASM_DIR=target/wasm-build/<built-commit>/wasm`.

1. Manager 0.8.0, first run: uploads, registers, approves and announces, and prints the ledger the notice ends:
   `DEPLOY_IDENTITY=testnet-admin node scripts/upgrade-contract.mjs manager configs/testnet-manager.json 71213cf34f7b4827619af6e17a59cba1f3d49f810ce5a8d0fdee04f09e967cd0`.
2. After the notice, the same command upgrades the Manager. Check: `version` is `0.8.0`, and tribes and slugs
   still resolve.
3. Governor paths (decision 2): from 0.7.0 with `configs/testnet-builder-dao-1.json` (`builder-auctions`), which
   uploads and registers 0.8.0, approves `d59ccab1… → f9eda63d…`, and writes a proposal payload to
   `deploys/release-4/`, sending nothing to the tribe; then `approve_upgrade` from `41ad48e8…` (and, if chosen,
   `0772f78c…`) into `f9eda63d…`.
4. `set_latest_implementation` for the Governor, then `set_current_implementations` with the 0.8.0 Governor and
   the six unchanged 0.7.0 hashes.
5. NqgVotes: `DEPLOY_IDENTITY=testnet-admin node scripts/register-nqg-votes.mjs configs/testnet-manager.json`.
6. Verify read-only: `version`, `wasm_hash`, the latest pointers, `current_implementations`, `current_nqg_votes`,
   and `get_dao_by_slug` for a few tribes. Simulate `create_dao` with the fast track on and off, token-weighted
   and NQG (not sent). Record `deploys/release-4/post-release-state.json`. Then go straight to phase 6, step 1.

## Phase 6: promote the web app

1. Open the `dev` → `main` PR (a release promotion) **(approval to merge)**. `main` needs one review, so it is
   merged by the user or a reviewer. The build log must say "Web deployment set to manager:CCLBJAC5…
   (builder-testnet-manager.json)".
2. Smoke test on www.tribes.build:
   - a tribe page, a proposal page, Market, and Manage → Contract upgrades listing Governor 0.8.0 with its note;
   - Create: the Governance step offers the fast track and the vetoer, and the review simulates;
   - Platform → Tribes, with the shared cache: a check written to `appdata.shared_cache`;
   - market, auctions, club, and nqg.showcase.tribes.build.
3. Upgrade `builder-auctions`' Governor by proposal from 0.7.0 to 0.8.0 (decision 3).
4. W18 to W21 against the production read model, with a read-only connection, and the results recorded in
   `docs/qa/walkthroughs-2026-12-veto-fast-track.md`.
5. Record: this plan, `deploys/release-4/`, the changelog's section as release 4, and
   `apps/docs/content/reference/contract-addresses.mdx` for 0.8.0, in one pull request into `dev`.

## Rollback

| Failure | Response |
|---|---|
| Phase 4 breaks the current app | `./db/rollback.sh --steps 2` and `./db/appdata/rollback.sh --steps 1` |
| The pipeline fails | Redeploy release 3's definition from `main` |
| Manager upgrade fails before `upgrade_manager` | Nothing changed on chain; fix and retry |
| Manager misbehaves after the upgrade | Approve the reverse path to `71213cf3…` and upgrade back (no storage change). Tribes created with the fast track keep it: the Governor holds it |
| A bad Governor release | `set_latest_implementation` and `set_current_implementations` back to `d59ccab1…`, then `revoke_implementation` the 0.8.0 hash, which also closes the paths into it. Never approve 0.8.0 to an earlier Governor (GOV-06): a tribe already on 0.8.0 waits for a fixed 0.8.x |
| A bad NqgVotes release | `set_current_nqg_votes` back to `60a0c929…` and `revoke_implementation` the 0.8.0 hash |
| Web build broken | Revert the merge on `main` |

## Not in this release

- Mainnet. This release stays on Stellar testnet.
- An external audit of 0.8.0: the vetoer and the fast track are outside the 0.7.0 audit target
  ([audit package](../audit/README.md#contract-changes-on-dev-after-070)).

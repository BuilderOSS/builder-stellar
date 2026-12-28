# Release plan: promote `dev` to `main` (release 4)

Status: **done (12 December 2026): release 4 is live on tribes.build; phases 2 to 7 done, and W18 to W21 pass against production (34 of 34, read only).** Production (tribes.build) goes from contracts 0.7.0 (release 3,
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

## Decisions (11 December 2026)

1. **When.** Now: about 1.5 hours, the Manager's 720-ledger notice plus the deploy.
2. **Governor paths.** 0.7.0 `d59ccab1… → f9eda63d…` and 0.4.0 `41ad48e8… → f9eda63d…` only: every production
   tribe runs one of the two. 0.6.1 `0772f78c…` is registered from release 2 and proven
   (`contracts/e2e/src/release_0_8_0_paths.rs`, #270), but no tribe runs it, so it gets no path. 0.6.0 was never
   registered on production.
3. **The showcase tribes upgrade by proposal** (phase 7): `builder-auctions` first, as in releases 2 and 3, then
   `builder-market`, `builder-claims`, and `builder-nqg`.

## Phase 1: ready on `dev`

1. Contracts 0.8.0 released and proven on dev.tribes.build (the 0.8.0 dev plan, phases 3 to 6), and the
   walkthrough round passed (`docs/qa/walkthroughs-2026-12-veto-fast-track.md`).
2. `contracts-0.8.0` tagged on `1c16c592`, and its release build green.
3. Appdata 0004 on `dev` (10 December 2026) and the shared Platform → Tribes cache checked there.
4. Upgrades by proposal proven on dev.tribes.build through the app (W16, `tests/w16-upgrades.spec.ts`), one for
   each Governor a production showcase tribe runs (phase 2):
   - 0.7.0 → 0.8.0, NQG: `release-070-nqg` (the walkthrough round);
   - 0.7.0 → 0.8.0, token-weighted: `release-070-token` (`d59ccab1… → f9eda63d…`, as `builder-auctions`);
   - 0.4.0 → 0.8.0: E2E Pools (the walkthrough round). Dev's 0.4.0 Governor is `8bc3a922…`, production's is
     `41ad48e8…`, a different build that no dev tribe runs. `contracts/e2e/src/release_0_8_0_paths.rs` (#270)
     proves `41ad48e8… → f9eda63d…` in place, with open, passed, and defeated proposals across the upgrade; on
     production, a 0.4.0 tribe upgrades second, after the first proof (phase 7).
   - No production tribe runs 0.6.1, so no 0.6.1 proof is needed.
5. The placeholder check (`docs/AGENT_WORKFLOW.md`): no unresolved documentation placeholders. Every `example.com`
   match is an intended example (the SEP-0002 name format, the design catalogue's sample links).

## Phase 2: production checks (read-only)

| Piece | Check | 11 December 2026 |
|---|---|---|
| Contracts | The production Manager's `wasm_hash` and `current_implementations` match `deploys/release-3/post-release-state.json`; every tribe's Governor version | `version` 0.7.0, `wasm_hash` `71213cf3…`, `current_implementations` and `current_nqg_votes` `60a0c929…` as recorded; `upgrade_delay` 720. Governors: `builder-auctions` and `builder-nqg` 0.7.0 `d59ccab1…`; the other eight 0.4.0 `41ad48e8…` |
| Showcase tribes | Each site's tribe and its Governor | `builder-market` (market) and `builder-claims` (club) on 0.4.0 `41ad48e8…`; `builder-auctions` (auctions) and `builder-nqg` (nqg, NQG) on 0.7.0 `d59ccab1…`. None on 0.6.1 |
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
   `deploys/release-4/`, sending nothing to the tribe; then `approve_upgrade` from `41ad48e8…` into `f9eda63d…`.
4. `set_latest_implementation` for the Governor, then `set_current_implementations` with the 0.8.0 Governor and
   the six unchanged 0.7.0 hashes.
5. NqgVotes: `DEPLOY_IDENTITY=testnet-admin node scripts/register-nqg-votes.mjs configs/testnet-manager.json`.
6. Verify read-only: `version`, `wasm_hash`, the latest pointers, `current_implementations`, `current_nqg_votes`,
   and `get_dao_by_slug` for a few tribes. Simulate `create_dao` with the fast track on and off, token-weighted
   and NQG (not sent). Record `deploys/release-4/post-release-state.json`. Then go straight to phase 6, step 1.

### Phases 2 to 5 record (11 and 12 December 2026)

| Step | Result |
|---|---|
| Phase 2 | As the table above. The pipeline `prod.env` generates on `dev` matches the committed one and adds the seven Governor events; `APP_DATABASE_URL` and `APP_WRITER_DATABASE_URL` set on `builder-stellar-web` (Production) |
| Phase 3 | Snapshot `snapshot-release-4-2026-12-11` (`br-dark-resonance-b5wsvls0`); `deploys/release-4/pre-release-state.json` |
| Phase 4 | 0020, 0021, and appdata 0004 applied with grants (`app_writer` reads and writes `appdata.shared_cache`, `app_server` can't); `/api/health` healthy with 10 tribes. Pipeline `builder-stellar-testnet` deployed at 14:39 UTC, running |
| Manager, first run | Manager 0.8.0 `7781f004…` uploaded and registered, `71213cf3… → 7781f004…` approved at ledger 6196278 and announced at 6196280; upgrade from ledger 6197000. The script needs `LEGACY_MANAGER_VERSION=0.7.0`, as release 3 found |
| Manager, second run (12 December) | `version` `0.8.0`, `wasm_hash` `7781f004…`, storage version 1; `builder-auctions`, `builder-nqg`, and `builder-market` resolve by slug |
| Governor paths | Governor 0.8.0 `f9eda63d…` uploaded and registered (ledger 6204978); `d59ccab1… → f9eda63d…` approved through `builder-auctions` (payload `deploys/release-4/builder-testnet-dao-1-governor-upgrade-from-0.7.0.json`, nothing sent to the tribe), and `41ad48e8… → f9eda63d…` by a direct `approve_upgrade` (ledger 6204993). The script overwrote release 3's tracked `deploys/builder-testnet-dao-1-governor-upgrade.json`, which was restored |
| Pointers and NqgVotes | Governor 0.8.0 latest (ledger 6204997) and current, with the six 0.7.0 hashes unchanged; NqgVotes 0.8.0 `3466b449…` registered and current. `deploys/release-4/post-release-state.json` |
| Verify | `create_dao` simulated, not sent, on the 0.8.0 Manager: token-weighted with the fast track off and on, and NQG with it on (an NqgVotes 0.8.0 adapter). The slugs stay free. `/api/health` healthy with 10 tribes |

## Phase 6: promote the web app

1. Open the `dev` → `main` PR (a release promotion) **(approval to merge)**. `main` needs one review, so it is
   merged by the user or a reviewer. The build log must say "Web deployment set to manager:CCLBJAC5…
   (builder-testnet-manager.json)".
2. Smoke test on www.tribes.build:
   - a tribe page, a proposal page, Market, and Manage → Contract upgrades listing Governor 0.8.0 with its note;
   - Create: the Governance step offers the fast track and the vetoer, and the review simulates;
   - Platform → Tribes, with the shared cache: a check written to `appdata.shared_cache`;
   - market, auctions, club, and nqg.showcase.tribes.build.
3. The showcase tribes' upgrades (phase 7).
4. W18 to W21 against the production read model, with a read-only connection, and the results recorded in
   `docs/qa/walkthroughs-2026-12-veto-fast-track.md`.
5. Record: this plan, `deploys/release-4/`, the changelog's section as release 4, and
   `apps/docs/content/reference/contract-addresses.mdx` for 0.8.0, in one pull request into `dev`.

## Phase 7: upgrade the showcase tribes by proposal

Each showcase tribe upgrades only its Governor to 0.8.0, by its own proposal through Manage → Contract upgrades,
the Treasury executing it, as `builder-auctions` did in releases 2 and 3. Each proposal is created and signed only
with the user's go-ahead at the time **(approval)**.

1. `builder-auctions` (0.7.0, token-weighted) first, as the proof: propose, vote, queue, execute. Check `version()`
   0.8.0 and `wasm_hash()` `f9eda63d…` on chain.
2. `builder-market` (0.4.0 `41ad48e8…`), the first production upgrade from that build.
3. `builder-claims` (0.4.0), the members-only club.
4. `builder-nqg` (0.7.0, NQG): its votes come from its NqgVotes adapter, which stays 0.7.0 and can't be upgraded.
5. After each: in the app and on its showcase site, Manage → Voting rules shows the vetoer and fast-track cards
   ("No vetoer", the fast track off), and nothing else changed: the tribe's other modules keep their versions, its
   proposals keep their state and tallies, and its site's pages answer as before (W18 to W21).

### Phases 6 and 7 record (12 December 2026)

| Step | Result |
|---|---|
| Promotion | #277 merged into `main` (`097b9e91`). The production build logged "Web deployment set to manager:CCLBJAC5…"; Contract upgrades offers Governor 0.7.0 → 0.8.0 (`builder-auctions`) and 0.4.0 → 0.8.0 (`builder-market`); a shared-cache row was written; the four showcase sites answer |
| Showcase proposals | All four at once, with the user's go-ahead, by the admin key (a member of each; NQG score 100 on `builder-nqg`): proposed, voted For, queued, and executed through each Treasury. Proposals `builder-auctions` `df97e978…`, `builder-market` `f1c8086b…`, `builder-claims` `dbed717a…`, `builder-nqg` `c102b7a9…`, executed between 05:36 and 05:39 UTC |
| After | Each Governor reads `version` 0.8.0 and `wasm_hash` `f9eda63d…`; the other modules keep their versions (`deploys/release-4/phase-7-state.json`). Voting rules shows "No vetoer" and the fast track off for all four on tribes.build, and on the auctions, market, and nqg showcase sites; the club site shows its members-only gate to a visitor without a wallet, as designed |

The four proposals share one account, so their transactions go one at a time: sent in parallel, three timed out
unsent at first and were sent again.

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

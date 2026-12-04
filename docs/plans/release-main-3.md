# Release plan: promote `dev` to `main` (release 3)

Status: **draft, waits for contracts 0.7.0 on dev.tribes.build** (`docs/plans/release-dev-contracts-0.7.0.md`,
phases 1 to 6). Production goes from contracts 0.6.1 (release 2, `docs/plans/release-main-2.md`) to 0.7.0:
OpenZeppelin `stellar-contracts` v0.8.0, soroban-sdk 28, and the fixes from the internal 0.7.0 audit
(`docs/audit/AUDIT_0.7.0.md`). Then the NQG showcase site follows on a 0.7.0 vote adapter (phase 7). Every step
marked **(approval)** is outward-facing and waits for an explicit go-ahead at the time it runs; the
`testnet-admin` key signs only those.

## What ships

| Piece | `main` today (www.tribes.build) | After the release |
|---|---|---|
| Web app | `builder-stellar-web`, `main` @ release 2 (#185) | `dev` @ the release commit |
| Manager `CCLBJAC5…EK72ZD` | 0.6.1 `13fa94e6…` | 0.7.0, from the `contracts-0.7.0` tag |
| Token, Metadata, Auction, Governor, Treasury, Marketplace, ClaimMinter | 0.6.1 current; tribes on 0.6.1, 0.4.0 (and Governor and Metadata 0.4.0 `41ad48e8…`, `44a0c4b6…`) | 0.7.0, announced; tribes upgrade by vote |
| NqgVotes | 0.6.1 `51183a4e…` current | 0.7.0 current for new NQG tribes. Adapters can't be upgraded, so only NQG tribes created after this get the NQG-01 fix |
| Database (Neon `production`) | migrations to 0018, appdata to 0001 | + 0019 (typed proposal arguments), appdata 0002 (shared store) and 0003 (chosen `.xlm` names) |
| Goldsky `builder-stellar-testnet` | release 2's pipeline (with `dao_vote_adapters`) | unchanged: `dev` changed only its README and a test |
| Docs (docs.tribes.build) | already from `dev` | unchanged |

**The web app** brings everything merged into `dev` since release 2, including:
- the fix for the error screen after a signed launch (#192);
- `.xlm` names shown in place of addresses, and choosing between several (#195, #206);
- the shared store for rate limits, sign-in replay, and session revocation (#208);
- typed proposal arguments (#205);
- NQG settings by proposal (#204);
- members-only checks on chain (#198), invitation links again (#199), and the market clean-up steps (#203).

The changelog's "On dev.tribes.build, next for tribes.build" section lists them all.

**No factory pause.** The Manager's 0.7.0 changes are the SDK 28 calls (`deploy_contract`,
`update_current_contract`). `create_dao` and `launch_dao` take the same arguments as 0.6.1, so release 2's app
can still create tribes after the Manager upgrade. The one mismatch while release 2's app is live: a tribe
created in that window runs Governor 0.7.0, whose errors are numbered 4200 to 4223. Release 2's app shows those
as raw codes until the promotion, so keep the window between phase 5 and phase 6 short.

**Release notes.** Manage → Contract upgrades shows the note of every release between a module's running
version and 0.7.0, so tribes on 0.4.0 read the 0.6.0, 0.6.1, and 0.7.0 notes.

## Decisions (2026-12-05)

1. **The audit.** The audit package in `docs/audit/` targets 0.7.0 once every internal 0.7.0 audit fix is
   merged (#210, #212, and any follow-ups) and the hashes and `SCOPE.md` are rebuilt. No firm is engaged; the
   freeze tag waits until one is. OpenZeppelin v0.8.0 and soroban-sdk 28 stay out of scope as libraries.
2. **The NQG showcase waits for 0.7.0** on the production Manager, because NQG-01 is fixed only in adapters
   created on 0.7.0 (phase 7).

## Decisions needed before phase 3

1. **When.** About 1.5 hours: the Manager's 720-ledger notice plus the deploy. Existing tribes keep working, and
   the factory stays open.
2. **Migrations 0019 and appdata 0002 and 0003 on the production database** (phase 4). All three are safe
   before the new app: the current app doesn't read them.
3. **The NQG showcase tribe in this release or after.** Creating it in phase 5, right after NqgVotes 0.7.0
   is registered, lets `sites/nqg` ship in the same promotion: the site then shows the tribe in setup for
   about a day, until its scores count and it launches. Otherwise the site ships with the next promotion.
4. **`builder-auctions`.** Upgrade it from 0.6.1 to 0.7.0 by proposal, as the first proof, as in release 2.

## Phase 1: ready on `dev`

1. Contracts 0.7.0 released and proven on dev.tribes.build (the 0.7.0 dev plan, phases 1 to 6), with
   `contracts-0.7.0` tagged.
2. The dev NQG rehearsal tribe (`release-061-nqg`) launched, with #183's NQG screens checked on it.
3. Dev's indexer replayed for #180's `dao_vote_adapters`, so NQG adapter events show on dev.
4. Docs on `dev`: the changelog's "On dev.tribes.build, next for tribes.build" section becomes this release's
   entry, `TODOS.md`, and `apps/docs/content/reference/contract-addresses.mdx` for 0.7.0. Run the placeholder
   check (`docs/AGENT_WORKFLOW.md`).

## Phase 2: production checks (read-only)

| Piece | Check |
|---|---|
| Contracts | The production Manager's `wasm_hash` is `13fa94e6…` and `current_implementations` matches `deploys/release-2/post-release-state.json`. Every tribe's module versions, for the `approve_upgrade` paths in phase 5 |
| Database | Migrations 0001 to 0018 and appdata 0001 on `production`, with checksums matching `dev`'s files |
| Goldsky | The pipeline generated from `prod.env` on `dev` matches the running one |
| Vercel | `APP_WRITER_DATABASE_URL` is set on `builder-stellar-web` (Production): the shared store and chosen names need it. `UPLOAD_BUDGET_PER_HOUR` is optional (`docs/DEV_DEPLOYMENT.md`) |

## Phase 3: freeze window opens

1. Announce the window. Merge nothing else into `dev` until phase 6 ends.
2. Snapshot the production database (a Neon branch from `production`) **(approval)**.
3. Record the production Manager's state in `deploys/release-3/pre-release-state.json`: the rollback
   reference.

## Phase 4: database

1. Apply 0019 and appdata 0002 and 0003, and refresh grants on `production` **(approval)**:
   `./db/migrate.sh`, `./db/appdata/migrate.sh`, and `./db/grant-permissions.sh` with the production owner URL
   (direct host).
2. Check `/api/health` on www.tribes.build stays healthy.

## Phase 5: contracts on the production Manager (testnet-admin, each **approval**)

All runs from the `contracts-0.7.0` tag, with `WASM_DIR=target/wasm-build/<built-commit>/wasm`.

1. Manager 0.7.0, run twice, the second time after 720 ledgers:
   `DEPLOY_IDENTITY=testnet-admin node scripts/upgrade-contract.mjs manager configs/testnet-manager.json 13fa94e61265905515d3ff536caa8948e12a58c752d56e3c25b7a5dc2aef12ed`.
   The 0.6.1 Manager exposes `get_implementation_version`, so no `LEGACY_MANAGER_VERSION`. Check: `version` is
   `0.7.0`, and tribes and slugs still resolve.
2. Each of the seven modules from 0.6.1, with `configs/testnet-builder-dao-1.json` (`builder-auctions`, on
   0.6.1 since release 2). `builder-auctions` has no ClaimMinter, so approve the ClaimMinter path with
   `MODULE_ADDRESS` set to another tribe's module. Then every older `from` hash phase 2 finds, at least the
   0.4.0 paths other tribes run, with `MODULE_ADDRESS` set to one of their modules. Move each payload into
   `deploys/release-3/`, and restore release 2's tracked payloads if the script overwrote them.
3. `set_latest_implementation` for all seven, then `set_current_implementations` with the seven 0.7.0 hashes.
4. NqgVotes: `DEPLOY_IDENTITY=testnet-admin node scripts/register-nqg-votes.mjs configs/testnet-manager.json`.
5. Verify read-only: `version`, `wasm_hash`, the latest pointers, `current_implementations`,
   `current_nqg_votes`, and `get_dao_by_slug` for a few tribes. Simulate `create_dao`, token-weighted and NQG
   (not sent). Record `deploys/release-3/post-release-state.json`.
6. If decision 3 says so: phase 7, steps 1 to 3, now, and add `sites/nqg` to `dev` before phase 6.

## Phase 6: promote the web app

1. Open the `dev` → `main` PR (a release promotion) **(approval to merge)**. `main` needs one review, so it is
   merged by the user or a reviewer. The build log must say "Web deployment set to manager:CCLBJAC5…
   (builder-testnet-manager.json)".
2. Smoke test on www.tribes.build:
   - a tribe page, a proposal page, Market, and Manage → Contract upgrades showing the 0.7.0 upgrades with
     their notes;
   - the home page with a saved signed launch (#192);
   - an `.xlm` name shown in place of an address;
   - market, auctions, and club.showcase.tribes.build, and nqg.showcase.tribes.build if it shipped.
3. Release check (`docs/qa/WALKTHROUGHS.md`): Freighter on a real device, sign in, vote, sign out.
4. Upgrade `builder-auctions` by proposal from 0.6.1 to 0.7.0, the Treasury first as release 2 did
   (`docs/CONTRACT_UPGRADES.md`, "Treasury before Governor").

## Phase 7: NQG showcase site

Release 2's phase 7 (`docs/plans/release-main-2.md`), unchanged except that it starts only once NqgVotes
0.7.0 is current on the production Manager (phase 5, step 4), so the tribe's adapter has the NQG-01 fix:

1. A new round on SCF's NQG contract that keeps every account the current round scores and adds the three
   showcase founders **(approval)**. Run `nqg-keeper.mjs status` on every adapter that reads the contract first.
2. Create the tribe from `presets/nqg/dao.json` on the production Manager, then run `admin_checklist`
   **(approval)**.
3. Bring in the scores **(approval)**: `nqg-keeper.mjs sync --no-wait`, then `sync` again after the activation
   delay (87,300 seconds, about a day).
4. Launch the tribe **(approval)**.
5. `sites/nqg` and walkthrough W21, one PR into `dev` (the template session), then a promotion: this release's
   if decision 3 says so, or the next one.
6. Add `nqg.showcase.tribes.build` to the Vercel project and WalletConnect (the user).
7. Keep the scores alive: the renewal sweep and the scheduled `nqg-keeper.mjs all`. The keeper's cron still
   needs the `testnet-renewer` key (`TODOS.md`).

## Rollback

| Failure | Response |
|---|---|
| Phase 4 breaks the current app | `./db/rollback.sh --steps 1` and `./db/appdata/rollback.sh --steps 2` |
| Manager upgrade fails before `upgrade_manager` | Nothing changed on chain; fix and retry |
| Manager misbehaves after the upgrade | Approve the reverse path to `13fa94e6…` and upgrade back (no storage change) |
| A bad module release | `set_latest_implementation` back to the 0.6.1 hashes and `revoke_implementation` the 0.7.0 hash; tribes already on it upgrade back by proposal |
| A bad NqgVotes release | `set_current_nqg_votes` back to `51183a4e…` and `revoke_implementation` the 0.7.0 hash: launched NQG tribes keep their adapter |
| Web build broken | Revert the merge on `main` |

## Not in this release

- Mainnet. This release stays on Stellar testnet.
- The freeze tag for an external audit: it waits until a firm is engaged.

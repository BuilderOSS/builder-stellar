# Release plan: promote `dev` to `main` (release 2)

Status: **live on tribes.build since 2026-12-04** (#185, the web app at 16:04 UTC; the factory reopened at
16:08 UTC). Phases 1 to 6 are done except phase 6's Freighter check (the user); `builder-auctions` runs
0.6.1 (records below). Contracts 0.6.1 are proven on dev.tribes.build
(`docs/plans/release-dev-contracts-0.6.1.md`, phases 1 to 6; the dev NQG tribe's launch follows on 2026-12-05 and
doesn't block this release). Phase 2's checks are in `deploys/release-2/phase-2-checks.md`. Production goes from its 0.5.0 Manager straight to contracts 0.6.1, which include the security audit's
fixes (#168, `docs/audit/README.md` "Audit 0.6.0 fixes"); 0.6.0 is never registered there. Every step marked
**(approval)** is outward-facing and waits for an explicit go-ahead at the time it runs; the `testnet-admin`
key signs only those.

## What ships

| Piece                                              | `main` today (www.tribes.build)                                         | After the release                         |
| -------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------- |
| Web app                                            | `builder-stellar-web`, `main` @ release 1 (`f1b07fb`)                   | `dev` @ the release commit                |
| Manager `CCLBJAC5…EK72ZD`                          | `ab1d0d17…` (0.5.0)                                                     | 0.6.1, from the `contracts-0.6.1` tag     |
| Governor, Metadata                                 | `8bc3a922…`, `a378c228…` (0.5.0)                                        | 0.6.1, announced; tribes upgrade by vote  |
| Token, Auction, Treasury, Marketplace, ClaimMinter | `3f36abc9…`, `8130c851…`, `597a9e04…`, `f28ebc99…`, `e1c18db9…` (0.4.0) | 0.6.1, announced; tribes upgrade by vote  |
| NqgVotes                                           | none                                                                    | 0.6.1, current for new NQG tribes         |
| Database (Neon `production`)                       | migrations to 0011                                                      | + 0012 to 0017                            |
| Goldsky `builder-stellar-testnet`                  | release 1's pipeline                                                    | `dev`'s (`prod.env`), with the new events |
| Docs (docs.tribes.build)                           | already from `dev`                                                      | unchanged                                 |

**Production starts from dev's old code.** The production Manager runs `ab1d0d17…`, the code the dev Manager
ran before 0.6.0, and its current modules are those 0.4.0 hashes (`deploys/release-1/post-release-state.json`).
`contracts/e2e/src/release_0_6_0.rs` starts from that code and upgrades it to this checkout's build, so on
`dev` it rehearses production's path to 0.6.1: the Manager after its notice, the old-shape `create_dao`
refused, modules upgraded in setup and by proposal, and new token-weighted and NQG tribes. Production records
`ab1d0d17…` as Manager 0.5.0, which is the `LEGACY_MANAGER_VERSION` the Manager script needs (it
asks for it on every Manager upgrade, and registers that hash only if it is missing).

**The contract changes** are those of 0.6.0 and 0.6.1 (the "What ships" tables of both dev plans): payment-asset
checks, the storage gates, private sales (who can join), the locked-token gate and NQG, then the audit fixes. No
storage layout changes, so no `migrate()` step. `create_dao`'s vote source argument changes between 0.5.0 and
0.6.x, so the factory is paused from before the Manager upgrade until the new web app is live.

**Release notes.** Manage → Contract upgrades and each upgrade proposal show the note of every release between
a module's running version and the target, so production tribes read the 0.6.0 notes and the 0.6.1 notes.

**The web app** brings everything merged into `dev` since release 1: private sales, NQG, the audit fixes,
white-label sites (#155, #160, #157), and Flag it. White-label showcase sites point at production tribes, so
they first work on tribes.build with this release. Flag it goes live on tribes.build with this release:
`APP_WRITER_DATABASE_URL` and the appdata migration are already on production (phase 2; `docs/FLAG_IT.md`).

## Decisions (2026-12-04)

1. **When.** Today, 2026-12-04: a window of about 1.5 hours with the factory paused (the Manager's
   720-ledger notice plus the deploy). Existing tribes keep working throughout.
2. **Migrations 0012 to 0017 on the production database.** Applied in phase 4, after a snapshot.
3. **Existing production tribes** upgrade each module by their own vote, whenever they choose. We upgrade
   `builder-auctions` ourselves as the first proof, as in release 1.
4. **Flag it** goes live with this release.

## Phase 1: ready on `dev`

1. Contracts 0.6.1 released and proven on dev.tribes.build (the 0.6.1 dev plan, phases 1 to 6).
2. `MANAGER_DEPLOYMENT_FILE=deploys/builder-testnet-manager.json` is still set on `builder-stellar-web`
   (Production), from release 1. It's sensitive and can't be read back: phase 6 checks the build log instead.
3. Docs on `dev`: the changelog's "On dev.tribes.build, next for tribes.build" section becomes this release's
   entry, and `TODOS.md`. Done with the phase 5 record: the changelog's "December 2026", Contract addresses for
   tribes.build on 0.6.1, and the release 2 dependencies in `TODOS.md`. The placeholder check
   (`docs/AGENT_WORKFLOW.md`) found only intended examples.

## Phase 2: production checks (read-only)

| Piece     | Check                                                                                                                                                                                                                      |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts | The production Manager's `wasm_hash` is `ab1d0d17…` and `current_implementations` matches `post-release-state.json`. Every tribe's module versions (each module's `version()`), for the `approve_upgrade` paths in phase 5 |
| Database  | Migrations 0001 to 0011 on `production`, with checksums matching `dev`'s files. The release adds 0012 to 0018 (0018, `app.activity_feed` with NQG and claim recovery rows, came with #180) |
| Goldsky   | The pipeline generated from `prod.env` on `dev` differs from the running one by added events and, since #180, the `dao_vote_adapters` allowlist. A replay only rebuilds rows from past events: production has no `nqg_votes_deployed` or `claims_recovered` event and no `unknown`-role row (checked 2026-12-04, 9 `dao_created` only), so an in-place apply is enough there. Dev has NQG adapters, so dev replays |
| Vercel    | Any variable `dev` reads that `builder-stellar-web` lacks (compare with `docs/DEV_DEPLOYMENT.md`)                                                                                                                          |

## Phase 3: freeze window opens

1. Announce the window. Merge nothing else into `dev` until phase 6 ends.
2. Snapshot the production database (a Neon branch from `production`) **(approval)**.
3. Record the production Manager's state in `deploys/release-2/pre-release-state.json`: `version`,
   `wasm_hash`, `current_implementations`, latest pointers, `upgrade_delay`, and every tribe's module versions.
   This is the rollback reference.

## Phase 4: database and indexer (indexer first, so the first new event is decoded)

1. Apply 0012 to 0018 and refresh grants on `production` **(approval)**:
   `./db/migrate.sh` and `./db/grant-permissions.sh` with the production owner URL (direct host).
2. Apply the pipeline in place **(approval)**, from `packages/goldsky`:
   `GOLDSKY_ENV_FILE=prod.env pnpm generate && GOLDSKY_ENV_FILE=prod.env ./scripts/deploy.sh deploy`, then
   `goldsky turbo restart builder-stellar-testnet` if the logs show no fresh start (see the record). No replay
   on production: the new `dao_vote_adapters` allowlist and events have nothing to rebuild there (phase 2), and
   it must be live before the first NQG tribe is created, which phase 6, step 3 allows. The full-replay redeploy
   in `packages/goldsky/README.md` applies to dev, which already has NQG adapters.
3. Check `/api/health` on www.tribes.build stays healthy (the current app ignores the new views).

### Phase 4 record (2026-12-04)

Applied before #180 merged: 0012 to 0017 and grants (after the snapshot `snapshot-release-2-2026-12-04`), and
the pipeline from `dev` at that time (Running, updated 09:58 UTC); `/api/health` stayed healthy. After #180:
0018 and grants at 11:55 UTC, then the pipeline from `dev` in place at 11:56. `goldsky turbo apply` stored the
new definition but didn't restart the running job, so `streamling.dao_vote_adapters` wasn't created until
`goldsky turbo restart builder-stellar-testnet` (state kept, no replay) at 12:01. Its log reads "Successfully
created table: streamling.dao_vote_adapters". Afterwards raw, decoded, and feed rows are equal (928), no row has
role `unknown`, and `/api/health` is healthy. After an in-place apply that adds a dynamic table, check its
log for a fresh start, and restart if there is none.

## Phase 5: contracts on the production Manager (testnet-admin, each **approval**)

All runs from the `contracts-0.6.1` tag, with `WASM_DIR=target/wasm-build/<built-commit>/wasm`.

1. Pause: `stellar contract invoke --id $MGR --network testnet --source-account testnet-admin -- pause_factory`.
   Check: simulating `create_dao` fails with 7111. Existing tribes keep working.
2. Manager 0.6.1, run twice, the second time after 720 ledgers (the first run prints the ledger):
   `LEGACY_MANAGER_VERSION=0.5.0 DEPLOY_IDENTITY=testnet-admin node scripts/upgrade-contract.mjs manager configs/testnet-manager.json ab1d0d172f65f47cdcb2e11391e34745a65ec9635f735df9e9a06289ffb7d853`.
   Check: `version` is `0.6.1`, and tribes and slugs still resolve.
3. Each of the seven modules, with a launched tribe's config (`configs/testnet-builder-dao-1.json`,
   `builder-auctions`), from its current hash. The script uploads, registers, approves, and writes a proposal
   payload, but sends nothing to the tribe. `builder-auctions` runs the 0.5.0 Governor and Metadata; the other
   eight tribes run their 0.4.0 code, so also approve, with `MODULE_ADDRESS` set to one of those tribes' modules
   or a direct `approve_upgrade`, Governor `41ad48e8fdbe4a4229ce7821fd207c1c7d06033a24e6bfa09efeb74a02b054dd`
   and Metadata `44a0c4b673638b70ce8d8e9554db7903c208d00047c5e732db015b9942e62efb` to 0.6.1 (phase 2).
4. `set_latest_implementation` for all seven, then `set_current_implementations` with the seven 0.6.1 hashes.
5. NqgVotes: `DEPLOY_IDENTITY=testnet-admin node scripts/register-nqg-votes.mjs configs/testnet-manager.json`.
6. Verify read-only: `version`, `wasm_hash`, the latest pointers, `current_implementations`,
   `current_nqg_votes`, and `get_dao_by_slug` for a few tribes. Record `deploys/release-2/post-release-state.json`.

### Phase 5 record (2026-12-04)

| Step | Result |
|---|---|
| Pause | `pause_factory` at about 10:00 UTC; `FactoryPaused` reads `true` |
| Manager | First run: 0.6.1 registered, approved at ledger 6070940, latest set at 6070942. Second run at 11:40 UTC (ledger 6072140): `version` `0.6.1`, `wasm_hash` `13fa94e6…`, storage version 1 |
| Module paths | Nine approved: Token, Auction, Treasury, Marketplace, and ClaimMinter from 0.4.0; Governor and Metadata from both 0.5.0 and 0.4.0 |
| Pointers | `latest_pointer` for the seven modules and `current_implementations` are the 0.6.1 hashes |
| NqgVotes | 0.6.1 `51183a4e…` registered and current |
| Check | `builder-auctions`, `builder-market`, `test`, and `fast-dao` resolve by slug. Every tribe still runs its own code (48 modules on 0.4.0, 2 on 0.5.0) until it votes to upgrade |

The payloads are in `deploys/release-2/`. `builder-auctions` has no ClaimMinter and runs the 0.5.0 Governor
and Metadata, so three paths were approved with `MODULE_ADDRESS` set to the `test` tribe's module: ClaimMinter
`CCE7TJOF…`, Governor `CCY5XUNN…`, and Metadata `CCOAJ7IN…`. Those three files record the approval only: their
`governor` and `treasury` fields are `builder-auctions`' and don't match their `target`, so don't propose from
them. The factory stays paused until phase 6, step 3.

## Phase 6: promote the web app, then reopen

1. Open the `dev` → `main` PR (a release promotion) **(approval to merge)**. `main` needs one review, so it is
   merged by the user or a reviewer. Vercel deploys www.tribes.build from `main`; the build log must say
   "Web deployment set to manager:CCLBJAC5… (builder-testnet-manager.json)".
2. Smoke test on www.tribes.build: sign in, a tribe page, a proposal page, Market, and Manage → Contract
   upgrades showing the 0.6.1 upgrades with the 0.6.0 and 0.6.1 release notes.
3. `unpause_factory` **(approval)**, then prove `create_dao` by simulation with the new argument (no permanent
   test tribe on production), token-weighted and NQG.
4. Release check (`docs/qa/WALKTHROUGHS.md`): Freighter on a real device, sign in, vote, sign out.
5. Upgrade `builder-auctions` by proposal: the Treasury alone first, then every other module, so the
   Governor's new proposal check applies from its upgrade on (`docs/CONTRACT_UPGRADES.md`, "Treasury before
   Governor").

### Phase 6 record (2026-12-04)

| Step | Result |
|---|---|
| Promotion | #184 (this release's record and changelog) merged into `dev` at 15:59 UTC, then #185 (`dev` → `main`) at 16:00 |
| Build | `builder-stellar-web` production deploy Ready at 16:04, aliased to www.tribes.build. Its log: "Web deployment set to manager:CCLBJAC5DM66J3TFQVZOZ3F4Q3TV4CZKBT5ZADRTE7BZPF3QAIEK72ZD (builder-testnet-manager.json)". `/api/health` healthy |
| Smoke test | No console errors anywhere. Home lists the tribes. Contract upgrades on `builder-auctions` shows six upgrades to 0.6.1 with both release notes (Governor and Metadata from 0.5.0), and on `test` six from 0.4.0. The proposal list and a proposal page, `builder-market`'s Market, and the create flow load. Tribe links by name work (`/dao/builder-auctions`). market, auctions, and club.showcase.tribes.build each show their tribe in their own theme (club its members-only page), and the activity feed shows "Manager upgraded to version 0.6.1 (was 0.5.0)". Sign-in and voting need a wallet: step 4 |
| Unpause | `unpause_factory` at 16:08 UTC, [`b943a77c…`](https://stellar.expert/explorer/testnet/tx/b943a77c5af5b61f5d28d234d24e6d3efcfe5d6c5e0dc50d59386660701e8370); `FactoryPaused` reads `false` |
| `create_dao` | Simulated, not sent, with the 0.6.1 dev plan's configs (`configs/release-0.6.1-token-dao.json`, `configs/release-0.6.1-nqg-dao.json`, deployer `testnet-dev`): both succeed. The token-weighted one deploys and registers its modules. The NQG one emits `NqgVotesDeployed` (adapter `CAEMCACR…`) and `DaoCreated`. Neither tribe exists on chain afterwards |
| Freighter check | Open: the user, on a real device |
| `builder-auctions` | Upgraded by two proposals, with the user's go-ahead, `testnet-admin` proposing and voting (10 of 31 votes; threshold 1, quorum 10%). Treasury alone, proposal `5efc196a…`: propose [`24d8a413…`](https://stellar.expert/explorer/testnet/tx/24d8a413a56ad28c1ef673ba67e5a3403e8f76bf60113c479452ce50b599775f) at 16:13 UTC, vote [`4714f8b9…`](https://stellar.expert/explorer/testnet/tx/4714f8b9ca40608e170f9bc67681d6b41e613ec1641784b1c4deb315e5c1da0f), queue [`503e86fb…`](https://stellar.expert/explorer/testnet/tx/503e86fb5cc534c43797173a566ea66ed4a8f40df2253f4d2d1ab7eb88393ea4), execute [`439dad08…`](https://stellar.expert/explorer/testnet/tx/439dad08adf108d17cabe7567984c4ca6f8e66015264e3dc408a167b33704c52) at 16:28. Then Token, Metadata, Auction, Governor, and Marketplace, proposal `76c3e371…`: propose [`4a371db3…`](https://stellar.expert/explorer/testnet/tx/4a371db36ce09ca23bf16b9994551970fc9ac7bc02d6e2af3eee3281a681ec72) at 16:29, vote [`42362bcc…`](https://stellar.expert/explorer/testnet/tx/42362bcceb1d44b1fd583d637950dd1d2e75b816594109aaf8905d16ee7ac335), queue [`9f696959…`](https://stellar.expert/explorer/testnet/tx/9f696959d6bec0cc3b6a114138aed2f17cd65d9dc0c0ff1a04dfe75b3b74a8e6), execute [`8647db4a…`](https://stellar.expert/explorer/testnet/tx/8647db4afa116cd7dc3397166a60db4604aa0369e932b12c5767743f34189554) at 16:44. All six modules now report `version` 0.6.1 and storage version 1. It has no ClaimMinter |

`deploy-dao.mjs` has no simulate mode. The simulation ran it with a `stellar` wrapper first on `PATH` that adds
`--send no` to every `contract invoke`, so its `create_dao` step stops after the simulation: the pending tribe it
then reads doesn't exist.

## Phase 7: NQG showcase site (after the release; doesn't block it)

The fourth showcase site, `nqg.showcase.tribes.build`, on a production tribe that votes with NQG scores
(`TODOS.md`, NQG showcase site). It needs NqgVotes 0.6.1 on the production Manager (phase 5, step 5).
The NQG tribe of phase 6 of the 0.6.1 dev plan rehearses steps 2 to 4 on the dev Manager with the same NQG
source (as the 0.6.1 release session reports; its phase 6 record names the tribe and adapter). Check that it
launched before starting. Step 1, scoring new founders in a new round, has no rehearsal. Founder 1,
`testnet-admin`, is also `NQG_ADMIN`, so the account that uploads the scores is a member: the user chose
this for the testnet showcase (2026-12-04), unlike `scripts/nqg-demo.mjs`, which keeps them apart.

1. A new round on SCF's NQG contract `CBRY35HK…ATH2Z` (`docs/qa/NQG_DEMO.md`) that scores the three
   showcase founders (`presets/nqg/dao.json`) **(approval)**. The contract is shared with other testnet
   tribes, so the round must keep every member the current round scores and add the founders: a round
   without them drops their votes, or leaves their next copy empty, when those tribes sync. `NQG_ADMIN`
   uploads the neuron results and runs `calculate_voting_powers`. `scripts/nqg-demo.mjs` does this only
   for its own demo accounts, so scoring these addresses needs its own invocations. First run
   `nqg-keeper.mjs status` on each adapter that reads this contract (the NQG demo's `CAMK4RW4…4UQAQ` in
   `docs/qa/NQG_DEMO.md`, and the dev rehearsal tribe's), so none is mid-copy: a new round makes a copy in
   progress start again. Check:
   `get_voting_powers` still lists every account the previous round scored, and gives each founder a score
   of at least 1.0, the preset's proposal threshold (`proposalThreshold` 10^9 at 9 decimals); validation
   doesn't check this for an NQG tribe, and below it nobody can propose. Every later round must likewise
   keep scoring the founders.
2. Copy `presets/nqg/dao.json` to `configs/testnet-builder-nqg-dao.json` (check the deployer's next nonce
   and that the slug `builder-nqg` is free), then create the tribe **(approval)**:
   `node scripts/deploy-dao.mjs create_dao configs/testnet-builder-nqg-dao.json configs/testnet-manager.json`.
   Then run `admin_checklist` with the same arguments: it adds the artwork and mints the founders, which
   must happen before the first copy in step 3.
3. Bring in the scores **(approval)**: `node scripts/nqg-keeper.mjs sync --adapter <addresses.voteAdapter>
   --source testnet-admin --no-wait` opens and stages the round. The keeper stages only members scored in
   NQG's current round, so without step 1 (or step 2's mint) the epoch has no voting power: `activate`
   fails with `EmptyEpoch` (7915), the keeper abandons it, and the tribe can't launch. Run `sync` again
   after the activation delay (87,300 seconds, about a day) to make it count.
4. Launch the tribe **(approval)**: `node scripts/deploy-dao.mjs launch_dao …`, once the scores count.
5. Add the site: copy `presets/nqg/site/` to `sites/nqg/`, set `id` `nqg`, `name`, `hosts`
   `nqg.showcase.tribes.build`, `devHosts` `nqg.localhost`, and `daoId`, add `nqg` to the showcase list in
   `apps/web/src/lib/site-config/theme.test.ts`, and add walkthrough W21 like W18 to W20. One pull request
   into `dev`, then the next release promotion.
6. Add `nqg.showcase.tribes.build` to the Vercel project and WalletConnect, as for the other showcase sites
   (the user).
7. Keep the scores alive: the tribe's renewal sweep (`renew-dao.mjs`, or Manage → Storage renewal) renews
   members' stored scores, and the scheduled `nqg-keeper.mjs all` brings in each new NQG round
   ([monitoring](../MONITORING.md#maintenance-and-investigation)). Until that cron is installed (`TODOS.md`,
   NQG: proposals to the adapter, and the keeper's cron), run `nqg-keeper.mjs sync --adapter <addresses.voteAdapter>`
   for each new round by hand.

## Rollback

| Failure                                        | Response                                                                                                                                                        |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 4 breaks the current app                 | `./db/rollback.sh --steps 6`; reapply release 1's pipeline                                                                                                      |
| Manager upgrade fails before `upgrade_manager` | Nothing changed on chain; keep the factory paused, fix, retry                                                                                                   |
| Manager misbehaves after the upgrade           | Approve the reverse path to `ab1d0d17…` and upgrade back (no storage change); keep the factory paused, since the old Manager takes the old vote source argument |
| A bad module release                           | `set_latest_implementation` back to the previous hashes and `revoke_implementation` the 0.6.1 hash; tribes already on it upgrade back by proposal               |
| A bad NqgVotes release                         | `revoke_implementation` its hash: new and pending NQG tribes stop, launched ones keep their adapter                                                             |
| Web build broken                               | Revert the merge on `main` and keep the factory paused until the app and the Manager agree again                                                                |

## Not in this release

- Mainnet. This release stays on Stellar testnet.

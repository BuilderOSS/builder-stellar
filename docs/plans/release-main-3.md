# Release plan: promote `dev` to `main` (release 3)

Status: **live on tribes.build since 2026-12-06** (#229, the web app at 06:32 UTC). The deployment, the
contracts, and `builder-auctions`' upgrade are done. Two steps are open: phase 6's Varial check on a real
device (the user), and phase 7's launch of `builder-nqg` after 2026-12-07 06:01 UTC. Contracts 0.7.0 were proven
first on dev.tribes.build (`docs/plans/release-dev-contracts-0.7.0.md`, phases 1 to 6). Production goes from
contracts 0.6.1 (release 2, `docs/plans/release-main-2.md`) to 0.7.0:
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
3. **The NQG showcase tribe is created in this release**, in phase 5 after NqgVotes 0.7.0 is registered and
   before the web promotion, so `sites/nqg` ships in the same promotion (the user, via the template session).
   The site shows the tribe in setup for about a day, until its scores count and it launches.

## Decisions needed before phase 3

1. **When.** About 1.5 hours: the Manager's 720-ledger notice plus the deploy. Existing tribes keep working, and
   the factory stays open.
2. **Migrations 0019 and appdata 0002 and 0003 on the production database** (phase 4). All three are safe
   before the new app: the current app doesn't read them.
3. **`builder-auctions`.** Upgrade it from 0.6.1 to 0.7.0 by proposal, as the first proof, as in release 2.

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
   `LEGACY_MANAGER_VERSION=0.6.1 DEPLOY_IDENTITY=testnet-admin node scripts/upgrade-contract.mjs manager configs/testnet-manager.json 13fa94e61265905515d3ff536caa8948e12a58c752d56e3c25b7a5dc2aef12ed`.
   The script needs `LEGACY_MANAGER_VERSION` on every Manager run, as the 0.7.0 dev run showed.
   `WASM_DIR` is the `wasm/` folder of the container build of `contracts-0.7.0`. Check: `version` is `0.7.0`,
   and tribes and slugs still resolve.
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
6. Phase 7, steps 1 to 3, now (decision 3), each with the user's go-ahead. Send the tribe's token address to
   the template session as soon as `create_dao` confirms, so its `sites/nqg` PR merges into `dev` before phase 6.

### Phases 2 to 5 record (2026-12-06)

| Step | Result |
|---|---|
| Phase 2 | The production Manager ran 0.6.1 `13fa94e6…`, its `current_implementations` matched `deploys/release-2/post-release-state.json`, the factory was open, migrations were at 0018 and appdata 0001, `/api/health` healthy with 9 tribes. The pipeline is unchanged since release 2 |
| Phase 3 | Snapshot `snapshot-release-3-2026-12-06` (`br-odd-bread-b5262v8t`); `deploys/release-3/pre-release-state.json`: `builder-auctions` on 0.6.1, the other eight tribes on 0.4.0 (Governor `41ad48e8…`, Metadata `44a0c4b6…`) |
| Phase 4 | 0019 and appdata 0002 and 0003 applied with grants; `/api/health` stayed healthy |
| Manager | First run approved at ledger 6101695 (04:42 UTC), notice to 6102416. Second run at 05:42: `version` `0.7.0`, `wasm_hash` `71213cf3…`, storage version 1; tribes resolve by slug. `LEGACY_MANAGER_VERSION=0.6.1` on both runs |
| Module paths | 14 approved during the notice: Token, Metadata, Auction, Governor, Treasury, and Marketplace from 0.6.1 through `builder-auctions`; the ClaimMinter from 0.6.1 by a direct `approve_upgrade` (no production tribe has a 0.6.1 ClaimMinter); all seven from 0.4.0 through `audit-market`'s modules, the hashes every 0.4.0 tribe runs. Payloads in `deploys/release-3/` |
| Pointers and NqgVotes | The seven 0.7.0 hashes are latest and current; NqgVotes 0.7.0 `60a0c929…` registered and current. `deploys/release-3/post-release-state.json` |

### Phase 7 record (2026-12-06 and 2026-12-07)

| Step | Result |
|---|---|
| 1. NQG round 3 | No adapter reading the contract was mid-copy (the NQG demo's, `release-061-nqg`'s and `release-070-nqg`'s). As `testnet-admin`: `set_current_round` 3 [`35a66e24…`](https://stellar.expert/explorer/testnet/tx/35a66e240d8551f5d55fd717e56452703197dfcde766ed893303dc183f88918d); Neuron1 set to each account's score and Neuron2 and Neuron3 to 0 [`c13f1f85…`](https://stellar.expert/explorer/testnet/tx/c13f1f85ae948eedca65c021852c42ee684384441a8a2e9df9e7c6a9fb847c7a), [`aa0c80e6…`](https://stellar.expert/explorer/testnet/tx/aa0c80e6b68761462be22afb574022335e992357260502aabd09a39a3ee19537), [`ef84264d…`](https://stellar.expert/explorer/testnet/tx/ef84264ddf8cbb31244ca2d2869b6e0cd19c52c6c47adaedd62a66680f724ac2); `calculate_voting_powers` [`558acec9…`](https://stellar.expert/explorer/testnet/tx/558acec99cf45bf2e21b405169f85f9a21a0f712e24100be61cabb3befc7924d). The contract's score is the sum of its layers, so the five accounts round 2 scored keep exactly 233.0, 152.5, 126.2, 81.5, and 40.5, and the three showcase founders score 100.0 each. (Round 2's neuron results can't be read back: `get_neuron_result_round` answers `NeuronResultNotSet`.) |
| 2. Create | `configs/testnet-builder-nqg-dao.json` (the preset, nonce 4, unused); `builder-nqg` requested; token `CAAWHM43I4Y44TRN6MTPULH5RYRGIPB5BEUMI4J7ZGCUWTOG323GAPDJ`, adapter `CDP7SEGH…` whose code hashes to NqgVotes 0.7.0; checklist done, one membership per founder. `deploys/builder-testnet-dao-4.json` |
| 3. Scores | Epoch 1 (round 3) opened [`d7b15dd0…`](https://stellar.expert/explorer/testnet/tx/d7b15dd01a4c6843f419b798f1ef9e4067d3f953663c3f380e180158f62db262) and staged [`de32d72d…`](https://stellar.expert/explorer/testnet/tx/de32d72dc27676d83db5df5638a92515ab5ac0688f797b9475e8ef414471afa7); it counts from 2026-12-07 06:01 UTC, then launch (approval) |
| 4. Launch | 2026-12-07: epoch 1 activated [`2d338153…`](https://stellar.expert/explorer/testnet/tx/2d338153b294594c2d87218906e7acd2e1debd74c6fde698899b071da33ae55d) (three founders, 100.0 votes each, 300.0 in total), then `builder-nqg` launched [`88a6ce57…`](https://stellar.expert/explorer/testnet/tx/88a6ce57f826360673bbe9a0952fd10dcf9e4dee0d3efbd0025970288b7f37be) and claimed its name. Voting rules: "Voting power comes from NQG round 3, copied in 1 day ago." and "Up to date" |
| 5. Site | `sites/nqg` (#227) shipped with release 3. nqg.showcase.tribes.build shows the launched tribe in its theme, with "The tribe launched" in its activity |
| 6. Domain | On `builder-stellar-web` and verified; in WalletConnect (the user) |
| 7. Scores alive | The tribes.build keeper cron (#220) brings in new rounds every 6 hours; Manage → Storage renewal renews members' scores |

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
3. Release check (`docs/qa/WALKTHROUGHS.md`): Varial (formerly Freighter) on a real device, sign in, vote, sign out.
4. Upgrade `builder-auctions` by proposal from 0.6.1 to 0.7.0, the Treasury first as release 2 did
   (`docs/CONTRACT_UPGRADES.md`, "Treasury before Governor").

### Phase 6 record (2026-12-06)

| Step | Result |
|---|---|
| Promotion | #222, #227, and #228 merged into `dev`, then #229 (`dev` → `main`) merged by the user at 06:31 UTC |
| Build | `builder-stellar-web` production deploy Ready at about 06:34, aliased to www.tribes.build. Its log: "Web deployment set to manager:CCLBJAC5DM66J3TFQVZOZ3F4Q3TV4CZKBT5ZADRTE7BZPF3QAIEK72ZD (builder-testnet-manager.json)". Vercel lists both crons, `nqg-keeper` (every 6 hours) and `code-ttl` (Mondays), and both routes answer 401 without the secret. `/api/health` healthy with 10 tribes |
| Smoke test | No console errors. Contract upgrades: `builder-auctions` six upgrades 0.6.1 → 0.7.0, `test` six from 0.4.0. Proposals (untitled ones read "Untitled proposal"), Market. market, auctions, and club.showcase.tribes.build as before; nqg.showcase.tribes.build shows Builder NQG in its theme, being set up, with the corrected copy (#228) |
| `builder-auctions` | Treasury alone, proposal `602f749c…`: propose [`da348765…`](https://stellar.expert/explorer/testnet/tx/da348765f89e5856bc83c82b22b1f6c65b443ab301c871b730006828741ff034) 06:45 UTC, vote [`633734fc…`](https://stellar.expert/explorer/testnet/tx/633734fc5b5bdb68b97572b0eca183d58846d816e8303517d62890509b05f8f9), queue [`5585409d…`](https://stellar.expert/explorer/testnet/tx/5585409d2bfbb340b8ed67d6d4a5b6f4893e93281ad6869709e3200de42ee03c), execute [`f220731d…`](https://stellar.expert/explorer/testnet/tx/f220731da475c3ede9da456baaac0e9888218f94b9b6e5f20209beeae19b5999) 07:00. Token, Metadata, Auction, Governor, and Marketplace, proposal `e419e8e0…`: propose [`57878fa8…`](https://stellar.expert/explorer/testnet/tx/57878fa80c53fa12c677b8da9ec5fe11ea0421fc85352b6512a2d9548db8494a) 07:01, vote [`3ef09e85…`](https://stellar.expert/explorer/testnet/tx/3ef09e85c8b9efe35a5020ed471de1a62cd7c65e7baaa23ad3a96adb31f399b7), queue [`23c83583…`](https://stellar.expert/explorer/testnet/tx/23c83583a3e5b606ad56bdcbffb1387592c9f302cf3dad1ae21341f0d3a86b9c), execute [`7496a857…`](https://stellar.expert/explorer/testnet/tx/7496a8571700046883d6ed6e69614c53cbab1e2807ba9feac2cdb481698c378e) 07:16. All six modules report 0.7.0 |
| Varial check | Open: the user, on a real device |

## Phase 7: NQG showcase site

The fourth showcase site, `nqg.showcase.tribes.build`, on a production tribe that votes with NQG scores
(`TODOS.md`, NQG showcase site). It needs NqgVotes 0.7.0 on the production Manager (phase 5, step 4), so the
tribe's adapter has the NQG-01 fix (the user, 2026-12-05). The NQG tribe of phase 6 of the 0.6.1 dev plan
(`release-061-nqg`) rehearses steps 2 to 4 on the dev Manager with the same NQG source. Check that it launched
before starting (phase 1, step 2). Step 1, scoring new founders in a new round, has no rehearsal. Founder 1,
`testnet-admin`, is also `NQG_ADMIN`, so the account that uploads the scores is a member: the user chose this for
the testnet showcase (2026-12-04), unlike `scripts/nqg-demo.mjs`, which keeps them apart.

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
   into `dev` (the template session), then this release's promotion (decision 3).
6. Add `nqg.showcase.tribes.build` to the Vercel project and WalletConnect, as for the other showcase sites
   (the user).
7. Keep the scores alive: the tribe's renewal sweep (`renew-dao.mjs`, or Manage → Storage renewal) renews
   members' stored scores, and the keeper's Vercel Cron job (`/api/cron/nqg-keeper`) brings in each new NQG round
   ([monitoring](../MONITORING.md#maintenance-and-investigation)). Until `CRON_SECRET` and `KEEPER_SECRET_KEY` are set
   on `builder-stellar-web` (`TODOS.md`, Operations), run `nqg-keeper.mjs sync --adapter <addresses.voteAdapter>`
   for each new round by hand.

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

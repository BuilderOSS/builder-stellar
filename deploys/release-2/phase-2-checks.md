# Release 2, phase 2: production checks (read-only)

Run on 2026-12-04 (state recorded 09:28 UTC) from `dev` @ `a5bdcff8`, for `docs/plans/release-main-2.md` phase 2.
Nothing was written anywhere: on-chain calls were simulated (`--send no`) or ledger reads, the database
checks were `SELECT`s, the Goldsky pipeline was generated and compared but not applied, and Vercel was read
by variable name only.

| Check     | Result                                                                                                     |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| Contracts | Manager matches release 1. **Two `from` hashes beyond the plan's list**: Governor and Metadata 0.4.0        |
| Database  | Matches: 0001 to 0011 applied, every checksum equal to `dev`'s file. Also `appdata` 0001 is applied        |
| Goldsky   | Matches: only added events, plus one wider `addresses` pick. No replay                                      |
| Vercel    | Nothing required is missing. `APP_WRITER_DATABASE_URL` is now set on Production, so Flag it turns on       |

## 1. Contracts

The full record is [`production-state-before.json`](production-state-before.json) (recorder: an adaptation of
the 0.6.1 dev release's `record-state.mjs` that also fetches each contract's code and hashes it).

**Manager `CCLBJAC5…EK72ZD`**: as release 1 left it (`deploys/release-1/post-release-state.json`).

| Field                     | Value                                                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| `version`                 | `0.5.0`                                                                                                   |
| `wasm_hash`               | `ab1d0d172f65f47cdcb2e11391e34745a65ec9635f735df9e9a06289ffb7d853`, also the sha256 of the fetched code   |
| `admin`                   | `GCLGEIQB…U3MQU6CO`                                                                                       |
| `upgrade_delay`           | `720`                                                                                                     |
| Factory paused            | `false` (the instance's `FactoryPaused` entry; 0.5.0 has no view for it)                                 |
| `current_implementations` | The seven hashes of `post-release-state.json`, unchanged                                                  |
| Latest pointers           | Manager to ClaimMinter unchanged since release 1 (same hashes and `set_ledger`s); `NqgVotes` has none     |
| `current_nqg_votes`       | Not on 0.5.0 (no such function); NqgVotes arrives with 0.6.1                                             |

**Tribes.** Nine on `https://www.tribes.build/api/platform/tribes`: seven operational and two pending. Each
module's code hash is the sha256 of `stellar contract fetch`, and it equals the instance entry's executable
hash for every module.

| Tribe                     | Token    | Metadata | Governor | Treasury | Auction  | Marketplace | ClaimMinter |
| ------------------------- | -------- | -------- | -------- | -------- | -------- | ----------- | ----------- |
| `builder-auctions`        | 0.4.0    | 0.5.0    | 0.5.0    | 0.4.0    | 0.4.0    | 0.4.0       | none        |
| `builder-market`          | 0.4.0    | 0.4.0 \* | 0.4.0 \* | 0.4.0    | none     | 0.4.0       | 0.4.0       |
| `builder-claims`          | 0.4.0    | 0.4.0 \* | 0.4.0 \* | 0.4.0    | none     | none        | 0.4.0       |
| `audit-market`            | 0.4.0    | 0.4.0 \* | 0.4.0 \* | 0.4.0    | 0.4.0    | 0.4.0       | 0.4.0       |
| `test`                    | 0.4.0    | 0.4.0 \* | 0.4.0 \* | 0.4.0    | none     | 0.4.0       | 0.4.0       |
| `drive-launch`            | 0.4.0    | 0.4.0 \* | 0.4.0 \* | 0.4.0    | none     | none        | 0.4.0       |
| `fast-dao`                | 0.4.0    | 0.4.0 \* | 0.4.0 \* | 0.4.0    | 0.4.0    | none        | none        |
| `CDVE4P6Y…` (pending)     | 0.4.0    | 0.4.0 \* | 0.4.0 \* | 0.4.0    | 0.4.0    | none        | none        |
| `CBJ7YXNN…` (pending)     | 0.4.0    | 0.4.0 \* | 0.4.0 \* | 0.4.0    | none     | none        | 0.4.0       |

\* runs a `from` hash the plan doesn't list.

### Every `from` hash on production

Nine hashes in all. Each is registered on the Manager at the version shown (`get_implementation_version`).

| Module      | Version | Code hash                                                          | Tribes | In the plan |
| ----------- | ------- | ------------------------------------------------------------------ | ------ | ----------- |
| Token       | 0.4.0   | `3f36abc90cf93a136549ecbf63d90f1665e2db85e1dad3191d7d030fb90f4f2d` | 9      | yes         |
| Metadata    | 0.5.0   | `a378c2282e883327a3a919e70280033cc87e0279b6be5c924ccbd035a57370da` | 1      | yes         |
| Metadata    | 0.4.0   | `44a0c4b673638b70ce8d8e9554db7903c208d00047c5e732db015b9942e62efb` | 8      | **no**      |
| Governor    | 0.5.0   | `8bc3a9223bb083f4d91bd342becd89f9b35acec40da76e7def89deac44465807` | 1      | yes         |
| Governor    | 0.4.0   | `41ad48e8fdbe4a4229ce7821fd207c1c7d06033a24e6bfa09efeb74a02b054dd` | 8      | **no**      |
| Treasury    | 0.4.0   | `597a9e042d3ddc0d42ef3b5b4434711696e52426b2dab60822cd9c5acf13903d` | 9      | yes         |
| Auction     | 0.4.0   | `8130c8518553071a4d2798a9a7eef99dd334638349917719429452ea0bc0b7ff` | 4      | yes         |
| Marketplace | 0.4.0   | `f28ebc99593a7ccfdce250a3ed49013b5feeb9917de931a3d89db4f34e2e4bb4` | 4      | yes         |
| ClaimMinter | 0.4.0   | `e1c18db983f8f9d1fcddf05ec1aeb142690fd576533aa532d4b179eb7c6079aa` | 6      | yes         |

**For phase 5.** Only `builder-auctions` upgraded its Governor and Metadata in release 1; every other tribe
still runs release 1's starting code (`deploys/release-1/pre-release-state.json` lists these two hashes as its
current Governor and Metadata). Step 3 runs from `builder-auctions`' config, so it approves only the 0.5.0
paths. The two extra paths to approve are:

- Metadata `44a0c4b6…` (0.4.0) to Metadata 0.6.1
- Governor `41ad48e8…` (0.4.0) to Governor 0.6.1

Without them, eight tribes (two of them pending) can't upgrade their Governor and Metadata to 0.6.1.

## 2. Database

Neon project `stellar-builder-testnet` (`calm-truth-61475228`), branch `production`
(`br-divine-meadow-b5v7w52s`), from `public.schema_migrations`:

| Migration                | Checksum (production = `dev`'s file)                               | Applied    |
| ------------------------ | ------------------------------------------------------------------ | ---------- |
| `0001_landing_tables`    | `719dbbeb3b7f2544136fa7c00a60fdb43a10e141476dccb1b90c923194299047` | 2026-10-21 |
| `0002_manager_views`     | `33eae85489ae6eca6019ea6a61fb74a414062e3b14f716351a77171782220318` | 2026-10-21 |
| `0003_token_views`       | `f71bdd3d3ca99c145c74bb71abfb2efa8fa9bddadaa6da1985668292cba23fa3` | 2026-10-21 |
| `0004_governance_views`  | `29418d996d5ea6bf3f1d88269a3fbd6473082e1ab26661d2d3d0e301fff02810` | 2026-10-21 |
| `0005_auction_views`     | `0a3e0b0cb5bd45f72d5176a41a715646155b39e99956217a40037cfa56b0263a` | 2026-10-21 |
| `0006_metadata_views`    | `43259d8952d73560520f217d4a4e55c96e9c133234a2b1465eddaca2c7d61f63` | 2026-10-21 |
| `0007_treasury_views`    | `5a0479a5914852ac991f4606594f486613f72a629d0cce2c67799df91e1f629b` | 2026-10-21 |
| `0008_marketplace_views` | `bafcd048a5d486029fc7a39e3527ee608b02b0110d08f10244097a281a79fc0b` | 2026-10-21 |
| `0009_app_views`         | `599b9260e20bd0be72a155a03d230a696478b9d0f3578f6a30e9133da657d9d6` | 2026-10-21 |
| `0010_claims_views`      | `101ded22481a46607ee95c440302e630503935ccd5f4da6e9da5497158d1c5d6` | 2026-10-21 |
| `0011_vote_sources`      | `cefab8b69fe8595040a6a05d959c2899d6d084ba7a44a3e1a2963d95832aebd1` | 2026-11-21 |

All eleven match, and nothing past 0011 is applied, so phase 4 applies 0012 to 0017 as planned.

Also on `production`: `appdata.schema_migrations` holds `0001_feedback`, applied 2026-12-04 02:01 UTC, with
checksum `6417b2a2…` equal to `dev`'s `db/appdata/migrations/0001_feedback.sql`. The plan's "Not in this
release" says Flag it's appdata migrations aren't on production yet; they now are.

## 3. Goldsky

`GOLDSKY_ENV_FILE=prod.env pnpm generate` on `dev` writes `pipelines/builder-stellar-events.yaml` identical to
the committed file. It was compared with the running `builder-stellar-testnet`
(`goldsky turbo get builder-stellar-testnet`: `ACTIVE`, Running, updated 2026-11-26) transform by transform:

- **Running = release 1.** The running definition equals `main`'s committed pipeline. The 2026-11-26 update
  time isn't a definition change; it's most likely Goldsky's image update (`image_tag main-83ed5600…`).
- **Same shape.** Name, source (`stellar_testnet.events` 1.2.0, `start_at` 5174236), the 13 transforms, and
  the 3 sinks are the same. The column sets of `raw_events`, `decoded_events`, and `activity_feed` are equal;
  only the order Goldsky lists them in differs. `raw_events`' script and every allowlist table's SQL are
  unchanged.
- **`decoded_events` only adds events**: `UpgradeApprovalRevoked`, `ClaimsRecovered`, `NqgVotesDeployed`,
  `CurrentNqgVotesUpdated`, the eight NqgVotes events (`EpochOpened` to `ActivationDelaySet`),
  `MetadataHookFailed`, `BidGateChanged`, `ListClosed`, `PoolGateChanged`, and `ResaleGateChanged`, with
  their module-kind patterns.
- **`activity_feed` adds those events' kinds, titles, summaries, and news flags.** One change reaches
  existing events: the `addresses` column now also picks a payload's `adapter` and `source` fields. On the
  0.5.0 Manager, `VoteSourceApproved` has `source`, so its rows from the new pipeline on also list that
  address. Earlier rows keep theirs.

No replay: nothing existing is decoded differently, and the one wider column applies forward only.

## 4. Vercel

`builder-stellar-web`, Production, names only. It has: `APP_DATABASE_URL`, `APP_URL`,
`APP_WRITER_DATABASE_URL`, `IRON_PASSWORD`, `MANAGER_DEPLOYMENT_FILE`, `NEXT_PUBLIC_IMAGE_GENERATION_ENABLED`,
`NEXT_PUBLIC_NETWORK`, `NEXT_PUBLIC_PINATA_GATEWAY`, `NEXT_PUBLIC_PINATA_UPLOADS_ENABLED`,
`NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`, `PINATA_JWT`, `STELLAR_HOME_DOMAIN`, `STELLAR_WEB_AUTH_DOMAIN`, and
`STELLAR_WEB_AUTH_SECRET`.

**Nothing required is missing.** What `dev`'s app reads (`apps/web` and the build scripts) and Production
doesn't set:

| Variable                                    | On dev.tribes.build | Unset on Production means                                             |
| ------------------------------------------- | ------------------- | --------------------------------------------------------------------- |
| `NEXT_PUBLIC_SITE_URL`                      | set                 | `https://tribes.build`, production's own address                      |
| `GOLDSKY_PIPELINE_NAME`                     | set                 | `builder-stellar-testnet` in `/api/health`, production's own pipeline |
| `UPLOAD_TOKEN_SECRET`                       | unset               | Upload tokens use a key derived from `IRON_PASSWORD` (documented)     |
| `FLAG_WEBHOOK_URL`, `FLAG_WEBHOOK_FORMAT`   | unset               | No channel message for new flags (optional)                           |
| `CSP_MODE`                                  | unset               | The CSP is enforced, as `docs/DEV_DEPLOYMENT.md` intends               |
| `GOLDSKY_API_TOKEN`                         | unset               | `/api/health` skips the pipeline's own status                         |
| `SITE_ID`                                   | unset               | The main site, not a white-label build                                |
| `AUTH_APP_NAME`, `NEXT_PUBLIC_DOCS_URL`, `NEXT_PUBLIC_STELLAR_RPC_URL` | unset | Built-in defaults                                   |

`DEV_PLATFORM_ADMIN` (development only), `RENEW_IDENTITY` (a CLI), and `NEXT_PUBLIC_E2E_WALLET` (tests) don't
apply to a production build.

**`APP_WRITER_DATABASE_URL` is set on Production** (added about 7 hours before this check). With it and the
appdata migration above, Flag it is on at tribes.build once release 2's web app deploys. The plan says Flag it
stays off on production and isn't part of this release; the plan should say which holds.

## What this means for the plan

1. Phase 5 step 3 approves two more paths: Metadata `44a0c4b6…` and Governor `41ad48e8…` (0.4.0) to 0.6.1.
2. Flag it on production: `APP_WRITER_DATABASE_URL` and `appdata` 0001 are both in place, so either keep it in
   this release (and add it to the smoke test) or unset the variable before phase 6.
3. Everything else matches the plan as written.

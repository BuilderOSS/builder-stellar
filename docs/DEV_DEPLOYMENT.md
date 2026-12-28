# dev.tribes.build: the `dev` deployment

`dev` gets its own deployment: its own Manager, database, pipeline and hostname. Production
(tribes.build) runs `main`, which moves only by a release promotion (`docs/AGENT_WORKFLOW.md`),
against the original testnet Manager, and nothing here touches it.

| Piece | Production (tribes.build) | Dev (dev.tribes.build) |
|---|---|---|
| Git branch | `main` (release promotions only) | `dev` |
| Manager config | `configs/testnet-manager.json` (label `builder`) | `configs/testnet-dev-manager.json` (label `dev`) |
| Manager artifact | `deploys/builder-testnet-manager.json` | `deploys/dev-testnet-manager.json` |
| Database | Neon `stellar-builder-testnet`, branch `production` | same project, branch `dev` |
| Goldsky secret | `BUILDER_POSTGRES_SECRET` | `BUILDER_DEV_POSTGRES_SECRET` |
| Pipeline | `builder-stellar-testnet` (`packages/goldsky/prod.env`) | `builder-stellar-testnet-dev` (`packages/goldsky/dev.env`) |
| Vercel project | `builder-stellar-web` (production branch `main`) | `builder-stellar-dev` (production branch `dev`) |
| Docs | `builder-stellar-docs` (production branch `dev`), docs.tribes.build, one site for both | |

Both run on Stellar testnet. The Manager admin for both is `testnet-admin`
(`GCLGEIQB4RCG63LSIBSHQ6T67YICWKTHSORNHVXHFVVGXISZU3MQU6CO`): one key for both Managers, so a leak of it gives
the holder both. [Key custody](KEY_CUSTODY.md#separate-dev-and-production-admins) has the steps to give dev
its own admin.

## Which Manager a build indexes

`scripts/generate-web-deployment.mjs` picks the newest `deploys/*-manager.json` by `deployedAt`
unless `MANAGER_DEPLOYMENT_FILE` pins one. `dev` holds both artifacts, and the dev one is
newer, so:

- the `dev` Vercel environment pins `MANAGER_DEPLOYMENT_FILE=deploys/dev-testnet-manager.json`
  (explicit, rather than relying on dates);
- production pins `MANAGER_DEPLOYMENT_FILE=deploys/builder-testnet-manager.json` (set on
  21 November 2026 for release 1); without it, tribes.build would switch to the dev Manager
  and a database that doesn't hold it.

## 1. Manager

```bash
git checkout <release tag>
node scripts/build-wasm.mjs
WASM_DIR=target/wasm-build/<commit>/wasm pnpm deploy:manager configs/testnet-dev-manager.json
WASM_DIR=target/wasm-build/<commit>/wasm DEPLOY_IDENTITY=testnet-admin node scripts/register-nqg-votes.mjs configs/testnet-dev-manager.json
```

This uploads and registers the eight contracts of a published release, sets the current
implementations and writes `deploys/dev-testnet-manager.json` (commit it to `dev`);
`register-nqg-votes.mjs` then registers the NQG adapter code and sets it current, without which
`create_dao` refuses a tribe that votes with NQG. On testnet the
script refuses code that is not the published build of a pushed release tag, for each contract, before
any network call ([reproducible builds](REPRODUCIBLE_BUILDS.md#what-the-upload-script-checks)), and
records the tag as `releaseTag`. A native build on macOS gives other bytes than the container build,
so it is refused. Only a throwaway rehearsal Manager may run unpublished code, with
`--allow-unpublished`; the dev Manager is not one. Redeploying
after contract changes: see [Manager deployment](MANAGER_DEPLOYMENT.md), including
`DEPLOY_SALT_SUFFIX` for a genuinely fresh Manager and the redeploy checklist (which also means
steps 2 and 3 again). Renew code TTLs with
`node scripts/renew-code-ttl.mjs deploys/dev-testnet-manager.json --days 170`, paid by the renewal payer
`testnet-renewer` ([key custody](KEY_CUSTODY.md#renewal-payer)).

## 2. Database (Neon branch `dev`)

Created from `production`, so it started with production's data and roles. It was then made
independent:

1. New passwords for `neondb_owner`, `goldsky_writer` and `app_server` on the `dev` branch only
   (Neon roles are per branch; production's passwords are unchanged).
2. `./db/reset-database.sh` (it asks for `<database>@<host label>`, typed in full: the database name and the first
   label of the host, for dev `neondb@ep-quiet-band-b56stuld`; `--confirm-database` takes the same), then
   `DROP SCHEMA streamling CASCADE` as `goldsky_writer` (it owns the allowlists), then `./db/migrate.sh`
   and `./db/grant-permissions.sh`, all with the dev branch's owner URL in `DATABASE_URL` (direct host, not
   the pooler). The scripts read the URL from the environment only.
3. For Flag it ([runbook](FLAG_IT.md)), once: create `app_writer` (on Neon, set its password as plain
   text: [Flag it](FLAG_IT.md#setting-it-up-on-a-site)), `./db/appdata/migrate.sh`, then
   `./db/grant-permissions.sh` again. Later resets keep `appdata`. Done on the `dev` branch on 3 December 2026.
4. For the shared store (rate limits, sign-in challenge replay, the upload limits and budget,
   and session revocation across instances; [THREAT_MODEL §5](audit/THREAT_MODEL.md#5-replay-and-rate-limit-state-per-instance)):
   `./db/appdata/migrate.sh` to apply appdata migration 0002, then `./db/grant-permissions.sh`
   again, with the owner URL in `DATABASE_URL` as in step 2, and keep `APP_WRITER_DATABASE_URL`
   set in Vercel. Each instance switches from memory within 5 minutes, with no redeploy; its log
   says `[shared-store] … shared through appdata`. Until then it keeps this state in memory, so
   merging the code alone changes nothing. Done on `dev` on 4 December 2026, with appdata 0003 (chosen names).
   Appdata **0004** (`shared_cache`, Platform → Tribes' storage checks shared by every instance) went the same
   way, `./db/appdata/migrate.sh` then `./db/grant-permissions.sh`, on `dev` on 10 December 2026. Until it is applied,
   each instance keeps its own checks for 5 minutes; afterwards a check one instance makes is read by the rest.
5. **On deploy, apply new migrations.** `./db/migrate.sh` then `./db/grant-permissions.sh` with the owner URL,
   on the `dev` branch when the change merges and on `production` with the next release. **0019**
   (`app.proposal_detail.args_typed`, typed proposal arguments; a view only, no replay) is on `dev` since 4
   December 2026 and reaches `production` with release 3 (`docs/plans/release-main-3.md`). Until it runs, the
   web reads proposals without it and re-encodes them as before, so nothing regresses (treasury purchases
   still verify); proposals that call other external contracts become votable once it runs. **0020** (vetoed proposals) and **0021** (the fast track), views only, are on `dev` since 9 December
   2026; until then the web on `dev` read proposal lists from the chain alone, without titles or vote totals.

The dev branch's credentials live only in Neon, Goldsky (the secret) and Vercel (the env var).
Get them from the Neon console (branch `dev`); never commit them.

## 3. Pipeline

```bash
cd packages/goldsky
GOLDSKY_ENV_FILE=dev.env pnpm generate
GOLDSKY_ENV_FILE=dev.env ./scripts/deploy.sh deploy
```

The generated `pipelines/builder-stellar-dev-events.yaml` indexes only the dev Manager from its
deployment ledger, into `BUILDER_DEV_POSTGRES_SECRET`. A replay after a dev database reset:
stop and `goldsky turbo delete builder-stellar-testnet-dev`, reset as in step 2, then apply again.

Last replay: 5 December 2026, for #180's `dao_vote_adapters` allowlist. The pipeline was deleted and applied
again from `dev`, the read model reset with appdata kept, and it caught up in about 1 hour 50 minutes (from the
dev Manager's first ledger, 5,806,065, to 6,083,402). Raw, decoded, and feed rows matched (4,349), with no
`unknown` role, 64 tribes registered, and both NQG adapters' events in their tribes' feeds.

## 4. Vercel: dev.tribes.build (`builder-stellar-dev`)

A project of its own in the `nouns-builder` team, so dev.tribes.build is a **production**
domain and public. A branch domain on `builder-stellar-web` would sit behind Vercel's Standard
Protection (team login), and lifting that would make every PR preview public too.

- Root directory `apps/web`, framework Next.js, production branch `dev` (set in the dashboard:
  Settings, Environments, Production, Branch Tracking; the API can't change it).
- Ignored Build Step `[ "$VERCEL_GIT_COMMIT_REF" = "dev" ] && exit 1 || exit 0`: it builds
  `dev` only, so PR branches don't build twice (they already preview on `builder-stellar-web`).
- Domain `dev.tribes.build` (moved from `builder-stellar-web`).
- Environment variables (Production and Preview):

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_NETWORK` | `testnet` |
| `MANAGER_DEPLOYMENT_FILE` | `deploys/dev-testnet-manager.json` |
| `APP_DATABASE_URL` | dev branch `app_server`, pooled host, `sslmode=require` (sensitive) |
| `APP_WRITER_DATABASE_URL` | dev branch `app_writer`, pooled host, `sslmode=verify-full` (sensitive). Unset, Flag it is off and the shared store is not used |
| `UPLOAD_BUDGET_PER_HOUR` | optional: the uploads every account together may start in an hour. Unset, there is no budget |
| `BOTID_ENFORCE` | optional: `false` logs the bots BotID finds on upload routes instead of refusing them ([bot protection](BOT_PROTECTION.md)) |
| `FLAG_WEBHOOK_URL`, `FLAG_WEBHOOK_FORMAT` | optional: a channel webhook for new flags (sensitive) and its format, `discord` or `json` ([Flag it](FLAG_IT.md#webhook)) |
| `NEXT_PUBLIC_SITE_URL`, `APP_URL` | `https://dev.tribes.build` |
| `STELLAR_HOME_DOMAIN`, `STELLAR_WEB_AUTH_DOMAIN` | `dev.tribes.build` |
| `STELLAR_WEB_AUTH_SECRET` | the funded testnet key `dev-web-auth` (`GCN2L6VK…TZ2VN`), sensitive |
| `IRON_PASSWORD` | its own 64-character secret (sensitive); a JSON map of numbered secrets while rotating ([key custody](KEY_CUSTODY.md#web-app-secrets)) |
| `UPLOAD_TOKEN_SECRET` | optional: its own 64-character secret (sensitive). Unset, upload tokens use a key derived from `IRON_PASSWORD` |
| `GOLDSKY_PIPELINE_NAME` | `builder-stellar-testnet-dev` |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | as production |
| `GOLDSKY_API_TOKEN` | a Viewer-role Goldsky token (sensitive); unset, `/api/health` does not judge the pipeline |
| `NEXT_PUBLIC_PINATA_GATEWAY` | unset (Pinata's public gateway), or a dedicated gateway (`<name>.mypinata.cloud`) whose allowed sites in Pinata include `https://dev.tribes.build`. Pinata matches the `Origin` header exactly, so each allowed site needs `https://` and no trailing slash. Any other request, including a link opened directly and a server fetch, gets 401 (`ERR_ID:00024`), and readers fall back to the public gateways |
| `PINATA_JWT` | dev's own Pinata key, never production's (see [Pinata keys](#pinata-keys)), sensitive |
| `NEXT_PUBLIC_PINATA_UPLOADS_ENABLED` | as production (`true`) |

Production only (never Preview), sensitive, on both `builder-stellar-dev` and `builder-stellar-web`, for the
scheduled jobs in `apps/web/vercel.json` ([monitoring](MONITORING.md#maintenance-and-investigation)):

| Variable | Value |
|---|---|
| `CRON_SECRET` | its own random string of at least 32 characters per project (`openssl rand -base64 48`). Vercel Cron sends it as a bearer token. Unset, `/api/cron/*` answers 503 |
| `KEEPER_SECRET_KEY` | the renewal payer's secret (`testnet-renewer`, `GDNYUXGV…YVJG`), which pays the NQG keeper's fees ([key custody](KEY_CUSTODY.md#renewal-payer)). Unset, `/api/cron/nqg-keeper` answers 503 |

Sign-in secrets (both projects):

- **Rotating `IRON_PASSWORD`.** The steps are in [key custody](KEY_CUSTODY.md#web-app-secrets).
- **Client addresses.** The sign-in rate limits read the client's address from
  `x-vercel-forwarded-for`, which Vercel sets, so `TRUSTED_CLIENT_IP_HEADER` stays unset here.
  The limits, challenge replay checks, and session revocations are per server instance until
  the shared store is set up (below).

`CSP_MODE` is left unset on both projects, so the page Content-Security-Policy is enforced
(see "Response headers" in [SECURITY_MODEL.md](SECURITY_MODEL.md#response-headers)). To check a
change without blocking anything, set it to `report-only` and redeploy: violations then appear as
`[csp-report]` lines in the function logs and nothing is blocked. If an enforced deployment shows
pages that load but don't respond (Next's scripts blocked), `report-only` is also the quick way
back while the cause is found. The proxy (`apps/web/src/proxy.ts`) reads it on each request; change it only with a new
deployment.

`builder-stellar-web` sets `MANAGER_DEPLOYMENT_FILE=deploys/builder-testnet-manager.json` on
Production (see above).
Its Ignored Build Step `[ "$VERCEL_GIT_COMMIT_REF" = "dev" ] && exit 0 || exit 1` skips `dev`,
which `builder-stellar-dev` builds; `main` and PR previews still build there.

### Pinata keys

Production and dev each have their own Pinata API key, so a leak of one deployment's variables, or a burst of
uploads on dev, doesn't reach the other. When this page was written, `builder-stellar-dev` still held
production's key; replace it as follows.

1. In the Pinata dashboard, create a key named for the deployment (for example `tribes-dev`) with the same
   scopes as production's key: the upload routes sign uploads, look files up by CID, and create, list and
   revoke one-use upload keys (`apps/web/src/lib/pinata-service.ts`), so it needs key management (an admin
   key). Without the list and revoke scopes, uploads still work but used keys are not revoked
   (`[pinata-upload-keys]` errors in the log). A separate Pinata account for dev also separates storage and
   billing.
2. Set it as `PINATA_JWT` on `builder-stellar-dev` (Production and Preview), and redeploy.
3. Upload one image on dev.tribes.build to check it.
4. On `builder-stellar-web`, keep production's key on the Production environment only. Preview deployments
   get dev's key, so a pull request preview never holds production's.

Replacing a key later is the same, then revoke the old key in Pinata ([key custody](KEY_CUSTODY.md#web-app-secrets)).

Folder upload keys are named `tribes-folder-upload-<deadline>`, and the app revokes them itself. Before this
naming, the app made keys named `Single Use Upload JWT` and never revoked them. The sweep doesn't touch other
names, so revoke those once in the Pinata dashboard (API Keys, filter by name).

## 5. Vercel: docs.tribes.build (`builder-stellar-docs`)

- Root directory `apps/docs`, framework Other, build `pnpm build` (codegen, `next build`,
  Pagefind), output `out`, production branch `dev`, the same dev-only Ignored Build Step.
- Domain `docs.tribes.build`. No environment variables; `NEXT_PUBLIC_DOCS_URL` only overrides
  the canonical origin.

## Verify

- `https://dev.tribes.build/api/health`: the chain head, the database, and the pipeline
  `builder-stellar-testnet-dev` near the head.
- `curl -sI https://dev.tribes.build/` shows one `content-security-policy` with a `'nonce-…'`
  source (and no `content-security-policy-report-only`), `x-frame-options: DENY`, and
  `x-content-type-options: nosniff`.
- Every script tag carries the nonce: `curl -s https://dev.tribes.build/ | grep -o '<script[^>]*>' | grep -vc 'nonce='`
  prints `0`. Any other number means the browser blocks those scripts and the page won't respond.
- Connect a wallet and sign in (SEP-53) on dev.tribes.build.
- Create a tribe on dev: it appears in Discover within the indexer's lag, and not on tribes.build.
- docs.tribes.build serves the home page, search and both themes.

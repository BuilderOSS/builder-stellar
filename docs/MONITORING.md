# Application and indexer monitoring

Monitor database access, matching event freshness, RPC access, and contract TTL separately. This page describes implemented endpoints/manual checks and, in the [alerting plan](#alerting-plan), the alerts to set up. No alerting or on-call system is deployed today.

## Health endpoints

| Endpoint | Meaning and status |
| --- | --- |
| `GET /api/health` | Chain head, the pipeline's own position and Goldsky status (with `GOLDSKY_API_TOKEN`), the newest ledger with a DAO event, DAO count, recent activity, timings, alerts. `healthy` or `degraded` returns 200; `unhealthy` returns 503; outer error returns 500. One result is reused for 10 seconds (`Cache-Control: public, max-age=0, s-maxage=10`). |
| `GET /api/goldsky/health` | Read-only `app.indexer_status` query. `healthy` returns 200, `unhealthy` 503; no-store. One result is reused for 10 seconds. A missing row can still return healthy with null latest ledger/zero events. |

Both endpoints are public and share a limit of 30 requests a minute per client address; past it they answer 429 with `Retry-After`. Poll at most every 10 seconds, since faster polling sees the same result.

The first endpoint emits `rpc_latest_ledger`, `pipeline_last_ledger`, `pipeline_lag_ledgers`, `db_latest_ledger`, `db_latest_event_age_ledgers`, `dao_count`, `recent_activity_1h`, and a `pipeline` object (`configured`, `status`, `error_count`); timings include `rpc_check`, `event_check`, `pipeline_check`, `dao_check`, `total`. Alerts include `pipeline_lag`, `pipeline_failed`, `pipeline_unknown`, `no_recent_activity`, `db_slow`, `rpc_unreachable`. Goldsky's error messages can name the sink's hosts and tables, so the endpoint returns only their count; the messages are in the server log as `[api:health] Goldsky pipeline errors:`, or in `goldsky turbo` and the Goldsky dashboard.

How status is decided:

- **Pipeline (needs `GOLDSKY_API_TOKEN`, a Viewer-role Goldsky API token, server-side only; `GOLDSKY_PIPELINE_NAME` overrides the default `builder-stellar-<network>`).** `pipeline_lag_ledgers` is the chain head minus the ledger the pipeline last read (its source's `next_number`, the same value `goldsky turbo state list <pipeline>` shows). More than 100 ledgers (about 8 minutes) is `degraded`; more than 1,000 is `unhealthy`. A Goldsky status of `FAILED`, `STOPPED` or `PAUSED` is `unhealthy`; `RESTARTING`, `DEPLOYING`, `UNKNOWN`, or a position that cannot be read, is `degraded`. Without a token the pipeline is not judged (`pipeline.configured` is false) and a stall is invisible to this endpoint: check it with the CLI or the Goldsky health dashboard. The Goldsky state response is not documented, so the position is found by field name; confirm `pipeline_last_ledger` is not null after setting the token.
- **Database.** No rows for this deployment (`db_latest_ledger` null) is `unhealthy`: the app is pointed at a Manager the database does not hold, or the database is empty after a reset.
- **Quiet chain.** `db_latest_ledger` is the newest ledger that contains a DAO event, so it stands still while nothing happens. `db_latest_event_age_ledgers` shows how old it is (null when either ledger is unknown or the RPC head is behind the database); it never degrades health by itself.
- **Time budget.** The four checks (RPC, feed status, pipeline, DAO count) run concurrently and the response never waits more than 5 seconds. A check still running then is reported as unknown: `rpc_latest_ledger`, `db_latest_ledger` or `dao_count` null, the pipeline `status` null (so `pipeline_unknown`), its timing null, and `db_slow` true. A timed-out feed check therefore reads as `unhealthy`, like a database that does not answer. `dao_count` is null whenever the count could not be read.
- RPC uses `NEXT_PUBLIC_STELLAR_RPC_URL` if set, otherwise the testnet URL; verify that separately for non-testnet operation.

```bash
# Use your configured app origin; these are HTTP reads, not performed by this guide.
curl -s http://localhost:4242/api/health
curl -s http://localhost:4242/api/goldsky/health
```

An inactive DAO deployment can have no recent matching events while the pipeline is processing normally. Event age is not source processing lag; that is what `pipeline_lag_ledgers` measures. A 200 response is not proof that the last mutation is indexed or that every contract is usable.

Sources: [health route](../apps/web/src/app/api/health/route.ts), [Goldsky route](../apps/web/src/app/api/goldsky/health/route.ts), [health helper](../apps/web/src/lib/goldsky.ts).

## Application logs

When an API route fails for a reason the client can't act on, the client sees a short message and the detail goes to the server log: as `[api:<route>]` (for example `[api:proposals]`), or `[marketplace]`, `[marketplace preparation]`, and `[treasury]` for those services. Sign-in and upload routes keep their own logging; folder upload keys log `[pinata-upload-keys]` when the sweep revokes expired keys, and an error when a revoke or the sweep fails (check that `PINATA_JWT` may list and revoke keys, [DEV_DEPLOYMENT.md](DEV_DEPLOYMENT.md#pinata-keys)). Content-Security-Policy violations arrive as `[csp-report]` lines with the directive, the blocked address (origin and path), and the page. The page policy is enforced, so each line is something a browser blocked: usually a host the policy does not list, such as a tribe image elsewhere or a wallet's new host, and rarely an injected script. A `script-src` line for `/_next/static/` means the page's scripts lost their nonce (see [SECURITY_MODEL.md](SECURITY_MODEL.md#response-headers)).

## Database/event checks

Use the read-only role for views; raw-event checks require operator access. Always bind the actual `manager:<address>` deployment ID, not `testnet`.

```sql
SELECT * FROM app.indexer_status
WHERE deployment_id = 'manager:<Manager contract address>';

SELECT dao_id, status, created_at, launched_at
FROM manager.daos
WHERE deployment_id = 'manager:<Manager contract address>';

-- Operator-only raw-event check:
SELECT max(ledger_sequence), max(chain.ledger_closed_at_ts(ledger_closed_at))
FROM chain.decoded_events
WHERE deployment_id = 'manager:<Manager contract address>';
```

The timestamp helper accepts epoch milliseconds, epoch seconds, ISO timestamps, and empty values. Do not compare timestamp text lexicographically. DAO creator is projected from `DaoCreated.deployer`; a missing creator is a decoding/projection investigation, not a reason to add a creator field to `DaoLaunched`.

## Protocol signals

- A launched DAO has one `DaoLaunched`, one `SlugClaimed` and, per module, one `<Module>Launched` (`TokenLaunched`, `GovernorLaunched`, …) and one `AdminChanged` (launch admin -> Treasury), all in the launch transaction. `admin_changed` is also the Manager's own admin event: key events by (emitter, name). A missing module event is an indexing gap; a later module `admin_changed` is impossible by design and should alert.
- `Migrated` should follow `Upgraded` for releases that change storage. Manager `AdminProposed` / `AdminChanged` / `LatestImplementationSet` are rare, high-privilege changes worth alerting on.
- `governor.execute` always fails with `UseTreasuryExecute` (7507). Error codes are unique across contracts ([error codes](SECURITY_MODEL.md#error-codes)), so a code alone identifies its contract.
- Successful execution has Governor `ProposalExecuted` and one Treasury `Execute` per action in one transaction. Failure emits no surviving execution events. The app validates complete ordered receipts; confirmed execution and unavailable receipt are separate states.
- Fast track (Governor): `FastTrackChanged` records a tribe turning it on, off, or changing it (`new` null is off); a lower threshold or shorter timings deserve a look. `ProposalFastTracked` with `urgent` true is an urgent proposal, which can pass within hours; `FastTrackReached` means a proposal passed early and voting closed. `ProposalVetoed` with `by_tribe` true is a cancellation by vote. Members get no notification of urgent proposals yet ([TODOS](../TODOS.md)). For a proposal that looks hostile, see the [incident runbook](INCIDENT_RUNBOOK.md#a-hostile-proposal-in-a-tribe).
- Deferred refunds: sum `RefundDeferred` minus `RefundWithdrawn` per bidder. `BidRefunded` records a successful push.
- Primary/secondary sale identifiers differ. An open listing past sale expiry may await permissionless cleanup; it is not purchasable merely because the index still says open.
- Watch registry/admin changes and deployed hash transitions using their actual event identities. Revocation blocks pending launch (`PendingDaoUsesRevokedImplementation`, 7121) and target upgrades, not normal operation of an already-Launched DAO. `get_latest_implementation` returns the admin-selected hash and `None` once it is revoked; use `get_implementation(hash)` for security decisions.

## Platform page

`/platform` is the operator's view, readable by anyone and linked from the You sheet only for the Manager admin. It is
an overview (one status tile per area, what needs attention, and Flag it) with a page per area beside it, under one
layout that loads the chain data once, so moving between them keeps what is loaded:

- **Shared storage** (`/platform/storage`): shared code, the registry records and the Manager instance, rated against the platform thresholds (renew soon under 60 days, renew now under 14). The admin gets a price and renews from the page; values at or under the contracts' own 4-day code bump are refused.
- **Tribes** (`/platform/tribes`): every tribe of this deployment, checked from chain three at a time, each linking to its Renewal tab. The checks run on the server (`/api/platform/tribes/health`, one tribe a request), which keeps each result for 5 minutes in its process cache (`lib/server-cache.ts`, via `lib/server/platform-tribe-health.ts`); `/api/platform/tribes` returns the results still held with the list, so a reload only checks the rest. Each result also goes to the shared cache (`appdata.shared_cache`, migration 0004, via `lib/shared-cache.ts`), so another instance reuses it; until that table is applied and granted (`db/grant-permissions.sh`), each instance keeps its own, and a reload that reaches another instance checks again. Failed checks are never kept. **Check again** (`fresh=1`) and a row's **Retry** read the chain past the cache. **Checked** shows the time of the oldest result on screen. It opens on the ones that need renewal, with a name search. During the first pass, results join the end of the list in the order they arrive, so rows on screen never move; once the pass finishes, the list sorts worst first. A renewal (`ExtendFootprintTTL`) emits no event, so when a tribe last renewed is not observable; the earliest expiry is shown instead.
- **Registry** (`/platform/registry`) and **Factory and admin** (`/platform/factory`): registered versions by module (listed from the index, re-checked on chain) and what new tribes get; the factory switch, the upgrade notice and the admin.
- **Flag it** (admin only, where Flag it is set up): on the overview, how many flags are new and seen, the newest three, and a link to the inbox at `/platform/feedback`, which is also in the Platform pages' list. Unlike the other pages, the inbox holds private data, so the server checks the signed-in account against the Manager's admin and shows anyone else a 404. See [Flag it](FLAG_IT.md).

## Maintenance and investigation

**Shared contract code is the platform's to renew, and nothing renews it automatically.** The renewal is a plain
extend, so it needs no admin rights: the script pays with the renewal payer, `<network>-renewer` by default
(`RENEW_IDENTITY` or `--identity` overrides it), a separate low-value key ([key custody](KEY_CUSTODY.md#renewal-payer)).
Cadence: a dry run every Monday, a renewal whenever any hash is under 60 days. The backstop is short: contracts bump their own code only to 4 days, so a DAO with no state-changing call
for 4 days after the platform lapses has its code archived and every call fails until a permissionless restore.

```bash
node scripts/renew-code-ttl.mjs deploys/builder-testnet-manager.json --dry-run   # quotes; sends nothing
```

Renew (drop `--dry-run`) when any hash is under 60 days; under 14 is urgent. Contracts bump code only 2 → 4 days
on their own, so after a lapse members pay a few days of code rent per transaction and idle code archives. The
Renewal tab's "Shared contract code" row shows the same status to every DAO. The weekly check runs as a Vercel
Cron job, `/api/cron/code-ttl` (see the scheduled jobs below): it reads the same code
hashes as the dry run (the Manager's own, what new tribes get, each name's latest, and every hash a tribe runs),
sends nothing, and answers 500 when any hash is under 60 days, is archived, or could not be read. It checks code
only; the dry run above also quotes the Manager's records.

Use [storage and TTL](TTL_ECONOMICS.md) for renewal. The platform renews shared code and the Manager registry with `scripts/renew-code-ttl.mjs`; each DAO renews everything it owns (slug, modules and their records included) with one sweep from Manage → Storage renewal or `scripts/renew-dao.mjs`, which also restores archived keys. Watch for a module the sweep reports as not covered (registered from outside the Manager without `renewal_keys`): only its instance is renewed. Watch the Renewal tab's expiry dates or run `renew-dao.mjs --dry-run` per DAO; per-holder entries (owners, balances, refunds, claim records, pool purchase counts) renew on use. Members' NQG scores are in the sweep (the active epoch's, and the previous one's while a live proposal reads it). No renewal scheduler is installed.

**New NQG rounds need a keeper on a schedule.** NQG has no events, so nothing tells a tribe that a new round is out,
and an epoch counts only after its activation delay. The keeper finds every launched tribe that votes through its own
NQG adapter and brings NQG's current round in without waiting: it opens and stages a new round, prunes accounts that
no longer hold a membership, and activates an epoch whose delay has passed. Each tribe's vote source is read from
chain. Tribes still in setup are skipped, since their founder brings in the first scores. Every call is
permissionless, so the renewal payer pays the fees. Every 6 hours is enough: the delay is at least a day, so a round
counts at most 6 hours late, and each run prunes again during the delay. One tribe's failure doesn't stop the others.
The keeper refuses mainnet until the adapter is audited.

**Scheduled jobs (Vercel Cron).** Both web projects, `builder-stellar-web` (tribes.build) and `builder-stellar-dev` (dev.tribes.build), run the same
jobs from `apps/web/vercel.json`, each against its own Manager and index. Vercel Cron calls only Production
deployments, never previews.

| Job | Route | Schedule (UTC) | What it does |
| --- | --- | --- | --- |
| NQG keeper | `/api/cron/nqg-keeper` | `0 */6 * * *` | `syncNqg` on each launched NQG tribe from this deployment's own index, never waiting and never restaging (the CLI's `all --tribes`, with `sync --no-wait`), signed by `KEEPER_SECRET_KEY`. No tribe starts after 180 seconds and nothing is signed after 240, inside the 300-second limit; a sync cut short resumes on the next run. Answers 500 if any tribe failed |
| Shared code check | `/api/cron/code-ttl` | `0 9 * * 1` | Read-only: days left on each shared code hash. Answers 500 when any is under 60 days, archived, or unreadable |

**Environment variables**, on both projects, **Production only** ([preview-secrets rule](KEY_CUSTODY.md#rules-for-every-secret)), sensitive:

- `CRON_SECRET`: a random string of at least 32 characters (`openssl rand -base64 48`), different per project.
  Vercel sends it as `Authorization: Bearer <CRON_SECRET>`; the routes compare it in constant time and answer 401
  to any other caller. Unset, both routes answer 503.
- `KEEPER_SECRET_KEY`: the renewal payer's secret, `testnet-renewer` on testnet
  ([key custody](KEY_CUSTODY.md#renewal-payer)). Unset, the keeper route answers 503. The code check doesn't use it.

Redeploy after setting them. Until then the jobs run and answer 503, and nothing is signed.

**Seeing runs.** In the project on Vercel, Settings → Cron Jobs lists both jobs with their last runs and a **Run**
button. Each run's output is in the function logs (Logs, filtered by the route): the keeper writes one line per tribe,
`[nqg-keeper] <dao id> (adapter C...): <status>`, then a summary with the payer's public address; the code check
writes `[code-ttl]` lines. The JSON response holds the same per-tribe results.

**Running one by hand**, for example after a new round or to check the setup (this sends real transactions on the
deployment's network):

```bash
curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://dev.tribes.build/api/cron/nqg-keeper
```

**Failures don't email anyone by default.** A failed run is a 500 in the logs and the Cron Jobs page. Add a Vercel
alert (Observability → Alerts, or a log drain to the team's channel) on 5xx responses from `/api/cron/nqg-keeper` and
`/api/cron/code-ttl`, so a failure reaches someone. A 503 means the variables are missing.

**Manual and backup route.** The CLI keeper does the same from any machine with the Stellar CLI, signed by the
`testnet-renewer` key in its key store, and exits 1 if any tribe failed:

```bash
node scripts/nqg-keeper.mjs all --network testnet --source testnet-renewer --tribes https://dev.tribes.build
```

`--tribes` lists tribes from an app's public index; `--adapter` (repeatable) names adapters directly, with no index.
Add `--extend` to also renew every adapter's storage and members' scores from the payer, for tribes nobody renews
from Manage → Storage renewal (the Vercel job doesn't extend). Anyone can run the same keeper for their own tribe
with `--adapter`.

For missing indexed data, first compare artifact/network/start ledger and scoped contract IDs; then inspect pipeline processing/transform errors with the configured Goldsky CLI. The wrapper and CLI prerequisite caveat are in [the package README](../packages/goldsky/README.md). Do not print secrets to diagnose configuration.

Schema/permission/reset procedures belong in [db/README.md](../db/README.md). A reset deletes data and is not a routine health fix. There is no guaranteed ingestion latency or deployed alert threshold beyond the endpoint calculations above.

## Alerting plan

None of these alerts is deployed yet. Each one names its signal, where to read it, when it fires, and the
response ([incident runbook](INCIDENT_RUNBOOK.md)). Send every alert to a channel at least two people watch,
and record each planned admin change before it is made, so an alert for it can be told apart from an
incident.

| Alert | Signal | Fires when | Response |
| --- | --- | --- | --- |
| Manager admin call | Manager events `admin_proposed`, `admin_proposal_cancelled`, `admin_changed`, `current_implementations_updated`, `latest_implementation_set`, `upgrade_approval_revoked`, `upgrade_delay_changed`, `vote_source_approved`, `current_nqg_votes_updated`, `manager_upgraded` | Any event not in the record of planned changes | [Admin key compromise](INCIDENT_RUNBOOK.md#manager-admin-key-compromise) |
| Implementation registered or revoked | `implementation_registered`, `implementation_revoked` | Any hash that is not a published release hash | The same |
| Upgrade approved | `upgrade_approved` (`from_hash`, `to_hash`) | Any approval not in the record; any target that is not a published release hash | The same; warn tribes not to pass upgrades to the target |
| Factory paused | `factory_paused`, `factory_unpaused` | Every time | [Pausing the factory](INCIDENT_RUNBOOK.md#pausing-the-factory); tell the launch admins of pending tribes |
| Indexer stalled | `/api/health`: `pipeline_lag_ledgers`, the `pipeline_failed`, `pipeline_lag` and `pipeline_unknown` alerts | Two checks in a row return 503, or `pipeline_lag_ledgers` is over 100 for 15 minutes | Check the pipeline with the Goldsky CLI ([package README](../packages/goldsky/README.md)) |
| App or database down | `/api/health` or `/api/goldsky/health` returns 503 or 500, or doesn't answer | Two checks in a row | Vercel and Neon status, then the logs |
| A view stopped reading | A page or `/api/health` fails with a database error while the pipeline is current | Once | [Malformed indexer event](INCIDENT_RUNBOOK.md#a-malformed-indexer-event) |
| Pinata spend | Pinata usage and billing (storage, bandwidth, requests); upload route error rates in the Vercel logs | Usage passes half, then 80% of the monthly budget; uploads rise far above their usual daily count | Check upload logs per account; [leaked `PINATA_JWT`](INCIDENT_RUNBOOK.md#leaked-secrets) if the uploads aren't the app's |
| Shared code expiring | `/api/cron/code-ttl` (the weekly Vercel Cron job above), or `renew-code-ttl.mjs --dry-run` | Any hash under 60 days, or the check fails (a 500) | Renew; under 14 days is urgent |
| NQG keeper failing | `/api/cron/nqg-keeper` (the 6-hourly Vercel Cron job above) answers 500 | Two runs in a row | Read the failing tribe's `[nqg-keeper]` line in the function logs; `nqg-keeper.mjs status --adapter C...` shows its epochs. `MembershipUnlocked` means the tribe unlocked transfers and needs a proposal; a low payer balance means topping up the renewal payer |

**How to collect them.** Three small pieces cover every row:

- An uptime monitor that requests `/api/health` and `/api/goldsky/health` for each deployment every
  5 minutes and alerts on a non-200 response. The health route already sets the status from the pipeline
  lag and the database.
- A scheduled job, every 15 minutes, that reads the Manager's events. Read them from the RPC
  (`getEvents` filtered by the Manager's contract ID), so the alert still works when the indexer is the
  thing that stopped, and compare them with the read model as a second source. As `app_server`:

  ```sql
  SELECT DISTINCT event_name, ledger_sequence, transaction_hash
  FROM app.activity_feed
  WHERE deployment_id = 'manager:<Manager contract address>'
    AND contract_role = 'manager'
    AND event_name IN ('admin_proposed', 'admin_proposal_cancelled', 'admin_changed', 'current_implementations_updated',
      'latest_implementation_set', 'upgrade_approval_revoked', 'upgrade_delay_changed', 'vote_source_approved',
      'current_nqg_votes_updated', 'manager_upgraded',
      'implementation_registered', 'implementation_revoked', 'upgrade_approved', 'factory_paused', 'factory_unpaused')
    AND ledger_sequence > <last ledger checked>
  ORDER BY ledger_sequence;
  ```

  Platform events appear once per tribe in the feed; `DISTINCT` folds them back to one row.
  `implementation_revoked` reaches the feed only for tribes that run the revoked hash, so a revocation of an
  unused hash shows only in the RPC read. The RPC keeps events only for its retention window (a provider
  setting), so the job must run well within it.
- Pinata usage for the account of each environment's key, against the monthly budget: its notifications where
  the plan offers them, otherwise a weekly look at the usage page.

# How to configure Goldsky indexing

The pipeline discovers DAO modules from Manager events and projects their history
into PostgreSQL. The Manager keeps persistent slug mappings but has no enumeration API,
so the indexed events are the lasting directory and history.

## Inputs

- A Manager artifact with the network, the Manager address, and a deployment or transaction ledger.
- A PostgreSQL database with the [migrations, roles and grants](../db/README.md) applied by its administrator.
- A named Goldsky Postgres secret whose database credentials can write the three landing tables and maintain the pipeline's `streamling` dynamic allowlists. The `goldsky_writer` role has `CREATE` on the database, which the sink needs, and an event trigger limits it to the `streamling` schema ([db operations](../db/README.md#scripts)).
- A configured Goldsky CLI and session. The package does not declare a Goldsky CLI dependency.

## Configure and generate

From `packages/goldsky`:

```bash
cp .env.example .env
# Set MANAGER_DEPLOYMENT_FILE and GOLDSKY_POSTGRES_SECRET in the copied file.
pnpm generate
pnpm validate
pnpm test
```

The artifact path is resolved from the repository root, even when generation runs in the package. `GOLDSKY_START_AT` overrides the artifact ledger; otherwise generation takes `deploymentLedger` or the earliest transaction ledger. The example's fixed start ledger is deployment-specific, not a default for every Manager. The generator loads `.env` then `.env.local`, with the process environment taking precedence; `GOLDSKY_ENV_FILE` (for example `dev.env`, see [dev deployment](DEV_DEPLOYMENT.md)) replaces both files.

Output is `pipelines/builder-stellar-events.yaml` (or `GOLDSKY_PIPELINE_FILE`), built from `templates/builder-stellar-events.yaml.mustache` and the transform scripts. No `setup-env.sh` or `goldsky.yaml` is used. Credentials are held by the named backend secret; the generator does not interpolate `GOLDSKY_SECRET_NEON_*` values into YAML.

## Database and web

From the repository root, an administrator runs `db/setup-roles.sh`, `db/migrate.sh`, and `db/grant-permissions.sh` with `DATABASE_URL`. These change the database. The web uses a separate, read-only `APP_DATABASE_URL`. See [DB operations](../db/README.md) for the exact scripts and reset boundaries.

Set the web's `MANAGER_DEPLOYMENT_FILE` to the artifact the pipeline uses (otherwise the web takes the newest artifact), and set `NEXT_PUBLIC_NETWORK` to match. The Manager is the only configured contract. DAO addresses enter the allowlists from events: the core four (token, metadata, governor, treasury) from `DaoCreated`; modules the Manager deployed from `DaoCreated` and `ModuleCreated`, each into its kind's table (`dao_auctions`, `dao_marketplaces`, `dao_claims`, `dao_circles`); and any other contract a known Token registers (`ModuleRegistered`) into the catch-all `dao_modules`, as role `module` whatever kind it was registered under. A module registered by proposal is followed without a regenerate, and a known role always means Manager-deployed code. Details: [package reference](../packages/goldsky/README.md#allowlists).

An NQG tribe's vote adapter is not a registry module. It enters `dao_vote_adapters` (role `nqg_votes`) from the Manager's `NqgVotesDeployed`, which `create_dao` emits when it deploys the adapter.

Why allowlists, when `manager.daos` already lists every module: `manager.daos` is a view over `chain.decoded_events`, the pipeline's own output, and a Goldsky SQL transform cannot read our tables or views. Its only lookup outside the stream is `dynamic_table_check(table, value)`, a membership test on one key column, so the role of an address has to be encoded by which table holds it. The tables (`streamling.dao_<kind>`) are append-only and survive redeploys; after a database reset they are rebuilt from the replayed events on top of what is there, which is harmless (an obsolete address only lets its events through the filter, and the read model windows module events by registration). A Manager change needs `DROP SCHEMA streamling CASCADE` with the pipeline stopped ([DB operations](../db/README.md)).

**Query cost of module identity.** `manager.module_registrations` and the windowed `event_identity` / `module_events` views compare each module event's position (`ledger, tx, op, evt`) with the registration windows of its address. Per-DAO reads push the DAO filter down, but an unfiltered scan (a backfill check, an ad hoc count) joins every module event to its windows; filter by DAO or by `contract_id` when querying by hand.

## Validation and deployment boundary

`pnpm validate` checks contract-event alignment locally. `pnpm turbo:validate` (production's `pipelines/builder-stellar-events.yaml` only; for dev, `GOLDSKY_ENV_FILE=dev.env ./scripts/deploy.sh validate`) and `packages/goldsky/scripts/deploy.sh` use the Turbo CLI (`goldsky turbo validate|apply|list|logs|delete`, global `goldsky`, `goldsky login`); the legacy `goldsky pipeline ...` commands do not see Turbo pipelines. The script reads the pipeline name from the generated YAML; its `redeploy` refuses unless it can see an empty read model (`DATABASE_URL` set and `chain.raw_events` empty) or `--force` is given ([package reference](../packages/goldsky/README.md#deployment)).

The pipeline name is `builder-stellar-<network>` from the Manager artifact (`GOLDSKY_PIPELINE_NAME` overrides it), so the generated `pipelines/builder-stellar-events.yaml` is applied as is; the testnet pipeline is `builder-stellar-testnet`. A replay after a database reset needs `goldsky turbo delete <name>` (which clears its state) and a fresh `apply`; see the [redeploy checklist](../packages/goldsky/README.md#redeploy-checklist). The template requests `stellar_<network>.events` version `1.2.0`, resource size `s`, streaming mode, and an explicit start ledger. These are configured values, not a claim that every network alias is available from the vendor.

## Event identity notes

- Every contract emits its own launch event at `launch_dao` / `launch_when_ready` (`TokenLaunched`, `GovernorLaunched`, `TreasuryLaunched`, `AuctionLaunched`, `MarketplaceLaunched`, `ClaimMinterLaunched`, `MetadataLaunched`) and an `AdminChanged` (launch admin -> Treasury; at `open_assurance` for a drive). `AdminChanged` shares its name and shape with the Manager's own admin event; identify events by (contract address, event name).
- Governor `propose` emits `ProposalScheduled` (vote window, snapshot, quorum) next to `ProposalCreated`; proposal state in the read model is computed from it.
- The Governor's fast-track events are `FastTrackChanged` (topic `changed_by`; data `old`, `new`, each a `FastTrack` or null for off), `ProposalFastTracked` (topic `proposal_id`; data `fast_votes`, `urgent`), and `FastTrackReached` (topic `proposal_id`; data `for_votes`, `at`). The constructor emits `FastTrackChanged` when a tribe starts with a fast track. `propose` and `propose_urgent` emit `ProposalFastTracked` when they write a fast-track record, and the vote that passes a proposal early emits `FastTrackReached`. `packages/goldsky/src/decoded-events.script.js` decodes them and `activity-feed.script.js` gives each an activity row (`governance.fast_track_changed`, `governance.proposal_fast_tracked`, `governance.fast_track_reached`). Migration 0021 reads them into `governance.proposals` and `governance.settings` ([view catalogue](DATABASE_SCHEMA.md)).
- Manager `launch_dao` claims the slug (`SlugClaimed`); `DaoCreated.slug` and `PendingSlugUpdated` are only requests. `open_assurance` claims it early, and `SlugReleased` frees a failed drive's slug.
- An event the decoder doesn't know (from a module registered outside the Manager) is decoded positionally (`topic_N`, `arg_N`) and lands as an admin `module.<event>` row.
- `batch_mint` emits one `MintBatchWithMinter` and the Metadata hook one `SeedsGenerated` per batch (views expand them per token); single mints keep `MintWithMinter` / `SeedGenerated`.
- Contract error codes are unique across contracts ([error codes](SECURITY_MODEL.md#error-codes)), so a code identifies its contract.

## Verify and troubleshoot

Check the generated addresses and start ledger, the processing status in the configured CLI, transform errors, and the scoped `manager.daos` and `app.indexer_status` views. Replaying starts at the configured ledger; there is no promise of current-block-only ingestion or <30-second indexing.

A change to an event's shape needs the decoder aligned with the Rust source, the activity mapping, the relevant SQL views and Prisma models, tests, and regenerated YAML. An incompatible replay or reset needs explicit operator approval, not an automatic redeploy. See [package reference](../packages/goldsky/README.md), [view catalogue](DATABASE_SCHEMA.md), and [monitoring](MONITORING.md).

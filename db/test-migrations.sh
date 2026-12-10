#!/bin/bash
#
# Migration integrity checks.
#
#   ./db/test-migrations.sh
#       Static checks only, for both tracks (db/migrations, db/appdata/migrations):
#       naming, a rollback for every migration, no CONCURRENTLY (migrations run
#       in one transaction), no role-dependent SQL, appdata outside SCHEMAS.
#
#   TEST_DATABASE_URL=postgres://admin@localhost:5432/postgres ./db/test-migrations.sh
#       Also creates a scratch database on that server, then runs
#       migrate -> idempotent re-migrate -> rollback -> migrate, checks the
#       destructive scripts' confirmation and the role grants (the writer's
#       schema guard included), runs the Goldsky read-model integration tests
#       (events through the real pipeline transforms, then asserts on the views
#       and the Prisma schema), checks the appdata track (migrate, grants that
#       keep app_writer and app_server apart, a reset that keeps it, rollback,
#       then the Flag it and shared-store tests in apps/web as app_writer), and finally drops the scratch database. The
#       URL's role needs CREATEDB and must be a superuser (roles and an event
#       trigger are created); use a throwaway server.
#
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

count=0
for track_dir in "$DB_DIR" "$DB_DIR/appdata"; do
  for migration in "$track_dir/migrations"/*.sql; do
    version="$(basename "$migration" .sql)"
    [[ "$version" =~ ^[0-9]{4}_[a-z0-9_]+$ ]] || { echo "bad migration name: $version" >&2; exit 1; }
    [ -f "$track_dir/rollback/${version}_rollback.sql" ] || { echo "missing rollback: $version" >&2; exit 1; }
    if grep -qi 'CONCURRENTLY' "$migration"; then echo "$version uses CONCURRENTLY; migrations run in a transaction" >&2; exit 1; fi
    if grep -qiE '(GRANT|REVOKE)[^;]*(app_server|goldsky_writer|app_writer)' "$migration"; then
      echo "$version grants to a role; grants belong in grant-permissions.sh" >&2; exit 1
    fi
    count=$((count + 1))
  done
  for rollback in "$track_dir/rollback"/*_rollback.sql; do
    [ -f "$track_dir/migrations/$(basename "$rollback" _rollback.sql).sql" ] || { echo "orphan rollback: $rollback" >&2; exit 1; }
  done
done
# App data must outlive a reset: its schema is never one the reset drops.
[[ " ${SCHEMAS[*]} " != *" appdata "* ]] || { echo "appdata is in SCHEMAS; reset-database.sh would drop it" >&2; exit 1; }
# The local setup's fixed password must never reach a shared database: it refuses before connecting.
if DATABASE_URL="postgres://u:p@db.example.com:5432/x" bash "$DB_DIR/appdata/local-setup.sh" > /dev/null 2>&1; then
  echo "appdata/local-setup.sh did not refuse a remote host" >&2; exit 1
fi
echo "✓ static checks passed ($count migrations, a rollback for each)"

[ -n "${TEST_DATABASE_URL:-}" ] || { echo "(set TEST_DATABASE_URL to also run the database tests)"; exit 0; }
command -v psql > /dev/null || { echo "psql is required with TEST_DATABASE_URL" >&2; exit 1; }

# The admin connection (CREATE/DROP DATABASE) and the scratch database are both
# reached through the service file, so no password is on a command line: psql
# gets "service=db dbname=<scratch>", the scripts get DATABASE_URL in their
# environment.
admin_url="$TEST_DATABASE_URL"
use_database_url "$admin_url"
scratch="stellar_migration_test_$$"
scratch_url="$(echo "$admin_url" | sed -E "s#^([a-z]+://[^/?]*)/?[^?]*#\\1/$scratch#")"
scratch_conn="service=db dbname=$scratch"
psql -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE $scratch"
trap 'psql -q -c "DROP DATABASE IF EXISTS $scratch WITH (FORCE)" > /dev/null; db_cleanup' EXIT
on_scratch() { DATABASE_URL="$scratch_url" bash "$@"; }
expect_refusal() {
  local what="$1"; shift
  if "$@" < /dev/null > /dev/null 2>&1; then echo "$what was not refused" >&2; exit 1; fi
}

echo "→ migrate"
on_scratch "$DB_DIR/migrate.sh" > /dev/null
echo "→ migrate again (must be a no-op)"
on_scratch "$DB_DIR/migrate.sh" | grep "0 migration(s) applied" > /dev/null

echo "→ the destructive scripts refuse without the database name"
applied="$(psql "$scratch_conn" -Atc "SELECT count(*) FROM public.schema_migrations")"
expect_refusal "a URL argument" bash "$DB_DIR/migrate.sh" "$scratch_url"
expect_refusal "rollback --yes" on_scratch "$DB_DIR/rollback.sh" --yes
expect_refusal "rollback without a terminal" on_scratch "$DB_DIR/rollback.sh"
expect_refusal "rollback naming another database" on_scratch "$DB_DIR/rollback.sh" --confirm-database postgres
expect_refusal "rollback naming the database without its host" on_scratch "$DB_DIR/rollback.sh" --confirm-database "$scratch"
expect_refusal "reset --yes" on_scratch "$DB_DIR/reset-database.sh" --yes
expect_refusal "reset without a terminal" on_scratch "$DB_DIR/reset-database.sh"
expect_refusal "reset naming another database" on_scratch "$DB_DIR/reset-database.sh" --confirm-database postgres
[ "$(psql "$scratch_conn" -Atc "SELECT count(*) FROM public.schema_migrations")" = "$applied" ] \
  || { echo "a refused rollback or reset changed the database" >&2; exit 1; }

echo "→ rollback everything"
on_scratch "$DB_DIR/rollback.sh" --confirm-database "$(confirm_target_name "$scratch")" > /dev/null
left="$(psql "$scratch_conn" -Atc "SELECT count(*) FROM information_schema.schemata WHERE schema_name IN ($(sql_schema_list))")"
[ "$left" = "0" ] || { echo "rollback left $left schema(s) behind" >&2; exit 1; }
echo "→ migrate after rollback"
on_scratch "$DB_DIR/migrate.sh" > /dev/null

echo "→ every app view reads as app_server (no chain.* access)"
# Roles are cluster-wide: create the two pipeline/app roles (NOLOGIN) if this
# cluster lacks them, give the writer the database CREATE that setup-roles.sh
# grants, apply the real grants, then read every view as the app.
psql "$scratch_conn" -v ON_ERROR_STOP=1 -q -c "DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_server') THEN CREATE ROLE app_server NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'goldsky_writer') THEN CREATE ROLE goldsky_writer NOLOGIN; END IF;
END \$\$" -c "GRANT CREATE ON DATABASE $scratch TO goldsky_writer"
on_scratch "$DB_DIR/grant-permissions.sh" > /dev/null
for view in $(psql "$scratch_conn" -Atc "SELECT schemaname || '.' || viewname FROM pg_views WHERE schemaname IN ($(sql_app_schema_list)) ORDER BY 1"); do
  psql "$scratch_conn" -v ON_ERROR_STOP=1 -q -c "SET ROLE app_server; SELECT * FROM $view LIMIT 1" > /dev/null \
    || { echo "app_server cannot read $view" >&2; exit 1; }
done

echo "→ goldsky_writer creates only streamling"
as_writer() { psql "$scratch_conn" -v ON_ERROR_STOP=1 -q -c "SET ROLE goldsky_writer" -c "$1" > /dev/null 2>&1; }
as_writer "CREATE SCHEMA IF NOT EXISTS streamling" || { echo "the writer cannot create streamling" >&2; exit 1; }
as_writer "CREATE TABLE IF NOT EXISTS streamling.dao_tokens (contract_id text PRIMARY KEY)" \
  || { echo "the writer cannot create its dynamic tables" >&2; exit 1; }
for sql in "CREATE SCHEMA IF NOT EXISTS streamling" "CREATE SCHEMA IF NOT EXISTS chain" "CREATE SCHEMA IF NOT EXISTS app"; do
  as_writer "$sql" || { echo "the writer's no-op '$sql' failed" >&2; exit 1; }
done
for sql in "CREATE SCHEMA writer_extra" "CREATE SCHEMA IF NOT EXISTS writer_extra" "ALTER SCHEMA streamling RENAME TO writer_extra" \
  "CREATE EXTENSION IF NOT EXISTS pgcrypto" "CREATE PUBLICATION writer_extra"; do
  if as_writer "$sql"; then echo "the writer was allowed to: $sql" >&2; exit 1; fi
done
[ "$(psql "$scratch_conn" -Atc "SELECT count(*) FROM pg_namespace WHERE nspname = 'writer_extra'")" = "0" ] \
  || { echo "the writer created a schema" >&2; exit 1; }

echo "→ read-model integration tests"
# One after the other: each test file lands its own events and reads the views.
for test_file in read-model.integration.test.mjs module-roles.integration.test.mjs; do
  (cd "$DB_DIR/../packages/goldsky" && TEST_DATABASE_URL="$scratch_conn" node --test "test/$test_file")
done
echo "→ appdata track: migrate, and again as a no-op"
on_appdata() { DATABASE_URL="$scratch_url" DB_TRACK=appdata bash "$@"; }
on_appdata "$DB_DIR/migrate.sh" > /dev/null
on_appdata "$DB_DIR/migrate.sh" | grep "0 migration(s) applied" > /dev/null
psql "$scratch_conn" -v ON_ERROR_STOP=1 -q -c "DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_writer') THEN CREATE ROLE app_writer NOLOGIN; END IF;
END \$\$"
on_scratch "$DB_DIR/grant-permissions.sh" > /dev/null

echo "→ app_writer writes appdata and reads nothing else; app_server cannot see it"
tester="G$(printf 'A%.0s' {1..55})"
as_role() { psql "$scratch_conn" -v ON_ERROR_STOP=1 -q -c "SET ROLE $1" -c "$2" > /dev/null 2>&1; }
as_role app_writer "INSERT INTO appdata.feedback_testers (address, granted_by) VALUES ('$tester', '$tester')" \
  || { echo "app_writer cannot add a tester" >&2; exit 1; }
as_role app_writer "WITH r AS (INSERT INTO appdata.feedback_reports (reporter, kind, message, path, environment, app_version)
  VALUES ('$tester', 'bug', 'kept across a reset', '/', 'test', 'test') RETURNING id)
  INSERT INTO appdata.feedback_screenshots (report_id, position, mime, width, height, data) SELECT id, 0, 'image/png', 1, 1, '\\x00' FROM r" \
  || { echo "app_writer cannot send a report" >&2; exit 1; }
as_role app_writer "UPDATE appdata.feedback_reports SET status = 'seen', status_changed_at = now()" \
  || { echo "app_writer cannot triage a report" >&2; exit 1; }
as_role app_writer "INSERT INTO appdata.audit (actor, action, target) VALUES ('$tester', 'feedback.report.update', 'x')" \
  || { echo "app_writer cannot write the audit trail" >&2; exit 1; }
for sql in "INSERT INTO appdata.rate_counters (key, count, expires_at) VALUES ('k', 1, now())" \
  "UPDATE appdata.rate_counters SET count = 2" "DELETE FROM appdata.rate_counters" \
  "INSERT INTO appdata.auth_challenges (id, state, expires_at) VALUES ('c', 'pending', now())" "DELETE FROM appdata.auth_challenges" \
  "INSERT INTO appdata.session_revocations (kind, subject, expires_at) VALUES ('account', '$tester', now())" \
  "DELETE FROM appdata.session_revocations" "INSERT INTO appdata.audit (action, target) VALUES ('session.revoke', 'x')"; do
  as_role app_writer "$sql" || { echo "app_writer cannot keep the shared state: $sql" >&2; exit 1; }
done
as_role app_writer "INSERT INTO appdata.chosen_names (address, token_id) VALUES ('$tester', 1)
  ON CONFLICT (address) DO UPDATE SET token_id = EXCLUDED.token_id, chosen_at = now()" \
  || { echo "app_writer cannot choose a name" >&2; exit 1; }
as_role app_writer "INSERT INTO appdata.chosen_names (address, token_id) VALUES ('$tester', 2)
  ON CONFLICT (address) DO UPDATE SET token_id = EXCLUDED.token_id, chosen_at = now()" \
  || { echo "app_writer cannot change a chosen name" >&2; exit 1; }
for sql in "INSERT INTO appdata.shared_cache (key, value, expires_at) VALUES ('k', '{}', now())" \
  "UPDATE appdata.shared_cache SET value = '{\"a\":1}'" "SELECT value FROM appdata.shared_cache" "DELETE FROM appdata.shared_cache"; do
  as_role app_writer "$sql" || { echo "app_writer cannot use the shared cache: $sql" >&2; exit 1; }
done
for sql in "DELETE FROM appdata.feedback_reports" "UPDATE appdata.audit SET target = 'y'" "DELETE FROM appdata.audit" \
  "DELETE FROM appdata.chosen_names" \
  "SELECT * FROM appdata.schema_migrations" "SELECT * FROM chain.raw_events" "SELECT * FROM manager.settings" \
  "SELECT * FROM app.activity_feed" "CREATE TABLE appdata.extra (id int)"; do
  if as_role app_writer "$sql"; then echo "app_writer was allowed to: $sql" >&2; exit 1; fi
done
for role in app_server goldsky_writer; do
  for sql in "SELECT * FROM appdata.feedback_reports" "SELECT * FROM appdata.feedback_screenshots" "SELECT * FROM appdata.audit" \
    "SELECT * FROM appdata.rate_counters" "SELECT * FROM appdata.session_revocations" \
    "SELECT * FROM appdata.chosen_names" "SELECT * FROM appdata.shared_cache" \
    "INSERT INTO appdata.feedback_testers (address, granted_by) VALUES ('$tester', '$tester')"; do
    if as_role "$role" "$sql"; then echo "$role was allowed to: $sql" >&2; exit 1; fi
  done
done

echo "→ a reset keeps app data"
on_scratch "$DB_DIR/reset-database.sh" --confirm-database "$(confirm_target_name "$scratch")" > /dev/null
[ "$(psql "$scratch_conn" -Atc "SELECT count(*) FROM appdata.feedback_reports")" = "1" ] \
  || { echo "the reset lost Flag it reports" >&2; exit 1; }
[ "$(psql "$scratch_conn" -Atc "SELECT count(*) FROM appdata.chosen_names")" = "1" ] \
  || { echo "the reset lost chosen names" >&2; exit 1; }
[ "$(psql "$scratch_conn" -Atc "SELECT count(*) FROM appdata.schema_migrations")" = "$(ls "$DB_DIR/appdata/migrations"/*.sql | wc -l | tr -d ' ')" ] \
  || { echo "the reset lost the appdata ledger" >&2; exit 1; }
on_appdata "$DB_DIR/migrate.sh" | grep "0 migration(s) applied" > /dev/null
# As after a redeploy: the read model is migrated again, then the grants.
on_scratch "$DB_DIR/migrate.sh" > /dev/null

echo "→ appdata rollback, then migrate"
on_appdata "$DB_DIR/rollback.sh" --confirm-database "$(confirm_target_name "$scratch")" > /dev/null
[ "$(psql "$scratch_conn" -Atc "SELECT count(*) FROM pg_tables WHERE schemaname = 'appdata' AND tablename <> 'schema_migrations'")" = "0" ] \
  || { echo "the appdata rollback left tables behind" >&2; exit 1; }
on_appdata "$DB_DIR/migrate.sh" > /dev/null
on_scratch "$DB_DIR/grant-permissions.sh" > /dev/null

echo "→ Flag it, shared-store, shared-cache and chosen names store tests, connected as app_writer"
# The URL's role logs in and switches to app_writer at connect (role=), so the tests
# use exactly app_writer's grants. apps/web needs its dependencies and codegen.
case "$scratch_url" in *\?*) writer_url="$scratch_url&options=-c%20role%3Dapp_writer" ;; *) writer_url="$scratch_url?options=-c%20role%3Dapp_writer" ;; esac
(cd "$DB_DIR/../apps/web" && TEST_APPDATA_DATABASE_URL="$writer_url" pnpm exec vitest run src/lib/feedback/feedback.db.test.ts src/lib/shared-store/shared-store.db.test.ts src/lib/shared-cache.db.test.ts src/lib/names/chosen-names.db.test.ts > /dev/null) \
  || { echo "the Flag it, shared-store, shared-cache or chosen names store tests failed (run them in apps/web with TEST_APPDATA_DATABASE_URL to see why)" >&2; exit 1; }
echo "✓ database checks passed"

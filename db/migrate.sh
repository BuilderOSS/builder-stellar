#!/bin/bash
#
# Apply pending migrations in db/migrations, in order.
#
#   DATABASE_URL=postgres://... ./db/migrate.sh
#
# db/appdata/migrate.sh runs this script for the appdata track (lib.sh).
#
# The URL is read from the environment only (see require_database in lib.sh).
#
# Each migration runs in one transaction together with its row in the track's
# ledger (public.schema_migrations for core). The ledger stores a SHA-256 of the
# file, so an already-applied migration that was edited afterwards aborts the
# run instead of silently diverging. Migrations are append-only once deployed.
#
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

require_database "${1:-}"
echo -e "${BLUE}Applying $DB_TRACK migrations to $DB_TARGET${NC}"

# The core ledger lives in public, which always exists; another track's ledger
# lives in its own schema, created here on the first run.
if [ "$LEDGER_SCHEMA" != public ]; then
  psql -v ON_ERROR_STOP=1 -q -c "CREATE SCHEMA IF NOT EXISTS $LEDGER_SCHEMA"
fi
psql -v ON_ERROR_STOP=1 -q -c "
CREATE TABLE IF NOT EXISTS $LEDGER (
  version    text PRIMARY KEY,
  checksum   text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);"

applied=0
for file in "$MIGRATIONS_DIR"/*.sql; do
  version="$(basename "$file" .sql)"
  checksum="$(migration_checksum "$file")"

  recorded="$(psql -Atc "SELECT checksum FROM $LEDGER WHERE version = '$version'")"
  if [ -n "$recorded" ]; then
    if [ "$recorded" != "$checksum" ]; then
      echo -e "${RED}✗ $version was modified after it was applied (ledger $recorded, file $checksum)${NC}" >&2
      exit 1
    fi
    echo -e "  ${GREEN}✓${NC} $version (already applied)"
    continue
  fi

  echo -e "  ${YELLOW}→${NC} $version"
  # One session holds the advisory lock so concurrent runners serialize.
  psql -v ON_ERROR_STOP=1 -q > /dev/null <<SQL
SELECT pg_advisory_lock(hashtextextended('$MIGRATION_LOCK', 0));
BEGIN;
\i $file
INSERT INTO $LEDGER (version, checksum) VALUES ('$version', '$checksum');
COMMIT;
SQL
  applied=$((applied + 1))
done

echo -e "${GREEN}✓ Done: $applied migration(s) applied${NC}"
echo "Next: ./db/grant-permissions.sh (after ./db/setup-roles.sh on a new database)"

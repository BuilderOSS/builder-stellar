#!/bin/bash
#
# A local database for Flag it, for development: on this machine only.
#
#   DATABASE_URL=postgres://postgres@localhost:5432/tribes_local ./db/appdata/local-setup.sh
#
# The URL's role must own the database (a local superuser is simplest). It applies the read-model
# migrations and the appdata migrations, creates the three roles where they are missing (app_writer
# can log in, with the password `app_writer` unless it already could; the other two cannot),
# grants, and prints the
# APP_WRITER_DATABASE_URL to put in apps/web/.env.local. Run it again at any time: every step
# skips what is already done.
#
# It refuses any host but localhost, 127.0.0.1 or ::1, so the fixed password never reaches a
# shared database. For a deployed database use setup-roles.sh, which asks for a real password.
#
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"

# require_database takes the URL out of the environment; the scripts this runs need it back.
url="${DATABASE_URL:-}"
[ -n "$url" ] || { echo -e "${RED}Error: set DATABASE_URL${NC}" >&2; exit 1; }
# Check the host before connecting to anything.
use_database_url "$url" || exit 1
host="$(sed -n 's/^host=//p' "$PGSERVICEFILE" | head -n 1)"
port="$(sed -n 's/^port=//p' "$PGSERVICEFILE" | head -n 1)"
case "${host:-localhost}" in
  localhost | 127.0.0.1 | ::1 | /*) ;;
  *) echo -e "${RED}Error: local-setup.sh is for a database on this machine, not ${host}${NC}" >&2; exit 1 ;;
esac
require_database "${1:-}"

echo -e "${BLUE}Local Flag it database: $DB_TARGET${NC}"
psql -v ON_ERROR_STOP=1 -q <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_server') THEN CREATE ROLE app_server NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'goldsky_writer') THEN CREATE ROLE goldsky_writer NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_writer') THEN CREATE ROLE app_writer; END IF;
  -- A writer that cannot log in yet gets the local password; one that can keeps its own.
  IF NOT (SELECT rolcanlogin FROM pg_roles WHERE rolname = 'app_writer') THEN
    ALTER ROLE app_writer LOGIN PASSWORD 'app_writer';
  END IF;
END $$;
SELECT format('GRANT CONNECT ON DATABASE %I TO app_server, goldsky_writer, app_writer', current_database()) \gexec
SQL

DATABASE_URL="$url" bash "$DB_DIR/migrate.sh" | tail -n 2
DATABASE_URL="$url" DB_TRACK=appdata bash "$DB_DIR/migrate.sh" | tail -n 2
# The writer's DDL guard is an event trigger, which needs a superuser; locally one is enough.
DATABASE_URL="$url" bash "$DB_DIR/grant-permissions.sh" > /dev/null

echo ""
echo -e "${GREEN}✓ Ready.${NC} In apps/web/.env.local:"
echo "  APP_WRITER_DATABASE_URL=postgres://app_writer:app_writer@${host:-localhost}:${port:-5432}/$DB_NAME"
echo "  DEV_PLATFORM_ADMIN=<the wallet you sign in with>   # you see the tab and the inbox"

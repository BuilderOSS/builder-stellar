#!/bin/bash
#
# Apply the app-data migrations (db/appdata/migrations) to the appdata schema.
#
#   DATABASE_URL=postgres://<owner>@host/db ./db/appdata/migrate.sh
#
# The appdata schema holds what the web app writes (Flag it reports and testers
# so far). Unlike the read model, no replay rebuilds it, so reset-database.sh
# leaves it alone and its ledger is appdata.schema_migrations. Run
# ../grant-permissions.sh after.
#
DB_TRACK=appdata exec bash "$(dirname "${BASH_SOURCE[0]}")/../migrate.sh" "$@"

#!/bin/bash
#
# Roll back app-data migrations, newest first. Rolling back 0001 deletes every
# Flag it report, the tester list and the audit trail; no replay brings them back.
#
#   DATABASE_URL=postgres://<owner>@host/db ./db/appdata/rollback.sh [--steps N] [--confirm-database NAME]
#
DB_TRACK=appdata exec bash "$(dirname "${BASH_SOURCE[0]}")/../rollback.sh" "$@"

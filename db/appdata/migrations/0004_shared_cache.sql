-- =============================================================================
-- APP DATA: SHARED CACHE
--
-- Results that are slow to work out and the same for everyone, kept for a few
-- minutes so every server instance can reuse them: today, Platform → Tribes'
-- storage check for each tribe (apps/web/src/lib/server/platform-tribe-health.ts,
-- through apps/web/src/lib/shared-cache.ts). Only public chain data is kept.
--
-- The app keeps these results in each instance's memory until this table exists
-- and app_writer may use it (db/grant-permissions.sh): each instance checks for
-- it, so applying this migration and then the permissions script switches it on.
--
-- Every row expires; the app deletes expired rows as it goes. Nothing here needs
-- keeping: rolling it back only returns each instance to its own memory.
-- =============================================================================

CREATE TABLE appdata.shared_cache (
  key        text PRIMARY KEY CHECK (char_length(key) BETWEEN 1 AND 200),
  value      jsonb NOT NULL CHECK (octet_length(value::text) <= 65536),
  expires_at timestamptz NOT NULL
);
CREATE INDEX shared_cache_expires_idx ON appdata.shared_cache (expires_at);

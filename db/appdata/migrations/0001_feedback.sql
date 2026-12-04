-- =============================================================================
-- APP DATA: FLAG IT
--
-- The appdata schema holds what the web app itself writes: data people enter
-- that no pipeline replay can rebuild. Goldsky never touches it. The app writes
-- it as app_writer, which may touch nothing else (grant-permissions.sh);
-- app_server cannot see it.
--
-- It is outside the read model: db/lib.sh leaves it out of SCHEMAS, so
-- reset-database.sh keeps it, and its ledger is appdata.schema_migrations
-- (db/appdata/migrate.sh). It is append-only from its first deploy.
--
-- This first migration is Flag it: what testers send from the tab, the tester
-- list, and the audit trail every app-data change writes to.
--
-- People are Stellar account addresses (G..., 56 characters): the signed-in
-- wallet. The platform admin is read from the Manager on chain, not stored.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS appdata;

CREATE FUNCTION appdata.is_account(value text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT
AS $$ SELECT value ~ '^G[A-Z2-7]{55}$' $$;

-- Every change an admin (or the command line) makes to app data, oldest first.
-- Insert-only for the app. Later features add their actions to the check.
CREATE TABLE appdata.audit (
  id     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at     timestamptz NOT NULL DEFAULT now(),
  -- The admin's address, or null for the command line.
  actor  text CHECK (appdata.is_account(actor)),
  action text NOT NULL CHECK (action IN ('feedback.tester.add', 'feedback.tester.remove', 'feedback.report.update')),
  target text NOT NULL,
  before jsonb,
  after  jsonb
);
CREATE INDEX audit_at_idx ON appdata.audit (at DESC);

CREATE TYPE appdata.feedback_kind AS ENUM ('bug', 'idea', 'confusing', 'praise');
-- new: Flagged; seen: picked up; fixed and closed are both resolved.
CREATE TYPE appdata.feedback_status AS ENUM ('new', 'seen', 'fixed', 'closed');

-- Who sees the Flag it tab. The platform admin always does and is never listed here.
CREATE TABLE appdata.feedback_testers (
  address    text PRIMARY KEY CHECK (appdata.is_account(address)),
  label      text CHECK (char_length(label) BETWEEN 1 AND 60),
  granted_by text CHECK (appdata.is_account(granted_by)),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE appdata.feedback_reports (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  reporter          text NOT NULL CHECK (appdata.is_account(reporter)),
  kind              appdata.feedback_kind NOT NULL,
  status            appdata.feedback_status NOT NULL DEFAULT 'new',
  -- When the status last changed: the tester's tab shows a dot for changes
  -- since they last opened it.
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  message           text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 4000),
  -- Pathname only: the query string and hash are dropped before it is stored.
  path              text NOT NULL CHECK (char_length(path) BETWEEN 1 AND 500),
  -- Set by the server (the site's host and its commit), never by the browser.
  environment       text NOT NULL CHECK (char_length(environment) <= 100),
  app_version       text NOT NULL CHECK (char_length(app_version) <= 64),
  context           jsonb NOT NULL DEFAULT '{}'::jsonb,
  annotations       jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(annotations) = 'array'),
  -- The note the tester sees; fixed_in (a pull request or commit) is for admins only.
  resolution_note   text CHECK (char_length(resolution_note) BETWEEN 1 AND 1000),
  fixed_in          text CHECK (char_length(fixed_in) BETWEEN 1 AND 500),
  resolved_at       timestamptz,
  resolved_by       text CHECK (appdata.is_account(resolved_by)),
  CHECK ((resolved_at IS NULL) = (status IN ('new', 'seen')))
);
CREATE INDEX feedback_reports_status_idx ON appdata.feedback_reports (status, created_at DESC, id DESC);
CREATE INDEX feedback_reports_reporter_idx ON appdata.feedback_reports (reporter, created_at DESC, id DESC);

-- Up to three images a report, kept in the database so they stay private: the
-- only other storage is IPFS, which is public. 600 KB each after compression.
CREATE TABLE appdata.feedback_screenshots (
  report_id uuid NOT NULL REFERENCES appdata.feedback_reports (id) ON DELETE CASCADE,
  position  smallint NOT NULL CHECK (position BETWEEN 0 AND 2),
  mime      text NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
  width     integer NOT NULL CHECK (width BETWEEN 1 AND 10000),
  height    integer NOT NULL CHECK (height BETWEEN 1 AND 10000),
  data      bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 614400),
  PRIMARY KEY (report_id, position)
);

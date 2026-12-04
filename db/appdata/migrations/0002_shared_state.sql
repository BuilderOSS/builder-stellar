-- =============================================================================
-- APP DATA: SHARED STATE
--
-- The server's bookkeeping that every instance should agree on, so a limit of N
-- per window is N for the deployment rather than per instance, a used sign-in
-- challenge is known everywhere, and one session can be revoked
-- (docs/audit/THREAT_MODEL.md §1, §2, §5; apps/web/src/lib/shared-store).
--
-- The app keeps this state in each instance's memory until these tables exist
-- and the app's writer may use them (db/grant-permissions.sh): each instance
-- checks for them, so applying this migration and then the permissions script
-- is what switches it on.
--
-- Every row expires. A counter or challenge whose time is up is reused in
-- place, and the app deletes the rest as it goes, so none of these tables grow
-- with the deployment's age. Nothing here needs keeping: rolling it back only
-- returns the app to counting in memory.
-- =============================================================================

-- Fixed-window counters: the API and sign-in limits (key: scope and client
-- address), the per-account upload limits, and the deployment-wide upload
-- budget. One atomic upsert counts a request and returns the new count.
CREATE TABLE appdata.rate_counters (
  key        text PRIMARY KEY CHECK (char_length(key) BETWEEN 1 AND 200),
  count      integer NOT NULL CHECK (count >= 0),
  expires_at timestamptz NOT NULL
);
CREATE INDEX rate_counters_expires_idx ON appdata.rate_counters (expires_at);

-- Sign-in challenges being checked (pending) or already used (consumed), so a
-- signed challenge signs in once. A row lives until the challenge expires.
CREATE TABLE appdata.auth_challenges (
  id         text PRIMARY KEY CHECK (char_length(id) BETWEEN 1 AND 128),
  state      text NOT NULL CHECK (state IN ('pending', 'consumed')),
  expires_at timestamptz NOT NULL
);
CREATE INDEX auth_challenges_expires_idx ON appdata.auth_challenges (expires_at);

-- Revoked sessions. kind 'session': one session, by the random id sign-in puts
-- in its cookie (logout writes one). kind 'account': every session the account
-- (a G... address) signed in at or before revoked_at. A row is kept until every
-- session it could match has reached its absolute limit (3 days).
CREATE TABLE appdata.session_revocations (
  kind       text NOT NULL CHECK (kind IN ('session', 'account')),
  subject    text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 128),
  revoked_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (kind, subject),
  CHECK (kind <> 'account' OR appdata.is_account(subject))
);
CREATE INDEX session_revocations_expires_idx ON appdata.session_revocations (expires_at);

-- An operator's revocation (pnpm sessions) is audited, like Flag it changes.
ALTER TABLE appdata.audit DROP CONSTRAINT audit_action_check;
ALTER TABLE appdata.audit ADD CONSTRAINT audit_action_check CHECK (
  action IN ('feedback.tester.add', 'feedback.tester.remove', 'feedback.report.update', 'session.revoke')
);

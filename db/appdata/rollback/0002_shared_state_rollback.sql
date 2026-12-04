-- Undo 0002: drops the shared rate-limit counters, sign-in challenges, and
-- session revocations, and the audit rows of operator revocations. The app goes
-- back to keeping this state in each instance's memory; revoked sessions that
-- have not yet expired work again.
DELETE FROM appdata.audit WHERE action = 'session.revoke';
ALTER TABLE appdata.audit DROP CONSTRAINT audit_action_check;
ALTER TABLE appdata.audit ADD CONSTRAINT audit_action_check CHECK (
  action IN ('feedback.tester.add', 'feedback.tester.remove', 'feedback.report.update')
);
DROP TABLE IF EXISTS appdata.session_revocations;
DROP TABLE IF EXISTS appdata.auth_challenges;
DROP TABLE IF EXISTS appdata.rate_counters;

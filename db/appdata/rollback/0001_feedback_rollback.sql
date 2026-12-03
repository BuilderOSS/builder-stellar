-- Undo 0001: drops every Flag it report, screenshot and tester, and the app-data
-- audit trail. The schema itself stays, holding the ledger (appdata.schema_migrations).
DROP TABLE IF EXISTS appdata.feedback_screenshots;
DROP TABLE IF EXISTS appdata.feedback_reports;
DROP TABLE IF EXISTS appdata.feedback_testers;
DROP TYPE IF EXISTS appdata.feedback_status;
DROP TYPE IF EXISTS appdata.feedback_kind;
DROP TABLE IF EXISTS appdata.audit;
DROP FUNCTION IF EXISTS appdata.is_account(text);

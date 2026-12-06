-- Restore 0009's app.proposal_detail. CREATE OR REPLACE cannot drop the
-- args_typed column, so the view is dropped and created again: nothing depends
-- on it, and grant-permissions.sh gives app_server its read access back.
DROP VIEW IF EXISTS app.proposal_detail;
CREATE VIEW app.proposal_detail AS
SELECT
  p.*,
  COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'action_index', t.ordinality - 1,
      'target', t.value,
      'function', c.a -> 'functions' ->> (t.ordinality - 1)::integer,
      'args', c.a -> 'args' -> (t.ordinality - 1)::integer) ORDER BY t.ordinality)
    FROM jsonb_array_elements_text(COALESCE(c.a -> 'targets', '[]'::jsonb)) WITH ORDINALITY AS t(value, ordinality)
  ), '[]'::jsonb) AS actions
FROM app.proposal_list p
JOIN chain.events c ON c.event_id = p.created_event_id;

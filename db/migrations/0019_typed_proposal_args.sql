-- =============================================================================
-- PROPOSAL CALL ARGUMENTS WITH THEIR TYPES
--
-- The decoder (packages/goldsky/src/decoded-events.script.js) keeps each
-- value of proposal_created's `args` without its type: an i128 and a u32 both
-- read as digits, the contents of a Vec<Val> lose their types, and bytes and
-- strings look alike. The web could only re-encode a call whose callee's
-- signature it knew, so a proposal that calls an external contract could not
-- be checked against its proposal ID, and vote, queue and execute were off.
--
-- The typed form already reaches the database: chain.raw_events.data holds the
-- event's XDR-JSON, `args` included. No decoder change and no replay.
--
--   app.proposal_detail   keeps 0009's columns, in order and with their types,
--                         and adds args_typed: one array per action of the
--                         call's arguments as XDR-JSON ScVals ({"u32": 7},
--                         {"i128": "5"}, {"bytes": "<hex>"}, "void", ...),
--                         read from the proposal_created event's own raw row.
--                         NULL when that row has no readable `args`.
--
-- XDR-JSON strings and symbols stay escape-bytes encoded here (a backslash as
-- \\, other bytes as \xNN): the reader unescapes them to the exact bytes the
-- contract stored, as the decoder does (apps/web/src/lib/xdr-json-scval.ts).
--
-- The raw row is matched by its event id within the proposal's deployment
-- and contract, so the deployment and DAO identity of 0009's view still
-- decide whose proposal it is. A value that is not an array reads as none
-- instead of raising, so one malformed event cannot stop the view.
-- =============================================================================

CREATE OR REPLACE VIEW app.proposal_detail AS
SELECT
  p.*,
  COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'action_index', t.ordinality - 1,
      'target', t.value,
      'function', c.a -> 'functions' ->> (t.ordinality - 1)::integer,
      'args', c.a -> 'args' -> (t.ordinality - 1)::integer) ORDER BY t.ordinality)
    FROM jsonb_array_elements_text(COALESCE(c.a -> 'targets', '[]'::jsonb)) WITH ORDINALITY AS t(value, ordinality)
  ), '[]'::jsonb) AS actions,
  (
    SELECT jsonb_agg(
      CASE WHEN jsonb_typeof(x.value -> 'vec') = 'array' THEN x.value -> 'vec' END
      ORDER BY x.ordinality)
    FROM chain.raw_events r
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(chain.jsonb_safe(r.data) -> 'map') = 'array'
        THEN chain.jsonb_safe(r.data) -> 'map' ELSE '[]'::jsonb END) AS m(entry)
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(m.entry -> 'val' -> 'vec') = 'array'
        THEN m.entry -> 'val' -> 'vec' ELSE '[]'::jsonb END) WITH ORDINALITY AS x(value, ordinality)
    WHERE r.event_id = p.created_event_id
      AND r.deployment_id = p.deployment_id
      AND r.contract_id = p.contract_id
      AND m.entry -> 'key' ->> 'symbol' = 'args'
  ) AS args_typed
FROM app.proposal_list p
JOIN chain.events c ON c.event_id = p.created_event_id;

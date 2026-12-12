-- =============================================================================
-- VETOED PROPOSALS
--
-- The Governor's optional vetoer (docs/SECURITY_MODEL.md) cancels a proposal
-- with `veto`: the stored state is Canceled, and the Governor emits
-- OpenZeppelin's ProposalCancelled and then its own ProposalVetoed
-- (topic proposal_id, data vetoed_by and by_tribe). The vetoer vetoes on its
-- own; the members veto by vote, when a passed proposal calls `veto` and the
-- Treasury is the caller (by_tribe). The decoder keeps the new event
-- (packages/goldsky/src/decoded-events.script.js); no replay is needed.
--
--   governance.proposals   adds vetoed_by (the vetoer's or the Treasury's
--                          address when the proposal was vetoed, else NULL)
--                          and vetoed_by_tribe (true for a veto by vote).
--                          `state` is still 'canceled', so readers that only
--                          know the Governor's states are unchanged.
--   app.proposal_list      adds both at the end (p.*).
--   app.proposal_detail    adds both after args_typed. Its columns are
--                          listed by name so that 0019's order is kept.
--
-- Every view keeps its earlier columns, in order and with their types, so
-- CREATE OR REPLACE keeps the grants.
-- =============================================================================

CREATE OR REPLACE VIEW governance.proposals AS
WITH created AS (
  SELECT
    e.event_id AS created_event_id,
    e.deployment_id,
    e.dao_id,
    e.contract_id,
    e.topic_0 AS proposal_id,
    e.t ->> 'proposer' AS proposer,
    e.a ->> 'description' AS description,
    (e.a ->> 'vote_snapshot')::bigint AS snapshot_ledger,
    chain.u64_bigint(s.a ->> 'vote_start') AS vote_start_seconds,
    COALESCE(chain.u64_bigint(s.a ->> 'vote_end'), (e.a ->> 'vote_end')::bigint) AS vote_end_seconds,
    chain.try_numeric(s.a ->> 'quorum_votes')::numeric(78, 0) AS quorum_votes,
    jsonb_array_length(COALESCE(e.a -> 'targets', '[]'::jsonb)) AS action_count,
    e.ledger_sequence AS created_ledger,
    e.transaction_index,
    e.operation_index,
    e.event_index,
    e.closed_at AS created_at,
    e.transaction_hash AS created_transaction_hash
  FROM manager.module_events e
  LEFT JOIN chain.events s
    ON s.deployment_id = e.deployment_id AND s.contract_id = e.contract_id
   AND s.contract_role = 'governor'
   AND s.event_name = 'proposal_scheduled' AND s.topic_0 = e.topic_0
  WHERE e.contract_role = 'governor'
    AND e.event_name = 'proposal_created'
)
SELECT
  c.*,
  CASE
    WHEN l.last_event = 'proposal_executed' THEN 'executed'
    WHEN l.last_event = 'proposal_cancelled' THEN 'canceled'
    WHEN l.last_event = 'proposal_queued' THEN
      CASE WHEN extract(epoch FROM now()) >= l.eta_seconds + 1209600 THEN 'expired' ELSE 'queued' END
    WHEN c.vote_start_seconds IS NOT NULL AND extract(epoch FROM now()) < c.vote_start_seconds THEN 'pending'
    WHEN extract(epoch FROM now()) < c.vote_end_seconds THEN 'active'
    WHEN COALESCE(t.for_votes, 0) + COALESCE(t.abstain_votes, 0) >= COALESCE(c.quorum_votes, 0)
      AND COALESCE(t.for_votes, 0) > COALESCE(t.against_votes, 0) THEN
      CASE WHEN extract(epoch FROM now()) >= c.vote_end_seconds + 1209600 THEN 'expired' ELSE 'succeeded' END
    ELSE 'defeated'
  END AS state,
  l.eta_seconds,
  l.updated_ledger,
  l.updated_at,
  COALESCE(t.for_votes, 0)::numeric(78, 0) AS for_votes,
  COALESCE(t.against_votes, 0)::numeric(78, 0) AS against_votes,
  COALESCE(t.abstain_votes, 0)::numeric(78, 0) AS abstain_votes,
  vt.vetoed_by,
  vt.by_tribe AS vetoed_by_tribe
FROM created c
-- Both laterals key on the indexed topic columns of the proposal's own events
-- (proposal_id is topic_0 of the lifecycle events and topic_1 of vote_cast),
-- so a per-DAO or per-proposal filter never sorts another DAO's votes.
-- The latest lifecycle event wins; the eta recorded when the proposal was
-- queued is kept after it is executed or canceled.
LEFT JOIN LATERAL (
  SELECT
    (array_agg(x.event_name ORDER BY x.pos DESC, x.event_id DESC))[1] AS last_event,
    (array_agg((x.a ->> 'eta')::bigint ORDER BY x.pos DESC, x.event_id DESC) FILTER (WHERE x.event_name = 'proposal_queued'))[1] AS eta_seconds,
    max(x.ledger_sequence) AS updated_ledger,
    (array_agg(x.closed_at ORDER BY x.pos DESC, x.event_id DESC))[1] AS updated_at
  FROM chain.events x
  WHERE x.deployment_id = c.deployment_id AND x.contract_id = c.contract_id
    AND x.event_name IN ('proposal_queued', 'proposal_executed', 'proposal_cancelled')
    AND x.topic_0 = c.proposal_id
) l ON true
LEFT JOIN LATERAL (
  SELECT
    COALESCE(sum((v.a ->> 'weight')::numeric) FILTER (WHERE (v.a ->> 'vote_type')::integer = 1), 0)::numeric(78, 0) AS for_votes,
    COALESCE(sum((v.a ->> 'weight')::numeric) FILTER (WHERE (v.a ->> 'vote_type')::integer = 0), 0)::numeric(78, 0) AS against_votes,
    COALESCE(sum((v.a ->> 'weight')::numeric) FILTER (WHERE (v.a ->> 'vote_type')::integer = 2), 0)::numeric(78, 0) AS abstain_votes
  FROM chain.events v
  WHERE v.deployment_id = c.deployment_id AND v.contract_id = c.contract_id
    AND v.event_name = 'vote_cast' AND v.topic_1 = c.proposal_id
) t ON true
-- The veto's ProposalVetoed follows ProposalCancelled in the same call, so
-- the state stays 'canceled' (the Governor's own state); this names who vetoed.
LEFT JOIN LATERAL (
  -- No cast that can raise: an unexpected value reads as NULL rather than stopping the view.
  SELECT v.a ->> 'vetoed_by' AS vetoed_by,
    CASE v.a ->> 'by_tribe' WHEN 'true' THEN true WHEN 'false' THEN false END AS by_tribe
  FROM chain.events v
  WHERE v.deployment_id = c.deployment_id AND v.contract_id = c.contract_id
    AND v.event_name = 'proposal_vetoed' AND v.topic_0 = c.proposal_id
  ORDER BY v.event_id DESC
  LIMIT 1
) vt ON true;

CREATE OR REPLACE VIEW app.proposal_list AS
SELECT
  row_number() OVER (PARTITION BY p.deployment_id, p.dao_id
    ORDER BY p.created_ledger, p.transaction_index, p.operation_index, p.event_index, p.created_event_id)::integer AS proposal_number,
  p.*
FROM governance.proposals p;

CREATE OR REPLACE VIEW app.proposal_detail AS
SELECT
  p.proposal_number, p.created_event_id, p.deployment_id, p.dao_id, p.contract_id, p.proposal_id,
  p.proposer, p.description, p.snapshot_ledger, p.vote_start_seconds, p.vote_end_seconds,
  p.quorum_votes, p.action_count, p.created_ledger, p.transaction_index, p.operation_index,
  p.event_index, p.created_at, p.created_transaction_hash, p.state, p.eta_seconds,
  p.updated_ledger, p.updated_at, p.for_votes, p.against_votes, p.abstain_votes,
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
  ) AS args_typed,
  p.vetoed_by,
  p.vetoed_by_tribe
FROM app.proposal_list p
JOIN chain.events c ON c.event_id = p.created_event_id;

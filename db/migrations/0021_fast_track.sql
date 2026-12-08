-- =============================================================================
-- SUPERMAJORITY FAST TRACK (docs/designs/supermajority-fast-track.md)
--
-- A tribe can turn on a fast track (Governor `set_fast_track`): a proposal
-- whose For votes reach a supermajority of the voting supply passes at once,
-- and an urgent proposal (`propose_urgent`) passes only at that threshold.
-- Governor events (contracts/governor/src/events.rs), already decoded
-- (packages/goldsky/src/decoded-events.script.js); no replay is needed:
--   fast_track_changed     topic changed_by;  data { old, new } (FastTrack or null)
--   proposal_fast_tracked  topic proposal_id; data { fast_votes, urgent }
--   fast_track_reached     topic proposal_id; data { for_votes, at }
--
--   governance.proposals   `state` follows the Governor's fast-track rule:
--                          succeeded while voting is open once For reaches
--                          fast_votes and For plus Abstain the quorum; an
--                          urgent proposal below fast_votes is defeated
--                          when its vote ends, whatever its majority. Adds
--                          fast_votes (NULL without a record),
--                          fast_track_urgent, and fast_track_reached_at
--                          (unix seconds of the vote that passed it early).
--   app.proposal_list      adds the three at the end (p.*).
--   app.proposal_detail    adds the three after vetoed_by_tribe.
--   governance.settings    adds the current fast track at the end, from the
--                          latest fast_track_changed (NULLs when off).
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
    -- A proposal with a fast-track record passes as soon as For reaches its
    -- fast_votes and For plus Abstain its quorum (the vote that does so
    -- closes voting); until its vote ends it expires only once queued.
    WHEN extract(epoch FROM now()) < c.vote_end_seconds THEN
      CASE WHEN ft.fast_votes IS NOT NULL
        AND COALESCE(t.for_votes, 0) >= ft.fast_votes
        AND COALESCE(t.for_votes, 0) + COALESCE(t.abstain_votes, 0) >= COALESCE(c.quorum_votes, 0)
        THEN 'succeeded' ELSE 'active' END
    -- After its vote, an urgent proposal passes only at its fast_votes,
    -- whatever its majority; any other by a simple majority with quorum.
    WHEN CASE WHEN ft.urgent IS TRUE
        THEN COALESCE(t.for_votes, 0) >= ft.fast_votes
          AND COALESCE(t.for_votes, 0) + COALESCE(t.abstain_votes, 0) >= COALESCE(c.quorum_votes, 0)
        ELSE COALESCE(t.for_votes, 0) + COALESCE(t.abstain_votes, 0) >= COALESCE(c.quorum_votes, 0)
          AND COALESCE(t.for_votes, 0) > COALESCE(t.against_votes, 0)
      END THEN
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
  vt.by_tribe AS vetoed_by_tribe,
  ft.fast_votes,
  ft.urgent AS fast_track_urgent,
  fr.reached_at_seconds AS fast_track_reached_at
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
) vt ON true
-- The fast-track record `propose` or `propose_urgent` wrote (ProposalFastTracked,
-- in the same call as ProposalCreated); none when the fast track was off.
LEFT JOIN LATERAL (
  -- No cast that can raise: an unexpected value reads as NULL.
  SELECT chain.try_numeric(f.a ->> 'fast_votes')::numeric(78, 0) AS fast_votes,
    CASE f.a ->> 'urgent' WHEN 'true' THEN true WHEN 'false' THEN false END AS urgent
  FROM chain.events f
  WHERE f.deployment_id = c.deployment_id AND f.contract_id = c.contract_id
    AND f.contract_role = 'governor'
    AND f.event_name = 'proposal_fast_tracked' AND f.topic_0 = c.proposal_id
  ORDER BY f.pos DESC, f.event_id DESC
  LIMIT 1
) ft ON true
-- The vote that reached the threshold (FastTrackReached): when the proposal passed early.
LEFT JOIN LATERAL (
  SELECT chain.u64_bigint(r.a ->> 'at') AS reached_at_seconds
  FROM chain.events r
  WHERE r.deployment_id = c.deployment_id AND r.contract_id = c.contract_id
    AND r.contract_role = 'governor'
    AND r.event_name = 'fast_track_reached' AND r.topic_0 = c.proposal_id
  ORDER BY r.pos, r.event_id
  LIMIT 1
) fr ON true;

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
  p.vetoed_by_tribe,
  p.fast_votes,
  p.fast_track_urgent,
  p.fast_track_reached_at
FROM app.proposal_list p
JOIN chain.events c ON c.event_id = p.created_event_id;

CREATE OR REPLACE VIEW governance.settings AS
WITH latest AS (
  SELECT DISTINCT ON (deployment_id, contract_id, event_name)
    deployment_id, contract_id, event_name,
    COALESCE(a ->> 'new_value', t ->> 'new_admin') AS value,
    ledger_sequence
  FROM chain.events
  WHERE contract_role = 'governor'
    AND event_name IN ('voting_delay_changed', 'voting_period_changed', 'queue_delay_changed',
      'proposal_threshold_changed', 'quorum_bps_changed', 'admin_changed')
  ORDER BY deployment_id, contract_id, event_name, pos DESC, event_id DESC
), overlay AS (
  SELECT
    deployment_id,
    contract_id,
    max(value) FILTER (WHERE event_name = 'voting_delay_changed') AS voting_delay,
    max(value) FILTER (WHERE event_name = 'voting_period_changed') AS voting_period,
    max(value) FILTER (WHERE event_name = 'queue_delay_changed') AS queue_delay,
    max(value) FILTER (WHERE event_name = 'proposal_threshold_changed') AS proposal_threshold,
    max(value) FILTER (WHERE event_name = 'quorum_bps_changed') AS quorum_bps,
    max(value) FILTER (WHERE event_name = 'admin_changed') AS admin,
    max(ledger_sequence) FILTER (WHERE event_name <> 'admin_changed') AS updated_ledger
  FROM latest
  GROUP BY deployment_id, contract_id
)
SELECT
  i.deployment_id,
  i.dao_id,
  i.contract_id AS governor_contract,
  COALESCE(o.admin, i.topic_0) AS admin,
  COALESCE(o.voting_delay::bigint, (i.a ->> 'voting_delay')::bigint) AS voting_delay_seconds,
  COALESCE(o.voting_period::bigint, (i.a ->> 'voting_period')::bigint) AS voting_period_seconds,
  COALESCE(o.queue_delay::bigint, (i.a ->> 'queue_delay')::bigint) AS queue_delay_seconds,
  COALESCE(o.proposal_threshold::numeric, (i.a ->> 'proposal_threshold')::numeric) AS proposal_threshold,
  COALESCE(o.quorum_bps::integer, (i.a ->> 'quorum_bps')::integer) AS quorum_bps,
  i.ledger_sequence AS init_ledger,
  i.closed_at AS init_at,
  o.updated_ledger,
  COALESCE(i.a ->> 'token_contract', i.dao_id) AS vote_source,
  ft.threshold_bps AS fast_track_bps,
  ft.voting_delay AS fast_voting_delay_seconds,
  ft.voting_period AS fast_voting_period_seconds,
  ft.queue_delay AS fast_queue_delay_seconds,
  ft.early_decision AS fast_track_early_decision,
  ft.ledger_sequence AS fast_track_updated_ledger
FROM (
  SELECT DISTINCT ON (deployment_id, contract_id) *
  FROM manager.module_events
  WHERE contract_role = 'governor' AND event_name = 'governor_initialized'
  ORDER BY deployment_id, contract_id, pos DESC, event_id DESC
) i
LEFT JOIN overlay o ON o.deployment_id = i.deployment_id AND o.contract_id = i.contract_id
-- The latest FastTrackChanged: `new` is the fast track now (NULL when off);
-- no event means it was never turned on.
LEFT JOIN LATERAL (
  -- No cast that can raise: an unexpected value reads as NULL.
  SELECT
    chain.u64_bigint(f.a -> 'new' ->> 'threshold_bps')::integer AS threshold_bps,
    chain.u64_bigint(f.a -> 'new' ->> 'voting_delay') AS voting_delay,
    chain.u64_bigint(f.a -> 'new' ->> 'voting_period') AS voting_period,
    chain.u64_bigint(f.a -> 'new' ->> 'queue_delay') AS queue_delay,
    CASE f.a -> 'new' ->> 'early_decision' WHEN 'true' THEN true WHEN 'false' THEN false END AS early_decision,
    f.ledger_sequence
  FROM chain.events f
  WHERE f.deployment_id = i.deployment_id AND f.contract_id = i.contract_id
    AND f.contract_role = 'governor' AND f.event_name = 'fast_track_changed'
  ORDER BY f.pos DESC, f.event_id DESC
  LIMIT 1
) ft ON true;

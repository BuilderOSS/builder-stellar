-- =============================================================================
-- NQG AND CLAIM RECOVERY ROWS IN A TRIBE'S FEED
--
-- 0009 sends a Manager event to a DAO's feed only from a fixed list. Two more
-- Manager events name the DAO by their token_address topic:
--
--   claims_recovered     (manager)  topic token_address; data { claim_minter,
--                                   from_hash, to_hash }
--   nqg_votes_deployed   (manager)  topic token_address; data { adapter,
--                                   source, wasm_hash }
--
-- and an NQG tribe's vote adapter (role `nqg_votes`, from the pipeline's
-- dao_vote_adapters allowlist) emits its own epoch events. The adapter is not
-- a registry module, so manager.event_identity never names it: its rows reach
-- the tribe through the nqg_votes_deployed that created it. One adapter serves
-- one tribe for good (the vote source is permanent), so there is no window.
--
--   app.activity_feed   0009's branches, with claims_recovered and
--                       nqg_votes_deployed moved from the rows with no DAO to
--                       the per-DAO Manager events, and one more branch for
--                       the adapter's events
--
-- The columns are unchanged, so CREATE OR REPLACE keeps the grants.
-- =============================================================================

CREATE OR REPLACE VIEW app.activity_feed AS
WITH platform AS (
  SELECT e.*
  FROM app.activity_feed_events e
  WHERE e.contract_role = 'manager' AND e.event_name IN ('upgrade_delay_changed', 'manager_upgraded')
)
SELECT
  e.activity_id, e.deployment_id, i.dao_id, e.contract_id, e.contract_role, e.event_name, e.topics, e.args,
  e.kind, e.title, e.summary, e.actor, e.addresses, e.proposal_id, e.token_id, e.amount, e.visibility,
  e.ledger_sequence, e.transaction_index, e.operation_index, e.event_index, e.ledger_closed_at, e.transaction_hash
FROM app.activity_feed_events e
JOIN manager.event_identity i
  ON i.deployment_id = e.deployment_id AND i.contract_id = e.contract_id AND i.module_role = e.contract_role
 AND chain.event_position(e.ledger_sequence, e.transaction_index, e.operation_index, e.event_index) >= i.from_pos
 AND (i.until_pos IS NULL OR chain.event_position(e.ledger_sequence, e.transaction_index, e.operation_index, e.event_index) < i.until_pos)
UNION ALL
SELECT
  e.activity_id, e.deployment_id, r.dao_id, e.contract_id, e.contract_role, e.event_name, e.topics, e.args,
  e.kind, e.title, e.summary, e.actor, e.addresses, e.proposal_id, e.token_id, e.amount, e.visibility,
  e.ledger_sequence, e.transaction_index, e.operation_index, e.event_index, e.ledger_closed_at, e.transaction_hash
FROM app.activity_feed_events e
JOIN manager.dao_registry r
  ON r.deployment_id = e.deployment_id AND r.token_address = e.topics::jsonb ->> 'token_address'
WHERE e.contract_role = 'manager'
  AND e.event_name IN ('dao_created', 'dao_launched', 'slug_claimed', 'pending_slug_updated', 'slug_changed',
    'slug_released', 'module_created', 'assurance_opened', 'claims_recovered', 'nqg_votes_deployed')
UNION ALL
SELECT
  e.activity_id, e.deployment_id, NULL::text, e.contract_id, e.contract_role, e.event_name, e.topics, e.args,
  e.kind, e.title, e.summary, e.actor, e.addresses, e.proposal_id, e.token_id, e.amount, e.visibility,
  e.ledger_sequence, e.transaction_index, e.operation_index, e.event_index, e.ledger_closed_at, e.transaction_hash
FROM app.activity_feed_events e
WHERE e.contract_role = 'manager'
  AND e.event_name NOT IN ('dao_created', 'dao_launched', 'slug_claimed', 'pending_slug_updated', 'slug_changed',
    'slug_released', 'module_created', 'assurance_opened', 'claims_recovered', 'nqg_votes_deployed',
    'upgrade_delay_changed', 'manager_upgraded', 'implementation_revoked')
UNION ALL
SELECT
  p.activity_id || ':' || d.dao_id, p.deployment_id, d.dao_id, p.contract_id, p.contract_role, p.event_name, p.topics, p.args,
  p.kind, p.title, p.summary, p.actor, p.addresses, p.proposal_id, p.token_id, p.amount, p.visibility,
  p.ledger_sequence, p.transaction_index, p.operation_index, p.event_index, p.ledger_closed_at, p.transaction_hash
FROM platform p
JOIN manager.dao_registry d
  ON d.deployment_id = p.deployment_id
 AND d.created_pos < chain.event_position(p.ledger_sequence, p.transaction_index, p.operation_index, p.event_index)
UNION ALL
SELECT
  e.activity_id || ':' || m.dao_id, e.deployment_id, m.dao_id, e.contract_id, e.contract_role, e.event_name, e.topics, e.args,
  e.kind, e.title, e.summary, e.actor, e.addresses, e.proposal_id, e.token_id, e.amount, e.visibility,
  e.ledger_sequence, e.transaction_index, e.operation_index, e.event_index, e.ledger_closed_at, e.transaction_hash
FROM app.activity_feed_events e
JOIN (SELECT DISTINCT deployment_id, dao_id, current_hash FROM manager.module_versions WHERE registered) m
  ON m.deployment_id = e.deployment_id AND m.current_hash = e.topics::jsonb ->> 'wasm_hash'
WHERE e.contract_role = 'manager'
  AND e.event_name = 'implementation_revoked'
UNION ALL
SELECT
  e.activity_id, e.deployment_id, d.dao_id, e.contract_id, e.contract_role, e.event_name, e.topics, e.args,
  e.kind, e.title, e.summary, e.actor, e.addresses, e.proposal_id, e.token_id, e.amount, e.visibility,
  e.ledger_sequence, e.transaction_index, e.operation_index, e.event_index, e.ledger_closed_at, e.transaction_hash
FROM app.activity_feed_events e
JOIN chain.events x
  ON x.deployment_id = e.deployment_id AND x.contract_role = 'manager' AND x.event_name = 'nqg_votes_deployed'
 AND x.a ->> 'adapter' = e.contract_id
JOIN manager.dao_registry d
  ON d.deployment_id = x.deployment_id AND d.token_address = x.t ->> 'token_address'
WHERE e.contract_role = 'nqg_votes';

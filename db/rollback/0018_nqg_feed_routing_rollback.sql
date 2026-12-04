-- Restore 0009's app.activity_feed: claims_recovered and nqg_votes_deployed go
-- back to the rows with no DAO, and the NQG adapter's events leave the feed.
-- Same columns, so CREATE OR REPLACE keeps the grants.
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
    'slug_released', 'module_created', 'assurance_opened')
UNION ALL
SELECT
  e.activity_id, e.deployment_id, NULL::text, e.contract_id, e.contract_role, e.event_name, e.topics, e.args,
  e.kind, e.title, e.summary, e.actor, e.addresses, e.proposal_id, e.token_id, e.amount, e.visibility,
  e.ledger_sequence, e.transaction_index, e.operation_index, e.event_index, e.ledger_closed_at, e.transaction_hash
FROM app.activity_feed_events e
WHERE e.contract_role = 'manager'
  AND e.event_name NOT IN ('dao_created', 'dao_launched', 'slug_claimed', 'pending_slug_updated', 'slug_changed',
    'slug_released', 'module_created', 'assurance_opened', 'upgrade_delay_changed', 'manager_upgraded', 'implementation_revoked')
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
  AND e.event_name = 'implementation_revoked';

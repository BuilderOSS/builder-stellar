-- =============================================================================
-- SALE GATES: WHO MAY BID, BUY FROM A POOL, AND BUY A RESALE
--
-- docs/designs/private-sales.md. Each gate is Open (anyone), holders (a wallet
-- that already holds a token) or allowlist (a merkle-v1 root of `(address, 1)`
-- leaves and the ipfs:// URI of the published tree). The Auction and the
-- Marketplace emit:
--
--   bid_gate_changed      (auction)      data { kind, root, tree_uri, changed_by }
--   pool_gate_changed     (marketplace)  topic pool_id; data as above
--   resale_gate_changed   (marketplace)  data as above
--
-- `kind` is open, holders or allowlist; `root` is 32 zero bytes and
-- `tree_uri` empty unless it is allowlist. A contract that never emitted one
-- is Open. The views below expose the latest gate; the web still reads the
-- live gate from the chain before preparing a bid or a purchase.
--
--   marketplace.pools          keeps 0013's columns, in order and with their
--                              types, and adds gate_kind ('open' when none),
--                              gate_root and gate_tree_uri (NULL unless
--                              allowlist)
--   auction.bid_gates          one row per Auction that ever set a gate
--   marketplace.resale_gates   one row per Marketplace that ever set a gate
-- =============================================================================

-- 0013's pools, with the pool's latest gate.
CREATE OR REPLACE VIEW marketplace.pools AS
SELECT
  o.event_id,
  o.deployment_id,
  o.dao_id,
  o.contract_id,
  (o.t ->> 'pool_id')::bigint AS pool_id,
  (o.a ->> 'price')::numeric(78, 0) AS price,
  o.a ->> 'asset' AS asset,
  chain.u64_bigint(o.a ->> 'expires_at') AS expires_at,
  (o.a ->> 'size')::bigint AS size,
  (o.a ->> 'max_per_buyer')::bigint AS max_per_buyer,
  (o.a ->> 'max_sold_per_period')::bigint AS max_sold_per_period,
  chain.u64_bigint(o.a ->> 'period_secs') AS period_secs,
  COALESCE(k.stocked, 0)::bigint AS stocked,
  COALESCE(k.sold, 0)::bigint AS sold,
  COALESCE(k.swept, 0)::bigint AS swept,
  (COALESCE(k.stocked, 0) - COALESCE(k.sold, 0) - COALESCE(k.swept, 0))::bigint AS in_stock,
  CASE WHEN k.closed_ledger IS NULL THEN 'open' ELSE 'closed' END AS status,
  k.released,
  o.ledger_sequence AS opened_ledger,
  o.closed_at AS opened_at,
  o.transaction_hash AS opened_transaction_hash,
  k.closed_ledger,
  k.closed_at,
  COALESCE(g.kind, 'open') AS gate_kind,
  g.root AS gate_root,
  g.tree_uri AS gate_tree_uri
FROM manager.module_events o
LEFT JOIN LATERAL (
  SELECT
    max((x.a ->> 'stocked')::bigint) FILTER (WHERE x.event_name = 'pool_restocked') AS stocked,
    count(*) FILTER (WHERE x.event_name = 'pool_purchased') AS sold,
    sum((x.a ->> 'count')::bigint) FILTER (WHERE x.event_name = 'pool_swept') AS swept,
    max((x.a ->> 'released')::bigint) FILTER (WHERE x.event_name = 'pool_closed') AS released,
    max(x.ledger_sequence) FILTER (WHERE x.event_name = 'pool_closed') AS closed_ledger,
    max(x.closed_at) FILTER (WHERE x.event_name = 'pool_closed') AS closed_at
  FROM manager.module_events x
  WHERE x.deployment_id = o.deployment_id AND x.contract_id = o.contract_id
    AND x.contract_role = 'marketplace'
    AND x.event_name IN ('pool_restocked', 'pool_purchased', 'pool_closed', 'pool_swept')
    AND x.topic_0 = o.topic_0 AND x.pos > o.pos
) k ON true
-- The pool's latest gate: open_pool emits pool_gate_changed right after
-- pool_opened for a gated pool, and set_pool_gate emits it again.
LEFT JOIN LATERAL (
  SELECT
    x.a ->> 'kind' AS kind,
    CASE WHEN x.a ->> 'kind' = 'allowlist' THEN x.a ->> 'root' END AS root,
    NULLIF(x.a ->> 'tree_uri', '') AS tree_uri
  FROM manager.module_events x
  WHERE x.deployment_id = o.deployment_id AND x.contract_id = o.contract_id
    AND x.contract_role = 'marketplace'
    AND x.event_name = 'pool_gate_changed'
    AND x.topic_0 = o.topic_0 AND x.pos > o.pos
  ORDER BY x.pos DESC, x.event_id DESC
  LIMIT 1
) g ON true
WHERE o.contract_role = 'marketplace'
  AND o.event_name = 'pool_opened';

-- The latest bid gate of each Auction.
CREATE VIEW auction.bid_gates AS
SELECT DISTINCT ON (e.deployment_id, e.contract_id)
  e.deployment_id,
  e.dao_id,
  e.contract_id,
  e.a ->> 'kind' AS kind,
  CASE WHEN e.a ->> 'kind' = 'allowlist' THEN e.a ->> 'root' END AS root,
  NULLIF(e.a ->> 'tree_uri', '') AS tree_uri,
  e.a ->> 'changed_by' AS changed_by,
  e.ledger_sequence AS changed_ledger,
  e.closed_at AS changed_at,
  e.transaction_hash AS changed_transaction_hash
FROM manager.module_events e
WHERE e.contract_role = 'auction'
  AND e.event_name = 'bid_gate_changed'
ORDER BY e.deployment_id, e.contract_id, e.pos DESC, e.event_id DESC;

-- The latest resale gate of each Marketplace.
CREATE VIEW marketplace.resale_gates AS
SELECT DISTINCT ON (e.deployment_id, e.contract_id)
  e.deployment_id,
  e.dao_id,
  e.contract_id,
  e.a ->> 'kind' AS kind,
  CASE WHEN e.a ->> 'kind' = 'allowlist' THEN e.a ->> 'root' END AS root,
  NULLIF(e.a ->> 'tree_uri', '') AS tree_uri,
  e.a ->> 'changed_by' AS changed_by,
  e.ledger_sequence AS changed_ledger,
  e.closed_at AS changed_at,
  e.transaction_hash AS changed_transaction_hash
FROM manager.module_events e
WHERE e.contract_role = 'marketplace'
  AND e.event_name = 'resale_gate_changed'
ORDER BY e.deployment_id, e.contract_id, e.pos DESC, e.event_id DESC;

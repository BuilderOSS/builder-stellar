-- Restore 0013's marketplace.pools. CREATE OR REPLACE cannot drop columns, so
-- the view is dropped and created again: nothing depends on it, and
-- grant-permissions.sh gives app_server its read access back.
DROP VIEW IF EXISTS auction.bid_gates;
DROP VIEW IF EXISTS marketplace.resale_gates;
DROP VIEW IF EXISTS marketplace.pools;
CREATE VIEW marketplace.pools AS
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
  k.closed_at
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
WHERE o.contract_role = 'marketplace'
  AND o.event_name = 'pool_opened';

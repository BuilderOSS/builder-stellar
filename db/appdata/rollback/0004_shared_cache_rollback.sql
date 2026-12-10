-- Undo 0004: drops the shared cache. Each server instance then keeps its own results in memory.
DROP TABLE IF EXISTS appdata.shared_cache;

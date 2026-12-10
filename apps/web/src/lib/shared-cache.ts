import 'server-only';

import { appdataEnabled, query } from '@/lib/appdata/db';

/**
 * A cache every server instance shares: `appdata.shared_cache` (db/appdata/migrations/0004), reached
 * as app_writer. For results that are slow to work out and the same for everyone, such as Platform →
 * Tribes' storage checks. Callers keep their own in-memory copy too (`lib/server-cache.ts`); this
 * only lets another instance reuse a result instead of reading the chain again.
 *
 * It is a cache, so it never fails a request: until the table exists and is granted, or when the
 * database can't be reached, a read finds nothing and a write is skipped. Each instance checks for
 * the table again every few minutes, so applying the migration and the grants switches it on.
 */

export interface SharedCache {
  /** The unexpired values held for these keys. */
  get<T>(keys: string[]): Promise<Map<string, T>>;
  /** Keep a value for `ttlMs`. */
  put(key: string, value: unknown, ttlMs: number): Promise<void>;
  /** Forget a key, so the next read works it out again. */
  remove(key: string): Promise<void>;
}

const TABLE = 'appdata.shared_cache';
const PROBE_RETRY_MS = 5 * 60_000;
const SWEEP_INTERVAL_MS = 60_000;

let ready = false;
let nextProbe = 0;
let probing: Promise<void> | null = null;
let lastSweep = 0;

function warn(what: string, error: unknown) {
  console.error(`[shared-cache] ${what}:`, error instanceof Error ? error.message : 'unknown error');
}

async function usable(): Promise<boolean> {
  if (ready) return true;
  if (!appdataEnabled() || Date.now() < nextProbe) return false;
  probing ??= query<{ ready: boolean | null }>(
    `SELECT CASE WHEN to_regclass($1) IS NULL THEN false
                 ELSE has_table_privilege(to_regclass($1), 'SELECT, INSERT, UPDATE, DELETE') END AS ready`,
    [TABLE]
  )
    .then(([row]) => {
      ready = Boolean(row?.ready);
      if (!ready) nextProbe = Date.now() + PROBE_RETRY_MS;
      else console.info('[shared-cache] results are shared between server instances through appdata');
    })
    .catch((error: unknown) => {
      nextProbe = Date.now() + PROBE_RETRY_MS;
      warn('could not check for the shared cache', error);
    })
    .finally(() => {
      probing = null;
    });
  await probing;
  return ready;
}

/** Delete expired rows in the background, at most once a minute. */
function sweep() {
  const time = Date.now();
  if (time - lastSweep < SWEEP_INTERVAL_MS) return;
  lastSweep = time;
  query(`DELETE FROM ${TABLE} WHERE expires_at <= now()`).catch((error: unknown) => warn('sweep failed', error));
}

export const sharedCache: SharedCache = {
  async get<T>(keys: string[]) {
    const found = new Map<string, T>();
    if (keys.length === 0 || !(await usable())) return found;
    try {
      const rows = await query<{ key: string; value: T }>(
        `SELECT key, value FROM ${TABLE} WHERE key = ANY($1::text[]) AND expires_at > now()`,
        [keys]
      );
      for (const row of rows) found.set(row.key, row.value);
    } catch (error) {
      warn('read failed', error);
    }
    return found;
  },

  async put(key: string, value: unknown, ttlMs: number) {
    if (!(await usable())) return;
    try {
      await query(
        `INSERT INTO ${TABLE} AS c (key, value, expires_at)
         VALUES ($1, $2::jsonb, now() + make_interval(secs => $3::double precision / 1000))
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at`,
        [key, JSON.stringify(value), ttlMs]
      );
      sweep();
    } catch (error) {
      warn('write failed', error);
    }
  },

  async remove(key: string) {
    if (!(await usable())) return;
    try {
      await query(`DELETE FROM ${TABLE} WHERE key = $1`, [key]);
    } catch (error) {
      warn('delete failed', error);
    }
  }
};

/** Test hook: check for the table again on the next call. */
export function resetSharedCacheForTests() {
  ready = false;
  nextProbe = 0;
  probing = null;
  lastSweep = 0;
}

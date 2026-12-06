import { query } from '@/lib/appdata/db';

import type { ChallengeClaim, CountResult, Revocation, SessionRef, SharedStore } from './types';

/**
 * The store every server instance shares: three tables in the appdata database
 * (db/appdata/migrations/0002_shared_state.sql), reached as app_writer through
 * APP_WRITER_DATABASE_URL. Each check is one statement, so one round trip, and the database's
 * clock sets every window, so instances whose clocks differ still agree.
 *
 * Expired rows are reused in place (a counter or challenge whose time is up starts again), and the
 * rest are deleted by a sweep that each instance runs at most once a minute, after a write.
 */

const SWEEP_INTERVAL_MS = 60_000;

/** The tables this store needs, and the privileges app_writer needs on each. */
export const SHARED_STORE_TABLES = ['appdata.rate_counters', 'appdata.auth_challenges', 'appdata.session_revocations'];

export function createPostgresStore(): SharedStore {
  let lastSweep = 0;

  /** Delete expired rows in the background; a failure only leaves them for the next sweep. */
  function sweep() {
    const time = Date.now();
    if (time - lastSweep < SWEEP_INTERVAL_MS) return;
    lastSweep = time;
    query(
      `WITH counters AS (DELETE FROM appdata.rate_counters WHERE expires_at <= now()),
            challenges AS (DELETE FROM appdata.auth_challenges WHERE expires_at <= now())
       DELETE FROM appdata.session_revocations WHERE expires_at <= now()`
    ).catch((error: unknown) => {
      console.error('[shared-store] sweep failed:', error instanceof Error ? error.message : 'unknown error');
    });
  }

  return {
    kind: 'postgres',

    async count(key: string, limit: number, windowMs: number): Promise<CountResult> {
      // One atomic upsert: a new or expired row starts a window at 1; otherwise the count goes up,
      // held at limit + 1 so a client that keeps asking cannot overflow it.
      const [row] = await query<{ count: number; reset_in_ms: string }>(
        `INSERT INTO appdata.rate_counters AS c (key, count, expires_at)
         VALUES ($1, 1, now() + make_interval(secs => $2::double precision / 1000))
         ON CONFLICT (key) DO UPDATE SET
           count = CASE WHEN c.expires_at <= now() THEN 1 ELSE LEAST(c.count + 1, $3::integer + 1) END,
           expires_at = CASE WHEN c.expires_at <= now() THEN EXCLUDED.expires_at ELSE c.expires_at END
         RETURNING count, ceil(extract(epoch FROM expires_at - now()) * 1000)::bigint AS reset_in_ms`,
        [key, windowMs, limit]
      );
      sweep();
      if (!row) throw new Error('rate counter returned no row');
      return {
        allowed: row.count <= limit,
        retryAfterSeconds: Math.max(1, Math.ceil(Number(row.reset_in_ms) / 1000))
      };
    },

    async claimChallenge(id: string, expiresAt: number): Promise<ChallengeClaim> {
      // Insert if absent, or take over an expired row. When neither happens, `state` is the row
      // that holds the challenge (null if a concurrent claim committed after this statement began,
      // which is a claim in use).
      const [row] = await query<{ claimed: boolean | null; state: 'pending' | 'consumed' | null }>(
        `WITH claim AS (
           INSERT INTO appdata.auth_challenges AS a (id, state, expires_at)
           VALUES ($1, 'pending', to_timestamp($2::double precision / 1000))
           ON CONFLICT (id) DO UPDATE SET state = 'pending', expires_at = EXCLUDED.expires_at
             WHERE a.expires_at <= now()
           RETURNING true AS claimed
         )
         SELECT (SELECT claimed FROM claim) AS claimed,
                (SELECT state FROM appdata.auth_challenges WHERE id = $1) AS state`,
        [id, expiresAt]
      );
      sweep();
      if (row?.claimed) return { success: true };
      return { success: false, reason: row?.state === 'consumed' ? 'consumed' : 'in-use' };
    },

    async consumeChallenge(id: string) {
      await query(`UPDATE appdata.auth_challenges SET state = 'consumed' WHERE id = $1`, [id]);
    },

    async releaseChallenge(id: string) {
      await query(`DELETE FROM appdata.auth_challenges WHERE id = $1 AND state = 'pending'`, [id]);
    },

    async revoke(revocation: Revocation) {
      await query(
        `INSERT INTO appdata.session_revocations AS r (kind, subject, revoked_at, expires_at)
         VALUES ($1, $2, now(), to_timestamp($3::double precision / 1000))
         ON CONFLICT (kind, subject) DO UPDATE SET
           revoked_at = now(), expires_at = GREATEST(r.expires_at, EXCLUDED.expires_at)`,
        [revocation.kind, revocation.subject, revocation.until]
      );
      sweep();
    },

    async isRevoked(session: SessionRef) {
      const [row] = await query<{ revoked: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM appdata.session_revocations
           WHERE expires_at > now()
             AND ((kind = 'session' AND subject = $1)
               OR (kind = 'account' AND subject = $2 AND to_timestamp($3::double precision / 1000) <= revoked_at))
         ) AS revoked`,
        [session.sessionId ?? null, session.address, session.authenticatedAt]
      );
      return Boolean(row?.revoked);
    }
  };
}

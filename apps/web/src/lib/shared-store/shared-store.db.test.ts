import { Keypair } from '@stellar/stellar-sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The shared store against a real database, connected as app_writer, so these also prove its
 * grants are enough. db/test-migrations.sh runs them with TEST_APPDATA_DATABASE_URL set to its
 * scratch database (pnpm db:test); without it they are skipped.
 */
const url = process.env.TEST_APPDATA_DATABASE_URL;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const unique = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;

describe.skipIf(!url)('shared store (app_writer)', () => {
  let store: typeof import('./index');
  let postgres: typeof import('./postgres');
  let db: typeof import('@/lib/appdata/db');

  beforeAll(async () => {
    process.env.APP_WRITER_DATABASE_URL = url;
    [store, postgres, db] = await Promise.all([import('./index'), import('./postgres'), import('@/lib/appdata/db')]);
  });

  afterAll(async () => {
    const pool = (globalThis as unknown as { appdataPool?: { end(): Promise<void> } }).appdataPool;
    await pool?.end();
  });

  it('is chosen once its tables are there and granted', async () => {
    store.resetSharedStoreForTests();
    expect((await store.sharedStore()).kind).toBe('postgres');
  });

  it('counts a fixed window atomically: exactly the limit passes, however many arrive at once', async () => {
    const shared = postgres.createPostgresStore();
    const key = unique('count');
    const results = await Promise.all(Array.from({ length: 25 }, () => shared.count(key, 10, 60_000)));
    expect(results.filter((r) => r.allowed)).toHaveLength(10);
    const refused = results.find((r) => !r.allowed);
    expect(refused?.retryAfterSeconds).toBeGreaterThan(55);
    expect(refused?.retryAfterSeconds).toBeLessThanOrEqual(60);
    // The stored count stops at limit + 1, so asking forever cannot overflow it.
    const [row] = await db.query<{ count: number }>('SELECT count FROM appdata.rate_counters WHERE key = $1', [key]);
    expect(row?.count).toBe(11);
  });

  it('starts a new window once the old one has expired', async () => {
    const shared = postgres.createPostgresStore();
    const key = unique('window');
    expect((await shared.count(key, 1, 300)).allowed).toBe(true);
    expect((await shared.count(key, 1, 300)).allowed).toBe(false);
    await sleep(400);
    expect((await shared.count(key, 1, 300)).allowed).toBe(true);
  });

  it('lets one claim of a challenge through, then refuses a replay', async () => {
    const shared = postgres.createPostgresStore();
    const id = unique('challenge');
    const expiresAt = Date.now() + 60_000;
    const claims = await Promise.all(Array.from({ length: 5 }, () => shared.claimChallenge(id, expiresAt)));
    expect(claims.filter((c) => c.success)).toHaveLength(1);
    expect(claims.filter((c) => !c.success).every((c) => !c.success && c.reason === 'in-use')).toBe(true);

    await shared.releaseChallenge(id);
    expect(await shared.claimChallenge(id, expiresAt)).toEqual({ success: true });
    await shared.consumeChallenge(id);
    expect(await shared.claimChallenge(id, expiresAt)).toEqual({ success: false, reason: 'consumed' });
    // Releasing a used challenge does not free it.
    await shared.releaseChallenge(id);
    expect(await shared.claimChallenge(id, expiresAt)).toEqual({ success: false, reason: 'consumed' });
  });

  it('takes over a challenge row that has expired', async () => {
    const shared = postgres.createPostgresStore();
    const id = unique('expired');
    await shared.claimChallenge(id, Date.now() - 1_000);
    await shared.consumeChallenge(id);
    expect(await shared.claimChallenge(id, Date.now() + 60_000)).toEqual({ success: true });
  });

  it('revokes one session by id, and an account’s sessions from before the revocation', async () => {
    const shared = postgres.createPostgresStore();
    const address = Keypair.random().publicKey();
    const sessionId = crypto.randomUUID();
    const before = Date.now() - 60_000;
    const until = Date.now() + 60_000;

    expect(await shared.isRevoked({ sessionId, address, authenticatedAt: before })).toBe(false);
    await shared.revoke({ kind: 'session', subject: sessionId, until });
    expect(await shared.isRevoked({ sessionId, address, authenticatedAt: before })).toBe(true);
    expect(await shared.isRevoked({ sessionId: crypto.randomUUID(), address, authenticatedAt: before })).toBe(false);

    await shared.revoke({ kind: 'account', subject: address, until });
    expect(await shared.isRevoked({ address, authenticatedAt: before })).toBe(true);
    // Signing in again afterwards works.
    expect(await shared.isRevoked({ address, authenticatedAt: Date.now() + 5_000 })).toBe(false);
  });

  it('ignores a revocation past its expiry', async () => {
    const shared = postgres.createPostgresStore();
    const sessionId = crypto.randomUUID();
    const address = Keypair.random().publicKey();
    await shared.revoke({ kind: 'session', subject: sessionId, until: Date.now() - 1_000 });
    expect(await shared.isRevoked({ sessionId, address, authenticatedAt: Date.now() - 60_000 })).toBe(false);
  });

  it('refuses an account revocation that does not name an account', async () => {
    const shared = postgres.createPostgresStore();
    await expect(
      shared.revoke({ kind: 'account', subject: 'not-an-account', until: Date.now() + 1_000 })
    ).rejects.toThrow(/check constraint/);
  });

  it('deletes expired rows as it goes', async () => {
    const stale = unique('stale');
    const address = Keypair.random().publicKey();
    await db.query(
      `INSERT INTO appdata.rate_counters (key, count, expires_at) VALUES ($1, 1, now() - interval '1 minute')`,
      [stale]
    );
    await db.query(
      `INSERT INTO appdata.auth_challenges (id, state, expires_at) VALUES ($1, 'consumed', now() - interval '1 minute')`,
      [stale]
    );
    await db.query(
      `INSERT INTO appdata.session_revocations (kind, subject, expires_at) VALUES ('account', $1, now() - interval '1 minute')`,
      [address]
    );
    // A fresh store sweeps after its first write.
    await postgres.createPostgresStore().count(unique('trigger'), 1, 60_000);
    let left = 3;
    for (let attempt = 0; attempt < 20 && left > 0; attempt += 1) {
      await sleep(50);
      const [row] = await db.query<{ left: string }>(
        `SELECT (SELECT count(*) FROM appdata.rate_counters WHERE key = $1)
              + (SELECT count(*) FROM appdata.auth_challenges WHERE id = $1)
              + (SELECT count(*) FROM appdata.session_revocations WHERE subject = $2) AS left`,
        [stale, address]
      );
      left = Number(row?.left);
    }
    expect(left).toBe(0);
  });
});

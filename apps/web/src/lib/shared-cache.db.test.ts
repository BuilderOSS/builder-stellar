import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The shared cache against a real database, connected as app_writer, so these also prove its grants
 * are enough. db/test-migrations.sh runs them with TEST_APPDATA_DATABASE_URL set to its scratch
 * database (pnpm db:test); without it they are skipped.
 */
const url = process.env.TEST_APPDATA_DATABASE_URL;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const unique = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;

describe.skipIf(!url)('shared cache (app_writer)', () => {
  let cache: typeof import('./shared-cache');

  beforeAll(async () => {
    process.env.APP_WRITER_DATABASE_URL = url;
    cache = await import('./shared-cache');
    cache.resetSharedCacheForTests();
  });

  afterAll(async () => {
    const pool = (globalThis as unknown as { appdataPool?: { end(): Promise<void> } }).appdataPool;
    await pool?.end();
  });

  it('keeps a value for every instance until it expires, and replaces it in place', async () => {
    const key = unique('check');
    await cache.sharedCache.put(key, { health: { status: 'soon' }, checkedAt: 1 }, 60_000);
    expect((await cache.sharedCache.get([key, unique('absent')])).get(key)).toEqual({
      health: { status: 'soon' },
      checkedAt: 1
    });
    await cache.sharedCache.put(key, { health: { status: 'healthy' }, checkedAt: 2 }, 60_000);
    expect((await cache.sharedCache.get([key])).get(key)).toEqual({ health: { status: 'healthy' }, checkedAt: 2 });

    const short = unique('short');
    await cache.sharedCache.put(short, { a: 1 }, 50);
    await sleep(120);
    expect((await cache.sharedCache.get([short])).size).toBe(0);
  });

  it('forgets a key on request', async () => {
    const key = unique('gone');
    await cache.sharedCache.put(key, { a: 1 }, 60_000);
    await cache.sharedCache.remove(key);
    expect((await cache.sharedCache.get([key])).size).toBe(0);
  });
});

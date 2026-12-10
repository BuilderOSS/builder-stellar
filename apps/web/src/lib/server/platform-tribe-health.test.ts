import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlatformTribe } from '@/lib/platform/indexed';
import { TRIBE_HEALTH_TTL_MS, type TribeHealth } from '@/lib/platform/tribe-health';
import { clearServerCache } from '@/lib/server-cache';

vi.mock('@/lib/platform/indexed', () => ({ indexedTribes: vi.fn() }));

import type { SharedCache } from '@/lib/shared-cache';

import { cachedTribeChecks, checkTribeHealth } from './platform-tribe-health';

/** The appdata table as another instance would see it: a map with expiry, on the same clock. */
function fakeShared() {
  const rows = new Map<string, { value: unknown; expires: number }>();
  const shared: SharedCache = {
    async get<T>(keys: string[]) {
      const found = new Map<string, T>();
      for (const key of keys) {
        const row = rows.get(key);
        if (row && row.expires > Date.now()) found.set(key, structuredClone(row.value) as T);
      }
      return found;
    },
    async put(key, value, ttlMs) {
      rows.set(key, { value: structuredClone(value), expires: Date.now() + ttlMs });
    },
    async remove(key) {
      rows.delete(key);
    }
  };
  return { shared, rows };
}

const tribe = (daoId: string) => ({ daoId }) as PlatformTribe;
const health = (status: TribeHealth['status']): TribeHealth => ({
  status,
  earliestClass: 'contracts',
  earliestLiveUntil: 100,
  latestLedger: 1,
  missing: 0,
  bootstrap: false
});

describe('Platform → Tribes check cache', () => {
  beforeEach(() => {
    clearServerCache();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T13:05:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    clearServerCache();
  });

  it('reuses a tribe’s check for five minutes, with when it was read', async () => {
    const read = vi.fn(async () => health('healthy'));
    const first = await checkTribeHealth(tribe('a'), { read });
    vi.advanceTimersByTime(TRIBE_HEALTH_TTL_MS - 1);
    const again = await checkTribeHealth(tribe('a'), { read });
    expect(read).toHaveBeenCalledTimes(1);
    expect(again).toEqual(first);
    expect(first.checkedAt).toBe(Date.parse('2026-12-10T13:05:00Z'));
    expect(TRIBE_HEALTH_TTL_MS).toBe(5 * 60_000);

    vi.advanceTimersByTime(2);
    await checkTribeHealth(tribe('a'), { read });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('reads afresh for Check again, and keeps the new result', async () => {
    const read = vi.fn().mockResolvedValueOnce(health('soon')).mockResolvedValueOnce(health('healthy'));
    await checkTribeHealth(tribe('a'), { read });
    vi.advanceTimersByTime(60_000);
    const fresh = await checkTribeHealth(tribe('a'), { read, fresh: true });
    expect(fresh.health.status).toBe('healthy');
    expect(fresh.checkedAt).toBe(Date.parse('2026-12-10T13:06:00Z'));
    expect((await checkTribeHealth(tribe('a'), { read })).health.status).toBe('healthy');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('never keeps a failed check', async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error('rpc down')).mockResolvedValueOnce(health('healthy'));
    await expect(checkTribeHealth(tribe('a'), { read })).rejects.toThrow('rpc down');
    expect(await cachedTribeChecks([tribe('a')])).toEqual({});
    expect((await checkTribeHealth(tribe('a'), { read })).health.status).toBe('healthy');
  });

  it('lists the checks it holds, only fresh ones, without reading the chain', async () => {
    const read = vi.fn(async () => health('critical'));
    await checkTribeHealth(tribe('a'), { read });
    vi.advanceTimersByTime(TRIBE_HEALTH_TTL_MS / 2);
    await checkTribeHealth(tribe('ab'), { read });
    expect(Object.keys(await cachedTribeChecks([tribe('a'), tribe('ab'), tribe('b')]))).toEqual(['a', 'ab']);

    // Check again for one tribe leaves another whose id starts the same.
    await checkTribeHealth(tribe('a'), { read, fresh: true });
    await checkTribeHealth(tribe('ab'), { read });
    expect(read).toHaveBeenCalledTimes(3);

    // Past its five minutes, the first tribe's original check would be gone; the fresh one stays.
    vi.advanceTimersByTime(TRIBE_HEALTH_TTL_MS / 2 + 1);
    expect(Object.keys(await cachedTribeChecks([tribe('a'), tribe('ab')]))).toEqual(['a', 'ab']);
    vi.advanceTimersByTime(TRIBE_HEALTH_TTL_MS / 2);
    expect(await cachedTribeChecks([tribe('a'), tribe('ab')])).toEqual({});
  });

  it('reuses a check another instance read, for what is left of its five minutes', async () => {
    const { shared } = fakeShared();
    const read = vi.fn(async () => health('soon'));
    const first = await checkTribeHealth(tribe('a'), { read, shared });

    // Another instance: its own memory is empty, the shared table is not.
    clearServerCache();
    vi.advanceTimersByTime(60_000);
    const elsewhere = await checkTribeHealth(tribe('a'), { read, shared });
    expect(read).toHaveBeenCalledTimes(1);
    expect(elsewhere).toEqual(first);
    clearServerCache();
    expect(await cachedTribeChecks([tribe('a'), tribe('b')], { shared })).toEqual({ a: first });

    // Its time runs from when it was read, not from when this instance saw it.
    vi.advanceTimersByTime(TRIBE_HEALTH_TTL_MS - 60_000);
    expect(await cachedTribeChecks([tribe('a')], { shared })).toEqual({});
    await checkTribeHealth(tribe('a'), { read, shared });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('Check again replaces the shared result too', async () => {
    const { shared } = fakeShared();
    const read = vi.fn().mockResolvedValueOnce(health('soon')).mockResolvedValueOnce(health('healthy'));
    await checkTribeHealth(tribe('a'), { read, shared });
    await checkTribeHealth(tribe('a'), { read, shared, fresh: true });
    clearServerCache();
    expect((await checkTribeHealth(tribe('a'), { read, shared })).health.status).toBe('healthy');
    expect(read).toHaveBeenCalledTimes(2);
  });
});

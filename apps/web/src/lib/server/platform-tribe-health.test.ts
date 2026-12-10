import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlatformTribe } from '@/lib/platform/indexed';
import { TRIBE_HEALTH_TTL_MS, type TribeHealth } from '@/lib/platform/tribe-health';
import { clearServerCache } from '@/lib/server-cache';

vi.mock('@/lib/platform/indexed', () => ({ indexedTribes: vi.fn() }));

import { cachedTribeChecks, checkTribeHealth } from './platform-tribe-health';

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
    expect(cachedTribeChecks([tribe('a')])).toEqual({});
    expect((await checkTribeHealth(tribe('a'), { read })).health.status).toBe('healthy');
  });

  it('lists the checks it holds, only fresh ones, without reading the chain', async () => {
    const read = vi.fn(async () => health('critical'));
    await checkTribeHealth(tribe('a'), { read });
    vi.advanceTimersByTime(TRIBE_HEALTH_TTL_MS / 2);
    await checkTribeHealth(tribe('ab'), { read });
    expect(Object.keys(cachedTribeChecks([tribe('a'), tribe('ab'), tribe('b')]))).toEqual(['a', 'ab']);

    // Check again for one tribe leaves another whose id starts the same.
    await checkTribeHealth(tribe('a'), { read, fresh: true });
    await checkTribeHealth(tribe('ab'), { read });
    expect(read).toHaveBeenCalledTimes(3);

    // Past its five minutes, the first tribe's original check would be gone; the fresh one stays.
    vi.advanceTimersByTime(TRIBE_HEALTH_TTL_MS / 2 + 1);
    expect(Object.keys(cachedTribeChecks([tribe('a'), tribe('ab')]))).toEqual(['a', 'ab']);
    vi.advanceTimersByTime(TRIBE_HEALTH_TTL_MS / 2);
    expect(cachedTribeChecks([tribe('a'), tribe('ab')])).toEqual({});
  });
});

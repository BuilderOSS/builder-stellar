import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ registry: vi.fn(), tribes: vi.fn(), voteSources: vi.fn(), readHealth: vi.fn() }));
vi.mock('@/lib/platform/indexed', () => ({
  indexedRegistry: mocks.registry,
  indexedTribes: mocks.tribes,
  indexedVoteSources: mocks.voteSources
}));

vi.mock('@/lib/server/platform-tribe-health', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/server/platform-tribe-health')>();
  return {
    ...actual,
    checkTribeHealth: (tribe: PlatformTribe, options: { fresh?: boolean } = {}) =>
      actual.checkTribeHealth(tribe, { ...options, read: mocks.readHealth })
  };
});

import type { PlatformTribe } from '@/lib/platform/indexed';
import { clearServerCache } from '@/lib/server-cache';

import { GET as registry } from './registry/route';
import { GET as tribeHealth } from './tribes/health/route';
import { GET as tribes } from './tribes/route';
import { GET as voteSources } from './vote-sources/route';

describe('platform API', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    clearServerCache();
  });

  it('serves the registry and tribes uncached', async () => {
    mocks.registry.mockResolvedValue({ implementations: [], runningHashes: [] });
    mocks.tribes.mockResolvedValue([]);
    const [a, b] = await Promise.all([registry(), tribes()]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.headers.get('Cache-Control')).toBe('no-store');
    expect(await b.json()).toEqual({ tribes: [], checks: {} });
  });

  it('answers 503 without leaking the database error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.registry.mockRejectedValue(new Error('password authentication failed for user x'));
    mocks.tribes.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const [a, b] = await Promise.all([registry(), tribes()]);
    expect([a.status, b.status]).toEqual([503, 503]);
    expect(JSON.stringify(await a.json())).not.toContain('password');
  });

  it('serves approved vote sources uncached, and 503 without the database error', async () => {
    mocks.voteSources.mockResolvedValue([{ source: 'CADAPTER', name: 'Mock adapter' }]);
    const ok = await voteSources();
    expect(ok.headers.get('Cache-Control')).toBe('no-store');
    expect(await ok.json()).toEqual({ sources: [{ source: 'CADAPTER', name: 'Mock adapter' }] });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.voteSources.mockRejectedValue(new Error('password authentication failed for user x'));
    const down = await voteSources();
    expect(down.status).toBe(503);
    expect(JSON.stringify(await down.json())).not.toContain('password');
  });

  describe('tribe health', () => {
    const TRIBE = { daoId: 'CDAO', name: 'Calm', contracts: {} } as PlatformTribe;
    const HEALTH = {
      status: 'healthy',
      earliestClass: 'contracts',
      earliestLiveUntil: 100,
      latestLedger: 1,
      missing: 0,
      bootstrap: false
    };
    const ask = (query: string) => tribeHealth(new Request(`http://localhost/api/platform/tribes/health?${query}`));

    it('checks a tribe once, lists the result with the tribes, and reads again for Check again', async () => {
      mocks.tribes.mockResolvedValue([TRIBE]);
      mocks.readHealth.mockResolvedValue(HEALTH);
      const first = await ask('daoId=CDAO');
      expect(first.status).toBe(200);
      expect(first.headers.get('Cache-Control')).toBe('no-store');
      const { check } = (await first.json()) as { check: { health: unknown; checkedAt: number } };
      expect(check.health).toEqual(HEALTH);
      await ask('daoId=CDAO');
      expect(mocks.readHealth).toHaveBeenCalledTimes(1);
      expect(await (await tribes()).json()).toEqual({ tribes: [TRIBE], checks: { CDAO: check } });
      await ask('daoId=CDAO&fresh=1');
      expect(mocks.readHealth).toHaveBeenCalledTimes(2);
    });

    it('checks only indexed tribes, and hides the chain error', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      mocks.tribes.mockResolvedValue([TRIBE]);
      expect((await ask('')).status).toBe(400);
      expect((await ask('daoId=COTHER')).status).toBe(404);
      mocks.readHealth.mockRejectedValue(new Error('https://rpc.example/?key=secret timed out'));
      const failed = await ask('daoId=CDAO');
      expect(failed.status).toBe(503);
      expect(JSON.stringify(await failed.json())).not.toContain('secret');
    });
  });
});

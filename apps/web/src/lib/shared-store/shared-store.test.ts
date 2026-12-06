import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const appdata = vi.hoisted(() => ({ enabled: false, query: vi.fn() }));
vi.mock('@/lib/appdata/db', () => ({
  appdataEnabled: () => appdata.enabled,
  query: appdata.query
}));

import { memoryStore, PROBE_ERROR_RETRY_MS, PROBE_RETRY_MS, resetSharedStoreForTests, sharedStore } from './index';
import { createMemoryStore } from './memory';

describe('the memory store', () => {
  let time = 1_000_000;
  const store = () => createMemoryStore(() => time);

  it('counts a fixed window, refuses past the limit with the seconds left, then starts again', async () => {
    const s = store();
    expect(await s.count('k', 2, 60_000)).toEqual({ allowed: true, retryAfterSeconds: 60 });
    time += 15_000;
    expect(await s.count('k', 2, 60_000)).toEqual({ allowed: true, retryAfterSeconds: 45 });
    expect(await s.count('k', 2, 60_000)).toEqual({ allowed: false, retryAfterSeconds: 45 });
    expect((await s.count('other', 2, 60_000)).allowed).toBe(true);
    time += 45_000;
    expect((await s.count('k', 2, 60_000)).allowed).toBe(true);
  });

  it('lets a challenge be claimed once, released, consumed, and taken again only after it expires', async () => {
    const s = store();
    const expiresAt = time + 60_000;
    expect(await s.claimChallenge('c', expiresAt)).toEqual({ success: true });
    expect(await s.claimChallenge('c', expiresAt)).toEqual({ success: false, reason: 'in-use' });
    await s.releaseChallenge('c');
    expect(await s.claimChallenge('c', expiresAt)).toEqual({ success: true });
    await s.consumeChallenge('c');
    await s.releaseChallenge('c');
    expect(await s.claimChallenge('c', expiresAt)).toEqual({ success: false, reason: 'consumed' });
    time = expiresAt;
    expect(await s.claimChallenge('c', time + 60_000)).toEqual({ success: true });
  });

  it('revokes a session by id, and an account’s sessions from before the revocation, until it expires', async () => {
    const s = store();
    const signedIn = time - 1_000;
    await s.revoke({ kind: 'session', subject: 's1', until: time + 10_000 });
    expect(await s.isRevoked({ sessionId: 's1', address: 'GA', authenticatedAt: signedIn })).toBe(true);
    expect(await s.isRevoked({ sessionId: 's2', address: 'GA', authenticatedAt: signedIn })).toBe(false);

    await s.revoke({ kind: 'account', subject: 'GA', until: time + 10_000 });
    expect(await s.isRevoked({ sessionId: 's2', address: 'GA', authenticatedAt: signedIn })).toBe(true);
    expect(await s.isRevoked({ address: 'GA', authenticatedAt: time + 1 })).toBe(false);
    expect(await s.isRevoked({ address: 'GB', authenticatedAt: signedIn })).toBe(false);

    time += 10_000;
    expect(await s.isRevoked({ sessionId: 's1', address: 'GA', authenticatedAt: signedIn })).toBe(false);
  });
});

describe('choosing a store', () => {
  beforeEach(() => {
    appdata.enabled = false;
    appdata.query.mockReset();
    resetSharedStoreForTests();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps to memory, without touching a database, when APP_WRITER_DATABASE_URL is unset', async () => {
    expect(await sharedStore()).toBe(memoryStore());
    expect(appdata.query).not.toHaveBeenCalled();
  });

  it('keeps to memory until the migration and grants are there, then switches and stays', async () => {
    vi.useFakeTimers({ now: 0 });
    appdata.enabled = true;
    appdata.query.mockResolvedValueOnce([{ ready: false }]);
    expect((await sharedStore()).kind).toBe('memory');
    // Not checked again before PROBE_RETRY_MS.
    expect((await sharedStore()).kind).toBe('memory');
    expect(appdata.query).toHaveBeenCalledTimes(1);

    vi.setSystemTime(PROBE_RETRY_MS);
    appdata.query.mockResolvedValueOnce([{ ready: true }]);
    expect((await sharedStore()).kind).toBe('postgres');
    expect((await sharedStore()).kind).toBe('postgres');
    expect(appdata.query).toHaveBeenCalledTimes(2);
  });

  it('uses memory while the database cannot be reached, and checks again sooner', async () => {
    vi.useFakeTimers({ now: 0 });
    appdata.enabled = true;
    appdata.query.mockRejectedValueOnce(new Error('connection refused'));
    expect((await sharedStore()).kind).toBe('memory');
    vi.setSystemTime(PROBE_ERROR_RETRY_MS);
    appdata.query.mockResolvedValueOnce([{ ready: true }]);
    expect((await sharedStore()).kind).toBe('postgres');
  });

  it('checks once for many requests that arrive together', async () => {
    appdata.enabled = true;
    appdata.query.mockResolvedValueOnce([{ ready: true }]);
    const stores = await Promise.all([sharedStore(), sharedStore(), sharedStore()]);
    expect(stores.map((s) => s.kind)).toEqual(['postgres', 'postgres', 'postgres']);
    expect(appdata.query).toHaveBeenCalledTimes(1);
  });
});

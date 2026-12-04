import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetSharedStoreForTests, sharedStore } from '@/lib/shared-store';

import { enforceAuthRateLimit } from './rate-limit';
import {
  AuthStoreUnavailableError,
  claimAuthChallenge,
  consumeAuthChallenge,
  releaseAuthChallenge,
  revokeAccountSessions,
  revokeSession,
  sessionRevoked
} from './server';
import type { AuthSession } from './types';

/** What each use does when the shared store fails (docs/audit/THREAT_MODEL.md §5). */
describe('when the shared store fails', () => {
  beforeEach(() => {
    resetSharedStoreForTests();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('NODE_ENV', 'development');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  const request = () => new Request('http://localhost:4242/api/auth/verify');

  it('rate limits count in this instance’s memory instead', async () => {
    const store = await sharedStore();
    // Stand in for the shared store with a failing one by making the first call throw.
    const count = vi.spyOn(store, 'count').mockRejectedValueOnce(new Error('connection refused'));
    expect(await enforceAuthRateLimit(request(), 'fallback', 1)).toBeNull();
    count.mockRestore();
    // The fallback counted that request: the next one is over the limit.
    expect((await enforceAuthRateLimit(request(), 'fallback', 1))?.status).toBe(429);
  });

  it('a challenge claim refuses, so sign-in answers 503 rather than risk a replay', async () => {
    const store = await sharedStore();
    vi.spyOn(store, 'claimChallenge').mockRejectedValueOnce(new Error('connection refused'));
    await expect(claimAuthChallenge('n', Date.now() + 60_000)).rejects.toBeInstanceOf(AuthStoreUnavailableError);
  });

  it('consuming or releasing a claim does not throw', async () => {
    const store = await sharedStore();
    vi.spyOn(store, 'consumeChallenge').mockRejectedValueOnce(new Error('down'));
    vi.spyOn(store, 'releaseChallenge').mockRejectedValueOnce(new Error('down'));
    await expect(consumeAuthChallenge('n')).resolves.toBeUndefined();
    await expect(releaseAuthChallenge('n')).resolves.toBeUndefined();
  });

  it('a session counts as not revoked', async () => {
    const store = await sharedStore();
    vi.spyOn(store, 'isRevoked').mockRejectedValueOnce(new Error('down'));
    expect(await sessionRevoked({ address: 'GA', authenticatedAt: Date.now(), sessionId: 's' })).toBe(false);
  });
});

describe('session revocation', () => {
  beforeEach(() => resetSharedStoreForTests());

  const session = (overrides: Partial<AuthSession> = {}): AuthSession => ({
    address: 'GALICE',
    network: 'testnet',
    authenticatedAt: Date.now() - 1_000,
    sessionId: crypto.randomUUID(),
    ...overrides
  });

  it('revokes one session by its id, leaving the account’s other sessions', async () => {
    const one = session();
    const other = session();
    expect(await revokeSession(one)).toBe(true);
    expect(await sessionRevoked(one)).toBe(true);
    expect(await sessionRevoked(other)).toBe(false);
  });

  it('cannot revoke a session from before sessions had ids, except by its account', async () => {
    const legacy = session({ sessionId: undefined });
    expect(await revokeSession(legacy)).toBe(false);
    expect(await sessionRevoked(legacy)).toBe(false);
    await revokeAccountSessions('GALICE');
    expect(await sessionRevoked(legacy)).toBe(true);
  });

  it('revokes an account’s sessions from before, not a sign-in after', async () => {
    const before = session();
    await revokeAccountSessions('GALICE');
    expect(await sessionRevoked(before)).toBe(true);
    expect(await sessionRevoked(session({ authenticatedAt: Date.now() + 1_000 }))).toBe(false);
    expect(await sessionRevoked(session({ address: 'GBOB' }))).toBe(false);
  });

  it('reads a signed-out session as not revoked without asking the store', async () => {
    const store = await sharedStore();
    const isRevoked = vi.spyOn(store, 'isRevoked');
    expect(await sessionRevoked({})).toBe(false);
    expect(isRevoked).not.toHaveBeenCalled();
  });
});

import type { ChallengeClaim, CountResult, Revocation, SessionRef, SharedStore } from './types';

/** Counters and revocations kept per instance; past this, expired entries go first, then the oldest. */
const MAX_ENTRIES = 10_000;

function prune<T>(map: Map<string, T>, expired: (value: T) => boolean) {
  for (const [key, value] of map) if (expired(value)) map.delete(key);
  if (map.size > MAX_ENTRIES) map.delete(map.keys().next().value as string);
}

/**
 * The store in this server instance's memory: each instance counts on its own and starts again from
 * zero when it restarts. The default, and what the app falls back to without the shared store.
 *
 * The challenge set has no count cap on purpose: dropping an entry would let that challenge sign in
 * again, and refusing new ones when full would let a flood stop sign-in for everyone. An entry is
 * added only for a server-sealed challenge being checked and lives at most the challenge's 5
 * minutes, so its size follows the rate of sign-ins, which the per-client limits slow.
 */
export function createMemoryStore(now: () => number = () => Date.now()): SharedStore {
  const counters = new Map<string, { count: number; resetAt: number }>();
  const challenges = new Map<string, { state: 'pending' | 'consumed'; expiresAt: number }>();
  const revocations = new Map<string, { revokedAt: number; until: number }>();

  return {
    kind: 'memory',

    async count(key: string, limit: number, windowMs: number): Promise<CountResult> {
      const time = now();
      prune(counters, (entry) => entry.resetAt <= time);
      const current = counters.get(key);
      if (!current || current.resetAt <= time) {
        counters.set(key, { count: 1, resetAt: time + windowMs });
        return { allowed: limit >= 1, retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)) };
      }
      const retryAfterSeconds = Math.max(1, Math.ceil((current.resetAt - time) / 1000));
      if (current.count >= limit) return { allowed: false, retryAfterSeconds };
      current.count += 1;
      return { allowed: true, retryAfterSeconds };
    },

    async claimChallenge(id: string, expiresAt: number): Promise<ChallengeClaim> {
      const time = now();
      for (const [key, claim] of challenges) if (claim.expiresAt <= time) challenges.delete(key);
      const existing = challenges.get(id);
      if (existing) return { success: false, reason: existing.state === 'consumed' ? 'consumed' : 'in-use' };
      challenges.set(id, { state: 'pending', expiresAt });
      return { success: true };
    },

    async consumeChallenge(id: string) {
      const claim = challenges.get(id);
      if (claim) challenges.set(id, { ...claim, state: 'consumed' });
    },

    async releaseChallenge(id: string) {
      if (challenges.get(id)?.state === 'pending') challenges.delete(id);
    },

    async revoke(revocation: Revocation) {
      const time = now();
      prune(revocations, (entry) => entry.until <= time);
      revocations.set(`${revocation.kind}:${revocation.subject}`, { revokedAt: time, until: revocation.until });
    },

    async isRevoked(session: SessionRef) {
      const time = now();
      if (session.sessionId) {
        const bySession = revocations.get(`session:${session.sessionId}`);
        if (bySession && bySession.until > time) return true;
      }
      const byAccount = revocations.get(`account:${session.address}`);
      return Boolean(byAccount && byAccount.until > time && session.authenticatedAt <= byAccount.revokedAt);
    }
  };
}

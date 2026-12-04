/**
 * The server's bookkeeping that every instance should agree on: rate-limit counts, the sign-in
 * challenge replay set, and revoked sessions. Two implementations share this interface: one in this
 * instance's memory (./memory.ts), and one in the appdata database that every instance shares
 * (./postgres.ts). ./index.ts picks one. See docs/audit/THREAT_MODEL.md §5.
 */

/** One counted request in a fixed window. */
export type CountResult = {
  /** Whether this request is within the limit. */
  allowed: boolean;
  /** Seconds until the window starts again (at least 1). */
  retryAfterSeconds: number;
};

/** The answer to claiming a sign-in challenge for checking. */
export type ChallengeClaim = { success: true } | { success: false; reason: 'in-use' | 'consumed' };

/** What a revocation names: one session, or every session an account signed in before now. */
export type Revocation = { kind: 'session' | 'account'; subject: string; until: number };

/** The parts of a signed-in session a revocation can match. */
export type SessionRef = { sessionId?: string; address: string; authenticatedAt: number };

export interface SharedStore {
  readonly kind: 'memory' | 'postgres';
  /**
   * Count one request against `key` in a fixed window of `windowMs`: the first request starts the
   * window, and requests past `limit` in it are refused until it ends.
   */
  count(key: string, limit: number, windowMs: number): Promise<CountResult>;
  /** Mark a challenge as being checked, unless another request is checking it or has used it. */
  claimChallenge(id: string, expiresAt: number): Promise<ChallengeClaim>;
  /** Mark a claimed challenge as used: it never signs in again before it expires. */
  consumeChallenge(id: string): Promise<void>;
  /** Free a claimed challenge whose check failed, so it can be tried again. */
  releaseChallenge(id: string): Promise<void>;
  /** Record a revocation until `until` (ms), after which every session it could match has ended. */
  revoke(revocation: Revocation): Promise<void>;
  /** Whether a session was revoked: by its id, or by its account after it signed in. */
  isRevoked(session: SessionRef): Promise<boolean>;
}

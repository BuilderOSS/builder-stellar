export type AuthChallenge =
  | {
      method: 'sep53';
      nonce: string;
      issuedAt: string;
      expiresAt: string;
      network: string;
      domain: string;
      uri: string;
      address: string;
      serverPublicKey: string;
      serverSignature: string;
    }
  | {
      method: 'sep10';
      address: string;
      xdr: string;
      expiresAt: string;
      network: string;
      homeDomain: string;
      webAuthDomain: string;
    };

export type AuthSession = {
  challenge?: AuthChallenge;
  address?: string;
  network?: string;
  authMethod?: AuthMethod;
  /** When the account signed in (ms). Sets the session's absolute limit. */
  authenticatedAt?: number;
  /** When the cookie was last issued for this account (ms). Paces the sliding refresh. */
  refreshedAt?: number;
  /**
   * The host the account signed in on. A deployment that serves several white-label sites shares
   * one session secret, so a session counts only on the host that issued it.
   */
  authHost?: string;
  /** A random id for this sign-in, so this one session can be revoked (lib/shared-store). */
  sessionId?: string;
};

export type AuthMethod = 'sep53' | 'sep10';

export type AuthChallengeResponse = {
  appName: string;
  nonce: string;
  domain: string;
  uri: string;
  network: string;
  issuedAt: string;
  expirationTime: string;
  serverPublicKey: string;
  serverSignature: string;
};

export type Sep10ChallengeResponse = {
  address: string;
  network: string;
  xdr: string;
  expiresAt: string;
  /** The domains the challenge names, which the browser checks before the wallet signs it. */
  homeDomain: string;
  webAuthDomain: string;
};

export type AuthSessionResponse = {
  authenticated: boolean;
  address: string | null;
  authMethod?: AuthMethod | null;
};

export type AuthStatus =
  | 'anonymous'
  | 'connecting-wallet'
  | 'requesting-challenge'
  | 'awaiting-signature'
  | 'verifying-signature'
  | 'authenticated'
  | 'error';

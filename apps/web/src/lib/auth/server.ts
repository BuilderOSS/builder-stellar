import { Keypair } from '@stellar/stellar-sdk';
import { getIronSession, type IronSession, type SessionOptions } from 'iron-session';
import { cookies, headers } from 'next/headers';
import { NextResponse } from 'next/server';

import { getNetworkConfig, type NetworkName } from '@/config/networks';
import { sharedStore } from '@/lib/shared-store';
import { SITE_NAME } from '@/lib/site';
import { hostNameOf, requestHost, siteForHost } from '@/lib/site-config/registry';

import { getSessionPasswords } from './secrets';
import type { AuthSession } from './types';

export const AUTH_CHALLENGE_TTL_MS = 5 * 60 * 1000;
/**
 * Idle limit: a session ends this long after its cookie was last issued. Sign-in issues it, and the
 * app's session check on each page load re-issues it (at most once per AUTH_SESSION_REFRESH_MS), so
 * a session in use keeps going and an abandoned one ends.
 */
export const AUTH_SESSION_IDLE_SECONDS = 24 * 60 * 60;
/** Absolute limit: a session ends this long after sign-in, however often it is used. */
export const AUTH_SESSION_MAX_AGE_SECONDS = 3 * 24 * 60 * 60;
/** An active session's cookie is re-issued at most this often, so not every request writes one. */
export const AUTH_SESSION_REFRESH_MS = 15 * 60 * 1000;
export const SEP10_CHALLENGE_TTL_SECONDS = 5 * 60;

/** Server clocks differ slightly between instances; a sign-in time this far ahead still counts. */
const CLOCK_SKEW_MS = 60 * 1000;
const SESSION_COOKIE = 'stellar-auth';

/**
 * The challenges being verified or already used, so one challenge signs in once, are kept in the
 * shared store (lib/shared-store): in this instance's memory by default, where another instance
 * doesn't see them, or in the appdata database every instance shares once it is set up. Sign-in
 * also deletes the challenge from the session cookie it returns, so with the memory store a replay
 * means replaying the older cookie, within the challenge's 5 minutes, to a different instance.
 */

/** The shared store could not be reached, so a challenge cannot be checked for replay. */
export class AuthStoreUnavailableError extends Error {
  constructor() {
    super('The sign-in store is unavailable.');
    this.name = 'AuthStoreUnavailableError';
  }
}

/** The 503 for AuthStoreUnavailableError: sign-in refuses rather than risk a replayed challenge. */
export function authStoreUnavailableResponse() {
  return NextResponse.json(
    { code: 'AUTH_STORE_UNAVAILABLE', message: 'Sign-in is unavailable right now. Try again in a few minutes.' },
    { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '30' } }
  );
}

function storeFailure(what: string, error: unknown) {
  console.error(`[auth] ${what}:`, error instanceof Error ? error.message : 'unknown error');
}

export class AuthError extends Error {
  constructor(
    public readonly code:
      | 'NO_CHALLENGE'
      | 'CHALLENGE_EXPIRED'
      | 'INVALID_MESSAGE'
      | 'INVALID_SIGNATURE'
      | 'NETWORK_MISMATCH'
      | 'DOMAIN_MISMATCH'
      | 'INSUFFICIENT_SIGNER_WEIGHT'
      | 'UNAUTHENTICATED',
    message: string
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

/** The session cookie's name. Only a Secure cookie may carry the `__Host-` prefix. */
export function sessionCookieName(secure: boolean) {
  return secure ? `__Host-${SESSION_COOKIE}` : SESSION_COOKIE;
}

/** iron-session options for the sign-in cookie, read from the environment on each call. */
export function getSessionOptions(): SessionOptions {
  const secure = process.env.NODE_ENV === 'production';
  return {
    // With `__Host-`, browsers accept the cookie only when it is Secure, has no Domain and has Path
    // `/`, so a sibling subdomain or a plain-HTTP response can't set or shadow the session. Browsers
    // allow Secure cookies only over HTTPS and on localhost, so development keeps the bare name.
    cookieName: sessionCookieName(secure),
    // A map of numbered secrets, so IRON_PASSWORD can be rotated (see ./secrets).
    password: getSessionPasswords(),
    // iron-session seals this expiry into the cookie and refuses the cookie after it, so a stolen
    // cookie stops working once the session has been idle this long, even if the browser keeps it.
    ttl: AUTH_SESSION_IDLE_SECONDS,
    cookieOptions: {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: AUTH_SESSION_IDLE_SECONDS
    }
  };
}

/** Drop the signed-in account from a session (in memory; a later `save` writes it). */
export function clearSessionAccount(session: AuthSession) {
  delete session.address;
  delete session.network;
  delete session.authMethod;
  delete session.authenticatedAt;
  delete session.refreshedAt;
  delete session.authHost;
  delete session.sessionId;
}

/**
 * Whether a signed-in session belongs to the host this request was sent to. All hosts of a
 * deployment share one session secret, so without this a cookie captured on one white-label site
 * would sign its holder in on tribes.build and every other site. A session from before sign-in
 * recorded its host counts only on a host that is not a site.
 */
export function sessionMatchesHost(session: AuthSession, host: string | null | undefined) {
  const current = hostNameOf(host);
  if (session.authHost) return session.authHost === current;
  return !siteForHost(current);
}

/** Whether a signed-in session is still within AUTH_SESSION_MAX_AGE_SECONDS of its sign-in. */
export function withinSessionLifetime(session: AuthSession, now = Date.now()) {
  const signedInAt = session.authenticatedAt;
  return (
    typeof signedInAt === 'number' &&
    Number.isFinite(signedInAt) &&
    signedInAt <= now + CLOCK_SKEW_MS &&
    now - signedInAt < AUTH_SESSION_MAX_AGE_SECONDS * 1000
  );
}

/**
 * Whether a signed-in session was revoked: by its id (logout, or an operator), or by its account
 * (an operator, for every session the account signed in before then). One read of the shared store.
 *
 * If the store cannot be read, the session counts as not revoked, as before there was a list. A
 * session grants no on-chain authority (THREAT_MODEL §1), and the one thing it can spend the
 * operator's money on, uploads, already refuses while the store is unreachable (lib/upload-access).
 */
export async function sessionRevoked(session: AuthSession) {
  if (!session.address || typeof session.authenticatedAt !== 'number') return false;
  try {
    const store = await sharedStore();
    return await store.isRevoked({
      sessionId: session.sessionId,
      address: session.address,
      authenticatedAt: session.authenticatedAt
    });
  } catch (error) {
    storeFailure('revocation check failed; the session is treated as not revoked', error);
    return false;
  }
}

/** How long a revocation must be kept: until every session it could match has reached its absolute limit. */
function revocationUntil(signedInAt: number) {
  return signedInAt + AUTH_SESSION_MAX_AGE_SECONDS * 1000 + CLOCK_SKEW_MS;
}

/**
 * Revoke one session by its id, so a copy of its cookie stops working on every instance that shares
 * the store. Logout calls this; a session from before sessions had ids cannot be revoked this way.
 */
export async function revokeSession(session: AuthSession) {
  if (!session.sessionId) return false;
  const store = await sharedStore();
  await store.revoke({
    kind: 'session',
    subject: session.sessionId,
    until: revocationUntil(typeof session.authenticatedAt === 'number' ? session.authenticatedAt : Date.now())
  });
  return true;
}

/**
 * Revoke every session `address` signed in before now, on every host; signing in again afterwards
 * works. For operators: `pnpm sessions revoke-account` runs the same write against the database.
 */
export async function revokeAccountSessions(address: string, now = Date.now()) {
  const store = await sharedStore();
  await store.revoke({ kind: 'account', subject: address, until: revocationUntil(now) });
}

/**
 * The visitor's session. A session past its absolute lifetime, signed in on another host, or
 * revoked reads as signed out here, for every caller, because re-issuing the cookie only ever
 * extends the idle limit.
 */
export async function getAuthSession() {
  const session = await getIronSession<AuthSession>(await cookies(), getSessionOptions());
  if (
    session.address &&
    (!withinSessionLifetime(session) ||
      !sessionMatchesHost(session, (await headers()).get('host')) ||
      (await sessionRevoked(session)))
  ) {
    clearSessionAccount(session);
  }
  return session;
}

/** Mark a session as signed in to `address` on the request's host from now on. The caller saves it. */
export function startSessionAccount(
  session: AuthSession,
  account: { address: string; network: string; authMethod: NonNullable<AuthSession['authMethod']> },
  request: Request,
  now = Date.now()
) {
  delete session.challenge;
  session.address = account.address;
  session.network = account.network;
  session.authMethod = account.authMethod;
  session.authenticatedAt = now;
  session.refreshedAt = now;
  session.authHost = hostNameOf(requestHost(request));
  // Names this session alone, so it can be revoked without signing the account out elsewhere.
  session.sessionId = crypto.randomUUID();
}

/**
 * Re-issue a signed-in session's cookie so its idle limit starts again (sliding expiry), at most
 * once per AUTH_SESSION_REFRESH_MS. The absolute limit is unchanged. Only `GET /api/auth/session`
 * calls this. A response to a request sent before a logout can restore the cookie, so the refresh
 * stays on that one route, which the app calls on page load, and not on routes it polls.
 */
export async function refreshAuthSession(session: IronSession<AuthSession>, now = Date.now()) {
  if (!session.address) return;
  const last = session.refreshedAt;
  if (typeof last === 'number' && last <= now + CLOCK_SKEW_MS && now - last < AUTH_SESSION_REFRESH_MS) return;
  session.refreshedAt = now;
  await session.save();
}

function isSameOriginRequest(request: Request) {
  const site = request.headers.get('sec-fetch-site');
  // A sibling subdomain (dev.tribes.build next to tribes.build) is same-site and gets the Lax
  // cookie, so only the app's own pages count.
  if (site) return site === 'same-origin';
  // Browsers without Fetch Metadata still send Origin on a POST.
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    return origin === getAuthOrigin(request);
  } catch {
    return false;
  }
}

/**
 * Refuse a sign-in request that another page started. These routes change who is signed in, so a
 * form post from another site, or from a sibling subdomain, could otherwise replace or clear a
 * visitor's session and sign them out. A request with neither Sec-Fetch-Site nor Origin is not
 * from a browser page, so it carries no visitor's cookie.
 */
export function rejectCrossSiteRequest(request: Request) {
  if (isSameOriginRequest(request)) return null;
  return NextResponse.json(
    { code: 'CROSS_SITE_REQUEST', message: 'Sign-in requests must come from this site.' },
    { status: 403, headers: { 'Cache-Control': 'no-store' } }
  );
}

export function getConfiguredNetwork() {
  const network = (process.env.NEXT_PUBLIC_NETWORK || 'testnet') as NetworkName;
  return getNetworkConfig(network);
}

/**
 * The origin of a white-label site this request was sent to, on a deployment that serves several
 * sites by host (docs/WHITE_LABEL_SITES.md), or null. Only hosts listed in sites/ count, so the set
 * of origins that can sign in or prepare transactions is fixed at build, like APP_URL. With SITE_ID
 * set the deployment serves one site and APP_URL is that site's origin, so this is null.
 */
export function getSiteAuthOrigin(request: Request): string | null {
  if (process.env.SITE_ID?.trim()) return null;
  const host = requestHost(request);
  if (!siteForHost(host)) return null;
  const configured = process.env.APP_URL?.trim();
  const protocol = configured ? new URL(configured).protocol : new URL(request.url).protocol;
  // The host name as the registry matched it (lowercase, no trailing dot), keeping a port; URL
  // drops a default one (`:443` on https), as a browser's Origin header does.
  const port = /:(\d+)$/.exec(host.trim())?.[1];
  return new URL(`${protocol}//${hostNameOf(host)}${port ? `:${port}` : ''}`).origin;
}

/**
 * The one origin a request may come from: the white-label site it was sent to, else APP_URL (the
 * platform). Sign-in binds its challenge to it, and every route that prepares a transaction refuses
 * any other Origin.
 */
export function getAuthOrigin(request: Request) {
  const siteOrigin = getSiteAuthOrigin(request);
  if (siteOrigin) return siteOrigin;

  const configuredOrigin = process.env.APP_URL?.trim();
  if (configuredOrigin) {
    return new URL(configuredOrigin).origin;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('APP_URL must be configured in production.');
  }

  return new URL(request.url).origin;
}

export function getAuthAppName() {
  return process.env.AUTH_APP_NAME?.trim() || SITE_NAME;
}

export function getSep10ServerKeypair() {
  const secret = process.env.STELLAR_WEB_AUTH_SECRET?.trim();
  if (!secret) throw new Error('STELLAR_WEB_AUTH_SECRET must be configured for SEP-10 authentication.');

  try {
    return Keypair.fromSecret(secret);
  } catch {
    throw new Error('STELLAR_WEB_AUTH_SECRET is not a valid Stellar secret key.');
  }
}

export function getSep10Domains(request: Request) {
  // A white-label site signs in on its own domain, whatever the platform's configured domains are.
  const siteOrigin = getSiteAuthOrigin(request);
  if (siteOrigin) {
    const siteHost = new URL(siteOrigin).hostname;
    return { homeDomain: siteHost, webAuthDomain: siteHost };
  }
  const requestHost = new URL(getAuthOrigin(request)).hostname;
  const homeDomain = process.env.STELLAR_HOME_DOMAIN?.trim() || requestHost;
  const webAuthDomain = process.env.STELLAR_WEB_AUTH_DOMAIN?.trim() || requestHost;
  if (!homeDomain || !webAuthDomain) throw new Error('SEP-10 domains must be configured.');
  return { homeDomain, webAuthDomain };
}

/**
 * Mark a challenge as being checked. Throws AuthStoreUnavailableError when the shared store cannot
 * be reached: sign-in then refuses (503) rather than check a challenge that might have been used.
 */
export async function claimAuthChallenge(nonce: string, expiresAt: number) {
  try {
    const store = await sharedStore();
    return await store.claimChallenge(nonce, expiresAt);
  } catch (error) {
    storeFailure('challenge claim failed', error);
    throw new AuthStoreUnavailableError();
  }
}

/**
 * Mark a claimed challenge as used. If the write fails the claim stays pending until the challenge
 * expires, which refuses a replay just the same.
 */
export async function consumeAuthChallenge(nonce: string) {
  try {
    await (await sharedStore()).consumeChallenge(nonce);
  } catch (error) {
    storeFailure('challenge consume failed; the claim stays pending until it expires', error);
  }
}

/** Free a claimed challenge whose check failed. If the write fails, that challenge stays unusable. */
export async function releaseAuthChallenge(nonce: string) {
  try {
    await (await sharedStore()).releaseChallenge(nonce);
  } catch (error) {
    storeFailure('challenge release failed', error);
  }
}

/** The signed-in account, for routes that act for it. Throws UNAUTHENTICATED without a live session. */
export async function requireAuthenticatedSession() {
  const session = await getAuthSession();
  if (!session.address || !session.network) {
    throw new AuthError('UNAUTHENTICATED', 'Authentication is required.');
  }
  return { address: session.address, network: session.network };
}

export function authErrorResponse(error: unknown) {
  if (error instanceof AuthError) {
    const status = error.code === 'UNAUTHENTICATED' ? 401 : 422;
    return NextResponse.json({ code: error.code, message: error.message }, { status });
  }

  return NextResponse.json({ message: 'Authentication service unavailable.' }, { status: 500 });
}

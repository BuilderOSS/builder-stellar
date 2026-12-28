import { Horizon } from '@stellar/stellar-sdk';
import { NextResponse } from 'next/server';

import { accountNotFound, sep10HorizonUrl } from '@/lib/auth/sep10-account';
import { AuthError, getConfiguredNetwork, requireAuthenticatedSession } from '@/lib/auth/server';
import { isBlockedBot } from '@/lib/bot-protection/server';
import { resetSharedStoreForTests, sharedStore } from '@/lib/shared-store';

/**
 * Who may upload to IPFS through the operator's Pinata account.
 *
 * A session proves only that the caller holds a key, and keys cost nothing to make. Uploads cost
 * the operator money, so each upload route limits how often one account may call it, then
 * requires that the account exists on the deployment's network (it was funded with at least the
 * base reserve). On testnet Friendbot funds accounts for free, so there the funded check costs an
 * abuser only a Friendbot call per key. A deployment-wide budget (UPLOAD_BUDGET_PER_HOUR) can cap
 * the uploads every account together may start.
 *
 * The counts are kept in the shared store (lib/shared-store): per server instance by default, or
 * across every instance once the shared store is set up. If the store cannot be reached, the upload
 * is refused (503), as a failed Horizon lookup is: uploads cost the operator money, so they never
 * pass uncounted. The funded-account result is a cache and stays in each instance's memory.
 */

export const FUNDED_TTL_MS = 10 * 60 * 1000;
export const UNFUNDED_TTL_MS = 60 * 1000;
export const UPLOAD_WINDOW_MS = 10 * 60 * 1000;
export const HORIZON_LOOKUP_TIMEOUT_MS = 8_000;

/** Calls one account may make to each upload route in UPLOAD_WINDOW_MS. */
export const UPLOAD_LIMITS = {
  'generate-jwt': 10,
  'pin-cid': 10,
  'pinata-url': 30,
  complete: 30
} as const;

export type UploadRoute = keyof typeof UPLOAD_LIMITS;

/** The routes that start an upload, and so count against the deployment-wide budget. */
export const BUDGETED_UPLOAD_ROUTES: readonly UploadRoute[] = ['generate-jwt', 'pinata-url'];
export const UPLOAD_BUDGET_WINDOW_MS = 60 * 60 * 1000;

/**
 * The uploads every account together may start in an hour (UPLOAD_BUDGET_PER_HOUR), or null for no
 * budget: unset, empty, or not a positive whole number. With the memory store it is per instance.
 */
export function uploadBudgetPerHour(env: NodeJS.ProcessEnv = process.env): number | null {
  const raw = env.UPLOAD_BUDGET_PER_HOUR?.trim();
  if (!raw || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export class UploadAccessError extends Error {
  constructor(
    public readonly status: number,
    public readonly code:
      | 'BOT_CHECK_FAILED'
      | 'UPLOAD_ACCOUNT_UNFUNDED'
      | 'UPLOAD_ACCOUNT_LOOKUP_FAILED'
      | 'RATE_LIMIT_EXCEEDED'
      | 'UPLOAD_BUDGET_EXCEEDED'
      | 'UPLOAD_LIMIT_UNAVAILABLE',
    message: string,
    public readonly retryAfter?: number
  ) {
    super(message);
    this.name = 'UploadAccessError';
  }
}

const BOT_MESSAGE =
  "We couldn't confirm that this upload came from a person. Reload the page, pause any ad blocker for this site, then try again.";
const UNFUNDED_MESSAGE = 'Uploads need a funded Stellar account. Add funds to this account, then try again.';
const LOOKUP_FAILED_MESSAGE = 'The account could not be checked. Try again later.';
const LIMIT_UNAVAILABLE_MESSAGE = 'Uploads are unavailable right now. Try again in a few minutes.';

/** Remembered lookups: until when an account counts as funded (true) or unfunded (false). */
const accountStatus = new Map<string, { funded: boolean; until: number }>();

function prune<T>(map: Map<string, T>, expired: (value: T) => boolean) {
  for (const [key, value] of map) if (expired(value)) map.delete(key);
  if (map.size > 10_000) map.delete(map.keys().next().value as string);
}

/** Loads the account from the network's canonical Horizon; a test can swap the lookup. */
export type AccountLookup = (horizonUrl: string, address: string) => Promise<unknown>;

const horizonLookup: AccountLookup = (horizonUrl, address) =>
  new Horizon.Server(horizonUrl, { allowHttp: horizonUrl.startsWith('http://') }).loadAccount(address);

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Horizon lookup timed out')), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

/** Count one call against a shared-store counter; a store failure refuses the upload (503). */
async function countOrRefuse(key: string, limit: number, windowMs: number) {
  try {
    return await (await sharedStore()).count(key, limit, windowMs);
  } catch (error) {
    console.error('[upload-access] shared store failed:', error instanceof Error ? error.message : 'unknown error');
    throw new UploadAccessError(503, 'UPLOAD_LIMIT_UNAVAILABLE', LIMIT_UNAVAILABLE_MESSAGE);
  }
}

/** Count one call by `address` to `route`; throws a 429 UploadAccessError past the limit. */
export async function countUpload(route: UploadRoute, address: string) {
  const result = await countOrRefuse(`upload:${route}:${address}`, UPLOAD_LIMITS[route], UPLOAD_WINDOW_MS);
  if (result.allowed) return;
  throw new UploadAccessError(
    429,
    'RATE_LIMIT_EXCEEDED',
    'Too many uploads from this account. Try again in a few minutes.',
    result.retryAfterSeconds
  );
}

/**
 * Count one upload started on `route` against the deployment-wide budget, when there is one; throws
 * a 429 UploadAccessError once the hour's budget is spent. Called last, so only uploads every other
 * check let through count against it, and one account's refused calls cannot spend it.
 */
export async function countUploadBudget(route: UploadRoute) {
  const budget = uploadBudgetPerHour();
  if (budget === null || !BUDGETED_UPLOAD_ROUTES.includes(route)) return;
  const result = await countOrRefuse('upload-budget', budget, UPLOAD_BUDGET_WINDOW_MS);
  if (result.allowed) return;
  throw new UploadAccessError(
    429,
    'UPLOAD_BUDGET_EXCEEDED',
    'This site has reached its upload limit for now. Try again later.',
    result.retryAfterSeconds
  );
}

/**
 * The signed-in account, if it may call this upload route now. In order: a session on this
 * deployment's network (AuthError otherwise), within the route's limit for the account (429), not a
 * bot by Vercel BotID (403; routes must be listed in lib/bot-protection/routes.ts), an
 * account that exists on that network (403 when Horizon says it doesn't, 503 when the lookup fails:
 * a failed lookup never counts as funded), and, for a route that starts an upload, within the
 * deployment-wide budget (429). A shared store that cannot be reached refuses (503).
 */
export async function requireUploadAccount(route: UploadRoute, lookup: AccountLookup = horizonLookup) {
  const session = await requireAuthenticatedSession();
  const network = getConfiguredNetwork();
  if (session.network !== network.name) {
    throw new AuthError('NETWORK_MISMATCH', 'Sign in on this deployment’s network to upload.');
  }
  await countUpload(route, session.address);
  if (await isBlockedBot(route)) throw new UploadAccessError(403, 'BOT_CHECK_FAILED', BOT_MESSAGE);

  const key = `${network.name}:${session.address}`;
  const now = Date.now();
  prune(accountStatus, (status) => status.until <= now);
  const known = accountStatus.get(key);
  if (known && known.until > now) {
    if (known.funded) {
      await countUploadBudget(route);
      return session;
    }
    throw new UploadAccessError(403, 'UPLOAD_ACCOUNT_UNFUNDED', UNFUNDED_MESSAGE);
  }

  let horizonUrl: string;
  try {
    horizonUrl = sep10HorizonUrl(network);
  } catch {
    throw new UploadAccessError(503, 'UPLOAD_ACCOUNT_LOOKUP_FAILED', LOOKUP_FAILED_MESSAGE);
  }

  try {
    await withTimeout(lookup(horizonUrl, session.address), HORIZON_LOOKUP_TIMEOUT_MS);
  } catch (error) {
    if (accountNotFound(error)) {
      accountStatus.set(key, { funded: false, until: now + UNFUNDED_TTL_MS });
      throw new UploadAccessError(403, 'UPLOAD_ACCOUNT_UNFUNDED', UNFUNDED_MESSAGE);
    }
    throw new UploadAccessError(503, 'UPLOAD_ACCOUNT_LOOKUP_FAILED', LOOKUP_FAILED_MESSAGE);
  }

  accountStatus.set(key, { funded: true, until: now + FUNDED_TTL_MS });
  await countUploadBudget(route);
  return session;
}

export function uploadAccessErrorResponse(error: UploadAccessError): NextResponse {
  return NextResponse.json(
    { error: error.message, code: error.code, ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}) },
    {
      status: error.status,
      ...(error.retryAfter ? { headers: { 'Retry-After': String(error.retryAfter) } } : {})
    }
  );
}

/** Test hook: forget remembered accounts and upload counts. */
export function resetUploadAccessForTests() {
  accountStatus.clear();
  resetSharedStoreForTests();
}

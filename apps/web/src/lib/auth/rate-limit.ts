import { NextResponse } from 'next/server';

import { memoryStore, sharedStore } from '@/lib/shared-store';

/**
 * Counts per client address, per scope, in the shared store (lib/shared-store): in this server
 * instance's memory by default, or in the appdata database every instance shares once it is set up.
 * In memory each instance counts on its own and starts again from zero when it restarts.
 *
 * If the shared store cannot be reached, the request is counted in this instance's memory instead:
 * the limits slow one client down rather than cap the deployment (THREAT_MODEL §5), so a database
 * outage should not take sign-in or the public routes down with it.
 */
async function countRequest(key: string, limit: number, windowMs: number) {
  const store = await sharedStore();
  try {
    return await store.count(key, limit, windowMs);
  } catch (error) {
    console.error(
      '[rate-limit] shared store failed; counting in memory:',
      error instanceof Error ? error.message : 'unknown error'
    );
    return memoryStore().count(key, limit, windowMs);
  }
}

/** Vercel's edge sets this header to the connecting client's address and overwrites any value the client sent. */
export const VERCEL_CLIENT_IP_HEADER = 'x-vercel-forwarded-for';

let warnedInvalidHeader = false;

/**
 * The one request header trusted to carry the client's address, or null when none is.
 *
 * A client can send any X-Forwarded-For, X-Real-IP or CF-Connecting-IP header, and nothing replaces
 * it unless a proxy in front of the app does. So the app trusts only a header the platform sets:
 * TRUSTED_CLIENT_IP_HEADER when the operator names one (the header their own proxy sets or
 * overwrites), otherwise Vercel's header on Vercel, otherwise none.
 */
export function trustedClientIpHeader(env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env.TRUSTED_CLIENT_IP_HEADER?.trim().toLowerCase();
  if (configured) {
    if (/^[a-z0-9-]+$/.test(configured)) return configured;
    if (!warnedInvalidHeader) {
      warnedInvalidHeader = true;
      console.error('TRUSTED_CLIENT_IP_HEADER is not a header name; no client address header is trusted.');
    }
    return null;
  }
  return env.VERCEL === '1' ? VERCEL_CLIENT_IP_HEADER : null;
}

/** The rate-limit key for the request's client, or null when the client can't be identified. */
export function getClientKey(request: Request, env: NodeJS.ProcessEnv = process.env): string | null {
  const header = trustedClientIpHeader(env);
  if (header) {
    // A proxy appends the address it saw, so the last entry is the one it vouches for; any entries
    // before it came from the client.
    const address = request.headers.get(header)?.split(',').at(-1)?.trim();
    if (address) return address;
  }

  // Local development: every request comes from this machine.
  if (env.NODE_ENV === 'development') return 'localhost-dev';

  // Fail closed: without a trusted address, refuse rather than share one count across clients.
  return null;
}

export async function enforceAuthRateLimit(request: Request, scope: string, limit: number, windowMs = 60_000) {
  const clientKey = getClientKey(request);
  if (!clientKey) {
    return NextResponse.json(
      { code: 'RATE_LIMIT_IDENTITY_UNAVAILABLE', message: 'Unable to identify the requesting client.' },
      { status: 503 }
    );
  }

  const result = await countRequest(`${scope}:${clientKey}`, limit, windowMs);
  if (result.allowed) return null;
  return NextResponse.json(
    { code: 'RATE_LIMITED', message: 'Too many sign-in requests. Try again in a few minutes.' },
    { status: 429, headers: { 'Retry-After': String(result.retryAfterSeconds) } }
  );
}

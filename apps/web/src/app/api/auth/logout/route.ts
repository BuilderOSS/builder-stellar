import { NextResponse } from 'next/server';

import { enforceAuthRateLimit } from '@/lib/auth/rate-limit';
import { getAuthSession, rejectCrossSiteRequest, revokeSession } from '@/lib/auth/server';

export const dynamic = 'force-dynamic';

/**
 * Signs out: revokes this session's id in the shared store, then clears the session cookie in this
 * browser. With the shared store set up, a copy of the cookie taken earlier stops working on every
 * instance; with the memory store, only on the instance that served the logout, and elsewhere it
 * stays valid until its idle or absolute limit. If the revocation fails the cookie is still
 * cleared. Ending every session at once means replacing IRON_PASSWORD with a new secret under a new
 * number and no old ones (see lib/auth/secrets.ts).
 */
export async function POST(request: Request) {
  const crossSite = rejectCrossSiteRequest(request);
  if (crossSite) return crossSite;
  const rateLimitResponse = await enforceAuthRateLimit(request, 'logout', 60);
  if (rateLimitResponse) return rateLimitResponse;

  const session = await getAuthSession();
  if (session.address) {
    await revokeSession(session).catch((error: unknown) => {
      console.error(
        '[auth] logout could not revoke the session:',
        error instanceof Error ? error.message : 'unknown error'
      );
    });
  }
  session.destroy();
  return NextResponse.json({ authenticated: false, address: null }, { headers: { 'Cache-Control': 'no-store' } });
}

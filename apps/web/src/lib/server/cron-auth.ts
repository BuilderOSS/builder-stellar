import 'server-only';

import { createHash, timingSafeEqual } from 'node:crypto';

import { NextResponse } from 'next/server';

const NO_STORE = { 'Cache-Control': 'no-store' };

/** A JSON answer that is never cached. */
export function cronJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/**
 * Whether `header` is `Bearer <secret>`, compared in constant time. Both sides are hashed first, so the
 * comparison takes the same time whatever the header's length.
 */
export function bearerMatches(header: string | null, secret: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(header ?? ''), digest(`Bearer ${secret}`));
}

/**
 * Vercel Cron calls a route with `Authorization: Bearer ${CRON_SECRET}`. Null when the call carries it;
 * otherwise the answer to send: 503 when `CRON_SECRET` is unset (the route is off), 401 for any other caller.
 */
export function cronAuthFailure(request: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return cronJson({ message: 'This scheduled job is not set up here (CRON_SECRET is unset).' }, 503);
  if (!bearerMatches(request.headers.get('authorization'), secret)) {
    return cronJson({ message: 'Unauthorised.' }, 401);
  }
  return null;
}

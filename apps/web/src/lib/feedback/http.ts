import { NextResponse } from 'next/server';
import { ZodError } from 'zod';

import { internalErrorResponse } from '@/lib/api-error';
import { appdataEnabled } from '@/lib/appdata/db';
import { AuthError, rejectCrossSiteRequest, requireAuthenticatedSession } from '@/lib/auth/server';

import { accessFor } from './access';
import { FeedbackError } from './reports';

export const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

const refuse = (status: number, code: string, message: string) => json({ code, message }, status);

export type Caller = { address: string; admin: boolean };

/**
 * The checks every Flag it route starts with, in order: the feature is on (APP_WRITER_DATABASE_URL),
 * a write comes from this site, someone is signed in, and they are a tester (`tester`) or the
 * platform admin (`admin`). Returns the caller, or the response that refuses them.
 */
export async function feedbackCaller(
  request: Request,
  need: 'tester' | 'admin',
  { write = false }: { write?: boolean } = {}
): Promise<Caller | Response> {
  if (!appdataEnabled()) return refuse(503, 'FEEDBACK_OFF', 'Flag it is not set up on this site.');
  if (write) {
    const crossSite = rejectCrossSiteRequest(request);
    if (crossSite) return crossSite;
  }
  let address: string;
  try {
    ({ address } = await requireAuthenticatedSession());
  } catch (error) {
    if (error instanceof AuthError) return refuse(401, error.code, 'Sign in first.');
    return internalErrorResponse('feedback', error, { message: 'Flag it is unavailable right now.' });
  }
  const access = await accessFor(address);
  if (need === 'admin' && !access.admin) return refuse(403, 'FORBIDDEN', 'Only the platform admin can do that.');
  if (!access.tester) return refuse(403, 'FORBIDDEN', 'Only testers can send flags.');
  return { address, admin: access.admin };
}

/** A refusal the person can act on keeps its message; anything else is logged and kept vague. */
export function feedbackErrorResponse(error: unknown) {
  if (error instanceof FeedbackError) {
    const headers: Record<string, string> = { ...NO_STORE };
    if (error.retryAfterSeconds) headers['Retry-After'] = String(error.retryAfterSeconds);
    return NextResponse.json({ code: error.code, message: error.message }, { status: error.status, headers });
  }
  if (error instanceof ZodError) {
    return refuse(422, 'INVALID', error.issues[0]?.message ?? 'Check what you entered.');
  }
  return internalErrorResponse('feedback', error, { message: 'Flag it is unavailable right now.' });
}

/** Read a JSON body of at most `maxBytes`, reading no further. Null when it is too large or not JSON. */
export async function readJsonBody(request: Request, maxBytes: number): Promise<unknown | null> {
  if (Number(request.headers.get('content-length')) > maxBytes || !request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)));
  } catch {
    return null;
  }
}

export const isCaller = (value: Caller | Response): value is Caller => !(value instanceof Response);

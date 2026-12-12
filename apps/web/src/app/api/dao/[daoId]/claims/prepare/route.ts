import { NextResponse } from 'next/server';
import { ZodError } from 'zod';

import { limitApiRequest } from '@/lib/api-rate-limit';
import { AuthError, getAuthOrigin, requireAuthenticatedSession } from '@/lib/auth/server';
import { describeContractError } from '@/lib/contract-errors';
import { ClaimError } from '@/lib/minter/identity';
import { claimActionSchema, prepareClaim } from '@/lib/minter/service';
import { RestoreRequiredError, restoreResponseBody } from '@/lib/restore-required';

export async function POST(request: Request, { params }: { params: Promise<{ daoId: string }> }) {
  // Each preparation simulates a transaction on RPC.
  const limited = await limitApiRequest(request, 'prepare');
  if (limited) return limited;
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    if (request.headers.get('origin') !== getAuthOrigin(request))
      throw new ClaimError('Cross-origin requests are not allowed.', 403);
    const actor = await requireAuthenticatedSession();
    const text = await request.text();
    if (text.length > 8192) throw new ClaimError('Claim request exceeds 8 KB.', 413);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new ClaimError('Invalid JSON.', 400);
    }
    const action = claimActionSchema.parse(body);
    return NextResponse.json(await prepareClaim((await params).daoId, actor, action), { headers });
  } catch (error) {
    if (error instanceof RestoreRequiredError)
      return NextResponse.json(restoreResponseBody(error), {
        status: error.status,
        headers: { 'Cache-Control': 'private, no-store' }
      });
    const status =
      error instanceof AuthError
        ? 401
        : error instanceof ClaimError
          ? error.status
          : error instanceof ZodError
            ? 400
            : 422;
    const message =
      error instanceof AuthError || error instanceof ClaimError
        ? error.message
        : error instanceof ZodError
          ? 'Invalid list, allocation, count, proof or price. The claimer and contracts must not be supplied.'
          : // A contract refusal (already claimed, expired, sold out) has its own words; anything else stays generic.
            (describeContractError(error) ??
            'The claim check did not pass. Check eligibility, previous claims, network and XLM for fees. Nothing was signed or submitted.');
    // Anything else is an unexpected simulation or RPC failure: its detail stays in the log.
    if (status === 422) console.error('[api:claim-prepare]', error);
    return NextResponse.json({ message }, { status, headers });
  }
}

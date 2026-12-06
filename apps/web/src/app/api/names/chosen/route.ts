import { NextResponse } from 'next/server';
import { z } from 'zod';

import { internalErrorResponse } from '@/lib/api-error';
import { limitApiRequest } from '@/lib/api-rate-limit';
import { appdataEnabled } from '@/lib/appdata/db';
import { AuthError, rejectCrossSiteRequest, requireAuthenticatedSession } from '@/lib/auth/server';
import { chooseToken } from '@/lib/names/chosen-names';
import { type ChosenNamesResponse, namesOwnedBy } from '@/lib/names/owned-names';
import { addressName, addressNameCachePrefix } from '@/lib/names/resolve-name';
import { invalidateCached } from '@/lib/server-cache';

/**
 * The signed-in account's `.xlm` names, and which one shows (the account's choice when it owns
 * several; see `lib/names/chosen-names.ts`).
 *
 * GET → { names: [{ name, tokenId }], shown: tokenId | null }, oldest first.
 * POST { tokenId } → { name: { name, tokenId } }: show that name from now on. Only a name the
 * account owns and that points to it can be chosen.
 *
 * Both need a session and app data (APP_WRITER_DATABASE_URL); without app data they answer 503 and
 * the You sheet shows no picker.
 */
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const refuse = (status: number, code: string, message: string) =>
  NextResponse.json({ code, message }, { status, headers: NO_STORE });

const ChooseSchema = z.object({ tokenId: z.number().int().min(0).max(999_999_999) }).strict();

/** The signed-in address, or the response that refuses the request. */
async function signedIn(request: Request, write: boolean): Promise<string | Response> {
  const limited = await limitApiRequest(request, 'names');
  if (limited) return limited;
  if (!appdataEnabled()) return refuse(503, 'CHOICE_OFF', 'Choosing a name is not set up on this site.');
  if (write) {
    const crossSite = rejectCrossSiteRequest(request);
    if (crossSite) return crossSite;
  }
  try {
    const { address } = await requireAuthenticatedSession();
    return address;
  } catch (error) {
    if (error instanceof AuthError) return refuse(401, error.code, 'Sign in first.');
    return internalErrorResponse('names', error, { message: 'Names are unavailable right now.' });
  }
}

export async function GET(request: Request) {
  const address = await signedIn(request, false);
  if (typeof address !== 'string') return address;
  try {
    const [names, shown] = await Promise.all([namesOwnedBy(address), addressName(address)]);
    return NextResponse.json({ names, shown: shown?.tokenId ?? null } satisfies ChosenNamesResponse, {
      headers: NO_STORE
    });
  } catch (error) {
    return internalErrorResponse('names', error, { message: 'Your names could not be read right now.' });
  }
}

export async function POST(request: Request) {
  const address = await signedIn(request, true);
  if (typeof address !== 'string') return address;

  let tokenId: number;
  try {
    ({ tokenId } = ChooseSchema.parse(await request.json()));
  } catch {
    return refuse(400, 'BAD_REQUEST', 'Choose one of your names.');
  }

  try {
    const name = (await namesOwnedBy(address)).find((owned) => owned.tokenId === tokenId);
    if (!name) {
      return refuse(400, 'NOT_YOUR_NAME', 'That name can’t show for this account: it must be yours and point here.');
    }
    await chooseToken(address, tokenId);
    invalidateCached(addressNameCachePrefix(address));
    return NextResponse.json({ name }, { headers: NO_STORE });
  } catch (error) {
    return internalErrorResponse('names', error, { message: 'Your choice could not be saved right now.' });
  }
}

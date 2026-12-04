import { NextResponse } from 'next/server';

import { limitApiRequest } from '@/lib/api-rate-limit';
import { type NameLookup, parseNameInput } from '@/lib/names/name-input';
import { NAME_CACHE_MS, resolveName } from '@/lib/names/resolve-name';

/**
 * Look up a `.xlm` name (Soroban Domains, read on mainnet) or a federation address
 * (`name*domain`, SEP-0002) and return the Stellar address it points to.
 *
 * Usage: GET /api/names?q=alice.xlm → NameLookup. A request that is not a name is a 400. A
 * service that could not be reached is `{ status: 'unavailable' }`, not cached.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const limited = await limitApiRequest(request, 'names');
  if (limited) return limited;

  const q = new URL(request.url).searchParams.get('q') ?? '';
  const input = parseNameInput(q);
  if (input.kind !== 'xlm' && input.kind !== 'federation') {
    return NextResponse.json({ error: 'Enter a name such as alice.xlm or alice*example.com' }, { status: 400 });
  }

  let body: NameLookup;
  let maxAge = NAME_CACHE_MS / 1000;
  try {
    body = (await resolveName(q)) ?? { status: 'not-found', name: input.name };
  } catch (error) {
    console.warn('[names] lookup failed', input.name, error instanceof Error ? error.message : error);
    body = { status: 'unavailable', name: input.name };
    maxAge = 0;
  }
  return NextResponse.json(body, {
    headers: { 'Cache-Control': maxAge ? `private, max-age=${maxAge}` : 'no-store' }
  });
}

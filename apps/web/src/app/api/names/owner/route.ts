import { StrKey } from '@stellar/stellar-sdk';
import { NextResponse } from 'next/server';

import { limitApiRequest } from '@/lib/api-rate-limit';
import type { AddressNameResponse } from '@/lib/names/owned-names';
import { ADDRESS_NAME_CACHE_MS, addressName } from '@/lib/names/resolve-name';

/**
 * The `.xlm` name to show for an address (Soroban Domains, read on mainnet): one the address owns
 * and that points to it. The top bar and the You sheet show it in place of the short address.
 *
 * Usage: GET /api/names/owner?address=G…[&token=399] → { name: { name, tokenId } | null }.
 * `token` is the name shown last time, which is checked first; a token the address does not own is
 * simply ignored. A 503 when the contracts could not be read (not cached).
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const limited = await limitApiRequest(request, 'names');
  if (limited) return limited;

  const params = new URL(request.url).searchParams;
  const address = params.get('address')?.trim() ?? '';
  if (!StrKey.isValidEd25519PublicKey(address) && !StrKey.isValidContract(address)) {
    return NextResponse.json({ error: 'Enter a Stellar address' }, { status: 400 });
  }
  const token = params.get('token');
  const tokenId = token && /^\d{1,9}$/.test(token) ? Number(token) : undefined;

  try {
    const name = await addressName(address, tokenId);
    return NextResponse.json({ name } satisfies AddressNameResponse, {
      headers: { 'Cache-Control': `private, max-age=${ADDRESS_NAME_CACHE_MS / 1000}` }
    });
  } catch (error) {
    console.warn('[names] address lookup failed', error instanceof Error ? error.message : error);
    return NextResponse.json(
      { error: 'Names could not be read' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

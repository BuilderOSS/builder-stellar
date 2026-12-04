import { StrKey } from '@stellar/stellar-sdk';
import { NextResponse } from 'next/server';

import { limitApiRequest } from '@/lib/api-rate-limit';
import { OWNERSHIP_CACHE_MS, ownsName } from '@/lib/names/resolve-name';

/**
 * Whether an address owns a `.xlm` name (Soroban Domains, read on mainnet). It says nothing about
 * which name. The You sheet uses it to offer "Get a .xlm name" only to addresses without one.
 *
 * Usage: GET /api/names/owner?address=G… → { ownsName: boolean }, or { ownsName: null } when the
 * registry could not be read (not cached).
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const limited = await limitApiRequest(request, 'names');
  if (limited) return limited;

  const address = new URL(request.url).searchParams.get('address')?.trim() ?? '';
  if (!StrKey.isValidEd25519PublicKey(address) && !StrKey.isValidContract(address)) {
    return NextResponse.json({ error: 'Enter a Stellar address' }, { status: 400 });
  }

  try {
    const owns = await ownsName(address);
    return NextResponse.json(
      { ownsName: owns },
      { headers: { 'Cache-Control': `private, max-age=${OWNERSHIP_CACHE_MS / 1000}` } }
    );
  } catch (error) {
    console.warn('[names] ownership check failed', error instanceof Error ? error.message : error);
    return NextResponse.json({ ownsName: null }, { headers: { 'Cache-Control': 'no-store' } });
  }
}

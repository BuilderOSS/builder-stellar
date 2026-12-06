import { NextResponse } from 'next/server';

import { internalErrorResponse } from '@/lib/api-error';
import { limitApiRequest } from '@/lib/api-rate-limit';
import { claimListInvites } from '@/lib/minter/claim-list';
import { ClaimError } from '@/lib/minter/identity';
import { validTreeUri } from '@/lib/minter/proposal-actions';
import { claimScope } from '@/lib/minter/service';

export const dynamic = 'force-dynamic';

/**
 * Every entry's proof in a published claim list, for Download invitation links on an open list
 * (Manage → Claim lists) or a list in a proposal. The root and tree come from the list or the
 * proposal's `open_list` call; the tree is checked against this tribe, its network, and the root.
 */
export async function GET(request: Request, { params }: { params: Promise<{ daoId: string }> }) {
  // The claim list from IPFS on a cache miss.
  const limited = await limitApiRequest(request, 'claims');
  if (limited) return limited;
  const headers = { 'Cache-Control': 'no-store' };
  const url = new URL(request.url);
  const root = (url.searchParams.get('root') ?? '').toLowerCase();
  const treeUri = url.searchParams.get('treeUri') ?? '';
  if (!/^[0-9a-f]{64}$/.test(root) || !validTreeUri(treeUri))
    return NextResponse.json({ message: 'Name the list by its root and published address.' }, { status: 400, headers });
  let scope: { network: string; token: string };
  try {
    const { config } = await claimScope((await params).daoId);
    scope = { network: config.passphrase, token: config.tokenContractId };
  } catch (error) {
    if (error instanceof ClaimError)
      return NextResponse.json({ message: error.message }, { status: error.status, headers });
    return internalErrorResponse(
      'claim-invites',
      error,
      { message: 'Invitation links are unavailable. Try again.' },
      { headers }
    );
  }
  try {
    return NextResponse.json(
      { daoId: scope.token, ...(await claimListInvites({ root, treeUri }, scope)) },
      { headers }
    );
  } catch (error) {
    // Fetching and checking the list throw member-facing reasons (claim-list.ts, tree.ts).
    const message = error instanceof Error ? error.message : 'The claim list could not be checked.';
    return NextResponse.json({ message }, { status: 502, headers });
  }
}

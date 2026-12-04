import { Client as AuctionClient } from '@builder-stellar/auction-bindings';
import { Client as TokenClient } from '@builder-stellar/token-bindings';
import { StrKey } from '@stellar/stellar-sdk';
import { NextResponse } from 'next/server';

import { DEPLOYMENT_ID } from '@/config/deployments.generated';
import { internalErrorResponse } from '@/lib/api-error';
import { getDaoNetworkConfigById, readSource } from '@/lib/dao-config';
import { isDaoNotFound } from '@/lib/dao-db';
import type { ChainSaleGate } from '@/lib/sale-gates/gate';
import { gateAdmission, readLiveGate } from '@/lib/sale-gates/server';

/**
 * Who may bid in this tribe's Auction (docs/designs/private-sales.md § 12), and, for `address`,
 * whether it may, with its allowlist proof. The gate and the published list are public, so this
 * needs no session; the bid itself is checked again by the contract.
 */
export async function GET(request: Request, { params }: { params: Promise<{ daoId: string }> }) {
  try {
    const { daoId } = await params;
    const address = new URL(request.url).searchParams.get('address');
    if (address && !StrKey.isValidEd25519PublicKey(address) && !StrKey.isValidContract(address))
      return NextResponse.json({ message: 'Invalid address.' }, { status: 400 });
    const config = await getDaoNetworkConfigById(daoId);
    if (!config.auctionContractId)
      return NextResponse.json({ message: "This tribe doesn't run auctions." }, { status: 404 });
    const options = {
      rpcUrl: config.rpcUrl,
      networkPassphrase: config.passphrase,
      publicKey: readSource(config.launchAdmin),
      allowHttp: config.name === 'local'
    };
    const auction = new AuctionClient({ ...options, contractId: config.auctionContractId });
    const token = new TokenClient({ ...options, contractId: config.tokenContractId });
    const read = await readLiveGate(() => auction.gate() as unknown as Promise<{ result: ChainSaleGate }>);
    const admission = await gateAdmission(
      read,
      'bid',
      { network: config.passphrase, token: config.tokenContractId },
      address,
      async (account) => Number((await token.balance({ account })).result)
    );
    return NextResponse.json(
      {
        ...admission,
        deploymentId: DEPLOYMENT_ID,
        daoId: config.tokenContractId,
        contractId: config.auctionContractId,
        address
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    if (isDaoNotFound(error)) return NextResponse.json({ message: 'Tribe not found.' }, { status: 404 });
    return internalErrorResponse('auction-gate', error, { message: 'Who can bid could not be checked. Try again.' });
  }
}

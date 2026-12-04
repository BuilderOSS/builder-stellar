import { Client as MarketplaceClient } from '@builder-stellar/marketplace-bindings';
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
 * Who may buy this tribe's resales (docs/designs/private-sales.md § 12), and, for `address`,
 * whether it may, with its allowlist proof. Used to prepare a Treasury purchase, whose proof is
 * fixed in the proposal. The gate and the published list are public, so this needs no session.
 */
export async function GET(request: Request, { params }: { params: Promise<{ daoId: string }> }) {
  try {
    const { daoId } = await params;
    const address = new URL(request.url).searchParams.get('address');
    if (address && !StrKey.isValidEd25519PublicKey(address) && !StrKey.isValidContract(address))
      return NextResponse.json({ message: 'Invalid address.' }, { status: 400 });
    const config = await getDaoNetworkConfigById(daoId);
    if (!config.marketplaceContractId)
      return NextResponse.json({ message: "This tribe doesn't run a market." }, { status: 404 });
    const options = {
      rpcUrl: config.rpcUrl,
      networkPassphrase: config.passphrase,
      publicKey: readSource(config.launchAdmin),
      allowHttp: config.name === 'local'
    };
    const market = new MarketplaceClient({ ...options, contractId: config.marketplaceContractId });
    const token = new TokenClient({ ...options, contractId: config.tokenContractId });
    const read = await readLiveGate(() => market.resale_gate() as unknown as Promise<{ result: ChainSaleGate }>);
    const admission = await gateAdmission(
      read,
      'resale',
      { network: config.passphrase, token: config.tokenContractId },
      address,
      async (account) => Number((await token.balance({ account })).result)
    );
    return NextResponse.json(
      {
        ...admission,
        deploymentId: DEPLOYMENT_ID,
        daoId: config.tokenContractId,
        contractId: config.marketplaceContractId,
        address
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    if (isDaoNotFound(error)) return NextResponse.json({ message: 'Tribe not found.' }, { status: 404 });
    return internalErrorResponse('resale-gate', error, {
      message: 'Who can buy resales could not be checked. Try again.'
    });
  }
}

'use client';

import { Client as AuctionClient } from '@builder-stellar/auction-bindings';
import { Client as MarketplaceClient } from '@builder-stellar/marketplace-bindings';
import useSWR from 'swr';

import type { DaoNetworkConfig } from '@/lib/dao-config';
import { isMissingFunction } from '@/lib/vote-source';

import { type ChainSaleGate, gateFromChain, OPEN_GATE, type SaleGateView } from './gate';

/** A module's live gate; `legacy` when its code predates sale gates (it is Open and takes no proof). */
export type LiveGate = { gate: SaleGateView; legacy: boolean };

async function read(call: () => Promise<{ result: unknown }>): Promise<LiveGate> {
  try {
    return { gate: gateFromChain((await call()).result as ChainSaleGate), legacy: false };
  } catch (error) {
    if (isMissingFunction(error)) return { gate: OPEN_GATE, legacy: true };
    throw error;
  }
}

function options(config: DaoNetworkConfig, contractId: string) {
  return {
    contractId,
    rpcUrl: config.rpcUrl,
    networkPassphrase: config.passphrase,
    allowHttp: config.name === 'local'
  };
}

/** Who may bid and who may buy resales, read live from the chain. */
export function useTribeGates(config: DaoNetworkConfig, enabled = true) {
  return useSWR(
    enabled ? ['tribe-gates', config.name, config.auctionContractId, config.marketplaceContractId] : null,
    async () => {
      const [bid, resale] = await Promise.all([
        config.auctionContractId
          ? read(() => new AuctionClient(options(config, config.auctionContractId)).gate())
          : null,
        config.marketplaceContractId
          ? read(() => new MarketplaceClient(options(config, config.marketplaceContractId)).resale_gate())
          : null
      ]);
      return { bid, resale };
    },
    { revalidateOnFocus: true }
  );
}

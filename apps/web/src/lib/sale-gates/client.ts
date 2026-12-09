'use client';

import { Client as AuctionClient } from '@builder-stellar/auction-bindings';
import { Client as MarketplaceClient } from '@builder-stellar/marketplace-bindings';
import useSWR from 'swr';

import type { DaoNetworkConfig } from '@/lib/dao-config';
import { isMissingFunction } from '@/lib/missing-function';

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

/**
 * Whether the tribe's Marketplace has sale gates. Releases before private sales have no
 * `pool_gate`, and their `open_pool`, `set_pool_gate` and `set_resale_gate` calls cannot be made
 * from proposals encoded for the current release, so the composer asks for a market upgrade
 * first. The read is simulated only; pool 0 is a probe, and an unknown pool answers Open.
 */
export async function marketHasSaleGates(options: {
  contractId: string;
  rpcUrl: string;
  networkPassphrase: string;
  allowHttp?: boolean;
}): Promise<boolean> {
  return !(await read(() => new MarketplaceClient(options).pool_gate({ pool_id: 0 }))).legacy;
}

/** `marketHasSaleGates` for the tribe's Marketplace; undefined while it is read or when it has none. */
export function useMarketHasSaleGates(config: DaoNetworkConfig, enabled = true) {
  return useSWR(
    enabled && config.marketplaceContractId
      ? (['market-sale-gates', config.name, config.marketplaceContractId] as const)
      : null,
    ([, , contractId]) => marketHasSaleGates(options(config, contractId)),
    { revalidateOnFocus: false }
  );
}

import type { DaoNetworkConfig } from '@/lib/dao-config';

type Contracts = Pick<DaoNetworkConfig, 'treasuryContractId' | 'auctionContractId' | 'marketplaceContractId'>;

/**
 * The tribe's own contracts that can hold a token ("Treasury", "Auction", "Marketplace"), or null for
 * anyone else. Tokens they hold carry no votes and never delegate, so pages name them instead of
 * showing a bare contract address.
 */
export function systemHolderName(config: Contracts, address: string | null | undefined): string | null {
  if (!address) return null;
  if (address === config.treasuryContractId) return 'Treasury';
  if (address === config.auctionContractId) return 'Auction';
  if (address === config.marketplaceContractId) return 'Marketplace';
  return null;
}

/**
 * The addresses of the tribe's own token-holding contracts, for counting members without them: a
 * token the Treasury, Auction, or Marketplace holds belongs to the tribe, not to a member.
 */
export function systemHolderAddresses(config: Contracts): string[] {
  return [config.treasuryContractId, config.auctionContractId, config.marketplaceContractId].filter(
    (address): address is string => Boolean(address)
  );
}

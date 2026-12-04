import { getNetworkConfig, type NetworkName } from './networks';

/**
 * Names: the one place that says where `.xlm` names come from.
 *
 * Soroban Domains (sorobandomains.org, run by Creit Tech) keeps `.xlm` names in a registry
 * contract on mainnet only. Every deployment reads names there, testnet included, using the
 * mainnet entry of `NETWORKS` for the RPC and passphrase. An account a name points to (G…) is the
 * same key on every network; a contract (C…) exists only on `network`.
 */
export const SOROBAN_DOMAINS = {
  network: getNetworkConfig('public'),
  /** The V2 registry; its `record` function resolves a name. */
  registry: 'CC75Z72OCE667WVPQOROIWDAGBOXFNJ4VQONQEURL74EYIDLWA4F7FEN',
  /**
   * The name NFT ("Non-Fungible Domains"): one token per registered name, held by its owner.
   * Taken from the registry's instance storage (`NFD`). Its `balance` says whether an address
   * owns a name, though not which one.
   */
  nameNft: 'CADCRH6BW3MIZBBE7JOVKROR2GBEG64TJDT5Y3EX3OOIWRDZOOT5XUHD'
} as const;

/** True when `network` is not where names are registered, so a name's contract address can't be used. */
export function namesFromAnotherNetwork(network: NetworkName): boolean {
  return network !== SOROBAN_DOMAINS.network.name;
}

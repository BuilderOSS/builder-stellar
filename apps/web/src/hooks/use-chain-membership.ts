'use client';

import { Client as TokenClient } from '@builder-stellar/token-bindings';
import useSWR from 'swr';

import type { DaoNetworkConfig } from '@/lib/dao-config';

type ChainMembershipKey = readonly ['chain-membership', string, string, string, string];

/**
 * How many of the tribe's tokens `account` holds, read from the Token contract (`balance`). The read
 * is simulated without a source account, so it works for a wallet that isn't funded yet.
 */
async function fetchTokenBalance([, contractId, rpcUrl, networkPassphrase, account]: ChainMembershipKey) {
  const token = new TokenClient({
    contractId,
    rpcUrl,
    networkPassphrase,
    allowHttp: rpcUrl.startsWith('http://')
  });
  return Number((await token.balance({ account })).result);
}

/**
 * Whether `address` holds a membership of the tribe, read on chain. Members-only sites use it to
 * confirm a "not a member" answer from the index, which can trail the chain or fail. Holding a token
 * is what makes a member, also for a locked tribe that votes through an adapter (NQG).
 */
export function useChainMembership(config: DaoNetworkConfig, address: string | null, enabled: boolean) {
  const key: ChainMembershipKey | null =
    enabled && address && config.tokenContractId
      ? ['chain-membership', config.tokenContractId, config.rpcUrl, config.passphrase, address]
      : null;
  const { data, error, isValidating, mutate } = useSWR(key, fetchTokenBalance, { keepPreviousData: false });
  return {
    /** True or false once read; null while not asked, loading, or after an error. */
    holdsToken: typeof data === 'number' ? data > 0 : null,
    /** Reading, including a retry after an error. */
    isLoading: Boolean(key) && isValidating,
    error: error ? (error as Error) : null,
    refresh: () => mutate()
  };
}

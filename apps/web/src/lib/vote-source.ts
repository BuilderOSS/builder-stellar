'use client';

import { Client as GovernorClient } from '@builder-stellar/governor-bindings';
import { Client as ManagerClient } from '@builder-stellar/manager-bindings';
import { contract, StrKey } from '@stellar/stellar-sdk';
import { useMemo } from 'react';
import useSWR from 'swr';

import type { DaoNetworkConfig } from '@/lib/dao-config';
import { getDeploymentConfig } from '@/lib/deployment-config';
import { isNqgAvailable, readNqgAdapter, readNqgCountedEpochs, readNqgEpochs, readNqgSource } from '@/lib/nqg';

/**
 * Where a tribe's voting power comes from (docs/designs/governance-adapter.md): its token
 * (token-weighted) or an adapter the Manager approved at creation. Fixed for the tribe's life.
 */
export type VoteSource = {
  /** The contract the Governor reads votes from. */
  address: string;
  /** True when it is the tribe's own token. */
  isToken: boolean;
  /** Decimal places of one vote: 0 for the token, the adapter's `decimals()` otherwise. */
  decimals: number;
};

export type ApprovedVoteSource = { source: string; name: string; /** The source's `decimals()`. */ decimals: number };

/** The token-weighted default, used until the Governor answers (and by Governors older than the view). */
export function tokenVoteSource(token: string): VoteSource {
  return { address: token, isToken: true, decimals: 0 };
}

async function fetchVoteSource([, governor, token, rpcUrl, passphrase]: readonly [
  'vote-source',
  string,
  string,
  string,
  string
]): Promise<VoteSource> {
  const options = { rpcUrl, networkPassphrase: passphrase, allowHttp: rpcUrl.startsWith('http://') };
  let address = token;
  try {
    address = (await new GovernorClient({ ...options, contractId: governor }).vote_source()).result;
  } catch (error) {
    // Only a Governor older than vote_source() votes with the token; any other failure (RPC
    // down, archived entry) is an error, so an adapter tribe is never shown as token-weighted.
    if (!isMissingFunction(error)) throw error;
  }
  if (address === token) return tokenVoteSource(token);
  return { address, isToken: false, decimals: await readDecimals(options, address) };
}

/** Whether a contract call failed because the contract has no such function (an older version). */
export function isMissingFunction(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /non-existent contract function|MissingValue/i.test(message);
}

type RpcOptions = { rpcUrl: string; networkPassphrase: string; allowHttp: boolean };

/** A vote source's `decimals()`; its spec is read from chain, as adapters have no bindings here. */
async function readDecimals(options: RpcOptions, address: string): Promise<number> {
  const adapter = await contract.Client.from({ ...options, contractId: address });
  const tx = await (adapter as unknown as { decimals: () => Promise<{ result: number }> }).decimals();
  return Number(tx.result);
}

/** The tribe's vote source, read from its Governor. */
export function useVoteSource(
  config: Pick<DaoNetworkConfig, 'governorContractId' | 'tokenContractId' | 'rpcUrl' | 'passphrase'>
) {
  const key =
    config.governorContractId && config.tokenContractId
      ? (['vote-source', config.governorContractId, config.tokenContractId, config.rpcUrl, config.passphrase] as const)
      : null;
  const swr = useSWR(key, fetchVoteSource, { revalidateOnFocus: false, dedupingInterval: 60_000 });
  return {
    ...swr,
    /** The token until the Governor answers; null when the read failed (the source is unknown). */
    voteSource: swr.data ?? (config.tokenContractId && !swr.error ? tokenVoteSource(config.tokenContractId) : null)
  };
}

/** Voting power in display units: `units / 10^decimals`, up to 4 decimal places, trailing zeros trimmed. */
export function formatVotes(units: bigint, decimals: number): string {
  if (decimals <= 0) return units.toString();
  const scale = 10n ** BigInt(decimals);
  const fraction = (units % scale).toString().padStart(decimals, '0').slice(0, 4).replace(/0+$/, '');
  return fraction ? `${units / scale}.${fraction}` : `${units / scale}`;
}

/**
 * Decimal places of the tribe's votes: 0 for token votes, and while the Governor hasn't answered
 * yet. Use it to show tallies and thresholds of a tribe that votes with NQG scores in score units.
 */
export function useVoteDecimals(
  config: Pick<DaoNetworkConfig, 'governorContractId' | 'tokenContractId' | 'rpcUrl' | 'passphrase'>
): number {
  return useVoteSource(config).data?.decimals ?? 0;
}

/** Whether the Manager approves `source` for new tribes now (the chain's answer, not the index). */
export async function isVoteSourceApproved(source: string): Promise<boolean> {
  const deployment = getDeploymentConfig();
  const manager = new ManagerClient({ ...deploymentRpc(), contractId: deployment.managerAddress });
  return (await manager.is_vote_source_approved({ source })).result;
}

function deploymentRpc(): RpcOptions {
  const deployment = getDeploymentConfig();
  return {
    rpcUrl: deployment.rpcUrl,
    networkPassphrase: deployment.networkPassphrase,
    allowHttp: deployment.rpcUrl.startsWith('http://')
  };
}

async function fetchApprovedVoteSources(): Promise<ApprovedVoteSource[]> {
  const response = await fetch('/api/platform/vote-sources', { cache: 'no-store' });
  if (!response.ok) return [];
  const body = (await response.json()) as { sources?: Omit<ApprovedVoteSource, 'decimals'>[] };
  const indexed = body.sources ?? [];
  // The index can lag a withdrawal: keep only what the Manager still approves, with the
  // decimals the proposal threshold is scaled by.
  const checked = await Promise.all(
    indexed.map(async (entry) => {
      try {
        if (!(await isVoteSourceApproved(entry.source))) return null;
        return { ...entry, decimals: await readDecimals(deploymentRpc(), entry.source) };
      } catch {
        return null;
      }
    })
  );
  return checked.filter((entry): entry is ApprovedVoteSource => entry !== null);
}

/** Approved vote sources for new tribes; empty (so the picker hides) when none or the index is down. */
export function useApprovedVoteSources() {
  return useSWR('approved-vote-sources', fetchApprovedVoteSources, { revalidateOnFocus: false });
}

/** Whether this network's Manager can create NQG tribes (the platform registered the adapter code). */
export function useNqgAvailable() {
  return useSWR('nqg-available', () => isNqgAvailable(deploymentRpc(), getDeploymentConfig().managerAddress), {
    revalidateOnFocus: false
  });
}

/** The NQG contract a founder named: its round and how many accounts it scored. Null key until it's an address. */
export function useNqgSource(address: string) {
  const valid = StrKey.isValidContract(address);
  return useSWR(valid ? (['nqg-source', address] as const) : null, ([, id]) => readNqgSource(deploymentRpc(), id), {
    revalidateOnFocus: false,
    shouldRetryOnError: false
  });
}

/** A tribe's NQG vote source settings; null data when its vote source is not an NQG adapter. */
export function useNqgAdapter(config: Pick<DaoNetworkConfig, 'rpcUrl' | 'passphrase'>, address: string | null) {
  return useSWR(
    address ? (['nqg-adapter', address, config.rpcUrl, config.passphrase] as const) : null,
    ([, id, rpcUrl, networkPassphrase]) =>
      readNqgAdapter({ rpcUrl, networkPassphrase, allowHttp: rpcUrl.startsWith('http://') }, id),
    {
      revalidateOnFocus: false
    }
  );
}

/** The SWR key of a tribe's NQG epochs, so a sync can refresh every view of them. */
export function nqgEpochsKey(config: Pick<DaoNetworkConfig, 'rpcUrl' | 'passphrase'>, address: string) {
  return ['nqg-epochs', address, config.rpcUrl, config.passphrase] as const;
}

/**
 * Where a tribe's NQG scores stand (the round that counts and a copy in progress); null data when
 * its vote source is not an NQG adapter. Null key without an address.
 */
export function useNqgEpochs(config: Pick<DaoNetworkConfig, 'rpcUrl' | 'passphrase'>, address: string | null) {
  return useSWR(
    address ? nqgEpochsKey(config, address) : null,
    ([, id, rpcUrl, networkPassphrase]) =>
      readNqgEpochs({ rpcUrl, networkPassphrase, allowHttp: rpcUrl.startsWith('http://') }, id),
    { revalidateOnFocus: false, dedupingInterval: 60_000 }
  );
}

type VoteSourceConfig = Pick<DaoNetworkConfig, 'governorContractId' | 'tokenContractId' | 'rpcUrl' | 'passphrase'>;

/**
 * The tribe's NQG vote source address, once its Governor and the adapter have answered; undefined
 * for a token-weighted tribe, another kind of vote source, or while either read is pending.
 */
export function useNqgAdapterAddress(config: VoteSourceConfig): string | undefined {
  const { voteSource } = useVoteSource(config);
  const address = voteSource && !voteSource.isToken ? voteSource.address : null;
  const adapter = useNqgAdapter(config, address);
  return address && adapter.data ? address : undefined;
}

/**
 * The tribe's config with `nqgAdapterContractId` when its vote source is an NQG adapter, so the
 * composer can offer, check and encode proposals to it, and the proposal page can rebuild them.
 */
export function useWithNqgAdapter<T extends DaoNetworkConfig>(config: T): T {
  const nqgAdapterContractId = useNqgAdapterAddress(config);
  return useMemo(
    () => (nqgAdapterContractId === config.nqgAdapterContractId ? config : { ...config, nqgAdapterContractId }),
    [config, nqgAdapterContractId]
  );
}

/** Earlier copies of NQG scores that counted, for a proposal to restore one. Null key without an active copy. */
export function useNqgCountedEpochs(
  config: Pick<DaoNetworkConfig, 'rpcUrl' | 'passphrase'>,
  address: string | null | undefined,
  activeId: number | null | undefined
) {
  return useSWR(
    address && activeId ? (['nqg-counted-epochs', address, activeId, config.rpcUrl, config.passphrase] as const) : null,
    ([, id, active, rpcUrl, networkPassphrase]) =>
      readNqgCountedEpochs({ rpcUrl, networkPassphrase, allowHttp: rpcUrl.startsWith('http://') }, id, active),
    { revalidateOnFocus: false }
  );
}

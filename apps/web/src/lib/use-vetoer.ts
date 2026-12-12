import { Client as GovernorClient } from '@builder-stellar/governor-bindings';
import useSWR from 'swr';

import type { DaoNetworkConfig } from '@/lib/dao-config';
import { isMissingVetoerFunction, type VetoerState } from '@/lib/vetoer';

type VetoerKey = readonly ['governor-vetoer', string, string, string];

const toSeconds = (value: bigint | number | null | undefined) =>
  value === null || value === undefined ? null : Number(value);

/**
 * Reads the vetoer, its end date and any pending vetoer, in parallel. Null when the Governor
 * predates the vetoer (it has no `vetoer` function): the tribe needs a Governor upgrade first.
 * Any other failure (the network, the RPC) is thrown, so it shows as an error, not as "no veto".
 */
async function fetchVetoer([, contractId, rpcUrl, passphrase]: VetoerKey): Promise<VetoerState | null> {
  const governor = new GovernorClient({
    contractId,
    rpcUrl,
    networkPassphrase: passphrase,
    allowHttp: rpcUrl.startsWith('http://')
  });
  const [vetoer, until, pending] = await Promise.allSettled([
    governor.vetoer(),
    governor.vetoer_until(),
    governor.pending_vetoer()
  ]);
  if (vetoer.status === 'rejected') {
    if (isMissingVetoerFunction(vetoer.reason)) return null;
    throw vetoer.reason;
  }
  if (until.status === 'rejected') throw until.reason;
  if (pending.status === 'rejected') throw pending.reason;
  const next = pending.value.result;
  return {
    vetoer: vetoer.value.result ?? null,
    until: toSeconds(until.value.result),
    pending: next ? { vetoer: next.vetoer, until: toSeconds(next.until) } : null
  };
}

/** The vetoer does not depend on who is viewing, so every viewer shares one cache entry. */
export function useVetoer(config: DaoNetworkConfig | null | undefined) {
  const key = config?.governorContractId
    ? (['governor-vetoer', config.governorContractId, config.rpcUrl, config.passphrase] as const satisfies VetoerKey)
    : null;
  return useSWR(key, fetchVetoer, { keepPreviousData: true });
}

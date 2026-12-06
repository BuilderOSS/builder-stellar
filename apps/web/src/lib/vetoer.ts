import { Client as GovernorClient } from '@builder-stellar/governor-bindings';
import useSWR from 'swr';

import { type DaoNetworkConfig, readSource } from '@/lib/dao-config';

/**
 * The Governor's optional vetoer (docs/SECURITY_MODEL.md, "Vetoer"): one address that may cancel
 * any proposal that has not run, until its end date (`vetoer_until`). The tribe names it by
 * proposal (the launch admin during setup), and the named address must accept the role.
 */
export type VetoerState = {
  /** The vetoer, or null when the tribe has none. */
  vetoer: string | null;
  /** Unix seconds from which the vetoer can no longer veto; null for no end date. */
  until: number | null;
  /** A vetoer the tribe named that has not accepted yet. */
  pending: { vetoer: string; until: number | null } | null;
};

type VetoerKey = readonly ['governor-vetoer', string, string, string, string];

const toSeconds = (value: bigint | number | null | undefined) =>
  value === null || value === undefined ? null : Number(value);

/**
 * Reads the vetoer, its end date and any pending vetoer. Null when the Governor predates the
 * vetoer (it has no `vetoer` function): the tribe needs a Governor upgrade first.
 */
async function fetchVetoer([, contractId, rpcUrl, passphrase, publicKey]: VetoerKey): Promise<VetoerState | null> {
  const governor = new GovernorClient({
    contractId,
    rpcUrl,
    networkPassphrase: passphrase,
    publicKey: readSource(publicKey)
  });
  let vetoer: string | null | undefined;
  try {
    vetoer = (await governor.vetoer()).result;
  } catch {
    return null;
  }
  const [until, pending] = await Promise.all([governor.vetoer_until(), governor.pending_vetoer()]);
  return {
    vetoer: vetoer ?? null,
    until: toSeconds(until.result),
    pending: pending.result ? { vetoer: pending.result.vetoer, until: toSeconds(pending.result.until) } : null
  };
}

export function useVetoer(config: DaoNetworkConfig, publicKey?: string) {
  const key = config.governorContractId
    ? ([
        'governor-vetoer',
        config.governorContractId,
        config.rpcUrl,
        config.passphrase,
        publicKey ?? ''
      ] as const satisfies VetoerKey)
    : null;
  return useSWR(key, fetchVetoer, { keepPreviousData: true });
}

/** Whether the vetoer's end date has passed at `nowMs`. No end date never passes. */
export function vetoerExpired(state: Pick<VetoerState, 'until'>, nowMs: number) {
  return state.until !== null && nowMs >= state.until * 1000;
}

/** Whether `address` can veto now: it is the vetoer and the end date has not passed. */
export function canVeto(state: VetoerState | null | undefined, address: string | undefined, nowMs: number) {
  return Boolean(state?.vetoer && address && state.vetoer === address && !vetoerExpired(state, nowMs));
}

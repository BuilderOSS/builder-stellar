'use client';

import { Client as GovernorClient } from '@builder-stellar/governor-bindings';
import useSWR from 'swr';

import type { DaoNetworkConfig } from '@/lib/dao-config';
import { type FastTrackState, fromContractFastTrack } from '@/lib/fast-track';
import { isMissingVetoerFunction } from '@/lib/vetoer';

/** The fast track's client read. Kept apart from lib/fast-track.ts so server code never reaches 'swr'. */
type FastTrackKey = readonly ['governor-fast-track', string, string, string];

/**
 * Reads the fast track and its effective values. Null when the Governor predates the fast track (it
 * has no `fast_track` function): the tribe needs a Governor upgrade first. Any other failure is
 * thrown, so it shows as an error, not as "off".
 */
async function fetchFastTrack([, contractId, rpcUrl, passphrase]: FastTrackKey): Promise<FastTrackState | null> {
  const governor = new GovernorClient({
    contractId,
    rpcUrl,
    networkPassphrase: passphrase,
    allowHttp: rpcUrl.startsWith('http://')
  });
  const [config, effective] = await Promise.allSettled([governor.fast_track(), governor.fast_track_effective()]);
  if (config.status === 'rejected') {
    if (isMissingVetoerFunction(config.reason)) return null;
    throw config.reason;
  }
  if (effective.status === 'rejected') throw effective.reason;
  const set = config.value.result;
  const now = effective.value.result;
  return {
    config: set ? fromContractFastTrack(set) : null,
    effective: now ? fromContractFastTrack(now) : null
  };
}

/** The fast track does not depend on who is viewing, so every viewer shares one cache entry. */
export function useFastTrack(config: DaoNetworkConfig) {
  const key = config.governorContractId
    ? ([
        'governor-fast-track',
        config.governorContractId,
        config.rpcUrl,
        config.passphrase
      ] as const satisfies FastTrackKey)
    : null;
  return useSWR(key, fetchFastTrack, { keepPreviousData: true });
}

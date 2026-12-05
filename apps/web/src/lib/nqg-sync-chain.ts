'use client';

import { contract } from '@stellar/stellar-sdk';

import { sendAndConfirm, walletClientOptions } from '@/lib/minter/direct';
import { epochActivatesAt, NQG_ERR, type SyncApi, variant } from '@/lib/nqg-sync';
import { adapterSyncApi, type ChainConfig, readOptions, type SpecClient } from '@/lib/nqg-sync-api';

export {
  canRestage,
  contractErrorCode,
  mapEntries,
  MAX_HOLDER_CHECK,
  probeCall,
  readHoldersAndScores
} from '@/lib/nqg-sync-api';

type Config = ChainConfig;

/**
 * The adapter's sync calls, signed by `address` (the founder) and confirmed before they return. Without
 * an address it only reads: for showing where a sync stands. `restages` reports `canRestage`.
 */
export async function nqgSyncApi(
  config: Config,
  address: string | null,
  adapter: string
): Promise<SyncApi & { restages: boolean }> {
  const options = address
    ? walletClientOptions(config, address, adapter)
    : { ...readOptions(config), contractId: adapter };
  const client = (await contract.Client.from(options)) as SpecClient;
  return adapterSyncApi(client, (assembled) => sendAndConfirm(assembled, config.rpcUrl));
}

/** Where bringing scores in stands, read without signing. */
export type SyncStatus = {
  /** A copy in progress: its epoch, and when it can count once fully copied (null while still copying). */
  pending: { id: number; activatesAt: number | null } | null;
  /** NQG has no round newer than the one that counts, so there is nothing to bring in. */
  upToDate: boolean;
  /** The adapter lets anyone copy the counted round again before launch (`canRestage`). */
  canRestage: boolean;
};

export async function readSyncStatus(config: Config, adapter: string): Promise<SyncStatus> {
  const api = await nqgSyncApi(config, null, adapter);
  const id = await api.pendingEpoch();
  if (id !== null) {
    const epoch = await api.epoch(id);
    const activatesAt =
      variant(epoch.state) === 'Staged' ? await epochActivatesAt(epoch, () => api.activationDelay()) : null;
    return { pending: { id, activatesAt }, upToDate: false, canRestage: api.restages };
  }
  const probe = await api.probe('open_epoch', { restage: false });
  return {
    pending: null,
    upToDate: !probe.ok && probe.code === NQG_ERR.RoundNotNewer,
    canRestage: api.restages
  };
}

'use client';

import { contract } from '@stellar/stellar-sdk';

import { sendAndConfirm, walletClientOptions } from '@/lib/minter/direct';
import { readNqgAdapter, readNqgEpochs } from '@/lib/nqg';
import { epochActivatesAt, NQG_ERR, type SyncApi, variant } from '@/lib/nqg-sync';
import { adapterSyncApi, type ChainConfig, probeCall, readOptions, type SpecClient } from '@/lib/nqg-sync-api';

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
  /**
   * NQG's current round when it is newer than the round that counts and still refused: the tribe
   * dropped it by a vote, and a 0.7.0 vote source won't copy it again until NQG publishes a newer
   * round (NQG-01). Null otherwise.
   */
  droppedRound: number | null;
};

/**
 * The round a vote dropped, from NQG's current round and the round that counts, once `open_epoch`
 * has refused to copy (`RoundNotNewer`): a refused round that is newer than the one counting was
 * rejected, not already counted. Null when either is unknown or NQG has nothing newer.
 */
export function droppedRound(nqgRound: number | null, activeRound: number | null): number | null {
  if (nqgRound === null) return null;
  return activeRound === null || nqgRound > activeRound ? nqgRound : null;
}

/** NQG's current round and the round that counts now, for `droppedRound`. Nulls when they can't be read. */
async function readRounds(config: Config, adapter: string) {
  try {
    const options = readOptions(config);
    const [info, epochs] = await Promise.all([readNqgAdapter(options, adapter), readNqgEpochs(options, adapter)]);
    if (!info) return { nqgRound: null, activeRound: null };
    const nqg = (await contract.Client.from({ ...options, contractId: info.source })) as SpecClient;
    const current = await probeCall(nqg, 'get_current_round');
    return {
      nqgRound: current.ok ? Number(current.value) : null,
      activeRound: epochs?.active?.round ?? null
    };
  } catch {
    return { nqgRound: null, activeRound: null };
  }
}

export async function readSyncStatus(config: Config, adapter: string): Promise<SyncStatus> {
  const api = await nqgSyncApi(config, null, adapter);
  const id = await api.pendingEpoch();
  if (id !== null) {
    const epoch = await api.epoch(id);
    const activatesAt =
      variant(epoch.state) === 'Staged' ? await epochActivatesAt(epoch, () => api.activationDelay()) : null;
    return { pending: { id, activatesAt }, upToDate: false, canRestage: api.restages, droppedRound: null };
  }
  // Read the rounds before the probe: if NQG publishes a round in between, the probe passes (not up
  // to date), so a round read here is never newer than the one the probe refused.
  const rounds = await readRounds(config, adapter);
  const probe = await api.probe('open_epoch', { restage: false });
  const upToDate = !probe.ok && probe.code === NQG_ERR.RoundNotNewer;
  const dropped = upToDate ? droppedRound(rounds.nqgRound, rounds.activeRound) : null;
  return { pending: null, upToDate, canRestage: api.restages, droppedRound: dropped };
}

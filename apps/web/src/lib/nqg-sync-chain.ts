'use client';

import { Client as TokenClient } from '@builder-stellar/token-bindings';
import { contract } from '@stellar/stellar-sdk';

import type { DaoNetworkConfig } from '@/lib/dao-config';
import { sendAndConfirm, walletClientOptions } from '@/lib/minter/direct';
import type { EpochView, Probe, SyncApi } from '@/lib/nqg-sync';

type Config = Pick<DaoNetworkConfig, 'name' | 'rpcUrl' | 'passphrase'>;
type Assembled = contract.AssembledTransaction<unknown>;
type SpecClient = contract.Client & Record<string, (args?: Record<string, unknown>) => Promise<Assembled>>;

/** A contract error's code. The SDK reports a spec client's errors by their doc text, so map it back. */
export function contractErrorCode(client: Pick<contract.Client, 'spec'>, error: unknown): number | null {
  const message =
    (error as { error?: { message?: unknown } })?.error?.message ?? (error instanceof Error ? error.message : error);
  const text = String(message ?? '');
  const numbered = text.match(/Error\(Contract, #(\d+)\)/);
  if (numbered) return Number(numbered[1]);
  const found = client.spec.errorCases().find((entry) => entry.doc.toString() === text);
  return found ? Number(found.value) : null;
}

/** Simulate one call: its value, or its contract error code (null when the failure isn't a contract error). */
export async function probeCall(client: SpecClient, method: string, args?: Record<string, unknown>): Promise<Probe> {
  try {
    const result = (await client[method]!(args)).result as unknown;
    const wrapped = result as { isErr?: () => boolean; unwrap?: () => unknown; error?: unknown };
    if (typeof wrapped?.isErr === 'function' && wrapped.isErr())
      return { ok: false, code: contractErrorCode(client, wrapped), text: errorText(wrapped.error) };
    return { ok: true, value: typeof wrapped?.unwrap === 'function' ? wrapped.unwrap() : result };
  } catch (error) {
    return { ok: false, code: contractErrorCode(client, error), text: error instanceof Error ? error.message : '' };
  }
}

/**
 * The adapter's sync calls, signed by `address` (the founder) and confirmed before they return. Without
 * an address it only reads: for showing where a sync stands.
 */
export async function nqgSyncApi(config: Config, address: string | null, adapter: string): Promise<SyncApi> {
  const options = address
    ? walletClientOptions(config, address, adapter)
    : { ...readOptions(config), contractId: adapter };
  const client = (await contract.Client.from(options)) as SpecClient;
  const read = async (method: string, args?: Record<string, unknown>) => {
    const probe = await probeCall(client, method, args);
    if (!probe.ok) throw new Error(`Couldn't read the vote source (${method}). Try again in a moment.`);
    return probe.value;
  };
  return {
    pendingEpoch: async () => {
      const id = await read('pending_epoch');
      return id == null ? null : Number(id);
    },
    epoch: async (id) => (await read('epoch', { id })) as EpochView,
    activationDelay: async () => Number(((await read('config')) as { activation_delay: bigint }).activation_delay),
    probe: (method, args) => probeCall(client, method, args),
    send: async (method, args) => {
      const assembled = await client[method]!(args);
      const result = assembled.result as { unwrap?: () => unknown } | unknown;
      const value =
        result && typeof (result as { unwrap?: unknown }).unwrap === 'function'
          ? (result as { unwrap: () => unknown }).unwrap()
          : result;
      await sendAndConfirm(assembled, config.rpcUrl);
      return value;
    }
  };
}

/** The tribe's membership holders and NQG's current scores, for the "is anyone scored?" check. */
export async function readHoldersAndScores(config: Config, token: string, nqgSource: string) {
  const options = readOptions(config);
  const tokenClient = new TokenClient({ ...options, contractId: token });
  const minted = Number((await tokenClient.minted()).result);
  const owners = await Promise.all(
    Array.from({ length: minted }, async (_, id) => (await tokenClient.owner_of({ token_id: id })).result)
  );
  const nqg = (await contract.Client.from({ ...options, contractId: nqgSource })) as SpecClient;
  const powers = await probeCall(nqg, 'get_voting_powers');
  const scores = new Map<string, bigint>();
  if (powers.ok) {
    const entries = mapEntries(powers.value);
    for (const [account, score] of entries) scores.set(String(account), BigInt(score as bigint));
  }
  return { holders: new Set(owners), scores, published: powers.ok };
}

function readOptions(config: Config) {
  return {
    rpcUrl: config.rpcUrl,
    networkPassphrase: config.passphrase,
    allowHttp: config.rpcUrl.startsWith('http://')
  };
}

/** A contract map as decoded by a spec client: a Map, an array of [key, value] pairs, or an object. */
export function mapEntries(value: unknown): Array<[unknown, unknown]> {
  if (value instanceof Map) return [...value.entries()];
  if (Array.isArray(value)) return value.filter((pair): pair is [unknown, unknown] => Array.isArray(pair));
  return value && typeof value === 'object' ? Object.entries(value) : [];
}

function errorText(error: unknown): string {
  const message = (error as { message?: unknown })?.message;
  return typeof message === 'string' ? message : String(error ?? '');
}

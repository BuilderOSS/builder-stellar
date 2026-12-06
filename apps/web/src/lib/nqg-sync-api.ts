import { Client as TokenClient } from '@builder-stellar/token-bindings';
import { contract } from '@stellar/stellar-sdk';

import type { DaoNetworkConfig } from '@/lib/dao-config';
import type { EpochView, Probe, SyncApi } from '@/lib/nqg-sync';

/**
 * The adapter's sync calls over a spec client, shared by the browser (`nqgSyncApi`, the founder's wallet
 * signs) and the server keeper (`keeperSyncApi`, the renewal payer signs). Nothing here signs: the caller
 * builds the client with its own signer and passes how a call is submitted and confirmed.
 */

export type ChainConfig = Pick<DaoNetworkConfig, 'name' | 'rpcUrl' | 'passphrase'>;
type Assembled = contract.AssembledTransaction<unknown>;
export type SpecClient = contract.Client & Record<string, (args?: Record<string, unknown>) => Promise<Assembled>>;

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
  // An adapter deployed before `method` existed has no such function in its spec (see isMissingFunction).
  if (typeof client[method] !== 'function')
    return { ok: false, code: null, text: `function ${method} not found in the contract spec` };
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
 * Whether the adapter has the current restage rule: before launch, with nothing pending, anyone may
 * copy the round that already counts again (`open_epoch(true)`). Adapters from before that rule lack
 * `prune` and `checkpoint_count`, which shipped with it, so their spec is the tell.
 */
export function canRestage(client: object): boolean {
  const calls = client as Record<string, unknown>;
  return typeof calls.prune === 'function' && typeof calls.checkpoint_count === 'function';
}

/**
 * The sync calls over `client`. `submit` signs, sends and confirms an assembled call; it runs only after
 * the simulated result is unwrapped, so a call the contract refuses in simulation is never signed.
 */
export function adapterSyncApi(
  client: SpecClient,
  submit: (assembled: Assembled) => Promise<unknown>
): SyncApi & { restages: boolean } {
  const read = async (method: string, args?: Record<string, unknown>) => {
    const probe = await probeCall(client, method, args);
    if (!probe.ok) throw new Error(`Couldn't read the vote source (${method}). Try again in a moment.`);
    return probe.value;
  };
  return {
    restages: canRestage(client),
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
      await submit(assembled);
      return value;
    }
  };
}

/** Above this many tokens the "is anyone scored?" check is skipped: it reads every token's owner. */
export const MAX_HOLDER_CHECK = 200;

/**
 * The tribe's membership holders and NQG's current scores, for the "is anyone scored?" check. Null
 * when the tribe has more than `MAX_HOLDER_CHECK` tokens (a tribe that size is not empty of scores
 * in practice, and the check would take hundreds of reads).
 */
export async function readHoldersAndScores(config: ChainConfig, token: string, nqgSource: string) {
  const options = readOptions(config);
  const tokenClient = new TokenClient({ ...options, contractId: token });
  const minted = Number((await tokenClient.minted()).result);
  if (minted > MAX_HOLDER_CHECK) return null;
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

/** Client options for reads that sign nothing. */
export function readOptions(config: Pick<ChainConfig, 'rpcUrl' | 'passphrase'>) {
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

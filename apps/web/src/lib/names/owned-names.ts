import { Address, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';

import { SOROBAN_DOMAINS } from '@/config/names';
import { cached, invalidateCached } from '@/lib/server-cache';

// Address → `.xlm` name, read straight from the Soroban Domains contracts on mainnet.
//
// The registry keeps names by node (a hash of the name) and its reverse registrar still points at
// the retired V1 registry, so there is no address → name read. The name NFT fills the gap: each
// token stores its name's node (`TokenNode`), and the record at that node holds the name. The NFT
// keeps no list of the tokens an address holds, so the first lookup for an address reads the owner
// of every token (a few hundred, in batches) and later lookups only check the one name found then.
//
// A name is shown for an address only when the address owns its NFT and the name points to it:
// anyone can point a name they own at someone else's address, so pointing alone proves nothing.

/** The name shown for an address, and its NFT token, which the client keeps to check it next time. */
export type AddressName = { name: string; tokenId: number };

/** What `GET /api/names/owner` returns: the name to show for the address, or null for none. */
export type AddressNameResponse = { name: AddressName | null };

/** What `GET /api/names/chosen` returns: the signed-in account's names, oldest first, and the one shown. */
export type ChosenNamesResponse = { names: AddressName[]; shown: number | null };

export type LedgerReader = Pick<rpc.Server, 'getLedgerEntries'>;

/** How long the token owners are kept. A changed balance refreshes them sooner (`namesOwnedBy`). */
export const OWNERS_CACHE_MS = 60 * 60_000;
/** A refresh forced by a changed balance waits this long after the last one, so a mismatch can't loop. */
const MIN_REFRESH_MS = 30_000;
/** RPC servers accept up to 200 keys in one getLedgerEntries call. */
const KEYS_PER_CALL = 200;

const variant = (name: string, ...args: xdr.ScVal[]) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name), ...args]);

function dataKey(contract: string, key: xdr.ScVal) {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      key,
      durability: xdr.ContractDataDurability.persistent
    })
  );
}

const instanceKey = (contract: string) => dataKey(contract, xdr.ScVal.scvLedgerKeyContractInstance());
// Storage keys of the name NFT (contracts/non-fungible-domain/src/storage.rs) and the registry.
const ownerKey = (tokenId: number) => dataKey(SOROBAN_DOMAINS.nameNft, variant('Owner', xdr.ScVal.scvU32(tokenId)));
const tokenNodeKey = (tokenId: number) =>
  dataKey(SOROBAN_DOMAINS.nameNft, variant('TokenNode', xdr.ScVal.scvU32(tokenId)));
const balanceKey = (address: string) =>
  dataKey(SOROBAN_DOMAINS.nameNft, variant('Balance', new Address(address).toScVal()));
const domainKey = (node: Uint8Array) =>
  dataKey(SOROBAN_DOMAINS.registry, variant('Domain', xdr.ScVal.scvBytes(Buffer.from(node))));

const keyId = (key: xdr.LedgerKey) => key.toXDR('base64');

/**
 * Read many ledger entries, 200 keys per call. Returns each entry's value by its key's XDR; a key
 * with no entry (a burned token, an address with no balance yet) is simply absent.
 */
async function readEntries(server: LedgerReader, keys: xdr.LedgerKey[]): Promise<Map<string, xdr.ScVal>> {
  const values = new Map<string, xdr.ScVal>();
  for (let start = 0; start < keys.length; start += KEYS_PER_CALL) {
    const { entries } = await server.getLedgerEntries(...keys.slice(start, start + KEYS_PER_CALL));
    for (const entry of entries) {
      if (entry.val.type === 'contractData') values.set(keyId(entry.key), entry.val.contractData.val);
    }
  }
  return values;
}

type DomainRecord = { name: string; address: string; tokenId: number; expiresAt: number };

function domainRecord(value: xdr.ScVal | undefined): DomainRecord | null {
  if (!value) return null;
  const record = scValToNative(value) as {
    address?: unknown;
    domain?: Uint8Array;
    tld?: Uint8Array;
    token_id?: unknown;
    exp_date?: unknown;
  };
  if (typeof record.address !== 'string' || !record.domain || !record.tld) return null;
  return {
    name: `${Buffer.from(record.domain).toString()}.${Buffer.from(record.tld).toString()}`,
    address: record.address,
    tokenId: Number(record.token_id),
    expiresAt: Number(record.exp_date) * 1000
  };
}

/** Whether `record` is the live record of `tokenId` and points to `address`. */
function showsFor(record: DomainRecord | null, tokenId: number, address: string, now: number): record is DomainRecord {
  return !!record && record.tokenId === tokenId && record.address === address && record.expiresAt > now;
}

// A token's node never changes once minted, so it is kept for the life of the process.
const tokenNodes = new Map<number, Uint8Array>();

async function nodesOf(server: LedgerReader, tokenIds: number[]): Promise<Map<number, Uint8Array>> {
  const missing = tokenIds.filter((id) => !tokenNodes.has(id));
  if (missing.length) {
    const values = await readEntries(server, missing.map(tokenNodeKey));
    for (const id of missing) {
      const value = values.get(keyId(tokenNodeKey(id)));
      if (value) tokenNodes.set(id, Uint8Array.from(scValToNative(value) as Uint8Array));
    }
  }
  return new Map(tokenIds.flatMap((id) => (tokenNodes.has(id) ? [[id, tokenNodes.get(id)!] as const] : [])));
}

/** The live records of `tokenIds` that show for `address`, oldest token first. */
async function namesAmong(server: LedgerReader, address: string, tokenIds: number[]): Promise<AddressName[]> {
  const nodes = await nodesOf(server, tokenIds);
  const values = await readEntries(server, [...nodes.values()].map(domainKey));
  const now = Date.now();
  return [...nodes]
    .map(([tokenId, node]) => ({ tokenId, record: domainRecord(values.get(keyId(domainKey(node)))) }))
    .filter(({ tokenId, record }) => showsFor(record, tokenId, address, now))
    .map(({ tokenId, record }) => ({ name: record!.name, tokenId }))
    .sort((a, b) => a.tokenId - b.tokenId);
}

type Owners = { byToken: Map<number, string>; readAt: number };

/** The owner of every name NFT, read up to the registry's `Index` (the last token minted). */
async function readOwners(server: LedgerReader): Promise<Owners> {
  const instance = (await readEntries(server, [instanceKey(SOROBAN_DOMAINS.registry)])).get(
    keyId(instanceKey(SOROBAN_DOMAINS.registry))
  );
  if (!instance || instance.type !== 'scvContractInstance')
    throw new Error('Soroban Domains registry could not be read');
  const indexKey = variant('Index').toXDR('base64');
  const index = (instance.instance.storage ?? []).find((item) => item.key.toXDR('base64') === indexKey);
  if (!index) throw new Error('Soroban Domains registry has no token index');
  const last = Number(scValToNative(index.val));

  const ids = Array.from({ length: last + 1 }, (_, id) => id);
  const values = await readEntries(server, ids.map(ownerKey));
  const byToken = new Map<number, string>();
  for (const id of ids) {
    const value = values.get(keyId(ownerKey(id)));
    if (value) byToken.set(id, scValToNative(value) as string);
  }
  return { byToken, readAt: Date.now() };
}

const OWNERS_KEY = 'names:owners';
const owners = (server: LedgerReader) => cached(OWNERS_KEY, OWNERS_CACHE_MS, () => readOwners(server));
const ownedBy = (all: Owners, address: string) =>
  [...all.byToken].flatMap(([tokenId, owner]) => (owner === address ? [tokenId] : []));

/**
 * Every name that shows for `address`, oldest token first. The address's live NFT balance says
 * whether the cached owners are current for it; when they disagree (it bought, sold or burned a
 * name since), the owners are read again before answering.
 */
export async function namesOwnedBy(address: string, server: LedgerReader = defaultServer()): Promise<AddressName[]> {
  const balanceValue = (await readEntries(server, [balanceKey(address)])).get(keyId(balanceKey(address)));
  const balance = balanceValue ? Number(scValToNative(balanceValue)) : 0;
  if (balance === 0) return [];

  let all = await owners(server);
  if (ownedBy(all, address).length !== balance && Date.now() - all.readAt > MIN_REFRESH_MS) {
    invalidateCached(OWNERS_KEY);
    all = await owners(server);
  }
  return namesAmong(server, address, ownedBy(all, address));
}

/**
 * Whether the name on `tokenId` still shows for `address`: the address still owns the token, and
 * its name still points there and has not expired. One or two reads, never the owner scan.
 */
export async function checkName(
  address: string,
  tokenId: number,
  server: LedgerReader = defaultServer()
): Promise<AddressName | null> {
  const owner = (await readEntries(server, [ownerKey(tokenId)])).get(keyId(ownerKey(tokenId)));
  if (!owner || scValToNative(owner) !== address) return null;
  const [name] = await namesAmong(server, address, [tokenId]);
  return name ?? null;
}

/**
 * The name to show for `address`. `preferred` are tokens to try first, in order (the account's
 * chosen name, then the one shown last time); each is kept only while it still holds. Otherwise
 * the oldest name is found.
 */
export async function nameForAddress(
  address: string,
  preferred: readonly number[] = [],
  server: LedgerReader = defaultServer()
): Promise<AddressName | null> {
  for (const tokenId of new Set(preferred)) {
    const kept = await checkName(address, tokenId, server);
    if (kept) return kept;
  }
  const [oldest] = await namesOwnedBy(address, server);
  return oldest ?? null;
}

function defaultServer(): LedgerReader {
  return new rpc.Server(SOROBAN_DOMAINS.network.rpcUrl);
}

/** Test hook: forget the token nodes kept for the life of the process. */
export function resetOwnedNamesForTests() {
  tokenNodes.clear();
}

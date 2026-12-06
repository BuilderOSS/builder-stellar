import { Address, nativeToScVal, rpc, xdr } from '@stellar/stellar-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SOROBAN_DOMAINS } from '@/config/names';
import { clearServerCache } from '@/lib/server-cache';

import { checkName, nameForAddress, namesOwnedBy, resetOwnedNamesForTests } from './owned-names';

const ME = 'GCLGEIQB4RCG63LSIBSHQ6T67YICWKTHSORNHVXHFVVGXISZU3MQU6CO';
const OTHER = 'GBGFEZ5QZFLQJTTCQUYWTJBGZN6QEVFF57F3LVD2MF7MRYWUNKFBJWIV';
const NOW = Date.UTC(2026, 11, 4);
const NEXT_YEAR = NOW / 1000 + 365 * 86_400;

const variant = (name: string, ...args: xdr.ScVal[]) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name), ...args]);
const key = (contract: string, scKey: xdr.ScVal) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      key: scKey,
      durability: xdr.ContractDataDurability.persistent
    })
  ).toXDR('base64');

type Token = { owner?: string; name: string; pointsTo: string; expiresAt?: number; recordTokenId?: number };

/**
 * A fake ledger holding the registry's token index, and for each token its owner, its node and
 * the record at that node. Counts the getLedgerEntries calls.
 */
function ledger(tokens: Record<number, Token>, balances: Record<string, number>) {
  const entries = new Map<string, xdr.ScVal>();
  const ids = Object.keys(tokens).map(Number);
  entries.set(key(SOROBAN_DOMAINS.registry, xdr.ScVal.scvLedgerKeyContractInstance()), {
    type: 'scvContractInstance',
    instance: { storage: [{ key: variant('Index'), val: xdr.ScVal.scvU32(Math.max(...ids)) }] }
  } as unknown as xdr.ScVal);
  for (const [address, balance] of Object.entries(balances)) {
    entries.set(
      key(SOROBAN_DOMAINS.nameNft, variant('Balance', new Address(address).toScVal())),
      xdr.ScVal.scvU32(balance)
    );
  }
  for (const id of ids) {
    const token = tokens[id];
    const node = Buffer.alloc(32, id);
    if (token.owner) {
      entries.set(
        key(SOROBAN_DOMAINS.nameNft, variant('Owner', xdr.ScVal.scvU32(id))),
        new Address(token.owner).toScVal()
      );
    }
    entries.set(key(SOROBAN_DOMAINS.nameNft, variant('TokenNode', xdr.ScVal.scvU32(id))), xdr.ScVal.scvBytes(node));
    const [label, tld] = token.name.split('.');
    entries.set(
      key(SOROBAN_DOMAINS.registry, variant('Domain', xdr.ScVal.scvBytes(node))),
      nativeToScVal(
        {
          address: new Address(token.pointsTo),
          domain: Buffer.from(label),
          tld: Buffer.from(tld),
          token_id: token.recordTokenId ?? id,
          exp_date: BigInt(token.expiresAt ?? NEXT_YEAR)
        },
        { type: { token_id: ['symbol', 'u32'], exp_date: ['symbol', 'u64'] } }
      )
    );
  }

  const server = {
    calls: 0,
    async getLedgerEntries(...keys: xdr.LedgerKey[]) {
      server.calls += 1;
      return {
        latestLedger: 1,
        entries: keys.flatMap((ledgerKey) => {
          const val = entries.get(ledgerKey.toXDR('base64'));
          return val ? [{ key: ledgerKey, val: { type: 'contractData', contractData: { val } } }] : [];
        })
      } as unknown as rpc.Api.GetLedgerEntriesResponse;
    }
  };
  return server;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  clearServerCache();
  resetOwnedNamesForTests();
});
afterEach(() => vi.useRealTimers());

describe('checkName', () => {
  it('keeps a name the address owns and that points to it', async () => {
    const server = ledger({ 399: { owner: ME, name: 'onetree.xlm', pointsTo: ME } }, {});
    await expect(checkName(ME, 399, server)).resolves.toEqual({ name: 'onetree.xlm', tokenId: 399 });
    // The owner, then the node and the record: never the owner scan.
    expect(server.calls).toBe(3);
  });

  it('drops a name the address sold, in one read', async () => {
    const server = ledger({ 399: { owner: OTHER, name: 'onetree.xlm', pointsTo: ME } }, {});
    await expect(checkName(ME, 399, server)).resolves.toBeNull();
    expect(server.calls).toBe(1);
  });

  it('drops a name pointed elsewhere, expired, or re-registered on another token', async () => {
    const server = ledger(
      {
        1: { owner: ME, name: 'moved.xlm', pointsTo: OTHER },
        2: { owner: ME, name: 'lapsed.xlm', pointsTo: ME, expiresAt: NOW / 1000 - 1 },
        3: { owner: ME, name: 'reissued.xlm', pointsTo: ME, recordTokenId: 9 }
      },
      {}
    );
    for (const id of [1, 2, 3]) await expect(checkName(ME, id, server)).resolves.toBeNull();
  });

  it('ignores a token that does not exist', async () => {
    const server = ledger({ 1: { name: 'burned.xlm', pointsTo: ME } }, {});
    await expect(checkName(ME, 1, server)).resolves.toBeNull();
    await expect(checkName(ME, 77, server)).resolves.toBeNull();
  });
});

describe('namesOwnedBy', () => {
  it('stops at an empty balance, in one read', async () => {
    const server = ledger({ 1: { owner: OTHER, name: 'other.xlm', pointsTo: OTHER } }, {});
    await expect(namesOwnedBy(ME, server)).resolves.toEqual([]);
    expect(server.calls).toBe(1);
  });

  it('lists the names the address owns and that point to it, oldest first', async () => {
    const server = ledger(
      {
        1: { owner: OTHER, name: 'spoof.xlm', pointsTo: ME },
        2: { name: 'burned.xlm', pointsTo: ME },
        5: { owner: ME, name: 'newer.xlm', pointsTo: ME },
        3: { owner: ME, name: 'older.xlm', pointsTo: ME },
        4: { owner: ME, name: 'lent.xlm', pointsTo: OTHER }
      },
      { [ME]: 3 }
    );
    await expect(namesOwnedBy(ME, server)).resolves.toEqual([
      { name: 'older.xlm', tokenId: 3 },
      { name: 'newer.xlm', tokenId: 5 }
    ]);
  });

  it('reads the owners again once a changed balance says they are out of date', async () => {
    const before = ledger({ 1: { owner: OTHER, name: 'other.xlm', pointsTo: OTHER } }, { [OTHER]: 1 });
    await namesOwnedBy(OTHER, before);

    // Later, ME buys a name: the cached owners still say ME owns nothing.
    vi.setSystemTime(NOW + 60_000);
    const after = ledger(
      { 1: { owner: OTHER, name: 'other.xlm', pointsTo: OTHER }, 2: { owner: ME, name: 'fresh.xlm', pointsTo: ME } },
      { [OTHER]: 1, [ME]: 1 }
    );
    await expect(namesOwnedBy(ME, after)).resolves.toEqual([{ name: 'fresh.xlm', tokenId: 2 }]);
  });

  it('does not read the owners again within moments of the last read', async () => {
    const server = ledger({ 1: { owner: OTHER, name: 'other.xlm', pointsTo: OTHER } }, { [OTHER]: 1, [ME]: 1 });
    await namesOwnedBy(OTHER, server);
    const calls = server.calls;
    await expect(namesOwnedBy(ME, server)).resolves.toEqual([]);
    // The balance, then nothing to look up: no second scan.
    expect(server.calls - calls).toBe(1);
  });
});

describe('nameForAddress', () => {
  it('keeps the name shown last time while it still holds', async () => {
    const server = ledger(
      { 3: { owner: ME, name: 'older.xlm', pointsTo: ME }, 5: { owner: ME, name: 'chosen.xlm', pointsTo: ME } },
      { [ME]: 2 }
    );
    await expect(nameForAddress(ME, [5], server)).resolves.toEqual({ name: 'chosen.xlm', tokenId: 5 });
  });

  it('finds the oldest name when the one shown last time no longer holds', async () => {
    const server = ledger(
      { 3: { owner: ME, name: 'older.xlm', pointsTo: ME }, 5: { owner: OTHER, name: 'sold.xlm', pointsTo: OTHER } },
      { [ME]: 1, [OTHER]: 1 }
    );
    await expect(nameForAddress(ME, [5], server)).resolves.toEqual({ name: 'older.xlm', tokenId: 3 });
  });

  it('tries the chosen name before the one shown last time', async () => {
    const server = ledger(
      {
        3: { owner: ME, name: 'older.xlm', pointsTo: ME },
        5: { owner: ME, name: 'chosen.xlm', pointsTo: ME },
        6: { owner: OTHER, name: 'sold.xlm', pointsTo: OTHER }
      },
      { [ME]: 2, [OTHER]: 1 }
    );
    await expect(nameForAddress(ME, [5, 3], server)).resolves.toEqual({ name: 'chosen.xlm', tokenId: 5 });
    // A choice that no longer holds gives way to the next preference.
    await expect(nameForAddress(ME, [6, 5], server)).resolves.toEqual({ name: 'chosen.xlm', tokenId: 5 });
  });

  it('cannot be talked into another address’s name by its hint', async () => {
    const server = ledger({ 7: { owner: OTHER, name: 'theirs.xlm', pointsTo: OTHER } }, { [OTHER]: 1 });
    await expect(nameForAddress(ME, [7], server)).resolves.toBeNull();
  });
});

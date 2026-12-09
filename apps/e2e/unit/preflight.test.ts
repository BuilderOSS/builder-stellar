import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';

import { builtHashes, compareHashes, CONTRACTS, describeMismatch, fundIdentities } from '../src/preflight.ts';

const hashes = (value: string) => Object.fromEntries(CONTRACTS.map(({ name }) => [name, value]));

describe('compareHashes', () => {
  it('passes when every contract matches', () => {
    expect(compareHashes(hashes('aa'), hashes('aa'))).toEqual([]);
  });

  it('names each mismatch, including an unset implementation', () => {
    const onChain = { ...hashes('aa'), governor: 'old', minter: null };
    const mismatches = compareHashes(onChain, hashes('aa'));
    expect(mismatches).toEqual([
      { contract: 'governor', onChain: 'old', built: 'aa' },
      { contract: 'minter', onChain: null, built: 'aa' }
    ]);
    const message = describeMismatch({ status: 'mismatch', manager: 'CMAN', mismatches });
    expect(message).toMatch(/CMAN does not run this checkout's contracts/);
    expect(message).toMatch(/governor\s+on chain old/);
    expect(message).toMatch(/minter\s+on chain \(unset\)/);
  });
});

describe('builtHashes', () => {
  it('reads the published release hashes and refuses a missing file or contract', () => {
    const root = mkdtempSync(join(tmpdir(), 'preflight-'));
    try {
      expect(() => builtHashes(root)).toThrow(/hashes.json is missing/);
      mkdirSync(join(root, 'releases'));
      const contracts = Object.fromEntries(CONTRACTS.map(({ name }) => [name, { sha256: `${name}-hash`, bytes: 1 }]));
      writeFileSync(join(root, 'releases/hashes.json'), JSON.stringify({ contracts }));
      const built = builtHashes(root);
      expect(built.manager).toBe('manager-hash');
      expect(built.minter).toBe('minter-hash');
      expect(Object.keys(built)).toHaveLength(CONTRACTS.length);
      writeFileSync(join(root, 'releases/hashes.json'), JSON.stringify({ contracts: { manager: contracts.manager } }));
      expect(() => builtHashes(root)).toThrow(/no hash for token/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('fundIdentities', () => {
  const identity = (name: string) => {
    const keypair = Keypair.random();
    return { name, address: keypair.publicKey(), keypair };
  };

  it('creates missing accounts, tops up low ones, leaves funded ones, and logs no secrets', async () => {
    const fresh = identity('e2e-founder');
    const low = identity('e2e-member-a');
    const rich = identity('e2e-member-b');
    const balances = new Map<string, number | null>([
      [fresh.address, null],
      [low.address, 50],
      [rich.address, 9_000]
    ]);
    const friendbotted: string[] = [];
    const merged: string[] = [];
    const lines: string[] = [];
    const results = await fundIdentities([fresh, low, rich], {
      log: (line) => lines.push(line),
      deps: {
        balance: async (address) => (balances.has(address) ? (balances.get(address) as number | null) : 10_000),
        friendbot: async (address) => {
          friendbotted.push(address);
          if (balances.has(address)) balances.set(address, 10_000);
        },
        mergeInto: async (target) => {
          merged.push(target);
          balances.set(target, (balances.get(target) ?? 0) + 10_000);
        }
      }
    });
    expect(results.map((r) => r.action)).toEqual(['created', 'topped-up', 'ok']);
    expect(friendbotted[0]).toBe(fresh.address);
    expect(friendbotted).toHaveLength(2); // the fresh account and a throwaway donor
    expect(merged).toEqual([low.address]);
    const printed = lines.join('\n');
    for (const { keypair } of [fresh, low, rich]) expect(printed).not.toContain(keypair.secret());
    expect(printed).toContain(fresh.address);
  });
});

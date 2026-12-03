import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';

import { verifyClaimProof } from '@/lib/minter/proof';

import {
  buildAllowlistTree,
  gateFromChain,
  gateRefusal,
  gateToChain,
  isValidGate,
  parseAllowlistAddresses,
  verifyAllowlistTree
} from './gate';

const scope = { network: 'Test SDF Network ; September 2015', token: 'CTOKEN' };
const wallets = Array.from({ length: 5 }, () => Keypair.random().publicKey());

describe('sale gates', () => {
  it('round-trips each kind between the app and the bindings', () => {
    const root = 'ab'.repeat(32);
    for (const gate of [
      { kind: 'open' as const },
      { kind: 'holders' as const },
      { kind: 'allowlist' as const, root, treeUri: 'ipfs://bafyinvited' }
    ])
      expect(gateFromChain(gateToChain(gate))).toEqual(gate);
  });

  it('accepts only what the contracts accept', () => {
    expect(isValidGate({ kind: 'open' })).toBe(true);
    expect(isValidGate({ kind: 'allowlist', root: 'ab'.repeat(32), treeUri: 'ipfs://bafy' })).toBe(true);
    expect(isValidGate({ kind: 'allowlist', root: '00'.repeat(32), treeUri: 'ipfs://bafy' })).toBe(false);
    expect(isValidGate({ kind: 'allowlist', root: 'ab'.repeat(32), treeUri: 'https://example.org/list.json' })).toBe(
      false
    );
    expect(isValidGate({ kind: 'allowlist', root: 'ab'.repeat(32), treeUri: 'ipfs://' })).toBe(false);
    expect(isValidGate({ kind: 'allowlist', root: 'ab'.repeat(31), treeUri: 'ipfs://bafy' })).toBe(false);
  });

  it('builds an invite list whose proofs are claim proofs for (address, 1)', () => {
    const tree = buildAllowlistTree([...wallets, wallets[0]!], scope);
    expect(tree.kind).toBe('allowlist');
    expect(Object.keys(tree.claims)).toHaveLength(wallets.length);
    for (const wallet of wallets) {
      expect(tree.claims[wallet]!.amount).toBe('1');
      expect(verifyClaimProof(wallet, '1', tree.claims[wallet]!.proof, tree.merkleRoot)).toBe(true);
    }
  });

  it('verifies a published list against the root and refuses claim trees and other roots', () => {
    const tree = buildAllowlistTree(wallets, scope);
    const parsed = JSON.parse(JSON.stringify(tree));
    expect(verifyAllowlistTree(parsed, { ...scope, root: tree.merkleRoot }).merkleRoot).toBe(tree.merkleRoot);
    expect(() => verifyAllowlistTree({ ...parsed, kind: undefined }, { ...scope, root: tree.merkleRoot })).toThrow(
      /not an invite list/
    );
    expect(() => verifyAllowlistTree(parsed, { ...scope, root: 'cd'.repeat(32) })).toThrow(/root/);
    expect(() => verifyAllowlistTree(parsed, { ...scope, token: 'COTHER', root: tree.merkleRoot })).toThrow(
      /different tribe/
    );
  });

  it('reads pasted addresses one per line or separated by commas', () => {
    expect(parseAllowlistAddresses(`${wallets[0]}\n${wallets[1]}, ${wallets[2]};${wallets[0]}\n\n`)).toEqual(
      wallets.slice(0, 3)
    );
  });

  it('says plainly which door is closed', () => {
    expect(gateRefusal('holders', 'bid')).toBe('Bidding is open to members only. This wallet holds no membership.');
    expect(gateRefusal('allowlist', 'resale')).toBe(
      'Buying resales is open to invited wallets. This wallet is not on the list.'
    );
  });
});

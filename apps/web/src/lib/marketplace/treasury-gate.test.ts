import { describe, expect, it } from 'vitest';

import { gateRefusal } from '@/lib/sale-gates/gate';

import { treasuryBuyProof } from './treasury-gate';

const allowlist = { kind: 'allowlist' as const, root: 'a'.repeat(64), treeUri: 'ipfs://list' };

describe('treasuryBuyProof', () => {
  it('passes no proof through an open gate', () => {
    expect(treasuryBuyProof({ gate: { kind: 'open' }, admitted: true, proof: [], reason: null })).toEqual([]);
  });

  it("carries the Treasury's proof when it is on the invite list", () => {
    const proof = ['b'.repeat(64)];
    expect(treasuryBuyProof({ gate: allowlist, admitted: true, proof, reason: null })).toEqual(proof);
  });

  it('stops a Treasury that is not on the invite list, saying what to do', () => {
    expect(() =>
      treasuryBuyProof({ gate: allowlist, admitted: false, proof: [], reason: gateRefusal('allowlist', 'resale') })
    ).toThrow(/Treasury is not on the list/);
  });

  it('stops a Treasury with no membership behind Members only', () => {
    expect(() =>
      treasuryBuyProof({
        gate: { kind: 'holders' },
        admitted: false,
        proof: [],
        reason: gateRefusal('holders', 'resale')
      })
    ).toThrow(/Treasury holds no membership/);
  });

  it('passes on a list that could not be checked', () => {
    expect(() =>
      treasuryBuyProof({
        gate: allowlist,
        admitted: false,
        proof: [],
        reason: 'The published list is not an invite list.'
      })
    ).toThrow('The published list is not an invite list.');
  });
});

import { StrKey } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';

import { registerModuleHandler } from './module-actions';
import type { FormContext } from './types';

const contract = (byte: number) => StrKey.encodeContract(Buffer.alloc(32, byte));
const treasury = contract(1);
const moduleAddress = contract(2);
const context = { config: { treasuryContractId: treasury } } as unknown as FormContext;

// The Token refuses the Treasury as a module (TreasuryIsNotAModule) and an auction or market whose
// memberships would vote (InvalidKind), so the proposal is refused before it is made.
describe('registerModuleHandler.validate', () => {
  it('refuses the Treasury address', () => {
    const result = registerModuleHandler.validate({ kind: 'claims', address: treasury, nonVoting: true }, context);
    expect(result).toEqual({ valid: false, message: 'The Treasury can’t be registered as a module.' });
  });

  it.each(['auction', 'marketplace'] as const)('refuses %s with votes counted', (kind) => {
    const result = registerModuleHandler.validate({ kind, address: moduleAddress, nonVoting: false }, context);
    expect(result.valid).toBe(false);
    expect(result.valid ? '' : result.message).toContain('must hold memberships without votes');
    expect(registerModuleHandler.validate({ kind, address: moduleAddress, nonVoting: true }, context).valid).toBe(true);
  });

  it('accepts a claims module whose memberships vote', () => {
    expect(
      registerModuleHandler.validate({ kind: 'claims', address: moduleAddress, nonVoting: false }, context)
    ).toEqual({
      valid: true
    });
  });
});

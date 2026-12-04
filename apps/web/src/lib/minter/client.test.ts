import { describe, expect, it } from 'vitest';

import { assertClaimSimulation, LISTS_FROZEN, simulatedContractError } from './client';
import { LIST_PAUSED_MESSAGE } from './display';
import { ClaimError } from './identity';

type Tx = Parameters<typeof assertClaimSimulation>[0];
// A simulation the network refused with a contract error, as the RPC reports it.
const refused = (code: number) =>
  ({ simulation: { error: `HostError: Error(Contract, #${code})`, events: [], latestLedger: 1 } }) as unknown as Tx;

describe('a refused claim simulation', () => {
  it('reads the contract error code, and nothing from other failures', () => {
    expect(simulatedContractError(refused(LISTS_FROZEN))).toBe(7834);
    expect(
      simulatedContractError({ simulation: { error: 'resource limit exceeded', events: [] } } as never)
    ).toBeNull();
    expect(simulatedContractError({ simulation: undefined } as never)).toBeNull();
  });

  // A ClaimMinter with the drive freeze refuses claims on other lists; that is how the app learns
  // a list is paused (a drive on older ClaimMinter code takes them).
  it('says the list is paused when the ClaimMinter refuses with ListsFrozen', () => {
    let thrown: unknown;
    try {
      assertClaimSimulation(refused(LISTS_FROZEN));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ClaimError);
    expect((thrown as ClaimError).message).toBe(LIST_PAUSED_MESSAGE);
    expect((thrown as ClaimError).status).toBe(409);
  });

  it('keeps the general message for any other refusal', () => {
    expect(() => assertClaimSimulation(refused(7808))).toThrow('Claim simulation failed');
  });
});

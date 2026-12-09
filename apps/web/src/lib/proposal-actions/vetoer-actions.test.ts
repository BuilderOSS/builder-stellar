import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';

import { setVetoerHandler } from './vetoer-actions';

const config = { treasuryContractId: 'CTREASURY', governorContractId: 'CGOVERNOR' } as never;
const vetoer = Keypair.random().publicKey();
const inSeconds = (seconds: number) => String(Math.floor(Date.now() / 1000) + seconds);

describe('set-vetoer end date', () => {
  it('in Setup, asks only for an hour from now: the change runs when signed', () => {
    const context = { config, direct: true, proposalRunDelaySeconds: 0 } as never;
    expect(setVetoerHandler.validate({ mode: 'name', vetoer, until: inSeconds(1_800) }, context)).toMatchObject({
      valid: false,
      message: 'Choose a date at least an hour from now.'
    });
    expect(setVetoerHandler.validate({ mode: 'name', vetoer, until: inSeconds(7_200) }, context)).toEqual({
      valid: true
    });
  });

  it('in a proposal, needs a date after the proposal can run', () => {
    const context = { config, proposalRunDelaySeconds: 86_400 } as never;
    const result = setVetoerHandler.validate({ mode: 'name', vetoer, until: inSeconds(7_200) }, context);
    expect(result).toMatchObject({ valid: false });
    expect(result.valid ? '' : result.message).toMatch(/after this proposal can run/);
  });
});

import { nativeToScVal, StrKey, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';

import { failingAction, readExecutionFailure } from './proposal-execution-check';

const TOKEN = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const AUCTION = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';

/** A diagnostic event as the RPC returns it from a simulation. */
function diagnostic(topics: xdr.ScVal[]) {
  return xdr.DiagnosticEvent.fromXdr(
    new xdr.DiagnosticEvent({
      inSuccessfulContractCall: false,
      event: new xdr.ContractEvent({
        ext: xdr.ExtensionPoint.v0(),
        contractId: null,
        type: xdr.ContractEventType.diagnostic,
        body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data: nativeToScVal(null) }))
      })
    }).toXdr()
  );
}
const call = (contract: string, fn: string) =>
  diagnostic([
    nativeToScVal('fn_call', { type: 'symbol' }),
    nativeToScVal(StrKey.decodeContract(contract)),
    nativeToScVal(fn, { type: 'symbol' })
  ]);
const error = () => diagnostic([nativeToScVal('error', { type: 'symbol' })]);

describe('the check before Execute', () => {
  const targets = [TOKEN, AUCTION, TOKEN];
  const functions = ['set_delegation_gate', 'set_reserve_price', 'set_transfers_locked'];

  it('names the action that was running when the test run failed', () => {
    expect(
      failingAction(
        [call(TOKEN, 'set_delegation_gate'), call(AUCTION, 'set_reserve_price'), error()],
        targets,
        functions
      )
    ).toBe(1);
    expect(
      failingAction(
        [
          call(TOKEN, 'set_delegation_gate'),
          call(AUCTION, 'set_reserve_price'),
          call(TOKEN, 'set_transfers_locked'),
          error()
        ],
        targets,
        functions
      )
    ).toBe(2);
  });

  it('is not misled by calls an action makes inside other contracts', () => {
    // The auction reads the token while setting its price: not the third action.
    expect(
      failingAction(
        [call(TOKEN, 'set_delegation_gate'), call(AUCTION, 'set_reserve_price'), call(TOKEN, 'balance'), error()],
        targets,
        functions
      )
    ).toBe(1);
  });

  it('says nothing about which when no action call shows', () => {
    expect(failingAction([error()], targets, functions)).toBeNull();
  });

  it('gives the plain reason for a known contract error', () => {
    const failure = readExecutionFailure(
      'HostError: Error(Contract, #7217)',
      [call(TOKEN, 'set_delegation_gate'), error()],
      targets,
      functions
    );
    expect(failure).toMatchObject({ ok: false, code: 7217, actionIndex: 0 });
    expect(failure.ok ? '' : failure.reason).toMatch(/\S/);
    expect(readExecutionFailure('HostError: Error(Budget, ExceededLimit)', [], targets, functions)).toEqual({
      ok: false,
      code: null,
      actionIndex: null,
      reason: undefined
    });
  });
});

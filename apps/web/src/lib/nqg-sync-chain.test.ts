import { describe, expect, it } from 'vitest';

import { isMissingFunction } from './nqg-sync';
import { canRestage, contractErrorCode, droppedRound, mapEntries, probeCall } from './nqg-sync-chain';

// The SDK keeps a spec client's error cases by doc text; the code is mapped back from the spec.
const client = {
  spec: {
    errorCases: () => [
      { doc: 'The activation delay has not passed.', value: 7914 },
      { doc: 'NQG changed since the epoch opened.', value: 7909 }
    ]
  }
} as unknown as Parameters<typeof contractErrorCode>[0];

describe('contract error codes from a spec client', () => {
  it('reads the code from an Err’s doc text, or from a host error message', () => {
    expect(contractErrorCode(client, { error: { message: 'The activation delay has not passed.' } })).toBe(7914);
    expect(contractErrorCode(client, new Error('HostError: Error(Contract, #7909)'))).toBe(7909);
    expect(contractErrorCode(client, new Error('resource limit exceeded'))).toBeNull();
  });

  it('probes a call into a value, a contract error, or a non-contract failure', async () => {
    const calls = {
      ...client,
      ok: async () => ({ result: { isErr: () => false, unwrap: () => 3 } }),
      plain: async () => ({ result: 7 }),
      err: async () => ({
        result: { isErr: () => true, error: { message: 'NQG changed since the epoch opened.' } }
      }),
      big: async () => {
        throw new Error('resource limit exceeded');
      }
    } as unknown as Parameters<typeof probeCall>[0];
    expect(await probeCall(calls, 'ok')).toEqual({ ok: true, value: 3 });
    expect(await probeCall(calls, 'plain')).toEqual({ ok: true, value: 7 });
    expect(await probeCall(calls, 'err')).toMatchObject({ ok: false, code: 7909 });
    expect(await probeCall(calls, 'big')).toMatchObject({ ok: false, code: null });
  });

  it('reports a function the spec does not have as missing, not as a contract error', async () => {
    const probe = await probeCall(client as unknown as Parameters<typeof probeCall>[0], 'prune');
    expect(probe).toEqual({ ok: false, code: null, text: 'function prune not found in the contract spec' });
    expect(isMissingFunction(probe)).toBe(true);
  });
});

describe('mapEntries', () => {
  it('reads NQG’s score map however the spec client decoded it', () => {
    // A spec client decodes a contract Map as [key, value] pairs (seen on testnet).
    expect(mapEntries([['GA', 405n]])).toEqual([['GA', 405n]]);
    expect(mapEntries(new Map([['GB', 1n]]))).toEqual([['GB', 1n]]);
    expect(mapEntries({ GC: 2n })).toEqual([['GC', 2n]]);
    expect(mapEntries(undefined)).toEqual([]);
  });
});

describe('canRestage', () => {
  it('is true only for an adapter whose spec has prune and checkpoint_count', () => {
    const fn = async () => ({ result: 0 });
    expect(canRestage({ open_epoch: fn, prune: fn, checkpoint_count: fn })).toBe(true);
    expect(canRestage({ open_epoch: fn, prune: fn })).toBe(false);
    expect(canRestage({ open_epoch: fn })).toBe(false);
  });
});

describe('droppedRound', () => {
  it('names a refused round that is newer than the one counting: a vote dropped it', () => {
    expect(droppedRound(5, 4)).toBe(5);
    // Before any round counted, a refused round was dropped too.
    expect(droppedRound(1, null)).toBe(1);
  });

  it('is null when the round that counts is NQG’s latest, or a round can’t be read', () => {
    expect(droppedRound(4, 4)).toBeNull();
    expect(droppedRound(null, 4)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';

import { NO_PRIVATE_INTENT, openPrivateGates, privateIntentOf } from './launch-gates';

const open = { gate: { kind: 'open' as const }, legacy: false };
const holders = { gate: { kind: 'holders' as const }, legacy: false };

function record(token: string, auction: boolean, market: boolean) {
  return {
    deployment: {
      addresses: { token },
      configuration: {
        auction: { enabled: true, private: auction },
        marketplace: { enabled: true, private: market }
      }
    }
  };
}

describe('privateIntentOf', () => {
  it("reads the creator's choices for this tribe only", () => {
    const drafts = [record('COTHER', false, false), record('CDAO', true, false)];
    expect(privateIntentOf(drafts, 'CDAO')).toEqual({ bid: true, resale: false });
  });

  it('has no intent in a browser that did not create the tribe', () => {
    expect(privateIntentOf([record('COTHER', true, true)], 'CDAO')).toEqual(NO_PRIVATE_INTENT);
  });

  it('ignores a private choice on a module that was not created', () => {
    const draft = record('CDAO', true, true);
    draft.deployment.configuration.marketplace.enabled = false;
    expect(privateIntentOf([draft], 'CDAO')).toEqual({ bid: true, resale: false });
  });
});

describe('openPrivateGates', () => {
  it('blocks nothing for an open tribe', () => {
    expect(openPrivateGates(NO_PRIVATE_INTENT, undefined)).toEqual([]);
  });

  it('waits for the gates to be read', () => {
    expect(openPrivateGates({ bid: true, resale: false }, undefined)).toBeNull();
  });

  it('names each chosen gate that is still open', () => {
    expect(openPrivateGates({ bid: true, resale: true }, { bid: open, resale: holders })).toEqual(['bid']);
    expect(openPrivateGates({ bid: true, resale: true }, { bid: holders, resale: holders })).toEqual([]);
  });

  it('never blocks on a module that cannot be gated', () => {
    expect(openPrivateGates({ bid: true, resale: false }, { bid: { ...open, legacy: true } })).toEqual([]);
  });
});

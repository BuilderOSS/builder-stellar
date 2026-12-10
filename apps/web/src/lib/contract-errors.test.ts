import { describe, expect, it } from 'vitest';

import {
  contractForErrorCode,
  describeContractError,
  getContractErrorMessage,
  parseContractErrorCode
} from './contract-errors';

describe('contract error mapping', () => {
  it('never shows a contract enum name to the user', () => {
    for (let code = 4200; code < 8000; code++) {
      const message = getContractErrorMessage(undefined, code);
      if (message) expect(message, String(code)).not.toMatch(/\([A-Z][a-z]+[A-Z][A-Za-z]+\)/);
    }
  });

  it('parses Soroban host error text', () => {
    expect(parseContractErrorCode(new Error('HostError: Error(Contract, #7507)'))).toBe(7507);
    expect(parseContractErrorCode(new Error('something else'))).toBeNull();
  });

  it('maps the shared and per-contract codes', () => {
    expect(getContractErrorMessage(undefined, 7001)).toBe('The tribe has not launched yet.');
    expect(getContractErrorMessage('governor', 7507)).toContain('through the Treasury');
    expect(getContractErrorMessage('governor', 7508)).toContain('20');
    expect(getContractErrorMessage('treasury', 7602)).toContain('upgrade or migrate');
    expect(getContractErrorMessage('auction', 7416)).toContain('pending refund');
    expect(getContractErrorMessage('auction', 7417)).toContain('86,400');
    expect(getContractErrorMessage('marketplace', 7713)).toContain('paused');
    expect(getContractErrorMessage('marketplace', 7714)).toBeDefined();
    expect(getContractErrorMessage('manager', 7140)).toContain('assurance');
    expect(getContractErrorMessage('token', 7216)).toContain('locked');
    expect(getContractErrorMessage('marketplace', 7718)).toContain('allowance');
    expect(getContractErrorMessage('manager', 7123)).toContain('link');
    expect(getContractErrorMessage('metadata', 7308)).toContain('30');
    expect(getContractErrorMessage('token', 7205)).toContain('43');
    expect(getContractErrorMessage('minter', 7803)).toContain('43');
    expect(getContractErrorMessage('minter', 7810)).toBeTruthy();
    expect(getContractErrorMessage('governor', 7516)).toBeTruthy();
    expect(getContractErrorMessage('governor', 7517)).toBeTruthy();
    expect(getContractErrorMessage('treasury', 7606)).toBeTruthy();
    expect(getContractErrorMessage('governor', 7518)).toContain('finishing an upgrade');
    expect(getContractErrorMessage('treasury', 7607)).toContain('finishing an upgrade');
    expect(getContractErrorMessage('token', 7222)).toBeTruthy();
    expect(getContractErrorMessage('token', 7224)).toBeTruthy();
    expect(getContractErrorMessage('auction', 7419)).toBeTruthy();
    expect(getContractErrorMessage('auction', 7420)).toBeTruthy();
    expect(getContractErrorMessage('marketplace', 7728)).toBeTruthy();
    expect(getContractErrorMessage('marketplace', 7729)).toBeTruthy();
    for (const [contract, code] of [
      ['manager', 7147],
      ['token', 7223],
      ['metadata', 7320],
      ['auction', 7421],
      ['marketplace', 7730],
      ['minter', 7831]
    ] as const) {
      expect(getContractErrorMessage(contract, code)).toContain('finishing an upgrade');
    }
    expect(getContractErrorMessage('manager', 7148)).toBeTruthy();
  });

  it('drops retired codes and words the governor lifecycle codes accurately', () => {
    // Retired in contracts/token/src/error.rs and contracts/auction/src/error.rs; codes are never reused.
    expect(getContractErrorMessage(undefined, 7204)).toBeUndefined();
    expect(getContractErrorMessage(undefined, 7415)).toBeUndefined();
    expect(getContractErrorMessage('manager', 7130)).toContain('upgrade notice');
    expect(getContractErrorMessage('manager', 7143)).toBeTruthy();
    expect(getContractErrorMessage('manager', 7146)).toBeTruthy();
    // Queue raises 4206 (5006 before Governor 0.7.0) for an already-queued proposal too.
    for (const code of [4206, 5006]) expect(getContractErrorMessage('governor', code)).toContain('already queued');
    for (const code of [4209, 5009]) {
      expect(getContractErrorMessage('governor', code)).toBe(
        'Only the person who made a proposal can cancel it, and only before voting closes and before anyone has voted.'
      );
    }
  });

  it('describes the governor library codes in both numberings', () => {
    // OpenZeppelin v0.8.0 (Governor 0.7.0) moved them from 5000-5023 to 4200-4223.
    for (const offset of [0, 1, 2, 5, 6, 7, 8, 9, 16, 21]) {
      expect(getContractErrorMessage('governor', 4200 + offset)).toBe(
        getContractErrorMessage('governor', 5000 + offset)
      );
      expect(getContractErrorMessage('governor', 4200 + offset)).toBeDefined();
    }
    expect(contractForErrorCode(4207)).toBeUndefined();
    expect(describeContractError(new Error('HostError: Error(Contract, #4216)'))).toBe(
      'You have already voted on this proposal. (code 4216)'
    );
  });

  it('identifies the owning contract from the code alone', () => {
    expect(contractForErrorCode(7001)).toBe('common');
    expect(contractForErrorCode(7123)).toBe('manager');
    expect(contractForErrorCode(7205)).toBe('token');
    expect(contractForErrorCode(7401)).toBe('auction');
    expect(contractForErrorCode(7605)).toBe('treasury');
    expect(contractForErrorCode(5007)).toBeUndefined();
    // Codes are unique, so no contract is needed to describe one.
    expect(describeContractError(new Error('Error(Contract, #7401)'))).toContain('7401');
  });

  it('describes a code raised inside a nested call, whichever contract the app called', () => {
    // treasury.execute runs the proposal's actions: a veto below the threshold fails in the Governor.
    expect(describeContractError(new Error('Error(Contract, #7530)'), 'treasury')).toBe(
      `${getContractErrorMessage(undefined, 7530)} (code 7530)`
    );
    expect(getContractErrorMessage('treasury', 7529)).toBeDefined();
    expect(getContractErrorMessage('treasury', 7217)).toBeDefined();
    // propose runs the Treasury's action checks.
    expect(getContractErrorMessage('governor', 7605)).toBeDefined();
    expect(getContractErrorMessage('auction', 7001)).toBe('The tribe has not launched yet.');
    expect(getContractErrorMessage('governor', 5007)).toContain('not queued');
  });
});

import { Address, nativeToScVal, rpc, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';

import { federationResult, federationServerFromToml } from './federation';
import { isLookupName, parseNameInput } from './name-input';
import { forThisNetwork } from './resolve-name';
import { contractErrorCode, domainNode, lookupSorobanDomain, ownsSorobanDomain } from './soroban-domains';

/** xbull.xlm on mainnet (checked 2026-12-04). */
const ACCOUNT = 'GBGFEZ5QZFLQJTTCQUYWTJBGZN6QEVFF57F3LVD2MF7MRYWUNKFBJWIV';
const CONTRACT = 'CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526';
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

describe('parseNameInput', () => {
  it('keeps addresses as addresses', () => {
    expect(parseNameInput(` ${ACCOUNT} `)).toEqual({ kind: 'address', address: ACCOUNT });
    expect(parseNameInput(CONTRACT)).toEqual({ kind: 'address', address: CONTRACT });
  });

  it('reads .xlm names, lowercased, with up to two subdomain levels', () => {
    expect(parseNameInput('Alice.XLM')).toEqual({ kind: 'xlm', name: 'alice.xlm' });
    expect(parseNameInput('pay.alice.xlm')).toEqual({ kind: 'xlm', name: 'pay.alice.xlm' });
    expect(parseNameInput('a.b.c.d.xlm').kind).toBe('other');
  });

  it('refuses labels the registry cannot hold', () => {
    for (const name of ['alice1.xlm', 'al-ice.xlm', '.xlm', 'abcdefghijklmnop.xlm', 'alice.com']) {
      expect(parseNameInput(name).kind).toBe('other');
    }
  });

  it('reads federation addresses, lowercasing the domain only', () => {
    expect(parseNameInput('Alice*Example.COM')).toEqual({
      kind: 'federation',
      name: 'Alice*example.com',
      domain: 'example.com'
    });
    expect(parseNameInput('me@mail.org*lobstr.co')).toMatchObject({ kind: 'federation', domain: 'lobstr.co' });
  });

  it('refuses federation addresses without a public-looking domain', () => {
    for (const name of ['alice*localhost', 'alice*', '*example.com', 'a b*example.com', 'alice*-x.com']) {
      expect(parseNameInput(name).kind).toBe('other');
    }
  });

  it('says which inputs are worth a lookup', () => {
    expect(isLookupName('alice.xlm')).toBe(true);
    expect(isLookupName('alice*example.com')).toBe(true);
    expect(isLookupName(ACCOUNT)).toBe(false);
    expect(isLookupName('alice')).toBe(false);
  });
});

describe('Soroban Domains', () => {
  it('hashes names the way the registry does', () => {
    // Checked against the mainnet registry: these nodes resolve xbull.xlm and a live subdomain.
    expect(hex(domainNode('xbull.xlm').node)).toBe('78f6f8e5af5880b77e3c44aac86b9a3616b22de17376e1a433c3f2284c98cc14');
    expect(hex(domainNode('registry.sorobandomains.xlm').node)).toBe(
      '8350aa1ae5dcb2eb9674d40361f76a1831e1ca15c64ee00fce6a539915298db9'
    );
    expect(domainNode('xbull.xlm').isSubDomain).toBe(false);
    expect(domainNode('pay.xbull.xlm').isSubDomain).toBe(true);
    expect(hex(domainNode('pay.xbull.xlm').node)).not.toBe(hex(domainNode('xbull.xlm').node));
  });

  it('reads the contract error code from a failed simulation', () => {
    expect(contractErrorCode('HostError: Error(Contract, #307)\n\nEvent log:')).toBe(307);
    expect(contractErrorCode('HostError: Error(Budget, ExceededLimit)')).toBeNull();
  });

  const server = (response: unknown) => ({
    simulateTransaction: async () => response as rpc.Api.SimulateTransactionResponse
  });
  const simError = (code: number) => ({ error: `HostError: Error(Contract, #${code})`, events: [], _parsed: true });
  const simSuccess = (retval: xdr.ScVal) => ({
    result: { retval, auth: [] },
    transactionData: undefined,
    minResourceFee: '0',
    events: [],
    _parsed: true,
    latestLedger: 1
  });
  const record = (address: string) => nativeToScVal({ address: new Address(address) });

  it('maps not-found and expired names', async () => {
    await expect(lookupSorobanDomain('nobody.xlm', server(simError(307)))).resolves.toEqual({
      status: 'not-found',
      name: 'nobody.xlm'
    });
    await expect(lookupSorobanDomain('old.xlm', server(simError(308)))).resolves.toEqual({
      status: 'expired',
      name: 'old.xlm'
    });
    await expect(lookupSorobanDomain('odd.xlm', server(simError(301)))).rejects.toThrow(/lookup failed/);
  });

  it('returns the address a domain points to', async () => {
    const retval = xdr.ScVal.scvVec([record(ACCOUNT), xdr.ScVal.scvVoid()]);
    await expect(lookupSorobanDomain('xbull.xlm', server(simSuccess(retval)))).resolves.toEqual({
      status: 'found',
      name: 'xbull.xlm',
      address: ACCOUNT,
      source: 'soroban-domains'
    });
  });

  it('resolves a subdomain to its own address, never its parent’s', async () => {
    const withSub = xdr.ScVal.scvVec([record(ACCOUNT), record(CONTRACT)]);
    await expect(lookupSorobanDomain('pay.xbull.xlm', server(simSuccess(withSub)))).resolves.toMatchObject({
      address: CONTRACT
    });
    const withoutSub = xdr.ScVal.scvVec([record(ACCOUNT), xdr.ScVal.scvVoid()]);
    await expect(lookupSorobanDomain('pay.xbull.xlm', server(simSuccess(withoutSub)))).rejects.toThrow(/no address/);
  });
});

describe('ownsSorobanDomain', () => {
  const balance = (count: number) => ({
    simulateTransaction: async () =>
      ({
        result: { retval: nativeToScVal(count, { type: 'u32' }), auth: [] },
        transactionData: undefined,
        minResourceFee: '0',
        events: [],
        _parsed: true,
        latestLedger: 1
      }) as unknown as rpc.Api.SimulateTransactionResponse
  });

  it('reads the name NFT balance', async () => {
    await expect(ownsSorobanDomain(ACCOUNT, balance(0))).resolves.toBe(false);
    await expect(ownsSorobanDomain(ACCOUNT, balance(3))).resolves.toBe(true);
  });

  it('throws when the registry cannot be read, so the caller can hold back', async () => {
    const failing = {
      simulateTransaction: async () =>
        ({
          error: 'HostError: Error(Storage, MissingValue)',
          events: [],
          _parsed: true
        }) as unknown as rpc.Api.SimulateTransactionResponse
    };
    await expect(ownsSorobanDomain(ACCOUNT, failing)).rejects.toThrow(/ownership/);
  });
});

describe('federation', () => {
  it('reads FEDERATION_SERVER from the top level of stellar.toml only', () => {
    expect(federationServerFromToml('FEDERATION_SERVER="https://fed.example.com/federation"\n')).toBe(
      'https://fed.example.com/federation'
    );
    expect(federationServerFromToml("VERSION = '2.0'\nFEDERATION_SERVER = 'https://x.io/f' # comment\n")).toBe(
      'https://x.io/f'
    );
    expect(federationServerFromToml('[[CURRENCIES]]\nFEDERATION_SERVER="https://evil.example"\n')).toBeNull();
    expect(federationServerFromToml('SIGNING_KEY="G..."\n')).toBeNull();
  });

  it('accepts an account with no memo', () => {
    expect(federationResult('alice*example.com', { account_id: ACCOUNT })).toEqual({
      status: 'found',
      name: 'alice*example.com',
      address: ACCOUNT,
      source: 'federation'
    });
  });

  it('refuses a name that needs a memo, since a contract call carries none', () => {
    expect(federationResult('alice*exchange.com', { account_id: ACCOUNT, memo_type: 'id', memo: '123' })).toMatchObject(
      { status: 'unusable' }
    );
  });

  it('refuses an answer without a valid account', () => {
    expect(() => federationResult('alice*example.com', { account_id: CONTRACT })).toThrow();
    expect(() => federationResult('alice*example.com', {})).toThrow();
  });
});

describe('forThisNetwork', () => {
  const found = (address: string) =>
    ({ status: 'found', name: 'alice.xlm', address, source: 'soroban-domains' }) as const;

  it('keeps accounts on every network', () => {
    expect(forThisNetwork(found(ACCOUNT), 'testnet')).toEqual(found(ACCOUNT));
  });

  it('refuses a mainnet contract off mainnet, and keeps it on mainnet', () => {
    expect(forThisNetwork(found(CONTRACT), 'testnet')).toMatchObject({ status: 'unusable' });
    expect(forThisNetwork(found(CONTRACT), 'public')).toEqual(found(CONTRACT));
  });
});

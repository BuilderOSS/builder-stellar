import { Keypair } from '@stellar/stellar-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchJson = vi.hoisted(() => vi.fn());
vi.mock('@/lib/minter/claim-list', () => ({ fetchJson }));
vi.mock('@/lib/server-cache', () => ({ cached: (_key: string, _ttl: number, load: () => unknown) => load() }));

import { buildAllowlistTree } from './gate';
import { clearAllowlistFailures, gateAdmission, readLiveGate } from './server';

const scope = { network: 'Test SDF Network ; September 2015', token: 'CTOKEN' };
const invited = Keypair.random().publicKey();
const outsider = Keypair.random().publicKey();
const tree = buildAllowlistTree([invited, Keypair.random().publicKey()], scope);
const allowlist = { kind: 'allowlist' as const, root: tree.merkleRoot, treeUri: 'ipfs://bafyinvited' };

describe('gate admission', () => {
  beforeEach(() => {
    clearAllowlistFailures();
    fetchJson.mockReset();
    fetchJson.mockResolvedValue(JSON.parse(JSON.stringify(tree)));
  });

  it('admits everyone through an Open gate without reading a balance', async () => {
    const balance = vi.fn();
    const result = await gateAdmission({ gate: { kind: 'open' }, legacy: false }, 'pool', scope, outsider, balance);
    expect(result).toMatchObject({ admitted: true, proof: [], reason: null });
    expect(balance).not.toHaveBeenCalled();
  });

  it('admits holders only under Members only', async () => {
    const read = { gate: { kind: 'holders' as const }, legacy: false };
    expect((await gateAdmission(read, 'bid', scope, invited, async () => 1)).admitted).toBe(true);
    const refused = await gateAdmission(read, 'bid', scope, outsider, async () => 0);
    expect(refused).toMatchObject({ admitted: false, reason: expect.stringContaining('members only') });
  });

  it('gives an invited wallet the rebuilt proof and refuses anyone else', async () => {
    const read = { gate: allowlist, legacy: false };
    const admitted = await gateAdmission(read, 'resale', scope, invited, vi.fn());
    expect(admitted).toMatchObject({ admitted: true, proof: tree.claims[invited]!.proof, listSize: 2 });
    const refused = await gateAdmission(read, 'resale', scope, outsider, vi.fn());
    expect(refused).toMatchObject({ admitted: false, proof: [], reason: expect.stringContaining('not on the list') });
  });

  it('refuses when the published list does not match the root, and says why', async () => {
    fetchJson.mockResolvedValue({ ...JSON.parse(JSON.stringify(tree)), merkleRoot: 'cd'.repeat(32) });
    const read = { gate: { ...allowlist, root: 'cd'.repeat(32) }, legacy: false };
    const result = await gateAdmission(read, 'pool', scope, invited, vi.fn());
    expect(result).toMatchObject({ admitted: false, reason: expect.stringContaining('root') });
  });

  it('treats a module older than sale gates as Open (legacy), and rethrows other failures', async () => {
    const missing = () => Promise.reject(new Error('HostError: non-existent contract function'));
    expect(await readLiveGate(missing)).toEqual({ gate: { kind: 'open' }, legacy: true });
    await expect(readLiveGate(() => Promise.reject(new Error('RPC down')))).rejects.toThrow('RPC down');
    expect(await readLiveGate(async () => ({ result: { tag: 'Holders', values: undefined } }))).toEqual({
      gate: { kind: 'holders' },
      legacy: false
    });
  });
});

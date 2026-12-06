import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ scope: vi.fn(), invites: vi.fn() }));
vi.mock('@/lib/minter/service', () => ({ claimScope: mocks.scope }));
vi.mock('@/lib/minter/claim-list', () => ({ claimListInvites: mocks.invites }));

import { ClaimError } from '@/lib/minter/identity';

import { GET } from './route';

const ROOT = 'ab'.repeat(32);
const claims = { GALICE: { amount: '3', proof: ['cd'.repeat(32)] } };

function get(query: string, daoId = 'CTOKEN') {
  return GET(new Request(`http://localhost/api/dao/${daoId}/claims/invites?${query}`), {
    params: Promise.resolve({ daoId })
  });
}

describe('claim list invitation links API', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.scope.mockResolvedValue({
      config: { passphrase: 'Test SDF Network ; September 2015', tokenContractId: 'CTOKEN' }
    });
    mocks.invites.mockImplementation(async (merkle: { root: string; treeUri: string }) => ({ ...merkle, claims }));
  });

  it("returns every proof for the tribe's own list, checked against its token and network", async () => {
    const response = await get(`root=${ROOT.toUpperCase()}&treeUri=ipfs://bafytree`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ daoId: 'CTOKEN', root: ROOT, treeUri: 'ipfs://bafytree', claims });
    expect(mocks.scope).toHaveBeenCalledWith('CTOKEN');
    expect(mocks.invites).toHaveBeenCalledWith(
      { root: ROOT, treeUri: 'ipfs://bafytree' },
      { network: 'Test SDF Network ; September 2015', token: 'CTOKEN' }
    );
  });

  it.each([
    ['no root', 'treeUri=ipfs://bafytree'],
    ['a short root', 'root=abcd&treeUri=ipfs://bafytree'],
    ['an https tree', `root=${ROOT}&treeUri=https://example.com/list.json`],
    ['no tree', `root=${ROOT}`]
  ])('refuses %s before any work', async (_label, query) => {
    expect((await get(query)).status).toBe(400);
    expect(mocks.scope).not.toHaveBeenCalled();
    expect(mocks.invites).not.toHaveBeenCalled();
  });

  it("says why a list can't be used, in the list's own words", async () => {
    mocks.invites.mockRejectedValue(new Error('The claim list does not match the root on chain.'));
    const response = await get(`root=${ROOT}&treeUri=ipfs://bafytree`);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ message: 'The claim list does not match the root on chain.' });
  });

  it('passes on a scope error and hides an internal one', async () => {
    mocks.scope.mockRejectedValueOnce(new ClaimError('DAO network does not match this deployment.', 503));
    const scoped = await get(`root=${ROOT}&treeUri=ipfs://bafytree`);
    expect(scoped.status).toBe(503);
    expect(await scoped.json()).toEqual({ message: 'DAO network does not match this deployment.' });
    mocks.scope.mockRejectedValueOnce(new Error('connection refused at 10.0.0.1'));
    const internal = await get(`root=${ROOT}&treeUri=ipfs://bafytree`);
    expect((await internal.json()).message).not.toContain('10.0.0.1');
    expect(mocks.invites).not.toHaveBeenCalled();
  });
});

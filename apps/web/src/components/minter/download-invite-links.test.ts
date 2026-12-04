import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchClaimListInvites } from '@/lib/minter/hooks';

import { inviteLinksFileName } from './download-invite-links';

const ROOT = 'ab'.repeat(32);
const merkle = { root: ROOT, treeUri: 'ipfs://bafytree' };
const claims = { GALICE: { amount: '3', proof: [] } };

function answer(body: unknown, status = 200) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('downloading invitation links for a published list', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('names the file after the root, as right after a list is built', () => {
    expect(inviteLinksFileName(ROOT.toUpperCase())).toBe('invitation-links-abababab.csv');
  });

  it("asks this tribe's API for the list by its root and published address", async () => {
    const fetchMock = answer({ daoId: 'CTOKEN', ...merkle, claims });
    await expect(fetchClaimListInvites('CTOKEN', merkle)).resolves.toMatchObject({ claims });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/dao/CTOKEN/claims/invites?root=${ROOT}&treeUri=ipfs%3A%2F%2Fbafytree`,
      expect.objectContaining({ credentials: 'same-origin', cache: 'no-store' })
    );
  });

  it.each([
    ['another tribe', { daoId: 'COTHER', ...merkle, claims }],
    ['another root', { daoId: 'CTOKEN', ...merkle, root: 'cd'.repeat(32), claims }],
    ['another published list', { daoId: 'CTOKEN', ...merkle, treeUri: 'ipfs://bafyother', claims }]
  ])('refuses an answer for %s', async (_label, body) => {
    answer(body);
    await expect(fetchClaimListInvites('CTOKEN', merkle)).rejects.toThrow('do not match this list');
  });

  it("passes on the server's reason", async () => {
    answer({ message: "The published list couldn't be loaded from IPFS." }, 502);
    await expect(fetchClaimListInvites('CTOKEN', merkle)).rejects.toThrow("couldn't be loaded from IPFS");
  });
});

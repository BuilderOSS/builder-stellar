import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ME = `G${'A'.repeat(55)}`;

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  session: vi.fn(),
  crossSite: vi.fn(),
  owned: vi.fn(),
  shown: vi.fn(),
  choose: vi.fn(),
  invalidate: vi.fn()
}));

vi.mock('@/lib/api-rate-limit', () => ({ limitApiRequest: async () => null }));
vi.mock('@/lib/appdata/db', () => ({ appdataEnabled: mocks.enabled }));
vi.mock('@/lib/auth/server', () => {
  class AuthError extends Error {
    constructor(
      public code: string,
      message: string
    ) {
      super(message);
    }
  }
  return { AuthError, requireAuthenticatedSession: mocks.session, rejectCrossSiteRequest: mocks.crossSite };
});
vi.mock('@/lib/names/owned-names', () => ({ namesOwnedBy: mocks.owned }));
vi.mock('@/lib/names/chosen-names', () => ({ chooseToken: mocks.choose }));
vi.mock('@/lib/names/resolve-name', () => ({
  addressName: mocks.shown,
  addressNameCachePrefix: (address: string) => `names:address:${address}:`
}));
vi.mock('@/lib/server-cache', () => ({ invalidateCached: mocks.invalidate }));

import { AuthError } from '@/lib/auth/server';

import { GET, POST } from './route';

const URL_ = 'https://dev.tribes.build/api/names/chosen';
const post = (body: unknown) => new Request(URL_, { method: 'POST', body: JSON.stringify(body) });
const NAMES = [
  { name: 'older.xlm', tokenId: 3 },
  { name: 'newer.xlm', tokenId: 5 }
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enabled.mockReturnValue(true);
  mocks.crossSite.mockReturnValue(null);
  mocks.session.mockResolvedValue({ address: ME, network: 'testnet' });
  mocks.owned.mockResolvedValue(NAMES);
  mocks.shown.mockResolvedValue(NAMES[0]);
  mocks.choose.mockResolvedValue(undefined);
});

describe('GET /api/names/chosen', () => {
  it('lists the signed-in account’s names and the one shown', async () => {
    const response = await GET(new Request(URL_));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ names: NAMES, shown: 3 });
    expect(mocks.owned).toHaveBeenCalledWith(ME);
  });

  it('answers 503 when choosing is not set up, so no picker shows', async () => {
    mocks.enabled.mockReturnValue(false);
    expect((await GET(new Request(URL_))).status).toBe(503);
    expect(mocks.owned).not.toHaveBeenCalled();
  });

  it('needs a session', async () => {
    mocks.session.mockRejectedValue(new AuthError('UNAUTHENTICATED', 'x'));
    expect((await GET(new Request(URL_))).status).toBe(401);
  });
});

describe('POST /api/names/chosen', () => {
  it('saves a name the account owns and drops its cached name', async () => {
    const response = await POST(post({ tokenId: 5 }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ name: NAMES[1] });
    expect(mocks.choose).toHaveBeenCalledWith(ME, 5);
    expect(mocks.invalidate).toHaveBeenCalledWith(`names:address:${ME}:`);
  });

  it('refuses a token that is not one of the account’s names', async () => {
    const response = await POST(post({ tokenId: 7 }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ code: 'NOT_YOUR_NAME' });
    expect(mocks.choose).not.toHaveBeenCalled();
  });

  it('refuses a malformed body', async () => {
    for (const body of [{}, { tokenId: -1 }, { tokenId: 1.5 }, { tokenId: '5' }, { tokenId: 5, address: ME }]) {
      expect((await POST(post(body))).status).toBe(400);
    }
    expect(mocks.choose).not.toHaveBeenCalled();
  });

  it('refuses a request from another site before reading the session', async () => {
    mocks.crossSite.mockReturnValue(NextResponse.json({ code: 'CROSS_SITE_REQUEST' }, { status: 403 }));
    expect((await POST(post({ tokenId: 5 }))).status).toBe(403);
    expect(mocks.session).not.toHaveBeenCalled();
  });

  it('needs a session and app data', async () => {
    mocks.session.mockRejectedValue(new AuthError('UNAUTHENTICATED', 'x'));
    expect((await POST(post({ tokenId: 5 }))).status).toBe(401);
    mocks.enabled.mockReturnValue(false);
    expect((await POST(post({ tokenId: 5 }))).status).toBe(503);
    expect(mocks.choose).not.toHaveBeenCalled();
  });
});

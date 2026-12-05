import { Keypair } from '@stellar/stellar-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  network: vi.fn(() => 'testnet'),
  tribes: vi.fn(),
  voteSource: vi.fn(),
  adapterConfig: vi.fn(),
  syncApi: vi.fn(),
  syncNqg: vi.fn()
}));
vi.mock('@/lib/active-network', () => ({ activeNetworkName: mocks.network }));
vi.mock('@/lib/platform/indexed', () => ({ indexedTribes: mocks.tribes }));
vi.mock('@/lib/server/keeper-signer', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/server/keeper-signer')>();
  return {
    ...original,
    readVoteSource: mocks.voteSource,
    readAdapterConfig: mocks.adapterConfig,
    keeperSyncApi: mocks.syncApi
  };
});
vi.mock('@/lib/nqg-sync', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/nqg-sync')>();
  return { ...original, syncNqg: mocks.syncNqg };
});

import { NETWORKS } from '@/config/networks';

import { GET } from './route';

const CRON_SECRET = 'a-long-random-cron-secret';
const keeper = Keypair.random();
const call = (authorization?: string) =>
  GET(
    new Request('https://dev.tribes.build/api/cron/nqg-keeper', {
      headers: authorization ? { authorization } : {}
    })
  );
const authorised = () => call(`Bearer ${CRON_SECRET}`);

const tribe = (daoId: string) => ({
  daoId,
  status: 'operational',
  contracts: { token: `CTOKEN-${daoId}`, governor: `CGOV-${daoId}` }
});

describe('GET /api/cron/nqg-keeper', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CRON_SECRET', CRON_SECRET);
    vi.stubEnv('KEEPER_SECRET_KEY', keeper.secret());
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.network.mockReturnValue('testnet');
    mocks.tribes.mockResolvedValue([tribe('a'), tribe('b')]);
    mocks.voteSource.mockImplementation(async (_config, governor: string) => ({
      ok: true,
      value: governor.replace('CGOV-', 'CADAPTER-')
    }));
    mocks.adapterConfig.mockImplementation(async (_config, adapter: string) => ({
      ok: true,
      value: { source: 'CNQG', activation_delay: 86_400n, membership_token: adapter.replace('CADAPTER-', 'CTOKEN-') }
    }));
    mocks.syncApi.mockImplementation(async (_config, _signer, adapter: string) => ({ adapter }));
    mocks.syncNqg.mockResolvedValue({ status: 'up-to-date' });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('answers 401 without the bearer', async () => {
    expect((await call()).status).toBe(401);
    expect(mocks.tribes).not.toHaveBeenCalled();
  });

  it('answers 401 for a wrong bearer', async () => {
    expect((await call('Bearer not-the-secret')).status).toBe(401);
    expect((await call(CRON_SECRET)).status).toBe(401);
    expect(mocks.tribes).not.toHaveBeenCalled();
  });

  it('answers 503 when CRON_SECRET is unset', async () => {
    vi.stubEnv('CRON_SECRET', '');
    expect((await authorised()).status).toBe(503);
  });

  it('answers 503 when KEEPER_SECRET_KEY is unset', async () => {
    vi.stubEnv('KEEPER_SECRET_KEY', '');
    const response = await authorised();
    expect(response.status).toBe(503);
    expect(mocks.tribes).not.toHaveBeenCalled();
  });

  it('answers 503 for a malformed key, without quoting it', async () => {
    vi.stubEnv('KEEPER_SECRET_KEY', 'SBADKEY123');
    const response = await authorised();
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain('SBADKEY123');
  });

  it('refuses mainnet', async () => {
    mocks.network.mockReturnValue('public');
    vi.stubEnv('NEXT_PUBLIC_NETWORK', 'public');
    const response = await authorised();
    expect(response.status).toBe(503);
    expect((await response.json()).message).toMatch(/mainnet/);
    expect(mocks.tribes).not.toHaveBeenCalled();
    expect(mocks.syncNqg).not.toHaveBeenCalled();
  });

  it('syncs each NQG tribe without restaging, signed by the keeper, and answers 200', async () => {
    const response = await authorised();
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.payer).toBe(keeper.publicKey());
    expect(JSON.stringify(body)).not.toContain(keeper.secret());
    expect(body.results.map((r: { tribe: string; outcome: string }) => [r.tribe, r.outcome])).toEqual([
      ['a', 'synced'],
      ['b', 'synced']
    ]);
    expect(mocks.syncApi).toHaveBeenCalledWith(
      { name: 'testnet', rpcUrl: NETWORKS.testnet.rpcUrl, passphrase: NETWORKS.testnet.networkPassphrase },
      expect.objectContaining({ publicKey: keeper.publicKey() }),
      'CADAPTER-a',
      expect.any(Number)
    );
    for (const [, , options] of mocks.syncNqg.mock.calls) {
      expect(options).toMatchObject({ restage: false });
    }
  });

  it('answers 500 when one tribe fails, after running the others', async () => {
    mocks.syncNqg.mockImplementation(async (api: { adapter: string }) => {
      if (api.adapter === 'CADAPTER-a') throw new Error('The network refused to copy the scores.');
      return { status: 'waiting', epoch: 2, activatesAt: 1_800_000_000 };
    });
    const response = await authorised();
    const body = await response.json();
    expect(response.status).toBe(500);
    expect(body.failed).toBe(1);
    expect(body.results[1]).toMatchObject({ tribe: 'b', outcome: 'synced', status: 'waiting' });
  });

  it('never logs the key', async () => {
    await authorised();
    const logged = JSON.stringify([
      ...(console.info as unknown as { mock: { calls: unknown[] } }).mock.calls,
      ...(console.error as unknown as { mock: { calls: unknown[] } }).mock.calls
    ]);
    expect(logged).not.toContain(keeper.secret());
  });
});

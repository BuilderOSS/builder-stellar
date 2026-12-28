import { NotFoundError } from '@stellar/stellar-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ address: 'GALICE', network: 'testnet' }));
const { isBlockedBot } = vi.hoisted(() => ({ isBlockedBot: vi.fn(async () => false) }));

vi.mock('@/lib/bot-protection/server', () => ({ isBlockedBot }));

vi.mock('@/lib/auth/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/server')>()),
  requireAuthenticatedSession: vi.fn(async () => session)
}));

import { sharedStore } from '@/lib/shared-store';

import {
  countUpload,
  requireUploadAccount,
  resetUploadAccessForTests,
  UPLOAD_LIMITS,
  UPLOAD_WINDOW_MS,
  UploadAccessError,
  uploadBudgetPerHour
} from './upload-access';

const horizonNotFound = () =>
  new NotFoundError('not found', { status: 404, type: 'https://stellar.org/horizon-errors/not_found' });

beforeEach(() => {
  resetUploadAccessForTests();
  vi.stubEnv('NEXT_PUBLIC_NETWORK', 'testnet');
  session.address = 'GALICE';
  session.network = 'testnet';
});

describe('requireUploadAccount', () => {
  it('lets a funded account upload and remembers it', async () => {
    const lookup = vi.fn(async () => ({}));
    await expect(requireUploadAccount('pinata-url', lookup)).resolves.toEqual(session);
    await requireUploadAccount('pinata-url', lookup);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith('https://horizon-testnet.stellar.org', 'GALICE');
  });

  it('refuses an account the network has never funded, and remembers that briefly', async () => {
    const lookup = vi.fn(async () => {
      throw horizonNotFound();
    });
    for (let i = 0; i < 2; i += 1) {
      await expect(requireUploadAccount('complete', lookup)).rejects.toMatchObject({
        status: 403,
        code: 'UPLOAD_ACCOUNT_UNFUNDED'
      });
    }
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('treats a failed lookup, or a 404 that is not Horizon’s, as unavailable, never as funded', async () => {
    for (const failure of [new Error('Horizon is down'), new NotFoundError('proxy', { status: 404 })]) {
      resetUploadAccessForTests();
      const error = await requireUploadAccount('complete', async () => {
        throw failure;
      }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UploadAccessError);
      expect(error).toMatchObject({ status: 503, code: 'UPLOAD_ACCOUNT_LOOKUP_FAILED' });
    }
    // Nothing was remembered: the next request looks again.
    await requireUploadAccount(
      'complete',
      vi.fn(async () => ({}))
    );
  });

  it('refuses a session from another network', async () => {
    session.network = 'public';
    await expect(requireUploadAccount('pinata-url', vi.fn())).rejects.toMatchObject({ code: 'NETWORK_MISMATCH' });
  });

  it('refuses a bot before the account lookup and the budget', async () => {
    isBlockedBot.mockResolvedValueOnce(true);
    const lookup = vi.fn(async () => ({}));
    await expect(requireUploadAccount('pinata-url', lookup)).rejects.toMatchObject({
      status: 403,
      code: 'BOT_CHECK_FAILED'
    });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('applies the route limit before looking the account up', async () => {
    const lookup = vi.fn(async () => {
      throw horizonNotFound();
    });
    for (let i = 0; i < UPLOAD_LIMITS['pin-cid']; i += 1) {
      await requireUploadAccount('pin-cid', lookup).catch(() => undefined);
    }
    await expect(requireUploadAccount('pin-cid', lookup)).rejects.toMatchObject({ status: 429 });
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});

describe('countUpload', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('allows a route its limit per account per window, then refuses with Retry-After', async () => {
    vi.useFakeTimers({ now: 5_000 });
    for (let i = 0; i < UPLOAD_LIMITS['pin-cid']; i += 1) await countUpload('pin-cid', 'GALICE');
    await expect(countUpload('pin-cid', 'GALICE')).rejects.toMatchObject({
      status: 429,
      retryAfter: UPLOAD_WINDOW_MS / 1000
    });
    // Another account, and another route, have their own counts.
    await expect(countUpload('pin-cid', 'GBOB')).resolves.toBeUndefined();
    await expect(countUpload('complete', 'GALICE')).resolves.toBeUndefined();
    // A new window starts afresh.
    vi.setSystemTime(5_000 + UPLOAD_WINDOW_MS);
    await expect(countUpload('pin-cid', 'GALICE')).resolves.toBeUndefined();
  });
});

describe('the deployment-wide upload budget', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reads UPLOAD_BUDGET_PER_HOUR as a positive whole number, or no budget', () => {
    expect(uploadBudgetPerHour({} as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(uploadBudgetPerHour({ UPLOAD_BUDGET_PER_HOUR: '' } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(uploadBudgetPerHour({ UPLOAD_BUDGET_PER_HOUR: '0' } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(uploadBudgetPerHour({ UPLOAD_BUDGET_PER_HOUR: '-5' } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(uploadBudgetPerHour({ UPLOAD_BUDGET_PER_HOUR: '2.5' } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(uploadBudgetPerHour({ UPLOAD_BUDGET_PER_HOUR: ' 500 ' } as unknown as NodeJS.ProcessEnv)).toBe(500);
  });

  it('caps the uploads every account together starts, and only on the routes that start one', async () => {
    vi.stubEnv('UPLOAD_BUDGET_PER_HOUR', '2');
    const lookup = vi.fn(async () => ({}));
    session.address = 'GALICE';
    await requireUploadAccount('generate-jwt', lookup);
    session.address = 'GBOB';
    await requireUploadAccount('pinata-url', lookup);
    session.address = 'GCAROL';
    await expect(requireUploadAccount('pinata-url', lookup)).rejects.toMatchObject({
      status: 429,
      code: 'UPLOAD_BUDGET_EXCEEDED'
    });
    // Checking an upload already started is not a new upload.
    await expect(requireUploadAccount('complete', lookup)).resolves.toMatchObject({ address: 'GCAROL' });
  });

  it('does not let an account that is refused spend the budget', async () => {
    vi.stubEnv('UPLOAD_BUDGET_PER_HOUR', '1');
    const unfunded = vi.fn(async () => {
      throw horizonNotFound();
    });
    session.address = 'GALICE';
    for (let i = 0; i < 3; i += 1) await expect(requireUploadAccount('pinata-url', unfunded)).rejects.toThrow();
    session.address = 'GBOB';
    await expect(
      requireUploadAccount(
        'pinata-url',
        vi.fn(async () => ({}))
      )
    ).resolves.toMatchObject({
      address: 'GBOB'
    });
  });
});

describe('when the shared store cannot be reached', () => {
  it('refuses the upload rather than let it through uncounted', async () => {
    const store = await sharedStore();
    const spy = vi.spyOn(store, 'count').mockRejectedValueOnce(new Error('connection refused'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      requireUploadAccount(
        'pin-cid',
        vi.fn(async () => ({}))
      )
    ).rejects.toMatchObject({
      status: 503,
      code: 'UPLOAD_LIMIT_UNAVAILABLE'
    });
    spy.mockRestore();
  });
});

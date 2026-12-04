import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  claimed: null as { daoId: string } | null,
  previous: null as { daoId: string } | null,
  requested: [] as Array<{ daoId: string }>,
  drive: null as { deadline: { toString(): string } } | null,
  settings: null as { transfersLocked: boolean; membersOnlyDelegation: boolean; daoRecovery: boolean } | null,
  agent: null as { module: string } | null,
  resaleGate: (async () => null) as () => Promise<{ kind: string } | null>
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    managerDao: {
      findFirst: vi.fn(async () => db.claimed),
      findMany: vi.fn(async () => db.requested)
    },
    managerDaoPreviousSlug: { findFirst: vi.fn(async () => db.previous) },
    managerAssuranceDrive: { findFirst: vi.fn(async () => db.drive) },
    tokenSettings: { findFirst: vi.fn(async () => db.settings) },
    tokenTransferAgent: { findFirst: vi.fn(async () => db.agent) },
    marketplaceResaleGate: { findFirst: vi.fn(() => db.resaleGate()) }
  }
}));

import { getAssuranceDeadlineFromDatabase, getTokenSettingsFromDatabase, isDaoNotFound, resolveDaoId } from './dao-db';

describe('resolveDaoId', () => {
  beforeEach(() => {
    db.claimed = null;
    db.previous = null;
    db.requested = [];
  });

  it('passes a contract id through', async () => {
    const id = `C${'A'.repeat(55)}`;
    await expect(resolveDaoId(id)).resolves.toBe(id);
  });

  it('prefers the DAO holding the slug now, even over a DAO that used to', async () => {
    db.claimed = { daoId: 'CNOW' };
    db.previous = { daoId: 'CBEFORE' };
    await expect(resolveDaoId('night-walkers')).resolves.toBe('CNOW');
  });

  it('sends an old link to the DAO that moved away from it while nobody holds it', async () => {
    db.previous = { daoId: 'CBEFORE' };
    db.requested = [{ daoId: 'CPENDING' }];
    await expect(resolveDaoId('night-walkers')).resolves.toBe('CBEFORE');
  });

  it('falls back to an unambiguous pending request, and fails otherwise', async () => {
    db.requested = [{ daoId: 'CPENDING' }];
    await expect(resolveDaoId('night-walkers')).resolves.toBe('CPENDING');
    db.requested = [{ daoId: 'C1' }, { daoId: 'C2' }];
    await expect(resolveDaoId('night-walkers')).rejects.toThrow(/DAO not found/);
  });
});

describe('isDaoNotFound', () => {
  it('tells an unknown tribe from a read model that is down (BUG-W02-1)', async () => {
    const missing = await resolveDaoId('no-such-tribe').catch((error: unknown) => error);
    expect(isDaoNotFound(missing)).toBe(true);
    expect(isDaoNotFound(new Error('Connection terminated unexpectedly'))).toBe(false);
    expect(isDaoNotFound('DAO not found: x')).toBe(false);
  });
});

describe('getAssuranceDeadlineFromDatabase', () => {
  beforeEach(() => {
    db.drive = null;
  });

  it('reads the indexed drive deadline as unix seconds', async () => {
    // Prisma returns the numeric column as a Decimal.
    db.drive = { deadline: { toString: () => '1900000000' } };
    await expect(getAssuranceDeadlineFromDatabase('CDAO')).resolves.toBe(1_900_000_000);
  });

  it('is null for a DAO that never opened a drive', async () => {
    await expect(getAssuranceDeadlineFromDatabase('CDAO')).resolves.toBeNull();
  });
});

describe('getTokenSettingsFromDatabase', () => {
  const locked = { transfersLocked: true, membersOnlyDelegation: false, daoRecovery: false };
  beforeEach(() => {
    db.settings = locked;
    db.agent = { module: 'CMARKET' };
  });

  it('marks resale gated when the market is an agent behind a closed resale gate', async () => {
    db.resaleGate = async () => ({ kind: 'allowlist' });
    await expect(getTokenSettingsFromDatabase('CDAO', 'CMARKET')).resolves.toEqual({ ...locked, gatedResale: true });
  });

  it('still loads before migration 0017, treating resale as ungated', async () => {
    db.resaleGate = async () => {
      throw Object.assign(new Error('relation "marketplace.resale_gates" does not exist'), { code: 'P2021' });
    };
    await expect(getTokenSettingsFromDatabase('CDAO', 'CMARKET')).resolves.toEqual({ ...locked, gatedResale: false });
  });
});

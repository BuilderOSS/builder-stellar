import type { DaoNetworkConfig } from './dao-config';

// Pure helpers over a DAO's configuration, safe in client components. dao-config.ts re-exports
// them; client code imports them from here so its bundle never reaches dao-db and Prisma.

const ACCOUNT_RE = /^G[A-Z2-7]{55}$/;

/**
 * Source account for read-only simulations: the first candidate that is a
 * classic account, else undefined (the SDK then simulates from its null
 * account). Contract addresses such as the post-launch Treasury admin cannot be
 * loaded as a source account.
 */
export function readSource(...candidates: Array<string | null | undefined>): string | undefined {
  return candidates.find((value): value is string => typeof value === 'string' && ACCOUNT_RE.test(value));
}

export function isDaoAdmin(config: DaoNetworkConfig, address: string | null | undefined): boolean {
  // Launch hands every module's admin to the Treasury: only the pending launch
  // admin administers the DAO directly.
  if (!address || config.status !== 'pending') return false;

  const normalizedAddress = address.trim().toLowerCase();
  const configuredAdmin = config.adminAddress.trim().toLowerCase();
  const pendingLaunchAdmin = config.launchAdmin.trim().toLowerCase();

  return Boolean(
    normalizedAddress &&
    (normalizedAddress === configuredAdmin || (config.status === 'pending' && normalizedAddress === pendingLaunchAdmin))
  );
}

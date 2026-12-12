import 'server-only';

import { Server } from '@stellar/stellar-sdk/rpc';

import { DEPLOYMENT_ID } from '@/config/deployments.generated';
import { buildDaoInventory, rpcLedgerRead, rpcModuleRenewal } from '@/lib/chain-reads/renewal';
import { getDeploymentConfig } from '@/lib/deployment-config';
import { indexedTribes, type PlatformTribe } from '@/lib/platform/indexed';
import { summarizeTribe, TRIBE_HEALTH_TTL_MS, type TribeCheck, type TribeHealth } from '@/lib/platform/tribe-health';
import { cached, invalidateCached, peekCached } from '@/lib/server-cache';
import { type SharedCache, sharedCache } from '@/lib/shared-cache';

/**
 * Platform → Tribes reads every tribe's storage, a few RPC reads each, which takes minutes for the
 * whole list. The server keeps each tribe's result for TRIBE_HEALTH_TTL_MS in the process cache
 * (`lib/server-cache.ts`), so a reload shows what was read a moment ago; "Check again" reads afresh.
 * Each result also goes to the shared cache (`lib/shared-cache.ts`, appdata), so another instance
 * reuses it instead of reading the chain again; without that table each instance keeps its own.
 * Failures are never kept.
 */

/** Ends with a separator, so invalidating one tribe's key can't match a longer id. */
const healthKey = (daoId: string) => `platform:tribe-health:${DEPLOYMENT_ID}:${daoId}:`;
const TRIBE_LIST_KEY = `platform:tribes:${DEPLOYMENT_ID}`;
/** The tribe list behind each check; short, so a new tribe appears within a minute. */
const TRIBE_LIST_TTL_MS = 60_000;

/** One tribe's storage health, read from chain now. */
export async function readTribeHealth(tribe: PlatformTribe): Promise<TribeHealth> {
  const deployment = getDeploymentConfig();
  const rpc = new Server(deployment.rpcUrl, { allowHttp: deployment.rpcUrl.startsWith('http://') });
  const { contracts } = tribe;
  const inventory = await buildDaoInventory(rpcLedgerRead(rpc), {
    manager: deployment.managerAddress,
    token: contracts.token,
    nowSeconds: Math.floor(Date.now() / 1000),
    modules: [
      contracts.metadata,
      contracts.treasury,
      contracts.governor,
      contracts.auction,
      contracts.marketplace,
      contracts.claims
    ].filter(Boolean),
    renewalKeys: rpcModuleRenewal(rpc, deployment.networkPassphrase)
  });
  return summarizeTribe({ inventory });
}

/** What is left of a check's TRIBE_HEALTH_TTL_MS, from when it was read. */
const remainingMs = (check: TribeCheck) => TRIBE_HEALTH_TTL_MS - (Date.now() - check.checkedAt);

/** Keep a check read by another instance in this one's memory, for what is left of its time. */
function remember(key: string, check: TribeCheck) {
  const ttl = remainingMs(check);
  if (ttl > 0) void cached(key, ttl, async () => check);
}

/**
 * A tribe's check: this instance's copy, then the shared cache, while fresh; else read now and share
 * it. `fresh` always reads now.
 */
export async function checkTribeHealth(
  tribe: PlatformTribe,
  {
    fresh = false,
    read = readTribeHealth,
    shared = sharedCache
  }: { fresh?: boolean; read?: (tribe: PlatformTribe) => Promise<TribeHealth>; shared?: SharedCache } = {}
): Promise<TribeCheck> {
  const key = healthKey(tribe.daoId);
  if (fresh) invalidateCached(key);
  else {
    const held = peekCached<TribeCheck>(key);
    if (held) return held;
    const stored = (await shared.get<TribeCheck>([key])).get(key);
    if (stored && remainingMs(stored) > 0) {
      remember(key, stored);
      return stored;
    }
  }
  return cached(key, TRIBE_HEALTH_TTL_MS, async () => {
    const check = { health: await read(tribe), checkedAt: Date.now() };
    await shared.put(key, check, TRIBE_HEALTH_TTL_MS);
    return check;
  });
}

/** The checks still held for these tribes, by daoId: this instance's, then the shared cache's. */
export async function cachedTribeChecks(
  tribes: Pick<PlatformTribe, 'daoId'>[],
  { shared = sharedCache }: { shared?: SharedCache } = {}
): Promise<Record<string, TribeCheck>> {
  const checks: Record<string, TribeCheck> = {};
  const missing: string[] = [];
  for (const { daoId } of tribes) {
    const check = peekCached<TribeCheck>(healthKey(daoId));
    if (check) checks[daoId] = check;
    else missing.push(daoId);
  }
  const stored = await shared.get<TribeCheck>(missing.map(healthKey));
  for (const daoId of missing) {
    const check = stored.get(healthKey(daoId));
    if (check && remainingMs(check) > 0) {
      remember(healthKey(daoId), check);
      checks[daoId] = check;
    }
  }
  return checks;
}

/** This deployment's tribes, briefly cached: each tribe's check looks its contracts up here. */
export function platformTribes(): Promise<PlatformTribe[]> {
  return cached(TRIBE_LIST_KEY, TRIBE_LIST_TTL_MS, indexedTribes);
}

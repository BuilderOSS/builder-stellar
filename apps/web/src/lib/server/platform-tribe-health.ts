import 'server-only';

import { Server } from '@stellar/stellar-sdk/rpc';

import { DEPLOYMENT_ID } from '@/config/deployments.generated';
import { buildDaoInventory, rpcLedgerRead, rpcModuleRenewal } from '@/lib/chain-reads/renewal';
import { getDeploymentConfig } from '@/lib/deployment-config';
import { indexedTribes, type PlatformTribe } from '@/lib/platform/indexed';
import { summarizeTribe, TRIBE_HEALTH_TTL_MS, type TribeCheck, type TribeHealth } from '@/lib/platform/tribe-health';
import { cached, invalidateCached, peekCached } from '@/lib/server-cache';

/**
 * Platform → Tribes reads every tribe's storage, a few RPC reads each, which takes minutes for the
 * whole list. The server keeps each tribe's result for TRIBE_HEALTH_TTL_MS in the process cache
 * (`lib/server-cache.ts`), so a reload shows what was read a moment ago; "Check again" reads afresh.
 * Per server instance only: another instance reads the chain again. Failures are never kept.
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

/** A tribe's check from the cache when fresh, else read now; `fresh` always reads now. */
export function checkTribeHealth(
  tribe: PlatformTribe,
  {
    fresh = false,
    read = readTribeHealth
  }: { fresh?: boolean; read?: (tribe: PlatformTribe) => Promise<TribeHealth> } = {}
): Promise<TribeCheck> {
  const key = healthKey(tribe.daoId);
  if (fresh) invalidateCached(key);
  return cached(key, TRIBE_HEALTH_TTL_MS, async () => ({ health: await read(tribe), checkedAt: Date.now() }));
}

/** The checks still held for these tribes, by daoId. Reads nothing from chain. */
export function cachedTribeChecks(tribes: Pick<PlatformTribe, 'daoId'>[]): Record<string, TribeCheck> {
  const checks: Record<string, TribeCheck> = {};
  for (const { daoId } of tribes) {
    const check = peekCached<TribeCheck>(healthKey(daoId));
    if (check) checks[daoId] = check;
  }
  return checks;
}

/** This deployment's tribes, briefly cached: each tribe's check looks its contracts up here. */
export function platformTribes(): Promise<PlatformTribe[]> {
  return cached(TRIBE_LIST_KEY, TRIBE_LIST_TTL_MS, indexedTribes);
}

import { type DaoInventory, type RenewalClass, summarizeInventory } from '@/lib/chain-reads/renewal';
import { classifyRemainingLedgers, type TtlStatus } from '@/lib/ttl-expiry';

/**
 * A tribe's storage health, as Platform → Tribes lists it. Plain functions and types, so the server
 * check (`lib/server/platform-tribe-health.ts`) and the page share them.
 */
export type TribeHealth = {
  status: TtlStatus;
  /** The class that expires first, and when (ledger); null when nothing could be dated. */
  earliestClass: RenewalClass | null;
  earliestLiveUntil: number | null;
  latestLedger: number;
  /** Items that must exist but are archived or gone. */
  missing: number;
  /** The tribe's contracts themselves were archived. */
  bootstrap: boolean;
};

/** The worst class of a tribe's storage, as the Renewal tab rates each one. */
export function summarizeTribe(report: { inventory: DaoInventory }): TribeHealth {
  const { inventory } = report;
  const latestLedger = inventory.latestLedger;
  if (inventory.bootstrap) {
    return {
      status: 'expired',
      earliestClass: 'contracts',
      earliestLiveUntil: null,
      latestLedger,
      missing: inventory.missing.length,
      bootstrap: true
    };
  }
  let status: TtlStatus = 'healthy';
  let earliestClass: RenewalClass | null = null;
  let earliestLiveUntil: number | null = null;
  const rank: Record<TtlStatus, number> = { healthy: 0, soon: 1, critical: 2, expired: 3 };
  for (const summary of summarizeInventory(inventory)) {
    const classStatus =
      summary.missing > 0 || summary.earliestLiveUntil === null
        ? 'expired'
        : classifyRemainingLedgers(summary.earliestLiveUntil - latestLedger);
    if (rank[classStatus] > rank[status]) status = classStatus;
    if (
      summary.earliestLiveUntil !== null &&
      (earliestLiveUntil === null || summary.earliestLiveUntil < earliestLiveUntil)
    ) {
      earliestLiveUntil = summary.earliestLiveUntil;
      earliestClass = summary.cls;
    }
  }
  return {
    status,
    earliestClass,
    earliestLiveUntil,
    latestLedger,
    missing: inventory.missing.length,
    bootstrap: false
  };
}

/** One tribe's check as the server keeps it: the health, and when it was read (ms). */
export type TribeCheck = { health: TribeHealth; checkedAt: number };

/** How long the server reuses a tribe's check before reading the chain again. */
export const TRIBE_HEALTH_TTL_MS = 5 * 60_000;

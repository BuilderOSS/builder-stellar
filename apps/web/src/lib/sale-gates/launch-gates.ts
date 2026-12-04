/**
 * The launch block for a private tribe (docs/designs/private-sales.md § 4). A creator who chose
 * "Approved wallets only" sets each gate in Setup; until a chosen gate is set, launch is blocked
 * in the web. The choice is kept with the creation record in the creator's browser, so the block
 * applies there: the chain has no record of it, and another browser sees the gates only.
 */
import type { LiveGate } from './client';

export type GatedTarget = 'bid' | 'resale';

/** Which gates the creator chose to keep for approved wallets. */
export type PrivateIntent = Record<GatedTarget, boolean>;

export const NO_PRIVATE_INTENT: PrivateIntent = { bid: false, resale: false };

type CreationRecord = {
  deployment?: {
    addresses?: { token?: string };
    configuration?: {
      auction?: { enabled?: boolean; private?: boolean };
      marketplace?: { enabled?: boolean; private?: boolean };
    };
  };
};

/** The creator's private choices for the tribe whose Token is `daoId`, from their creation records. */
export function privateIntentOf(drafts: readonly CreationRecord[], daoId: string): PrivateIntent {
  const config = drafts.find((draft) => draft.deployment?.addresses?.token === daoId)?.deployment?.configuration;
  if (!config) return NO_PRIVATE_INTENT;
  return {
    bid: Boolean(config.auction?.enabled && config.auction.private),
    resale: Boolean(config.marketplace?.enabled && config.marketplace.private)
  };
}

/**
 * The chosen gates that are still Open, or null while the gates are being read. A module on code
 * older than sale gates cannot be gated, so it never blocks.
 */
export function openPrivateGates(
  intent: PrivateIntent,
  gates: Partial<Record<GatedTarget, LiveGate | null>> | undefined
): GatedTarget[] | null {
  const wanted = (Object.keys(intent) as GatedTarget[]).filter((target) => intent[target]);
  if (!wanted.length) return [];
  if (!gates) return null;
  return wanted.filter((target) => {
    const live = gates[target];
    return Boolean(live && !live.legacy && live.gate.kind === 'open');
  });
}

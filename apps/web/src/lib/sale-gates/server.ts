/**
 * Server side of sale gates (docs/designs/private-sales.md § 12): read the live gate, fetch and
 * verify a published invite list, and decide whether a wallet may bid or buy, with its proof.
 *
 * Like claim lists, the tree comes from the `tree_uri` on chain and is rebuilt and checked against
 * the chain's root before any proof is offered; the proof used is the rebuilt one.
 */
import { fetchJson } from '@/lib/minter/claim-list';
import { isMissingFunction } from '@/lib/missing-function';
import { cached } from '@/lib/server-cache';

import {
  type AllowlistTreeFile,
  type ChainSaleGate,
  type GatedAction,
  gateFromChain,
  gateRefusal,
  OPEN_GATE,
  type SaleGateView,
  verifyAllowlistTree
} from './gate';

export type GateAdmission = {
  gate: SaleGateView;
  /** The module runs code older than sale gates: it has no gate and takes no proof. */
  legacy: boolean;
  /** Whether the wallet passes the gate (always true for an Open gate). */
  admitted: boolean;
  /** The wallet's allowlist proof (hex siblings), empty unless the gate is an allowlist. */
  proof: string[];
  /** One plain line when the wallet is refused or the list cannot be checked. */
  reason: string | null;
  /** How many wallets the invite list holds, when it was loaded. */
  listSize: number | null;
};

/**
 * The live gate from a module's `gate()` / `pool_gate()` / `resale_gate()`. A module whose code
 * predates sale gates has no such function: it is Open and its calls take no proof (`legacy`).
 */
export async function readLiveGate(
  read: () => Promise<{ result: ChainSaleGate }>
): Promise<{ gate: SaleGateView; legacy: boolean }> {
  try {
    return { gate: gateFromChain((await read()).result), legacy: false };
  } catch (error) {
    if (isMissingFunction(error)) return { gate: OPEN_GATE, legacy: true };
    throw error;
  }
}

const FAILURE_TTL_MS = 60_000;
const failures = new Map<string, { reason: string; until: number }>();

/** The verified invite list behind a root (cached like claim lists: an hour, failures a minute). */
export async function loadAllowlistTree(
  uri: string,
  scope: { network: string; token: string; root: string }
): Promise<AllowlistTreeFile> {
  const key = `allowlist-tree:${uri}:${scope.root}`;
  const failed = failures.get(key);
  if (failed && failed.until > Date.now()) throw new Error(failed.reason);
  failures.delete(key);
  try {
    return await cached<AllowlistTreeFile>(key, 60 * 60_000, async () =>
      verifyAllowlistTree(await fetchJson(uri), scope)
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'The invite list could not be checked.';
    if (failures.size >= 500) failures.delete(failures.keys().next().value!);
    failures.set(key, { reason, until: Date.now() + FAILURE_TTL_MS });
    throw error;
  }
}

/** Test helper. */
export function clearAllowlistFailures() {
  failures.clear();
}

/**
 * Whether `address` passes `gate` for `action`. `balance` is read only for Members only, so an
 * Open gate costs no extra RPC call.
 */
export async function gateAdmission(
  read: { gate: SaleGateView; legacy: boolean },
  action: GatedAction,
  scope: { network: string; token: string },
  address: string | null,
  balance: (address: string) => Promise<number>
): Promise<GateAdmission> {
  const { gate, legacy } = read;
  const base = { gate, legacy, proof: [] as string[], listSize: null as number | null };
  if (gate.kind === 'open') return { ...base, admitted: true, reason: null };
  if (gate.kind === 'holders') {
    if (!address) return { ...base, admitted: false, reason: null };
    const admitted = (await balance(address)) > 0;
    return { ...base, admitted, reason: admitted ? null : gateRefusal('holders', action) };
  }
  let tree: AllowlistTreeFile;
  try {
    tree = await loadAllowlistTree(gate.treeUri, { ...scope, root: gate.root });
  } catch (error) {
    return {
      ...base,
      admitted: false,
      reason: error instanceof Error ? error.message : 'The invite list could not be checked.'
    };
  }
  const listSize = Object.keys(tree.claims).length;
  const entry = address ? tree.claims[address] : undefined;
  if (!address) return { ...base, listSize, admitted: false, reason: null };
  if (!entry) return { ...base, listSize, admitted: false, reason: gateRefusal('allowlist', action) };
  return { ...base, listSize, admitted: true, proof: entry.proof, reason: null };
}

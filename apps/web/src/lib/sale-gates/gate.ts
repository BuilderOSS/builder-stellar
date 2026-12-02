/**
 * Sale gates: who may bid in an Auction, buy from a quick-buy pool, or buy a resale
 * (docs/designs/private-sales.md). Shared by the server (purchase preflight, the gate API)
 * and the browser (bids, Manage, the create flow).
 *
 * A gate is Open (anyone), Members only (a wallet already holding a token) or Invited wallets
 * (a `builder-stellar-merkle-v1` tree whose every leaf is `(address, 1)`, published at an
 * `ipfs://` URI). The contracts check the gate only on the way in; refunds, cancellations and
 * settlement never read it.
 */
import { Buffer } from 'buffer';

import { buildClaimTree, type ClaimTreeFile, verifyClaimTree } from '@/lib/minter/tree';

export type SaleGateKind = 'open' | 'holders' | 'allowlist';

/** A gate as the app shows and edits it: hex root, published tree URI. */
export type SaleGateView =
  { kind: 'open' } | { kind: 'holders' } | { kind: 'allowlist'; root: string; treeUri: string };

/** The bindings' `SaleGate` (identical in the Auction and Marketplace packages). */
export type ChainSaleGate =
  | { tag: 'Open'; values: void }
  | { tag: 'Holders'; values: void }
  | { tag: 'Allowlist'; values: readonly [{ root: Uint8Array | Buffer; tree_uri: string }] };

export const OPEN_GATE: SaleGateView = { kind: 'open' };

export function gateFromChain(gate: ChainSaleGate): SaleGateView {
  if (gate.tag === 'Holders') return { kind: 'holders' };
  if (gate.tag === 'Allowlist') {
    const [list] = gate.values;
    return { kind: 'allowlist', root: Buffer.from(list.root).toString('hex'), treeUri: list.tree_uri };
  }
  return OPEN_GATE;
}

export function gateToChain(gate: SaleGateView): ChainSaleGate {
  if (gate.kind === 'holders') return { tag: 'Holders', values: undefined };
  if (gate.kind === 'allowlist')
    return {
      tag: 'Allowlist',
      values: [{ root: Buffer.from(gate.root, 'hex'), tree_uri: gate.treeUri }]
    };
  return { tag: 'Open', values: undefined };
}

/** What the contracts accept (`SaleGate::is_valid`): a non-zero 32-byte root and an ipfs:// tree. */
export function isValidGate(gate: SaleGateView): boolean {
  if (gate.kind !== 'allowlist') return true;
  return (
    /^[0-9a-f]{64}$/i.test(gate.root) &&
    !/^0{64}$/.test(gate.root) &&
    gate.treeUri.startsWith('ipfs://') &&
    gate.treeUri.length > 'ipfs://'.length &&
    new TextEncoder().encode(gate.treeUri).length <= 256
  );
}

/** "Who can join" labels (DESIGN.md voice: plain, calm). */
export const GATE_LABEL: Record<SaleGateKind, string> = {
  open: 'Everyone',
  holders: 'Members only',
  allowlist: 'Invited wallets'
};

export const GATE_DESCRIPTION: Record<SaleGateKind, string> = {
  open: 'Anyone with a Stellar wallet can take part.',
  holders: 'Only wallets that already hold a membership can take part.',
  allowlist: 'Only wallets on a published list can take part. The list is public.'
};

export type GatedAction = 'bid' | 'pool' | 'resale';

const ACTION_TEXT: Record<GatedAction, string> = {
  bid: 'Bidding',
  pool: 'This sale',
  resale: 'Buying resales'
};

/** One plain line for a wallet the gate refuses. */
export function gateRefusal(kind: SaleGateKind, action: GatedAction): string {
  if (kind === 'holders') return `${ACTION_TEXT[action]} is open to members only. This wallet holds no membership.`;
  return `${ACTION_TEXT[action]} is open to invited wallets. This wallet is not on the list.`;
}

// ---------------------------------------------------------------------------
// Allowlist trees: a claim tree with every amount "1", marked `kind: allowlist`
// ---------------------------------------------------------------------------

export const ALLOWLIST_KIND = 'allowlist';

export type AllowlistTreeFile = ClaimTreeFile & { kind: typeof ALLOWLIST_KIND };

/** Build the published allowlist file for `addresses` (deduplicated, in any order). */
export function buildAllowlistTree(addresses: string[], scope: { network: string; token: string }): AllowlistTreeFile {
  const unique = [...new Set(addresses.map((address) => address.trim()).filter(Boolean))];
  const tree = buildClaimTree(
    unique.map((address) => ({ address, amount: '1' })),
    { ...scope, list: 0 }
  );
  return { ...tree, kind: ALLOWLIST_KIND };
}

/** Check a fetched allowlist against the chain's root; returns the rebuilt tree or throws. */
export function verifyAllowlistTree(
  value: unknown,
  expected: { network: string; token: string; root: string }
): AllowlistTreeFile {
  const kind = (value as { kind?: unknown } | null)?.kind;
  if (kind !== ALLOWLIST_KIND) throw new Error('The published list is not an invite list.');
  const tree = verifyClaimTree(value, expected);
  if (Object.values(tree.claims).some((claim) => claim.amount !== '1'))
    throw new Error('The published list is not an invite list.');
  return { ...tree, kind: ALLOWLIST_KIND };
}

/** Parse pasted or uploaded addresses: one per line, or separated by commas or spaces. */
export function parseAllowlistAddresses(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,;]+/)
        .map((value) => value.trim())
        .filter(Boolean)
    )
  ];
}

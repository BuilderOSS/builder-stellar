/**
 * Who may bid, buy from a pool or buy a resale (docs/designs/private-sales.md): one proposal action
 * per gate. After launch the Treasury is the module admin, so a gate changes only by vote.
 */
import {
  BidGateForm,
  type GateActionDraft,
  PoolGateForm,
  ResaleGateForm
} from '@/components/sale-gates/gate-action-form';
import { gateDraftError, OPEN_GATE_DRAFT } from '@/components/sale-gates/sale-gate-fields';
import { GATE_LABEL, type SaleGateKind } from '@/lib/sale-gates/gate';

import type { ActionHandler, FormContext, PreconditionResult, ProposalQueuedAction, ValidationResult } from './types';

type GateType = 'set-bid-gate' | 'set-pool-gate' | 'set-resale-gate';

/** The gate as the encoder takes a `SaleGate` union (`{ tag, values }`). */
export function gateCallArg(draft: Pick<GateActionDraft, 'kind' | 'root' | 'treeUri'>) {
  if (draft.kind === 'holders') return { tag: 'Holders', values: [] };
  if (draft.kind === 'allowlist')
    return { tag: 'Allowlist', values: [{ root: draft.root.trim(), tree_uri: draft.treeUri.trim() }] };
  return { tag: 'Open', values: [] };
}

/** The gate fields a queued action keeps (the pasted addresses are not kept: the list is published). */
export function gateFields(draft: Pick<GateActionDraft, 'kind' | 'root' | 'treeUri'>) {
  return {
    gateKind: draft.kind,
    gateRoot: draft.kind === 'allowlist' ? draft.root : '',
    gateTreeUri: draft.kind === 'allowlist' ? draft.treeUri : ''
  };
}

/** A queued action's gate back as a draft. */
export function gateFromAction(action: ProposalQueuedAction): GateActionDraft {
  const kind = (['open', 'holders', 'allowlist'] as const).includes(action.gateKind)
    ? (action.gateKind as SaleGateKind)
    : 'open';
  return { ...OPEN_GATE_DRAFT, kind, root: String(action.gateRoot ?? ''), treeUri: String(action.gateTreeUri ?? '') };
}

/** "Who can buy from pool 3: invited wallets (ipfs://…)" */
export function gateText(action: ProposalQueuedAction) {
  const gate = gateFromAction(action);
  return gate.kind === 'allowlist'
    ? `${GATE_LABEL.allowlist.toLowerCase()} (${gate.treeUri})`
    : GATE_LABEL[gate.kind].toLowerCase();
}

/** A Marketplace released before private sales has no sale gates (no `pool_gate`). */
export const MARKET_NEEDS_SALE_GATES =
  'This tribe’s market is an earlier release without sale gates, so it cannot take this change. Upgrade it in Manage → Contract upgrades first.';

/**
 * Opening a pool or changing a market gate needs a market with sale gates: proposals are encoded
 * for the current release, whose calls carry the gate. Only a known earlier release is refused;
 * while the read is pending or failed, the form stays open as before.
 */
export function marketSaleGatesPrecondition(context: FormContext): PreconditionResult {
  return context.marketHasSaleGates === false
    ? { canExecute: false, reason: MARKET_NEEDS_SALE_GATES }
    : { canExecute: true };
}

function invalid(field: string, message: string): ValidationResult {
  return { valid: false, message, fields: { [field]: message } };
}

function gateHandler(type: GateType, label: string, description: string): ActionHandler<GateActionDraft> {
  return {
    type,
    label,
    description,
    group: 'Selling',
    FormComponent: type === 'set-bid-gate' ? BidGateForm : type === 'set-pool-gate' ? PoolGateForm : ResaleGateForm,
    getDefaultValues: () => ({ ...OPEN_GATE_DRAFT, ...(type === 'set-pool-gate' ? { poolId: '' } : {}) }),
    validate: (data) => {
      if (type === 'set-pool-gate' && !/^\d{1,10}$/.test(String(data.poolId ?? '').trim()))
        return invalid('poolId', 'Enter the pool number.');
      const error = gateDraftError(data);
      return error ? invalid('gate', error) : { valid: true };
    },
    serialize: (data) => ({
      id: crypto.randomUUID(),
      type,
      recipient: '',
      amount: '',
      ...gateFields(data),
      ...(type === 'set-pool-gate' ? { poolId: String(data.poolId ?? '').trim() } : {})
    }),
    deserialize: (action) => ({
      ...gateFromAction(action),
      ...(type === 'set-pool-gate' ? { poolId: String(action.poolId ?? '') } : {})
    }),
    buildCallVector: (data, context) => {
      if (type === 'set-bid-gate')
        return { target: context.config.auctionContractId, function: 'set_gate', args: [gateCallArg(data)] };
      if (type === 'set-pool-gate')
        return {
          target: context.config.marketplaceContractId,
          function: 'set_pool_gate',
          args: [Number(String(data.poolId ?? '').trim()), gateCallArg(data)]
        };
      return { target: context.config.marketplaceContractId, function: 'set_resale_gate', args: [gateCallArg(data)] };
    },
    ...(type === 'set-bid-gate' ? {} : { checkPreconditions: marketSaleGatesPrecondition })
  };
}

export const setBidGateHandler = gateHandler(
  'set-bid-gate',
  'Change who can bid',
  'Let everyone, members only, or invited wallets bid in the auction'
);
export const setPoolGateHandler = gateHandler(
  'set-pool-gate',
  'Change who can buy from a pool',
  'Let everyone, members only, or invited wallets buy from an open pool'
);
export const setResaleGateHandler = gateHandler(
  'set-resale-gate',
  'Change who can buy resales',
  'Let everyone, members only, or invited wallets buy memberships members resell'
);

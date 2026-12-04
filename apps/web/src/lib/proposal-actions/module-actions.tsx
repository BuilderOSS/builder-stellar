'use client';

import { StrKey } from '@stellar/stellar-sdk';

import { CodeBlock, Text } from '@/components/ui';
import { getDeploymentConfig } from '@/lib/deployment-config';
import { isModuleKind, MODULE_COPY, type ModuleKind, specArg, validateModuleConfig } from '@/lib/modules/kinds';

import type { ActionFormProps, ActionHandler, ValidationResult } from './types';

/**
 * Module actions (docs/PROPOSAL_ACTIONS.md): the calls a proposal makes to add a module the
 * Manager deploys, register it with the Token, open it, or remove it. They are built as a batch from
 * Manage → Membership, never typed by hand, so each form here only shows what the proposal will do.
 */

const invalid = (message: string): ValidationResult => ({ valid: false, message });
const valid = (): ValidationResult => ({ valid: true });

function Summary({ lines }: { lines: string[] }) {
  return (
    <>
      <Text>Added from Manage → Membership, with the steps it needs. This shows what the proposal will do.</Text>
      <CodeBlock>{lines.join('\n')}</CodeBlock>
    </>
  );
}

/** Whether this tribe already has a module of the kind (the Token holds one per built-in kind). */
function existing(config: Record<string, unknown>, kind: ModuleKind) {
  const key =
    kind === 'auction' ? 'auctionContractId' : kind === 'marketplace' ? 'marketplaceContractId' : 'claimsContractId';
  return Boolean(config[key]);
}

// --- Create ------------------------------------------------------------------------------

export type CreateModuleDraft = {
  kind: ModuleKind;
  /** How many modules of this kind the Manager has deployed so far: the number this one is deployed as. */
  moduleNumber: string;
  /** Where the Manager says it will deploy (`predict_module_address`). */
  address: string;
  paymentAsset: string;
  reservePrice: string;
  duration: string;
  timeBuffer: string;
  feeBps: string;
};

function createConfig(data: CreateModuleDraft) {
  if (data.kind === 'auction')
    return {
      paymentAsset: data.paymentAsset,
      reservePrice: data.reservePrice,
      duration: data.duration,
      timeBuffer: data.timeBuffer
    };
  if (data.kind === 'marketplace') return { paymentAsset: data.paymentAsset, feeBps: data.feeBps };
  return { paymentAsset: data.paymentAsset };
}

export const createModuleHandler: ActionHandler<CreateModuleDraft> = {
  type: 'create-module',
  label: 'Add a module',
  description: 'Deploy an auction, market or claims module for this tribe',
  group: 'Rules',
  FormComponent: ({ value }: ActionFormProps<CreateModuleDraft>) => (
    <Summary
      lines={[
        value.kind ? `Deploy ${MODULE_COPY[value.kind].noun} as module number ${value.moduleNumber}` : 'Nothing chosen',
        value.address ? `Its address will be ${value.address}` : ''
      ].filter(Boolean)}
    />
  ),
  getDefaultValues: () => ({
    kind: 'marketplace',
    moduleNumber: '',
    address: '',
    paymentAsset: '',
    reservePrice: '',
    duration: '',
    timeBuffer: '',
    feeBps: ''
  }),
  validate: (data, context) => {
    if (!isModuleKind(data.kind)) return invalid('Choose a module.');
    if (!/^\d{1,9}$/.test(data.moduleNumber)) return invalid('The module number is missing. Add it again from Manage.');
    if (!StrKey.isValidContract(data.address))
      return invalid('The module’s address is missing. Add it again from Manage.');
    const config = createConfig(data);
    const problem = validateModuleConfig(data.kind, config as never);
    if (problem) return invalid(problem);
    if (existing(context.config as unknown as Record<string, unknown>, data.kind))
      return invalid(`This tribe already has ${MODULE_COPY[data.kind].noun}. Remove it first to replace it.`);
    return valid();
  },
  serialize: (data) => ({
    id: crypto.randomUUID(),
    type: 'create-module',
    recipient: data.address,
    amount: '',
    kind: data.kind,
    moduleNumber: data.moduleNumber,
    address: data.address,
    paymentAsset: data.paymentAsset,
    reservePrice: data.reservePrice,
    duration: data.duration,
    timeBuffer: data.timeBuffer,
    feeBps: data.feeBps
  }),
  deserialize: (action) => ({
    kind: isModuleKind(action.kind) ? action.kind : 'marketplace',
    moduleNumber: String(action.moduleNumber ?? ''),
    address: String(action.address ?? action.recipient ?? ''),
    paymentAsset: String(action.paymentAsset ?? ''),
    reservePrice: String(action.reservePrice ?? ''),
    duration: String(action.duration ?? ''),
    timeBuffer: String(action.timeBuffer ?? ''),
    feeBps: String(action.feeBps ?? '')
  }),
  buildCallVector: (data, context) => ({
    target: getDeploymentConfig().managerAddress,
    function: 'create_module',
    args: [context.tokenContractId, specArg(data.kind, createConfig(data) as never), Number(data.moduleNumber)]
  }),
  checkPreconditions: (context) =>
    context.config.treasuryContractId && context.config.adminAddress === context.config.treasuryContractId
      ? { canExecute: true }
      : { canExecute: false, reason: 'Adding a module by proposal works once the tribe has launched.' }
};

// --- Register ----------------------------------------------------------------------------

export type RegisterModuleDraft = { kind: ModuleKind; address: string; nonVoting: boolean };

export const registerModuleHandler: ActionHandler<RegisterModuleDraft> = {
  type: 'register-module',
  label: 'Register a module',
  description: 'Make a deployed module part of the tribe',
  group: 'Rules',
  FormComponent: ({ value }: ActionFormProps<RegisterModuleDraft>) => (
    <Summary
      lines={[
        value.kind ? `Register ${MODULE_COPY[value.kind].noun} (${value.address})` : 'Nothing chosen',
        value.nonVoting ? 'It holds memberships without votes.' : 'It keeps no votes to count.'
      ]}
    />
  ),
  getDefaultValues: () => ({ kind: 'marketplace', address: '', nonVoting: true }),
  validate: (data, context) => {
    if (!isModuleKind(data.kind)) return invalid('Choose a module.');
    if (!StrKey.isValidContract(data.address)) return invalid('Enter the module contract (C…).');
    // The Token refuses the Treasury (TreasuryIsNotAModule) and an auction or market whose memberships
    // would vote (InvalidKind).
    if (context.config.treasuryContractId && data.address === context.config.treasuryContractId)
      return invalid('The Treasury can’t be registered as a module.');
    if (typeof data.nonVoting !== 'boolean') return invalid('Say whether it holds memberships without votes.');
    if ((data.kind === 'auction' || data.kind === 'marketplace') && !data.nonVoting)
      return invalid(`${MODULE_COPY[data.kind].noun} must hold memberships without votes.`);
    return valid();
  },
  serialize: (data) => ({
    id: crypto.randomUUID(),
    type: 'register-module',
    recipient: data.address,
    amount: '',
    kind: data.kind,
    address: data.address,
    nonVoting: data.nonVoting
  }),
  deserialize: (action) => ({
    kind: isModuleKind(action.kind) ? action.kind : 'marketplace',
    address: String(action.address ?? action.recipient ?? ''),
    nonVoting: action.nonVoting !== false
  }),
  buildCallVector: (data, context) => ({
    target: context.tokenContractId,
    function: 'register_module',
    args: [data.kind, data.address, data.nonVoting]
  })
};

// --- Unregister --------------------------------------------------------------------------

export type UnregisterModuleDraft = { kind: ModuleKind; address: string };

export const unregisterModuleHandler: ActionHandler<UnregisterModuleDraft> = {
  type: 'unregister-module',
  label: 'Remove a module',
  description: 'Take a module out of the tribe. Its mint allowance goes with it.',
  group: 'Rules',
  FormComponent: ({ value }: ActionFormProps<UnregisterModuleDraft>) => (
    <Summary
      lines={[
        value.kind ? `Remove ${MODULE_COPY[value.kind].noun} (${value.address})` : 'Nothing chosen',
        'Its mint allowance is cleared with it.'
      ]}
    />
  ),
  getDefaultValues: () => ({ kind: 'marketplace', address: '' }),
  validate: (data) => {
    if (!isModuleKind(data.kind)) return invalid('Choose a module.');
    return StrKey.isValidContract(data.address) ? valid() : invalid('Enter the module contract (C…).');
  },
  serialize: (data) => ({
    id: crypto.randomUUID(),
    type: 'unregister-module',
    recipient: data.address,
    amount: '',
    kind: data.kind,
    address: data.address
  }),
  deserialize: (action) => ({
    kind: isModuleKind(action.kind) ? action.kind : 'marketplace',
    address: String(action.address ?? action.recipient ?? '')
  }),
  buildCallVector: (data, context) => ({
    target: context.tokenContractId,
    function: 'unregister_module',
    args: [data.address]
  }),
  checkPreconditions: (context) =>
    context.config.treasuryContractId && context.config.adminAddress === context.config.treasuryContractId
      ? { canExecute: true }
      : { canExecute: false, reason: 'Only a vote can remove a module, so this works once the tribe has launched.' }
};

// --- Open --------------------------------------------------------------------------------

export type OpenModuleDraft = { kind: Extract<ModuleKind, 'auction' | 'marketplace'>; address: string };

/**
 * Opens a module named by its address. The existing resume and reopen actions read the module from
 * the tribe's indexed settings, which has nothing for a module this same proposal is still adding.
 */
export const openModuleHandler: ActionHandler<OpenModuleDraft> = {
  type: 'open-module',
  label: 'Open a module',
  description: 'Start the first auction, or let sales in the market begin',
  group: 'Rules',
  FormComponent: ({ value }: ActionFormProps<OpenModuleDraft>) => (
    <Summary
      lines={[
        value.kind === 'auction' ? 'Start the first auction' : 'Open the market',
        value.address ? `Module ${value.address}` : ''
      ].filter(Boolean)}
    />
  ),
  getDefaultValues: () => ({ kind: 'marketplace', address: '' }),
  validate: (data) => {
    if (data.kind !== 'auction' && data.kind !== 'marketplace') return invalid('Only an auction or a market opens.');
    return StrKey.isValidContract(data.address) ? valid() : invalid('Enter the module contract (C…).');
  },
  serialize: (data) => ({
    id: crypto.randomUUID(),
    type: 'open-module',
    recipient: data.address,
    amount: '',
    kind: data.kind,
    address: data.address
  }),
  deserialize: (action) => ({
    kind: action.kind === 'auction' ? 'auction' : 'marketplace',
    address: String(action.address ?? action.recipient ?? '')
  }),
  buildCallVector: (data, context) => ({
    target: data.address,
    function: 'unpause',
    args: data.kind === 'auction' ? [context.treasuryAddress] : []
  })
};

// --- Clean-up before removal ---------------------------------------------------------------

const U32_MAX = 0xffffffff;

function tokenIdProblem(tokenId: string): ValidationResult | null {
  const value = tokenId.trim();
  return /^\d{1,10}$/.test(value) && Number(value) <= U32_MAX ? null : invalid('Enter the token number.');
}

export type ReturnListingDraft = { address: string; tokenId: string };

/**
 * `marketplace.return_listing(token_id)`: gives a listed token back to its seller and ends the listing,
 * so the market holds nothing when it is removed. The market must be paused (NotPaused); a listing
 * that is gone by then is skipped.
 */
export const returnListingHandler: ActionHandler<ReturnListingDraft> = {
  type: 'return-listing',
  label: 'Return a listing',
  description: 'Give a listed token back to its seller and end the listing. The market must be paused first.',
  group: 'Selling',
  FormComponent: ({ value }: ActionFormProps<ReturnListingDraft>) => (
    <Summary
      lines={[
        `Return membership #${value.tokenId} to its seller`,
        value.address ? `Market ${value.address}` : ''
      ].filter(Boolean)}
    />
  ),
  getDefaultValues: () => ({ address: '', tokenId: '' }),
  validate: (data) => {
    if (!StrKey.isValidContract(data.address)) return invalid('Enter the market contract (C…).');
    return tokenIdProblem(data.tokenId) ?? valid();
  },
  serialize: (data) => ({
    id: crypto.randomUUID(),
    type: 'return-listing',
    recipient: data.address,
    amount: '',
    address: data.address,
    tokenId: data.tokenId.trim()
  }),
  deserialize: (action) => ({
    address: String(action.address ?? action.recipient ?? ''),
    tokenId: String(action.tokenId ?? '')
  }),
  buildCallVector: (data) => ({
    target: data.address,
    function: 'return_listing',
    args: [Number(data.tokenId.trim())]
  })
};

export type RecoverTokenDraft = {
  kind: Extract<ModuleKind, 'auction' | 'marketplace'>;
  address: string;
  tokenId: string;
};

/**
 * `recover_token(token_id)` on the auction or the market: sends a token the module holds, but no
 * listing, pool, or running auction records, to the Treasury. Such a token was sent to the module
 * directly before the Token refused that (ModuleCustodyClosed, 7224). The module must be paused, and
 * the market must have swept every pool (PoolOpen).
 */
export const recoverTokenHandler: ActionHandler<RecoverTokenDraft> = {
  type: 'recover-token',
  label: 'Recover a token sent to the module',
  description: 'Send a token the auction or market holds, but nothing records, to the treasury.',
  group: 'Selling',
  FormComponent: ({ value }: ActionFormProps<RecoverTokenDraft>) => (
    <Summary
      lines={[
        `Send membership #${value.tokenId} to the treasury`,
        value.address ? `${value.kind === 'auction' ? 'Auction' : 'Market'} ${value.address}` : ''
      ].filter(Boolean)}
    />
  ),
  getDefaultValues: () => ({ kind: 'marketplace', address: '', tokenId: '' }),
  validate: (data) => {
    if (data.kind !== 'auction' && data.kind !== 'marketplace')
      return invalid('Only an auction or a market can send a token back.');
    if (!StrKey.isValidContract(data.address)) return invalid('Enter the module contract (C…).');
    return tokenIdProblem(data.tokenId) ?? valid();
  },
  serialize: (data) => ({
    id: crypto.randomUUID(),
    type: 'recover-token',
    recipient: data.address,
    amount: '',
    kind: data.kind,
    address: data.address,
    tokenId: data.tokenId.trim()
  }),
  deserialize: (action) => ({
    kind: action.kind === 'auction' ? 'auction' : 'marketplace',
    address: String(action.address ?? action.recipient ?? ''),
    tokenId: String(action.tokenId ?? '')
  }),
  buildCallVector: (data) => ({
    target: data.address,
    function: 'recover_token',
    args: [Number(data.tokenId.trim())]
  })
};

export const moduleHandlers: ActionHandler[] = [
  createModuleHandler,
  registerModuleHandler,
  unregisterModuleHandler,
  openModuleHandler,
  returnListingHandler,
  recoverTokenHandler
] as ActionHandler[];

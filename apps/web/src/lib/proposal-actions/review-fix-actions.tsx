import { CodeBlock, Text } from '@/components/ui';
import { moduleAddressKeys, type UpgradeModule } from '@/lib/admin-module-versions';
import type { ActionFormProps, ActionHandler } from '@/lib/proposal-actions/types';
import { type AuthNodeDraft, describeAuthNodes, validateAuthNodes } from '@/lib/treasury-authorize';

const invalid = (message: string) => ({ valid: false as const, message });
const valid = () => ({ valid: true as const });

function Readonly({ lines }: { lines: string[] }) {
  return <CodeBlock>{lines.join('\n') || 'Nothing configured.'}</CodeBlock>;
}

export type TreasuryAuthorizeDraft = { nodes: AuthNodeDraft[] };
/**
 * Treasury.authorize(nodes): attaches nested authorization to the NEXT action of
 * the same proposal. Prepared by a guided flow (e.g. Treasury purchase), never
 * typed by hand; validated by simulating Treasury.check_authorization first.
 */
export const treasuryAuthorizeHandler: ActionHandler<TreasuryAuthorizeDraft> = {
  type: 'treasury-authorize',
  label: 'Authorise the next action (Treasury)',
  description: 'Attach a nested Treasury authorisation tree to the following action',
  group: 'Advanced',
  FormComponent: ({ value }: ActionFormProps<TreasuryAuthorizeDraft>) => (
    <>
      <Text>Prepared by a guided flow. The tree applies only to the next action in this proposal.</Text>
      <Readonly lines={describeAuthNodes(value.nodes ?? [])} />
    </>
  ),
  getDefaultValues: () => ({ nodes: [] }),
  validate: (data) => {
    const error = validateAuthNodes(data.nodes);
    return error ? invalid(error) : valid();
  },
  serialize: (data) => ({
    id: crypto.randomUUID(),
    type: 'treasury-authorize',
    recipient: '',
    amount: '',
    nodes: data.nodes
  }),
  deserialize: (action) => ({ nodes: Array.isArray(action.nodes) ? action.nodes : [] }),
  buildCallVector: (data, context) => ({
    target: context.config.treasuryContractId,
    function: 'authorize',
    args: [data.nodes]
  })
};

export type TreasuryBuyListingDraft = { tokenId: string; maxPrice: string; proof?: string[] };

const PROOF_NODE = /^[0-9a-f]{64}$/i;

/**
 * marketplace.buy(token_id, treasury, max_price, proof): must follow its treasury-authorize action.
 * `proof` is the Treasury's invite-list proof when resales are open to invited wallets, found
 * when the purchase is prepared (docs/designs/private-sales.md); empty otherwise.
 */
export const treasuryBuyListingHandler: ActionHandler<TreasuryBuyListingDraft> = {
  type: 'treasury-buy-listing',
  label: 'Buy a listing for the treasury',
  description: 'The treasury buys a token listed in the market, paying no more than the reviewed price',
  group: 'Treasury',
  FormComponent: ({ value }: ActionFormProps<TreasuryBuyListingDraft>) => (
    <Readonly
      lines={[
        `Token #${value.tokenId}`,
        `Max price (base units): ${value.maxPrice}`,
        ...(value.proof?.length ? [`Invite-list proof: ${value.proof.length} hashes`] : [])
      ]}
    />
  ),
  getDefaultValues: () => ({ tokenId: '', maxPrice: '', proof: [] }),
  validate: (data) => {
    if (!/^\d+$/.test(data.tokenId) || !/^\d+$/.test(data.maxPrice) || BigInt(data.maxPrice) <= 0n)
      return invalid('Enter the token id and a positive maximum price.');
    const proof = data.proof ?? [];
    if (proof.length > 32 || proof.some((node) => !PROOF_NODE.test(node)))
      return invalid('The invite-list proof is not valid. Prepare the purchase again.');
    return valid();
  },
  serialize: (data) => ({
    id: crypto.randomUUID(),
    type: 'treasury-buy-listing',
    recipient: '',
    amount: data.maxPrice,
    tokenId: data.tokenId,
    maxPrice: data.maxPrice,
    proof: data.proof ?? []
  }),
  deserialize: (action) => ({
    tokenId: action.tokenId || '',
    maxPrice: action.maxPrice || action.amount || '',
    proof: Array.isArray(action.proof) ? action.proof.map(String) : []
  }),
  buildCallVector: (data, context) => ({
    target: context.config.marketplaceContractId,
    function: 'buy',
    args: [data.tokenId, context.config.treasuryContractId, data.maxPrice, data.proof ?? []]
  })
};

export type RegenerateTokenDraft = { tokenId: string };
/** metadata.regenerate(token_id): seeds a token that was minted without traits. */
export const regenerateTokenHandler: ActionHandler<RegenerateTokenDraft> = {
  type: 'regenerate-token-traits',
  label: 'Seed traits for a token',
  description: 'Assign traits to a token minted before the artwork existed (Metadata regenerate)',
  group: 'Membership',
  FormComponent: ({ value }: ActionFormProps<RegenerateTokenDraft>) => <Readonly lines={[`Token #${value.tokenId}`]} />,
  getDefaultValues: () => ({ tokenId: '' }),
  validate: (data) => (/^\d+$/.test(data.tokenId) ? valid() : invalid('Enter a token id.')),
  serialize: (data) => ({
    id: crypto.randomUUID(),
    type: 'regenerate-token-traits',
    recipient: '',
    amount: '',
    tokenId: data.tokenId
  }),
  deserialize: (action) => ({ tokenId: action.tokenId || '' }),
  buildCallVector: (data, context) => ({
    target: context.config.metadataContractId,
    function: 'regenerate',
    args: [data.tokenId]
  })
};

export type MigrateModuleDraft = { module: UpgradeModule | '' };
/** module.migrate(): advances the storage version after an upgrade that changed storage. */
export const migrateModuleHandler: ActionHandler<MigrateModuleDraft> = {
  type: 'migrate-dao-module',
  label: 'Migrate module storage',
  description: 'Run a module’s storage migration (right after an upgrade that changes storage)',
  group: 'System',
  // Every contract is at storage version 1, so a migration fails with NothingToMigrate. It only
  // belongs after an upgrade that changes storage, never picked by hand.
  pickable: false,
  FormComponent: ({ value }: ActionFormProps<MigrateModuleDraft>) => (
    <Readonly lines={[`Module: ${value.module || 'none'}`]} />
  ),
  getDefaultValues: () => ({ module: '' }),
  validate: (data, context) =>
    data.module && data.module in moduleAddressKeys && context.config[moduleAddressKeys[data.module]]
      ? valid()
      : invalid('Choose one of the tribe’s modules.'),
  serialize: (data) => ({
    id: crypto.randomUUID(),
    type: 'migrate-dao-module',
    recipient: '',
    amount: '',
    module: data.module
  }),
  deserialize: (action) => ({ module: action.module || '' }),
  buildCallVector: (data, context) => {
    if (!data.module) throw new Error('Choose one of the tribe’s modules.');
    return { target: context.config[moduleAddressKeys[data.module]], function: 'migrate', args: [] };
  }
};

export const reviewFixHandlers = [
  treasuryAuthorizeHandler,
  treasuryBuyListingHandler,
  regenerateTokenHandler,
  migrateModuleHandler
] as ActionHandler[];

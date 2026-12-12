import { Asset, StrKey } from '@stellar/stellar-sdk';
import { z } from 'zod';

import { getNetworkConfig } from '@/config/networks';
import { DEFAULT_FAST_TRACK, fastTrackErrors } from '@/lib/fast-track';

import { getTreasuryAssets } from './assets-config';
import { decimalToStroops, MIN_RESERVE_PRICE_STROOPS } from './auction-values';
import { isSafeContractText, SAFE_TEXT_MESSAGE } from './contract-text';
import {
  isProfileImageUrl,
  isProfileLinkUrl,
  MAX_LINK_LABEL,
  MAX_PROFILE_BYTES,
  MAX_PROFILE_LINKS,
  profileBytes
} from './dao-profile';
import { formatDuration } from './duration';
import {
  MAX_AUCTION_TIME_BUFFER_SECONDS,
  MAX_MARKETPLACE_FEE_BPS,
  MAX_VETOER_TERM_SECONDS,
  MIN_AUCTION_TIME_BUFFER_SECONDS,
  validateQueueDelay,
  validateVotingDelay,
  validateVotingPeriod
} from './governance-limits';
import {
  DEFAULT_NQG_ACTIVATION_DELAY,
  MAX_NQG_ACTIVATION_DELAY,
  minNqgActivationDelay,
  NQG_CYCLE_TOO_LONG,
  nqgCycleTooLong
} from './nqg';
import {
  isValidHttpUrl,
  isValidStellarAddress,
  isValidTokenSymbol,
  MAX_TOKEN_NAME_BYTES,
  MAX_TOKEN_SYMBOL_LENGTH,
  TOKEN_NAME_LENGTH_MESSAGE,
  utf8Length
} from './validation';

export type CreationNetwork = 'testnet' | 'public' | 'local';
export const configuredCreationNetwork = (): CreationNetwork => {
  const value = process.env.NEXT_PUBLIC_NETWORK;
  return value === 'public' || value === 'local' ? value : 'testnet';
};
export const creationAssets = (network: CreationNetwork) =>
  getTreasuryAssets(network)
    .filter((asset) => ['USDC', 'XLM'].includes(asset.code) && asset.contractId)
    .map((asset) =>
      network === 'local' && asset.isNative
        ? { ...asset, contractId: Asset.native().contractId(getNetworkConfig(network).networkPassphrase) }
        : asset
    );
const withinContractString = (value: string) => new TextEncoder().encode(value).length <= 256;
// The Metadata contract refuses a renderer base that does not start with
// `https://` or `http://` (lower case) or is not safe text (InvalidName).
const httpUrl = z
  .string()
  .refine((value) => isValidHttpUrl(value) && /^https?:\/\//.test(value), 'Enter an HTTP or HTTPS URL')
  .refine(withinContractString, 'Use at most 256 bytes')
  .refine(isSafeContractText, SAFE_TEXT_MESSAGE);
const templatedUrl = httpUrl.refine(
  (value) => withinContractString(value.replaceAll('{daoId}', 'C'.repeat(56))),
  'The resolved tribe URL must fit within 256 bytes'
);
const timing = (validate: (seconds: number) => string | null) =>
  z
    .number()
    .int()
    .superRefine((seconds, ctx) => {
      const error = validate(seconds);
      if (error) ctx.addIssue({ code: 'custom', message: error });
    });
/** Mirrors the Manager's `validate_slug`: 4-63 chars of [a-z0-9-], no leading/trailing/doubled hyphen. */
export function isValidSlug(value: string) {
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value) && value.length >= 4 && value.length <= 63;
}
const identitySchema = z.object({
  slug: z.string().refine(isValidSlug, 'Use 4-63 lowercase letters, numbers or single hyphens'),
  tokenName: z
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .refine((value) => utf8Length(value) <= MAX_TOKEN_NAME_BYTES, TOKEN_NAME_LENGTH_MESSAGE)
    // The on-chain token JSON copies the name verbatim and wallets show it:
    // the token's `common::is_safe_text` check (InvalidName, 7207).
    .refine(isSafeContractText, SAFE_TEXT_MESSAGE),
  tokenSymbol: z
    .string()
    .refine(isValidTokenSymbol, `Use capital letters or numbers, up to ${MAX_TOKEN_SYMBOL_LENGTH} characters`),
  contractImage: z.string().refine(isProfileImageUrl, 'Use an https:// or ipfs:// image address')
});
const profileLinkSchema = z.object({
  label: z
    .string()
    .trim()
    .min(1, 'Give this link a label')
    .refine((value) => [...value].length <= MAX_LINK_LABEL, `Labels are at most ${MAX_LINK_LABEL} characters`),
  url: z.string().trim().refine(isProfileLinkUrl, 'Links start with https://, http://, mailto: or ipfs://')
});
/** The community profile (description in markdown, links, image) must fit MAX_PROFILE_BYTES serialized. */
const profileFits = (info: { description: string; links: { label: string; url: string }[]; contractImage: string }) =>
  profileBytes({ description: info.description, links: info.links, image: info.contractImage }) <= MAX_PROFILE_BYTES;
const basicInfoSchema = identitySchema
  .extend({
    description: z.string().trim().min(12, 'Use at least 12 characters'),
    links: z.array(profileLinkSchema).max(MAX_PROFILE_LINKS, `Use at most ${MAX_PROFILE_LINKS} links`),
    rendererBase: templatedUrl
  })
  .refine(profileFits, {
    path: ['description'],
    message: `The description, links and image together are over the ${MAX_PROFILE_BYTES}-byte limit`
  });
const auctionSchema = z.object({
  enabled: z.boolean(),
  paymentAsset: z.string().min(1, 'Choose a payment asset'),
  reservePrice: z.string().superRefine((value, ctx) => {
    const amount = decimalToStroops(value);
    if (amount === null || amount < MIN_RESERVE_PRICE_STROOPS || amount > (1n << 127n) - 1n)
      ctx.addIssue({ code: 'custom', message: 'Use an amount from 0.0001 with up to 7 decimal places (within i128)' });
  }),
  duration: z.number().int().min(300).max(2_592_000),
  timeBuffer: z.number().int().min(MIN_AUCTION_TIME_BUFFER_SECONDS).max(MAX_AUCTION_TIME_BUFFER_SECONDS),
  /** Only approved wallets bid (docs/designs/private-sales.md); the gate is set in Setup. Older drafts: open. */
  private: z.boolean().default(false)
});
const marketplaceSchema = z.object({
  enabled: z.boolean(),
  paymentAsset: z.string().min(1, 'Choose a payment asset'),
  secondaryFeeBps: z
    .number()
    .int()
    .min(0)
    .max(MAX_MARKETPLACE_FEE_BPS, 'The marketplace fee is at most 2,500 bps (25%).'),
  /**
   * Only approved wallets buy (docs/designs/private-sales.md): the market is made the tribe's transfer
   * agent so members can resell to approved wallets while memberships are locked. Older drafts: open.
   */
  private: z.boolean().default(false)
});
/** A ClaimMinter for invite and claim lists (registry kind `claims`), priced in the auction's asset. */
const claimsSchema = z.object({ enabled: z.boolean() });
/** The membership switches (docs/designs/locked-tokens.md); all off is an open community. */
const tokenSettingsSchema = z.object({
  transfersLocked: z.boolean(),
  membersOnlyDelegation: z.boolean(),
  daoRecovery: z.boolean()
});
export const OPEN_MEMBERSHIP = { transfersLocked: false, membersOnlyDelegation: false, daoRecovery: false };
const governanceObject = z.object({
  votingDelay: timing(validateVotingDelay),
  votingPeriod: timing(validateVotingPeriod),
  queueDelay: timing(validateQueueDelay),
  quorumBps: z.number().int().min(1).max(5_000), // common::MAX_QUORUM_BPS (50%)
  proposalThreshold: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  /**
   * Where voting power comes from: '' for the tribe's token (token-weighted), else a vote source
   * the Manager approved (docs/designs/governance-adapter.md). Permanent once created. Drafts saved
   * before this existed are token-weighted.
   */
  voteSource: z
    .string()
    .refine((value) => value === '' || StrKey.isValidContract(value), 'Choose an approved vote source')
    .default(''),
  /** The vote source's `decimals()`: `proposalThreshold` is in whole votes and scaled by it. */
  voteSourceDecimals: z.number().int().min(0).max(38).optional(),
  /**
   * Votes come from Neural Quorum Governance: the Manager deploys the tribe's own NQG vote source at
   * creation (docs/designs/governance-adapter.md §4a). Needs locked memberships and an `nqgSource`,
   * and can't be combined with an approved vote source.
   */
  nqgEnabled: z.boolean().default(false),
  /** The NQG contract scores are copied from. Kept while NQG is switched off, so it isn't retyped. */
  nqgSource: z.string().trim().default(''),
  /**
   * Seconds a new NQG round waits after it is copied before it counts (members can check it first).
   * With NQG on, at least the Governor's cycle plus a day (`governanceSchema`); a draft with NQG off
   * keeps whatever it saved.
   */
  nqgActivationDelay: z
    .number()
    .int()
    .min(0)
    .max(MAX_NQG_ACTIVATION_DELAY, 'At most 30 days.')
    .default(DEFAULT_NQG_ACTIVATION_DELAY),
  /**
   * An optional vetoer (docs/SECURITY_MODEL.md, "Vetoer"), off by default. It isn't part of
   * `create_dao`: the launch checklist names it in Setup with the Governor's `set_vetoer`, and the
   * named address accepts the role. Drafts saved before this existed have it off.
   */
  vetoerEnabled: z.boolean().default(false),
  /** The vetoer: an account (G…) or a contract account (C…). Kept while no vetoer is chosen. */
  vetoer: z.string().trim().default(''),
  /** Unix seconds from which the vetoer can no longer veto; null for no end date. */
  vetoerUntil: z.number().int().positive().nullable().default(null),
  /**
   * Start with the supermajority fast track (docs/designs/supermajority-fast-track.md): part of
   * `create_dao` (`GovernanceConfig.fast_track`). Off by default; drafts saved before this have it off.
   */
  fastTrackEnabled: z.boolean().default(false),
  /** Its values, kept while it is off so they aren't retyped. Checked only when it is on. */
  fastTrack: z
    .object({
      thresholdBps: z.number().int(),
      votingDelay: z.number().int(),
      votingPeriod: z.number().int(),
      queueDelay: z.number().int(),
      earlyDecision: z.boolean()
    })
    .default(DEFAULT_FAST_TRACK)
});
/**
 * With NQG on, the Manager refuses a wait shorter than the wait before voting opens, the voting
 * period and the safety delay together, plus one day (`InvalidNqgConfig`, 7151): members need a full
 * vote to drop a bad round before it counts.
 */
const governanceSchema = governanceObject.superRefine((governance, ctx) => {
  if (governance.fastTrackEnabled)
    for (const [field, message] of Object.entries(fastTrackErrors(governance.fastTrack)))
      ctx.addIssue({ code: 'custom', path: ['fastTrack', field], message });
  if (governance.vetoerEnabled) {
    if (!StrKey.isValidEd25519PublicKey(governance.vetoer) && !StrKey.isValidContract(governance.vetoer))
      ctx.addIssue({
        code: 'custom',
        path: ['vetoer'],
        message: 'Enter a Stellar address (G… or C…), or choose No vetoer.'
      });
    // The end date depends on the clock, so it is checked by `vetoerTermIssues` when the Voting
    // step is validated and before creating, never here: this schema also fingerprints frozen
    // creation records, which must stay recoverable after the date passes.
  }
  if (!governance.nqgEnabled) return;
  // The cycle plus a day is over the 30-day cap: no wait fits, so ask for shorter timings instead.
  if (nqgCycleTooLong(governance)) {
    ctx.addIssue({ code: 'custom', path: ['nqgActivationDelay'], message: NQG_CYCLE_TOO_LONG });
    return;
  }
  const shortest = minNqgActivationDelay(governance);
  if (governance.nqgActivationDelay < shortest)
    ctx.addIssue({
      code: 'custom',
      path: ['nqgActivationDelay'],
      message: `At least ${formatDuration(shortest, { style: 'long', maxUnits: 4 })} with these timings: the wait before voting opens, the voting period, and the safety delay together, plus 1 day.`
    });
});
const draftConfigurationObject = z.object({
  basicInfo: basicInfoSchema,
  auction: auctionSchema,
  marketplace: marketplaceSchema,
  // Drafts saved before these existed open as an open community without claims.
  claims: claimsSchema.default({ enabled: false }),
  tokenSettings: tokenSettingsSchema.default(OPEN_MEMBERSHIP),
  governance: governanceSchema
});
function refineVoteSource(config: Parameters<typeof voteSourceIssues>[0], ctx: z.RefinementCtx) {
  for (const issue of voteSourceIssues(config)) ctx.addIssue({ code: 'custom', ...issue });
}
export const draftConfigurationSchema = draftConfigurationObject.superRefine(refineVoteSource);
export { MAX_VETOER_TERM_SECONDS };

/**
 * The vetoer's end date, when one is chosen: required, in the future, and at most a year ahead
 * (`set_vetoer` refuses anything else, InvalidVetoerSunset 7523). It depends on the clock, so it
 * is not part of the schema (see `governanceSchema`).
 */
export function vetoerTermIssues(
  governance: { vetoerEnabled?: boolean; vetoerUntil?: number | null },
  nowMs: number
): Array<{ path: ['governance', 'vetoerUntil']; message: string }> {
  if (!governance.vetoerEnabled) return [];
  const until = governance.vetoerUntil ?? null;
  const path: ['governance', 'vetoerUntil'] = ['governance', 'vetoerUntil'];
  if (until === null) return [{ path, message: 'Choose when the vetoer’s power ends: at most a year from now.' }];
  if (until * 1000 <= nowMs) return [{ path, message: 'Choose an end date in the future.' }];
  if (until - Math.floor(nowMs / 1000) > MAX_VETOER_TERM_SECONDS)
    return [{ path, message: 'Choose an end date at most a year from now. The tribe can renew it by vote.' }];
  return [];
}

/** Why NQG can't be used with memberships that can be sold freely (the Manager refuses them, 7150). */
export const NQG_NEEDS_LOCK =
  'NQG needs memberships that change hands only with the tribe’s approval. Lock them on the Membership step.';
/**
 * The vote-source rules that span sections: NQG needs locked memberships (the Manager refuses
 * otherwise, 7150), and a tribe has one vote source.
 */
export function voteSourceIssues(config: {
  tokenSettings: { transfersLocked: boolean };
  governance: { voteSource?: string; nqgEnabled?: boolean; nqgSource?: string };
}): Array<{ path: string[]; message: string }> {
  if (!config.governance.nqgEnabled) return [];
  if (!config.governance.nqgSource || !StrKey.isValidContract(config.governance.nqgSource))
    return [{ path: ['governance', 'nqgSource'], message: 'Enter the NQG contract address (C…)' }];
  if (config.governance.voteSource)
    return [{ path: ['governance', 'nqgSource'], message: 'Choose NQG or an approved vote source, not both.' }];
  if (!config.tokenSettings.transfersLocked)
    return [
      {
        path: ['governance', 'nqgSource'],
        message: NQG_NEEDS_LOCK
      }
    ];
  return [];
}
export const createDaoSchema = draftConfigurationObject
  .extend({ launchAdmin: z.string().refine(isValidStellarAddress, 'Connect a valid Stellar wallet') })
  .superRefine(refineVoteSource);
export type DraftConfiguration = z.infer<typeof draftConfigurationSchema>;
export type CreateDaoFormData = z.infer<typeof createDaoSchema>;
export function validateCreationAssets(config: DraftConfiguration, network: CreationNetwork) {
  const allowed = new Set(creationAssets(network).map((asset) => asset.contractId));
  // Only the modules the community is created with carry a payment asset; claims use the auction's.
  const used = [
    ...(config.auction.enabled || config.claims.enabled ? [config.auction.paymentAsset] : []),
    ...(config.marketplace.enabled ? [config.marketplace.paymentAsset] : [])
  ];
  if (used.some((asset) => !allowed.has(asset)))
    throw new Error('Payment assets must come from the registry for this draft’s network.');
}
export type CreateDaoSection = 'basicInfo' | 'membership' | 'governance' | 'review';
export const CREATE_DAO_SECTIONS: Array<{ id: CreateDaoSection; title: string }> = [
  { id: 'basicInfo', title: 'Identity' },
  { id: 'membership', title: 'Membership' },
  { id: 'governance', title: 'Governance' },
  { id: 'review', title: 'Review' }
];
export const sectionSchemas = {
  basicInfo: identitySchema,
  membership: z.object({
    basicInfo: z.object({
      description: z.string().trim().min(12, 'Use at least 12 characters'),
      links: z.array(profileLinkSchema).max(MAX_PROFILE_LINKS)
    }),
    auction: auctionSchema,
    marketplace: marketplaceSchema,
    claims: claimsSchema.default({ enabled: false }),
    tokenSettings: tokenSettingsSchema.default(OPEN_MEMBERSHIP)
  }),
  governance: governanceSchema
};

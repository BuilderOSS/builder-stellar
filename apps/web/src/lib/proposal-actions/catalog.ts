import type { ComponentType } from 'react';

import type { AdminValueDraft } from '@/components/admin/admin-action-forms';
import {
  durationSettingForm,
  ProposalThresholdSettingForm,
  QuorumSettingForm,
  StartingPriceSettingForm,
  wholeNumberSettingForm
} from '@/components/proposal-actions/setting-forms';
import type { GovernorSettings } from '@/lib/admin-queries';
import type { AuctionStatus } from '@/lib/auction-status';
import { formatStroops } from '@/lib/auction-values';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { formatDuration } from '@/lib/duration';
import { DEFAULT_FAST_TRACK, type FastTrackState, percentOfVotes } from '@/lib/fast-track';
import { feePercentText } from '@/lib/marketplace/amount';
import type { MarketplaceConfig } from '@/lib/marketplace/types';
import type { MembershipState } from '@/lib/membership-state';
import type { NqgAdapterInfo, NqgEpochs } from '@/lib/nqg';
import { NQG_ACTION_TYPES } from '@/lib/proposal-actions/nqg-actions';
import { getActionHandler, getAllActionHandlers } from '@/lib/proposal-actions/registry';
import type { ActionFormProps, ActionHandler, ProposalActionType } from '@/lib/proposal-actions/types';
import { formatVoteCount, votesWord } from '@/lib/vote-format';

import { ACTION_SOURCES, type ActionSourceKey, defaultSourceKey } from './action-request';

/** The tribe's live settings the composer and Manage pages read, whichever have loaded. */
export type SettingValues = {
  governor?: GovernorSettings;
  auction?: AuctionStatus & { assetCode?: string };
  membership?: MembershipState;
  /** The market's config, with its payment asset's code ("XLM") when it is a known asset. */
  marketplace?: (MarketplaceConfig & { assetCode?: string }) | null;
  /** Whether the tribe's ClaimMinter has `close_list`; releases up to 0.5.0 don't. */
  claimsCanCloseLists?: boolean;
  /** Whether the tribe's Marketplace has sale gates (`pool_gate`); releases before private sales don't. */
  marketHasSaleGates?: boolean;
  /** Whether the tribe's Governor has the veto (`vetoer`); false for an earlier release, undefined while read. */
  governorHasVeto?: boolean;
  /** The tribe's fast track; null for a Governor from before it, undefined while read. */
  fastTrack?: FastTrackState | null;
  /** Decimal places of the tribe's votes: 9 for NQG scores, 0 for token votes; undefined while read. */
  voteDecimals?: number;
  /** The tribe's NQG vote source and where its scores stand; null when it votes another way, undefined while read. */
  nqg?: NqgSettingValues | null;
};

/** A tribe's NQG vote source, as the composer reads it. */
export type NqgSettingValues = NqgAdapterInfo & {
  /** The adapter's address: what its proposals call. */
  address: string;
  /** The round that counts and any copy in progress; null until read. */
  epochs: NqgEpochs | null;
};

/** Where an action sits in the picker. "Elsewhere" actions are prepared on their own page and never picked. */
export type PickerSection = 'intent' | 'setting' | 'advanced' | 'elsewhere';

/** The tribe's parts, as the Manage navigation groups them. */
export type TribePart = 'Tribe' | 'Membership' | 'Rules' | 'Selling' | 'Treasury' | 'System';
export const TRIBE_PARTS: TribePart[] = ['Tribe', 'Membership', 'Rules', 'Selling', 'Treasury', 'System'];

/** A setting's live value, in the form's own draft so an edit starts from it, and in words. */
export type CurrentValue<TData = unknown> = { draft: TData; text: string };

export type ActionMeta = {
  section: PickerSection;
  part: TribePart;
  /** "Choose what to do" tiles: what the member wants, in their words. */
  intent?: string;
  /** The live value, when it can be read. */
  currentValue?: (values: SettingValues) => CurrentValue | null;
  /** The setting's own form, shared by the composer and its Manage page. Defaults to the handler's. */
  Form?: ComponentType<ActionFormProps<any>>;
  /** Pickers search these as well as the label. */
  keywords?: string;
};

/** Why an action can't be picked for this tribe, and where to fix it. */
export type Availability =
  { available: true } | { available: false; reason: string; fixHref?: string; fixLabel?: string };

/** Off: an edit starts from the app's defaults with the fast track on. */
const DEFAULT_FAST_TRACK_DRAFT = { ...DEFAULT_FAST_TRACK, mode: 'on' as const };
const long = (seconds: number) => formatDuration(seconds, { style: 'long' });

function governorValue(
  read: (governor: GovernorSettings) => number | bigint | undefined,
  format: (v: number) => string
) {
  return (values: SettingValues): CurrentValue<AdminValueDraft> | null => {
    const value = values.governor ? read(values.governor) : undefined;
    if (value === undefined) return null;
    return { draft: { value: String(value) }, text: format(Number(value)) };
  };
}

function auctionValue(read: (auction: AuctionStatus) => string | number, format: (value: string) => string) {
  return (values: SettingValues): CurrentValue<AdminValueDraft> | null => {
    if (!values.auction) return null;
    const value = String(read(values.auction));
    return { draft: { value }, text: format(value) };
  };
}

function switchValue(key: keyof MembershipState['settings']) {
  return (values: SettingValues): CurrentValue<{ enabled: boolean }> | null => {
    const enabled = values.membership?.settings[key];
    return enabled === undefined ? null : { draft: { enabled: !enabled }, text: enabled ? 'On' : 'Off' };
  };
}

const pausedText = (paused: boolean | undefined) => (paused === undefined ? null : paused ? 'Paused' : 'Running');

/** Picker metadata for every registered action, keyed by type. Handlers keep their call logic; this says where they go. */
export const ACTION_CATALOG: Record<ProposalActionType, ActionMeta> = {
  // Choose what to do
  'transfer-sac-token': {
    section: 'intent',
    part: 'Treasury',
    intent: 'Pay someone',
    keywords: 'send funds xlm usdc payout'
  },
  'batch-mint-governance-token': {
    section: 'intent',
    part: 'Membership',
    intent: 'Add members',
    keywords: 'mint tokens'
  },
  'mint-governance-token': { section: 'intent', part: 'Membership', intent: 'Add one member', keywords: 'mint token' },
  'transfer-dao-token': {
    section: 'intent',
    part: 'Treasury',
    intent: 'Give a treasury token',
    keywords: 'membership nft'
  },
  'dao-transfer': {
    section: 'intent',
    part: 'Membership',
    intent: 'Recover a membership',
    keywords: 'lost key move token'
  },
  'treasury-buy-listing': {
    section: 'elsewhere',
    part: 'Treasury',
    intent: 'Buy a listing',
    keywords: 'market purchase'
  },

  // Change a setting
  'set-token-metadata': { section: 'setting', part: 'Tribe', keywords: 'name symbol' },
  'change-dao-slug': { section: 'elsewhere', part: 'Tribe', keywords: 'link url' },
  'update-dao-profile': { section: 'elsewhere', part: 'Tribe', keywords: 'description image links' },
  'set-transfers-locked': {
    section: 'setting',
    part: 'Membership',
    currentValue: switchValue('transfersLocked'),
    keywords: 'lock sell transfer'
  },
  'set-members-only-delegation': {
    section: 'setting',
    part: 'Membership',
    currentValue: switchValue('membersOnlyDelegation'),
    keywords: 'delegate'
  },
  'set-dao-recovery': {
    section: 'setting',
    part: 'Membership',
    currentValue: switchValue('daoRecovery'),
    keywords: 'recover'
  },
  'change-mint-allowance': { section: 'setting', part: 'Membership', keywords: 'module mint allowance' },
  'add-artwork-properties': { section: 'elsewhere', part: 'Membership', keywords: 'artwork layers' },
  'set-artwork-renderer': { section: 'elsewhere', part: 'Membership', keywords: 'artwork renderer images' },
  'regenerate-token-traits': { section: 'elsewhere', part: 'Membership', keywords: 'seed traits' },
  'open-claim-list': { section: 'elsewhere', part: 'Membership', keywords: 'claims allowlist' },
  'close-claim-list': { section: 'setting', part: 'Membership', keywords: 'claims allowlist end stop founder supply' },
  'set-voting-delay': {
    section: 'setting',
    part: 'Rules',
    currentValue: governorValue((g) => g.votingDelay, long),
    Form: durationSettingForm({
      id: 'setting-voting-delay',
      label: 'Wait before voting opens',
      helper: 'Between 5 minutes and 30 days. A day gives members time to read it.'
    }),
    keywords: 'voting delay'
  },
  'set-voting-period': {
    section: 'setting',
    part: 'Rules',
    currentValue: governorValue((g) => g.votingPeriod, long),
    Form: durationSettingForm({
      id: 'setting-voting-period',
      label: 'Voting period',
      helper: 'How long voting stays open. Between 5 minutes and 30 days. 3 to 7 days is common.'
    }),
    keywords: 'voting period'
  },
  'set-queue-delay': {
    section: 'setting',
    part: 'Rules',
    currentValue: governorValue((g) => g.queueDelay, long),
    Form: durationSettingForm({
      id: 'setting-queue-delay',
      label: 'Safety delay',
      helper: 'How long a passed proposal waits after it’s queued before it can run. Between 5 minutes and 30 days.'
    }),
    keywords: 'queue timelock'
  },
  'set-vetoer': {
    section: 'setting',
    part: 'Rules',
    keywords: 'veto vetoer stop block cancel council safety'
  },
  'set-fast-track': {
    section: 'setting',
    part: 'Rules',
    currentValue: (values) => {
      const state = values.fastTrack;
      if (!state) return null;
      const config = state.config;
      return config
        ? {
            draft: { ...config, mode: 'on' },
            text: `On, ${percentOfVotes(config.thresholdBps)} of all votes${config.earlyDecision ? ', normal proposals can pass early' : ''}`
          }
        : { draft: { ...DEFAULT_FAST_TRACK_DRAFT }, text: 'Off' };
    },
    keywords: 'fast track urgent supermajority emergency quick pass early threshold'
  },
  'veto-proposal': {
    section: 'advanced',
    part: 'Rules',
    keywords: 'veto stop cancel block malicious proposal emergency'
  },
  'set-proposal-threshold': {
    section: 'setting',
    part: 'Rules',
    // In the vote source's units: an NQG tribe's 1000000000 is 1 vote.
    currentValue: (values) => {
      const threshold = values.governor?.proposalThreshold;
      // Wait for the vote source too: without its decimals, units would read as votes.
      if (threshold === undefined || values.voteDecimals === undefined) return null;
      const decimals = values.voteDecimals;
      const votes = formatVoteCount(threshold, decimals);
      return {
        draft: { value: threshold.toString(), ...(decimals > 0 ? { voteDecimals: decimals } : {}) },
        text: `${votes} ${votesWord(votes)}`
      };
    },
    Form: ProposalThresholdSettingForm,
    keywords: 'threshold propose'
  },
  // The tribe's NQG vote source: offered only when it votes with NQG scores (isOffered).
  'restage-nqg-round': {
    section: 'setting',
    part: 'Rules',
    currentValue: (values) => {
      const active = values.nqg?.epochs?.active;
      return active ? { draft: {}, text: `NQG round ${active.round}` } : null;
    },
    keywords: 'nqg scores round copy again restage new members epoch'
  },
  'set-nqg-source': {
    section: 'setting',
    part: 'Rules',
    currentValue: (values) =>
      values.nqg
        ? { draft: { source: '' }, text: `${values.nqg.source.slice(0, 4)}…${values.nqg.source.slice(-4)}` }
        : null,
    keywords: 'nqg contract source scores switch'
  },
  'set-nqg-activation-delay': {
    section: 'setting',
    part: 'Rules',
    currentValue: (values) =>
      values.nqg
        ? { draft: { value: String(values.nqg.activationDelay) }, text: long(values.nqg.activationDelay) }
        : null,
    keywords: 'nqg wait activation delay scores'
  },
  'abandon-nqg-round': {
    section: 'setting',
    part: 'Rules',
    currentValue: (values) => {
      const pending = values.nqg?.epochs?.pending;
      return pending
        ? { draft: { epoch: String(pending.id) }, text: `copy of NQG round ${pending.round} in progress` }
        : null;
    },
    keywords: 'nqg drop abandon reject bad round copy epoch'
  },
  'reinstate-nqg-round': {
    section: 'setting',
    part: 'Rules',
    keywords: 'nqg restore reinstate earlier previous round epoch undo'
  },
  'set-quorum-bps': {
    section: 'setting',
    part: 'Rules',
    currentValue: governorValue(
      (g) => g.quorumBps,
      (bps) => `${bps / 100}%`
    ),
    Form: QuorumSettingForm,
    keywords: 'quorum'
  },
  'pause-auction': {
    section: 'setting',
    part: 'Selling',
    currentValue: (values) => {
      const text = pausedText(values.auction?.paused);
      return text ? { draft: {}, text } : null;
    }
  },
  'unpause-auction': {
    section: 'setting',
    part: 'Selling',
    currentValue: (values) => {
      const text = pausedText(values.auction?.paused);
      return text ? { draft: {}, text } : null;
    },
    keywords: 'resume start'
  },
  'set-auction-reserve-price': {
    section: 'setting',
    part: 'Selling',
    currentValue: (values) => {
      if (!values.auction) return null;
      const price = formatStroops(values.auction.config.reserve_price);
      const assetCode = values.auction.assetCode;
      const unit = assetCode ? ` ${assetCode}` : '';
      return { draft: { reservePrice: price, ...(assetCode ? { assetCode } : {}) }, text: `${price}${unit}` };
    },
    Form: StartingPriceSettingForm,
    keywords: 'starting price reserve'
  },
  'set-auction-duration': {
    section: 'setting',
    part: 'Selling',
    currentValue: auctionValue(
      (a) => a.config.duration,
      (seconds) => long(Number(seconds))
    ),
    Form: durationSettingForm({
      id: 'setting-auction-duration',
      label: 'Each auction runs for',
      helper: 'Between 5 minutes and 30 days.',
      showSeconds: false
    }),
    keywords: 'auction length'
  },
  'set-auction-time-buffer': {
    section: 'setting',
    part: 'Selling',
    currentValue: auctionValue(
      (a) => a.config.time_buffer,
      (seconds) => long(Number(seconds))
    ),
    Form: durationSettingForm({
      id: 'setting-auction-time-buffer',
      label: 'A late bid adds',
      helper: 'Up to 1 day. A bid near the end extends the auction, so other bidders have time to respond.'
    }),
    keywords: 'time buffer extension'
  },
  'set-auction-min-bid-increment': {
    section: 'setting',
    part: 'Selling',
    currentValue: auctionValue(
      (a) => a.config.min_bid_increment_percent,
      (percent) => `${percent}%`
    ),
    Form: wholeNumberSettingForm({
      id: 'setting-auction-min-bid',
      label: 'Minimum bid increase (%)',
      helper: 'Each new bid must be this much higher than the last, from 1 to 100.'
    }),
    keywords: 'increment'
  },
  'set-auction-payment-token': { section: 'advanced', part: 'Selling', keywords: 'auction asset' },
  'cancel-auction': { section: 'setting', part: 'Selling', keywords: 'refund' },
  'set-marketplace-payment-token': {
    section: 'setting',
    part: 'Selling',
    currentValue: (values) =>
      values.marketplace
        ? {
            draft: { paymentToken: values.marketplace.paymentAsset },
            // BUG-W09-1: the asset's code, never its raw contract id, when the asset is a known one.
            text: values.marketplace.assetCode ?? values.marketplace.paymentAsset
          }
        : null,
    keywords: 'market asset'
  },
  'set-marketplace-secondary-fee': {
    section: 'setting',
    part: 'Selling',
    currentValue: (values) =>
      values.marketplace
        ? {
            draft: { value: feePercentText(values.marketplace.feeBps) },
            text: `${feePercentText(values.marketplace.feeBps)}%`
          }
        : null,
    keywords: 'resale fee royalty'
  },
  'pause-marketplace': {
    section: 'setting',
    part: 'Selling',
    currentValue: (values) => {
      const text = pausedText(values.marketplace?.paused);
      return text ? { draft: {}, text: text === 'Running' ? 'Open' : text } : null;
    }
  },
  'unpause-marketplace': {
    section: 'setting',
    part: 'Selling',
    currentValue: (values) => {
      const text = pausedText(values.marketplace?.paused);
      return text ? { draft: {}, text: text === 'Running' ? 'Open' : text } : null;
    },
    keywords: 'reopen market'
  },
  'open-pool': { section: 'elsewhere', part: 'Selling', keywords: 'quick buy pool' },
  'close-pool': { section: 'setting', part: 'Selling', keywords: 'pool' },
  'sweep-pool': { section: 'setting', part: 'Selling', keywords: 'pool unsold' },
  // Who can join (docs/designs/private-sales.md).
  'set-bid-gate': { section: 'setting', part: 'Selling', keywords: 'private invite allowlist members only auction' },
  'set-pool-gate': { section: 'setting', part: 'Selling', keywords: 'private invite allowlist members only pool' },
  'set-resale-gate': { section: 'setting', part: 'Selling', keywords: 'private invite allowlist members only resale' },

  // Advanced
  'upgrade-dao-module': { section: 'elsewhere', part: 'System', keywords: 'upgrade release contract' },
  'set-transfer-agent': { section: 'advanced', part: 'Membership', keywords: 'agent module' },
  'approved-transfer': { section: 'advanced', part: 'Membership', keywords: 'approve move token' },

  // Prepared on their own page
  'migrate-dao-module': { section: 'elsewhere', part: 'System' },
  'treasury-authorize': { section: 'elsewhere', part: 'Treasury' },
  'create-module': { section: 'elsewhere', part: 'Membership' },
  'register-module': { section: 'elsewhere', part: 'Membership' },
  'unregister-module': { section: 'elsewhere', part: 'Membership' },
  'open-module': { section: 'elsewhere', part: 'Selling' },
  // Clean-up steps of Manage → Membership → Remove, which empty a module before it is removed.
  'return-listing': { section: 'elsewhere', part: 'Membership' },
  'recover-token': { section: 'elsewhere', part: 'Membership' }
};

export function getActionMeta(type: ProposalActionType): ActionMeta {
  return ACTION_CATALOG[type];
}

/** The form a setting is edited with, the same in the composer and on its Manage page. */
export function settingForm(type: ProposalActionType): ComponentType<ActionFormProps<any>> {
  return ACTION_CATALOG[type]?.Form ?? getActionHandler(type).FormComponent;
}

/** The page an action is made on, for its "Open in Manage" link and its source chip. */
export function actionHome(type: ProposalActionType) {
  return ACTION_SOURCES[defaultSourceKey(type)];
}

/** Can this action be picked in the composer at all, as opposed to made on its own page? */
export function isPickable(handler: ActionHandler) {
  return handler.pickable !== false && ACTION_CATALOG[handler.type]?.section !== 'elsewhere';
}

const AUCTION_TYPES = new Set<ProposalActionType>([
  'pause-auction',
  'unpause-auction',
  'set-auction-reserve-price',
  'set-auction-duration',
  'set-auction-time-buffer',
  'set-auction-min-bid-increment',
  'set-auction-payment-token',
  'cancel-auction',
  'set-bid-gate'
]);
const MARKET_TYPES = new Set<ProposalActionType>([
  'set-marketplace-payment-token',
  'set-marketplace-secondary-fee',
  'pause-marketplace',
  'unpause-marketplace',
  'open-pool',
  'close-pool',
  'sweep-pool',
  'treasury-buy-listing',
  'set-pool-gate',
  'set-resale-gate'
]);
/** Market actions whose calls take or set a sale gate, so they need a market with private sales. */
const SALE_GATE_MARKET_TYPES = new Set<ProposalActionType>(['open-pool', 'set-pool-gate', 'set-resale-gate']);

const MODULE_FIX: Pick<Availability & { available: false }, 'fixHref' | 'fixLabel'> = {
  fixHref: ACTION_SOURCES.membership.href,
  fixLabel: ACTION_SOURCES.membership.label
};

/**
 * Whether the picker lists the action for this tribe at all. The NQG vote source actions appear only
 * once the tribe is known to vote with NQG scores; every other action is always listed.
 */
export function isOffered(type: ProposalActionType, values: SettingValues): boolean {
  return !NQG_ACTION_TYPES.has(type) || Boolean(values.nqg);
}

/** Whether this tribe can run the action, and if not, why and where to fix it. Unknown state never blocks. */
export function actionAvailability(
  type: ProposalActionType,
  config: DaoNetworkConfig,
  values: SettingValues
): Availability {
  if (AUCTION_TYPES.has(type) && !config.auctionContractId)
    return { available: false, reason: 'This tribe has no auction yet.', ...MODULE_FIX };
  if (MARKET_TYPES.has(type) && !config.marketplaceContractId)
    return { available: false, reason: 'This tribe has no market yet.', ...MODULE_FIX };
  if ((type === 'open-claim-list' || type === 'close-claim-list') && !config.claimsContractId)
    return { available: false, reason: 'This tribe has no claims module yet.', ...MODULE_FIX };
  if (type === 'close-claim-list' && values.claimsCanCloseLists === false)
    return {
      available: false,
      reason: 'This tribe’s claims module is an earlier release that cannot close lists. Upgrade it first.',
      fixHref: ACTION_SOURCES.upgrades.href,
      fixLabel: ACTION_SOURCES.upgrades.label
    };
  if (type === 'set-fast-track' && values.fastTrack === null)
    return {
      available: false,
      reason: 'This tribe’s Governor is an earlier release without the fast track. Upgrade it first.',
      fixHref: ACTION_SOURCES.upgrades.href,
      fixLabel: ACTION_SOURCES.upgrades.label
    };
  if ((type === 'set-vetoer' || type === 'veto-proposal') && values.governorHasVeto === false)
    return {
      available: false,
      reason: 'This tribe’s Governor is an earlier release without the veto. Upgrade it first.',
      fixHref: ACTION_SOURCES.upgrades.href,
      fixLabel: ACTION_SOURCES.upgrades.label
    };
  if (NQG_ACTION_TYPES.has(type) && values.nqg === null)
    return { available: false, reason: 'This tribe doesn’t vote with NQG scores.' };
  if (type === 'abandon-nqg-round' && values.nqg?.epochs && !values.nqg.epochs.pending)
    return { available: false, reason: 'No copy of NQG scores is in progress.' };
  if (type === 'reinstate-nqg-round' && values.nqg?.epochs && (values.nqg.epochs.active?.id ?? 0) <= 1)
    return { available: false, reason: 'No earlier NQG round has counted in this tribe.' };
  if (SALE_GATE_MARKET_TYPES.has(type) && values.marketHasSaleGates === false)
    return {
      available: false,
      reason: 'This tribe’s market is an earlier release without sale gates. Upgrade it first.',
      fixHref: ACTION_SOURCES.upgrades.href,
      fixLabel: ACTION_SOURCES.upgrades.label
    };
  if (type === 'dao-transfer' && values.membership && !values.membership.settings.daoRecovery)
    return {
      available: false,
      reason: 'DAO recovery is off. Turn it on first, in this proposal or an earlier one.',
      fixHref: ACTION_SOURCES.membership.href,
      fixLabel: ACTION_SOURCES.membership.label
    };
  // Every Auction setter needs the pause; the bid gate too.
  if (type === 'set-bid-gate' && values.auction && !values.auction.paused)
    return { available: false, reason: 'Pause auctions first, earlier in this proposal.' };
  if (type === 'pause-auction' && values.auction?.paused)
    return { available: false, reason: 'Auctions are already paused.' };
  if (type === 'unpause-auction' && values.auction && !values.auction.paused)
    return { available: false, reason: 'Auctions are already running.' };
  if (type === 'pause-marketplace' && values.marketplace?.paused)
    return { available: false, reason: 'The market is already paused.' };
  if (type === 'unpause-marketplace' && values.marketplace && !values.marketplace.paused)
    return { available: false, reason: 'The market is already open.' };
  return { available: true };
}

/** The draft fields `valuesAfterDraft` reads: a queued action's type and, for a switch, its value. */
type DraftStep = { type: ProposalActionType; enabled?: unknown };

const SWITCHES: Partial<Record<ProposalActionType, keyof MembershipState['settings']>> = {
  'set-transfers-locked': 'transfersLocked',
  'set-members-only-delegation': 'membersOnlyDelegation',
  'set-dao-recovery': 'daoRecovery'
};

/**
 * The tribe's settings as they will be when the draft's actions have run, in order, for deciding what
 * can be added next (BUG-W09-3). "Turn DAO recovery on" earlier in the draft makes "Recover a
 * membership" available, and "Pause auctions" makes "Resume auctions" available, as the copy says ("in
 * this proposal or an earlier one"). The live values stay what the picker shows as "Now:".
 */
export function valuesAfterDraft(values: SettingValues, draft: readonly DraftStep[]): SettingValues {
  let next = values;
  for (const step of draft) {
    const key = SWITCHES[step.type];
    if (key && next.membership && typeof step.enabled === 'boolean')
      next = {
        ...next,
        membership: { ...next.membership, settings: { ...next.membership.settings, [key]: step.enabled } }
      };
    if ((step.type === 'pause-auction' || step.type === 'unpause-auction') && next.auction)
      next = { ...next, auction: { ...next.auction, paused: step.type === 'pause-auction' } };
    if ((step.type === 'pause-marketplace' || step.type === 'unpause-marketplace') && next.marketplace)
      next = { ...next, marketplace: { ...next.marketplace, paused: step.type === 'pause-marketplace' } };
  }
  return next;
}

/**
 * A switch set to the value it will already have when this step runs (the live value, after the draft's
 * earlier steps) can never run: the token refuses it (`SettingUnchanged`, 7217) when the proposal executes.
 * Returns the sentence to show instead of adding it, or null.
 */
export function unchangedSwitchMessage(
  type: ProposalActionType,
  label: string,
  enabled: unknown,
  values: SettingValues,
  earlierSteps: readonly DraftStep[]
): string | null {
  const key = SWITCHES[type];
  if (!key || typeof enabled !== 'boolean') return null;
  const before = valuesAfterDraft(values, earlierSteps).membership?.settings[key];
  if (before !== enabled) return null;
  return `${label} is already ${enabled ? 'on' : 'off'}${earlierSteps.length ? ' by this point in the proposal' : ''}. Switch it ${enabled ? 'off' : 'on'} to propose a change.`;
}

/** Every pickable action, in its picker section and tribe part. */
export function pickerEntries() {
  return getAllActionHandlers()
    .filter(isPickable)
    .map((handler) => ({ handler, meta: ACTION_CATALOG[handler.type] }));
}

export type { ActionSourceKey };

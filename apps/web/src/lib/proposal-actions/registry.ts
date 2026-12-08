// src/lib/proposal-actions/registry.ts

import { batchMintGovernanceTokenHandler } from './actions/batch-mint-governance-token';
import { mintGovernanceTokenHandler } from './actions/mint-governance-token';
import { transferSacTokenHandler } from './actions/transfer-sac-token';
import {
  cancelAuctionHandler,
  closePoolHandler,
  openPoolHandler,
  pauseAuctionHandler,
  pauseMarketplaceHandler,
  setAuctionDurationHandler,
  setAuctionMinBidIncrementHandler,
  setAuctionPaymentTokenHandler,
  setAuctionReservePriceHandler,
  setAuctionTimeBufferHandler,
  setMarketplacePaymentTokenHandler,
  setMarketplaceSecondaryFeeHandler,
  setProposalThresholdHandler,
  setQueueDelayHandler,
  setQuorumBpsHandler,
  setVotingDelayHandler,
  setVotingPeriodHandler,
  sweepPoolHandler,
  unpauseAuctionHandler,
  unpauseMarketplaceHandler
} from './admin-actions';
import {
  addArtworkPropertiesHandler,
  type ArtworkPropertiesDraft,
  artworkSettingHandlers,
  updateDaoProfileHandler
} from './artwork-admin-actions';
import { setFastTrackHandler } from './fast-track-actions';
import { setBidGateHandler, setPoolGateHandler, setResaleGateHandler } from './gate-actions';
import { membershipHandlers } from './membership-actions';
import { closeClaimListHandler, openClaimListHandler } from './minter-actions';
import { moduleHandlers } from './module-actions';
import { moduleUpgradeHandler } from './module-upgrade-actions';
import { nqgHandlers } from './nqg-actions';
import { reviewFixHandlers } from './review-fix-actions';
import { changeDaoSlugHandler } from './slug-actions';
import { setTokenMetadataHandler, transferDaoTokenHandler } from './token-actions';
import type { ActionHandler, ProposalActionType } from './types';
import { setVetoerHandler, vetoProposalHandler } from './vetoer-actions';

// The shared artwork helper can build destructive resets too. Only append is
// registered, with an exact literal type so resets never enter composer options.
const registeredArtworkPropertiesHandler: ActionHandler<ArtworkPropertiesDraft> = {
  ...addArtworkPropertiesHandler,
  type: 'add-artwork-properties',
  serialize: (data) => ({ ...addArtworkPropertiesHandler.serialize(data), type: 'add-artwork-properties' })
};

// Every module, Metadata included, exposes admin(); upgrades share one handler.
const registeredModuleUpgradeHandler: ActionHandler = moduleUpgradeHandler;

/**
 * Explicit registry - all actions registered in one place
 * NO side effects, NO implicit registration
 */
const REGISTERED_HANDLERS: ActionHandler[] = [
  mintGovernanceTokenHandler,
  batchMintGovernanceTokenHandler,
  transferSacTokenHandler,
  ...membershipHandlers,
  ...moduleHandlers,
  setVotingDelayHandler,
  setVotingPeriodHandler,
  setProposalThresholdHandler,
  setQuorumBpsHandler,
  setQueueDelayHandler,
  setVetoerHandler,
  vetoProposalHandler,
  setFastTrackHandler,
  pauseAuctionHandler,
  unpauseAuctionHandler,
  setAuctionReservePriceHandler,
  setAuctionPaymentTokenHandler,
  setAuctionDurationHandler,
  setAuctionTimeBufferHandler,
  setAuctionMinBidIncrementHandler,
  cancelAuctionHandler,
  setMarketplacePaymentTokenHandler,
  setMarketplaceSecondaryFeeHandler,
  pauseMarketplaceHandler,
  unpauseMarketplaceHandler,
  openPoolHandler,
  closePoolHandler,
  sweepPoolHandler,
  setBidGateHandler,
  setPoolGateHandler,
  setResaleGateHandler,
  setTokenMetadataHandler,
  transferDaoTokenHandler,
  changeDaoSlugHandler,
  registeredArtworkPropertiesHandler,
  ...artworkSettingHandlers,
  updateDaoProfileHandler,
  openClaimListHandler,
  closeClaimListHandler,
  registeredModuleUpgradeHandler,
  ...reviewFixHandlers,
  ...nqgHandlers
];

const ACTION_REGISTRY = new Map<ProposalActionType, ActionHandler>(
  REGISTERED_HANDLERS.map((handler) => [handler.type, handler])
);

/** True if the action type has a registered handler. */
export function isRegisteredActionType(type: string): boolean {
  return ACTION_REGISTRY.has(type as ProposalActionType);
}

/**
 * Get handler for a specific action type
 * @throws Error if action type not registered
 */
export function getActionHandler(type: ProposalActionType): ActionHandler {
  const handler = ACTION_REGISTRY.get(type);
  if (!handler) {
    throw new Error(`Unknown action type: ${type}. Did you forget to register it?`);
  }
  return handler;
}

/**
 * Get all registered action types, sorted by order and label
 */
export function getAllActionHandlers(): ActionHandler[] {
  return Array.from(ACTION_REGISTRY.values()).sort((a, b) => {
    // Sort by order first, then by label
    const orderDiff = (a.order || 0) - (b.order || 0);
    if (orderDiff !== 0) return orderDiff;
    return a.label.localeCompare(b.label);
  });
}

/**
 * Get action types grouped by category
 */
export function getActionHandlersByGroup(): Record<string, ActionHandler[]> {
  const grouped: Record<string, ActionHandler[]> = {};

  for (const handler of ACTION_REGISTRY.values()) {
    const group = handler.group || 'Other';
    if (!grouped[group]) {
      grouped[group] = [];
    }
    grouped[group].push(handler);
  }

  return grouped;
}

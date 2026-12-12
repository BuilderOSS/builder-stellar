'use client';

import { useMemo } from 'react';

import { useDaoContext } from '@/contexts/dao-context';
import { useGovernorSettings } from '@/lib/admin-queries';
import { paymentAssetCode } from '@/lib/assets-config';
import { useAuctionStatus } from '@/lib/auction-status';
import { useDaoMarketplace } from '@/lib/marketplace/hooks';
import { useMembershipState } from '@/lib/membership-state';
import { useClaimMinterCanCloseLists } from '@/lib/minter/hooks';
import { useMarketHasSaleGates } from '@/lib/sale-gates/client';
import { useFastTrack } from '@/lib/use-fast-track';
import { useVetoer } from '@/lib/use-vetoer';
import { useNqgAdapter, useNqgEpochs, useVoteSource } from '@/lib/vote-source';
import { useAuthSessionStore } from '@/stores/auth-session-store';

import type { SettingValues } from './catalog';

/**
 * The tribe's live settings, from the same reads its Manage pages use, so the composer can show
 * "Now: 3 days" beside a setting and start the form from it.
 */
export function useSettingValues(): { values: SettingValues; loading: boolean } {
  const { daoId, daoConfig: config } = useDaoContext();
  const address = useAuthSessionStore((state) => state.address);
  const governor = useGovernorSettings(config, address || config.launchAdmin, true);
  const auction = useAuctionStatus(daoId, config);
  const membership = useMembershipState(config, address);
  const market = useDaoMarketplace(daoId, 'kind=pool&status=open', Boolean(config.marketplaceContractId));
  const closeList = useClaimMinterCanCloseLists(config);
  // The NQG actions are offered only once the Governor and the adapter say the tribe votes with NQG.
  const voteSource = useVoteSource(config).data;
  const nqgAddress = voteSource && !voteSource.isToken ? voteSource.address : null;
  const nqgAdapter = useNqgAdapter(config, nqgAddress);
  const nqgEpochs = useNqgEpochs(config, nqgAdapter.data ? nqgAddress : null);
  const saleGates = useMarketHasSaleGates(config);
  // null: a Governor from before the veto, so the vetoer actions would fail when they run.
  const veto = useVetoer(config);
  // null: a Governor from before the fast track.
  const fastTrack = useFastTrack(config);

  const values = useMemo<SettingValues>(
    () => ({
      governor: governor.data,
      auction: auction.data
        ? { ...auction.data, assetCode: paymentAssetCode(config.name, auction.data.config.payment_token) }
        : undefined,
      membership: membership.data,
      marketplace: !config.marketplaceContractId
        ? undefined
        : market.data?.config
          ? { ...market.data.config, assetCode: paymentAssetCode(config.name, market.data.config.paymentAsset) }
          : market.data?.config,
      claimsCanCloseLists: closeList.data,
      voteDecimals: voteSource?.decimals,
      nqg: voteSource?.isToken
        ? null
        : nqgAdapter.data === null
          ? null
          : nqgAdapter.data && nqgAddress
            ? { ...nqgAdapter.data, address: nqgAddress, epochs: nqgEpochs.data ?? null }
            : undefined,
      marketHasSaleGates: saleGates.data,
      governorHasVeto: veto.data === undefined ? undefined : veto.data !== null,
      fastTrack: fastTrack.data
    }),
    [
      governor.data,
      auction.data,
      membership.data,
      market.data,
      config.name,
      config.marketplaceContractId,
      closeList.data,
      voteSource?.isToken,
      voteSource?.decimals,
      nqgAdapter.data,
      nqgAddress,
      nqgEpochs.data,
      saleGates.data,
      veto.data,
      fastTrack.data
    ]
  );
  return { values, loading: governor.isLoading || auction.isLoading || membership.isLoading };
}

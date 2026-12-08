import type { DaoCreationParams } from '@builder-stellar/manager-bindings';

import { toContractFastTrack } from '@/lib/fast-track';

import { decimalToStroops } from './auction-values';
import {
  configuredCreationNetwork,
  type CreateDaoFormData,
  createDaoSchema,
  type CreationNetwork,
  validateCreationAssets
} from './create-dao-schema';
import { serializeProfile } from './dao-profile';
import { NQG_VOTE_DECIMALS } from './nqg';
export type { CreateDaoFormData } from './create-dao-schema';

export function formDataToCreationParams(
  input: CreateDaoFormData,
  deployer: string,
  nonce: bigint,
  network: CreationNetwork = configuredCreationNetwork()
): DaoCreationParams {
  const data = createDaoSchema.parse(input);
  validateCreationAssets(data, network);
  if (data.launchAdmin !== deployer) throw new Error('Launch admin must match the deployer');
  if (nonce < 0n || nonce > (1n << 64n) - 1n) throw new Error('Nonce is outside u64 bounds');
  return {
    deployer,
    nonce,
    launch_admin: data.launchAdmin,
    initial_config: {
      token_name: data.basicInfo.tokenName,
      token_symbol: data.basicInfo.tokenSymbol,
      // The profile is event-only on chain: Metadata stores its hash (docs/STORAGE_DIET.md § 6).
      profile: serializeProfile({
        description: data.basicInfo.description,
        links: data.basicInfo.links,
        image: data.basicInfo.contractImage
      }),
      renderer_base: data.basicInfo.rendererBase,
      slug: data.basicInfo.slug,
      // Only the modules the membership type needs are deployed; more can be added later by vote.
      modules: [
        ...(data.auction.enabled
          ? [
              {
                tag: 'Auction' as const,
                values: [
                  {
                    duration: BigInt(data.auction.duration),
                    reserve_price: decimalToStroops(data.auction.reservePrice)!,
                    time_buffer: BigInt(data.auction.timeBuffer),
                    payment_asset: data.auction.paymentAsset
                  }
                ] as const
              }
            ]
          : []),
        ...(data.marketplace.enabled
          ? [
              {
                tag: 'Marketplace' as const,
                values: [
                  { payment_asset: data.marketplace.paymentAsset, secondary_fee_bps: data.marketplace.secondaryFeeBps }
                ] as const
              }
            ]
          : []),
        ...(data.claims.enabled
          ? [{ tag: 'Claims' as const, values: [{ payment_asset: data.auction.paymentAsset }] as const }]
          : [])
      ],
      token_settings: {
        transfers_locked: data.tokenSettings.transfersLocked,
        members_only_delegation: data.tokenSettings.membersOnlyDelegation,
        dao_recovery: data.tokenSettings.daoRecovery
      },
      // A private market lists members' resales through agent_transfer while memberships are
      // locked, so only approved wallets can buy them (docs/designs/private-sales.md § 5).
      transfer_agents: data.marketplace.enabled && data.marketplace.private ? ['marketplace'] : [],
      governance: {
        voting_delay: data.governance.votingDelay,
        voting_period: data.governance.votingPeriod,
        queue_delay: data.governance.queueDelay,
        quorum_bps: data.governance.quorumBps,
        // Entered in whole votes; a vote source with decimals counts in smaller units.
        proposal_threshold: BigInt(data.governance.proposalThreshold) * 10n ** BigInt(voteDecimals(data.governance)),
        // Token-weighted unless the creator chose NQG (the Manager deploys the tribe's adapter) or an
        // approved vote source. The schema allows at most one of them.
        vote_source: data.governance.nqgEnabled
          ? {
              tag: 'Nqg',
              values: [
                {
                  source: data.governance.nqgSource,
                  decimals: NQG_VOTE_DECIMALS,
                  activation_delay: BigInt(data.governance.nqgActivationDelay)
                }
              ] as const
            }
          : data.governance.voteSource
            ? { tag: 'Approved', values: [data.governance.voteSource] as const }
            : { tag: 'Token', values: undefined },
        // Off unless the creator turned it on; the Manager checks its bounds (InvalidFastTrack, 7155).
        fast_track: data.governance.fastTrackEnabled
          ? { tag: 'On', values: [toContractFastTrack(data.governance.fastTrack)] as const }
          : { tag: 'Off', values: undefined }
      }
    }
  };
}
/** Decimal places of one vote for the chosen source: 0 for the token. */
export function voteDecimals(governance: { voteSource?: string; voteSourceDecimals?: number; nqgEnabled?: boolean }) {
  if (governance.nqgEnabled) return NQG_VOTE_DECIMALS;
  return governance.voteSource ? (governance.voteSourceDecimals ?? 0) : 0;
}
export function generateNonce(): bigint {
  const bytes = new Uint32Array(2);
  crypto.getRandomValues(bytes);
  return (BigInt(bytes[0]) << 32n) | BigInt(bytes[1]);
}

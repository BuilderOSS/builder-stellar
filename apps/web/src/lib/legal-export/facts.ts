'use client';

import { useMemo } from 'react';
import useSWR from 'swr';

import { useGovernorSettings } from '@/lib/admin-queries';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { daoRoute, daoRouteId } from '@/lib/dao-routes';
import { getExplorerContractUrl } from '@/lib/explorer-links';
import { directoryFetch, directoryKey } from '@/lib/member-directory/hooks';
import type { DirectoryMember, DirectoryPage, OwnedToken } from '@/lib/member-directory/types';
import { siteHref } from '@/lib/site';
import { useTreasuryBalances } from '@/lib/treasury-queries';
import { useVoteSource } from '@/lib/vote-source';

import type { ChainFacts, ContractType, Holder } from './bundle';

/**
 * Holders read for the beneficial-ownership check, ranked once by tokens owned and once by voting
 * power. Anyone at 25% or more of either is among the top four of that ranking, so one page each
 * always covers them.
 */
const HOLDER_PAGE = 25;

/** The two rankings merged into one list of holders, each address once. */
export function mergeHolders(...pages: Array<DirectoryMember[] | undefined>): Holder[] {
  const byAddress = new Map<string, Holder>();
  for (const member of pages.flatMap((page) => page ?? [])) {
    byAddress.set(member.address, {
      address: member.address,
      ownedTokens: BigInt(member.owned_token_count),
      votingPower: BigInt(member.voting_power)
    });
  }
  return [...byAddress.values()];
}

const CONTRACT_ROLES: Array<[keyof DaoNetworkConfig, ContractType, string]> = [
  ['tokenContractId', 'Token', 'Token (membership and DAO ID)'],
  ['governorContractId', 'Governance', 'Governor (proposals and votes)'],
  ['treasuryContractId', 'Treasury', 'Treasury (holds funds, executes passed proposals)'],
  ['metadataContractId', 'Metadata', 'Metadata (profile and artwork)'],
  ['auctionContractId', 'Auction', 'Auction'],
  ['marketplaceContractId', 'Marketplace', 'Marketplace'],
  ['claimsContractId', 'Claims', 'Claim lists']
];

export function contractList(config: DaoNetworkConfig) {
  return CONTRACT_ROLES.flatMap(([key, type, role]) => {
    const address = config[key];
    return typeof address === 'string' && address
      ? [{ type, role, address, explorerUrl: getExplorerContractUrl(config.name, address) }]
      : [];
  });
}

/** Everything the bundle takes from the chain and the index; each part loads and fails on its own. */
export function useLegalFacts(config: DaoNetworkConfig, daoId: string) {
  const holderPage = (by: 'votes' | 'tokens') =>
    directoryFetch<DirectoryPage<DirectoryMember>>(
      `/api/dao/${encodeURIComponent(daoId)}/members?limit=${HOLDER_PAGE}&offset=0&order=desc&by=${by}`
    );
  const members = useSWR(directoryKey(daoId, 'legal-holders'), () => holderPage('votes'));
  const owners = useSWR(directoryKey(daoId, 'legal-owners'), () => holderPage('tokens'));
  const voteSource = useVoteSource(config);
  const supply = useSWR(directoryKey(daoId, 'legal-supply'), () =>
    directoryFetch<DirectoryPage<OwnedToken> & { totalSupply: string; votingSupply: string | null }>(
      `/api/dao/${encodeURIComponent(daoId)}/tokens?limit=1&offset=0`
    )
  );
  const governor = useGovernorSettings(config, config.launchAdmin, true);
  const treasury = useTreasuryBalances(config);

  // The vote source counts as loading until the Governor answers: `voteSource.voteSource` is the
  // token until then, which would describe an NQG tribe as one token, one vote.
  const loading =
    members.isLoading ||
    owners.isLoading ||
    supply.isLoading ||
    governor.isLoading ||
    treasury.isLoading ||
    (!voteSource.data && !voteSource.error);
  // Null unless both rankings loaded: one ranking alone can miss an owner (or a 25% delegate).
  const holders = useMemo(
    () => (owners.data && members.data ? mergeHolders(owners.data.items, members.data.items) : null),
    [owners.data, members.data]
  );
  const problems = [
    members.error || owners.error ? 'members' : null,
    voteSource.error ? 'vote source' : null,
    supply.error ? 'token supply' : null,
    governor.error ? 'voting rules' : null,
    treasury.error ? 'treasury balances' : null
  ].filter((p): p is string => Boolean(p));

  /** The facts as of now; call it at export time so `generatedAt` is the moment of download. */
  function snapshot(): ChainFacts {
    const g = governor.data;
    return {
      generatedAt: new Date().toISOString(),
      network: config.name,
      networkPassphrase: config.passphrase,
      tribe: {
        name: config.label || config.tokenName,
        daoId,
        // The tribe's page on tribes.build, also when exported from its own site.
        url: siteHref(daoRoute(daoRouteId({ daoId, slug: config.slug }))),
        status: config.status,
        links: config.profile.links
      },
      token: {
        name: config.tokenName,
        symbol: config.tokenSymbol,
        totalSupply: supply.data?.totalSupply ?? null,
        votingSupply: supply.data?.votingSupply ?? null,
        ...config.tokenSettings
      },
      voteSource: voteSource.data
        ? {
            address: voteSource.data.address,
            isToken: voteSource.data.isToken,
            decimals: voteSource.data.decimals
          }
        : null,
      launchModes: {
        auction: Boolean(config.auctionContractId) && config.auctionEnabled !== false,
        claims: Boolean(config.claimsContractId),
        marketplace: Boolean(config.marketplaceContractId) && config.marketplaceEnabled !== false
      },
      contracts: contractList(config),
      governance: g
        ? {
            votingDelaySeconds: g.votingDelay,
            votingPeriodSeconds: g.votingPeriod,
            proposalThreshold: g.proposalThreshold.toString(),
            quorumBps: g.quorumBps,
            safetyDelaySeconds: g.queueDelay ?? null
          }
        : null,
      treasury: {
        address: config.treasuryContractId,
        balances: treasury.data
          ? treasury.data.map((b) => ({
              asset: b.isNative ? 'XLM' : `${b.assetCode}${b.assetIssuer ? ` (${b.assetIssuer})` : ''}`,
              amount: b.balance
            }))
          : null
      },
      members: {
        count: members.data?.total ?? null,
        holders
      }
    };
  }

  return {
    loading,
    problems,
    snapshot,
    votingSupply: supply.data?.votingSupply ?? null,
    totalSupply: supply.data?.totalSupply ?? null,
    holders
  };
}

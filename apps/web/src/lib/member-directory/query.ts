import { DEPLOYMENT_ID } from '@/config/deployments.generated';
import type { TokenMember } from '@/generated/prisma/client';
import { getDaoNetworkConfigById } from '@/lib/dao-config';
import { prisma } from '@/lib/prisma';

import { systemHolderAddresses } from './system-holders';
import type { DirectoryMember, DirectoryPage, DirectoryProfile, OwnedToken } from './types';
import { holderTokenId, memberAddress, type MemberRank } from './validation';

export async function directoryScope(daoId: string) {
  const config = await getDaoNetworkConfigById(daoId);
  if (!DEPLOYMENT_ID || !config.tokenContractId) throw new Error('DAO scope unavailable.');
  return { deploymentId: DEPLOYMENT_ID, daoId: config.tokenContractId, config };
}
function mapMember(row: TokenMember): DirectoryMember {
  return {
    address: row.address,
    owned_token_count: row.ownedTokenCount.toString(),
    voting_power: row.votingPower.toString(),
    delegated_to: row.delegatedTo,
    last_activity_ledger: row.lastActivityLedger === null ? null : Number(row.lastActivityLedger)
  };
}
/**
 * One page of members, ranked: holders of the tribe's token other than its own Treasury, Auction, and
 * Marketplace, so the page's range and its paging count members only. The first page also brings
 * those contracts' own holdings (`tribeHolders`), which the page lists apart.
 */
export async function directoryMembers(
  daoId: string,
  page: { limit: number; offset: number },
  order: 'asc' | 'desc' = 'desc',
  by: MemberRank = 'votes'
): Promise<DirectoryPage<DirectoryMember>> {
  const { deploymentId, daoId: token, config } = await directoryScope(daoId);
  const scope = { deploymentId, daoId: token, contractId: token };
  const own = systemHolderAddresses(config);
  const where = own.length ? { ...scope, address: { notIn: own } } : scope;
  const [rows, total, tribeRows] = await Promise.all([
    prisma.tokenMember.findMany({
      where,
      orderBy: [by === 'tokens' ? { ownedTokenCount: order } : { votingPower: order }, { address: 'asc' }],
      take: page.limit,
      skip: page.offset
    }),
    prisma.tokenMember.count({ where }),
    own.length && page.offset === 0
      ? prisma.tokenMember.findMany({
          where: { ...scope, address: { in: own } },
          orderBy: [{ ownedTokenCount: 'desc' }, { address: 'asc' }]
        })
      : null
  ]);
  return {
    deploymentId,
    daoId: token,
    items: rows.map(mapMember),
    total,
    memberCount: total,
    ...(tribeRows ? { tribeHolders: tribeRows.map(mapMember) } : {}),
    ...page,
    hasMore: page.offset + rows.length < total,
    generatedAt: new Date().toISOString()
  };
}
/**
 * How many members the tribe has: holders of its token other than its own Treasury, Auction, and
 * Marketplace, which hold tokens for the tribe (BUG-RUN-3).
 */
export async function directoryMemberCount(daoId: string): Promise<number> {
  const { deploymentId, daoId: token, config } = await directoryScope(daoId);
  const own = systemHolderAddresses(config);
  return prisma.tokenMember.count({
    where: { deploymentId, daoId: token, contractId: token, ...(own.length ? { address: { notIn: own } } : {}) }
  });
}
export async function directoryMember(daoId: string, input: string): Promise<DirectoryProfile> {
  const address = memberAddress(input);
  const { deploymentId, daoId: token } = await directoryScope(daoId);
  const row = await prisma.tokenMember.findFirst({ where: { deploymentId, daoId: token, contractId: token, address } });
  return { deploymentId, daoId: token, item: row ? mapMember(row) : null };
}
export async function directoryTokens(
  daoId: string,
  page: { limit: number; offset: number },
  input?: string
): Promise<DirectoryPage<OwnedToken> & { totalSupply: string; votingSupply: string | null }> {
  const owner = input === undefined ? undefined : memberAddress(input);
  const { deploymentId, daoId: token } = await directoryScope(daoId);
  const where = { deploymentId, daoId: token, contractId: token, ...(owner ? { owner } : {}) };
  const [rows, total, supply, supplyRow] = await Promise.all([
    prisma.tokenInventory.findMany({ where, orderBy: { tokenId: 'desc' }, take: page.limit, skip: page.offset }),
    prisma.tokenInventory.count({ where }),
    prisma.tokenInventory.count({ where: { deploymentId, daoId: token, contractId: token } }),
    // Minted vs voting: tokens held by the Treasury, Auction and Marketplace carry no votes.
    prisma.tokenSupply.findFirst({ where: { deploymentId, daoId: token } })
  ]);
  return {
    deploymentId,
    daoId: token,
    items: rows.map((row) => ({
      tokenId: holderTokenId(row.tokenId.toString()),
      owner: row.owner,
      ledger: Number(row.eventLedger),
      timestamp: row.eventAt ? Math.floor(row.eventAt.getTime() / 1000) : 0,
      txHash: row.transactionHash,
      contractId: row.contractId
    })),
    total,
    totalSupply: String(supply),
    votingSupply: supplyRow ? supplyRow.votingSupply.toString() : null,
    ...page,
    hasMore: page.offset + rows.length < total,
    generatedAt: new Date().toISOString()
  };
}

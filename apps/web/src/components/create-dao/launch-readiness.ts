import { Client as AuctionClient } from '@builder-stellar/auction-bindings';
import { Client as ClaimMinterClient } from '@builder-stellar/claim-minter-bindings';
import { Client as GovernorClient } from '@builder-stellar/governor-bindings';
import { type Assurance, Client as ManagerClient, type PendingDao } from '@builder-stellar/manager-bindings';
import { Client as MarketplaceClient } from '@builder-stellar/marketplace-bindings';
import { Client as TokenClient } from '@builder-stellar/token-bindings';

import type { DaoNetworkConfig } from '@/lib/dao-config';
import { getDeploymentConfig } from '@/lib/deployment-config';
import { readVoteSourceSupply } from '@/lib/nqg';
import { isMissingFunction } from '@/lib/vote-source';

export type LaunchReadiness = {
  pending: PendingDao | null;
  /**
   * The token's `total_supply`, which is its voting supply: tokens held by the Treasury or by a
   * non-voting module (Auction, Marketplace) are left out. Manager.launch_dao needs it above zero.
   */
  supply: bigint;
  /**
   * Votes one wallet needs to propose (Governor `proposal_threshold`), or null when it could not
   * be read or the tribe votes through another source, where token supply says nothing about it.
   */
  proposalThreshold: bigint | null;
  /**
   * The total voting power of a vote source other than the token, or null for a token-weighted tribe
   * or when it could not be read. Manager.launch_dao needs it above zero (an NQG tribe has none until
   * a round is copied in and counts).
   */
  voteSourceSupply: bigint | null;
  /** The vote source's address when it isn't the token (an NQG adapter, say); null when token-weighted. */
  voteSource: string | null;
  /**
   * True when the tribe votes through another source and its voting power could not be read. Launch
   * stays blocked until it can be, rather than letting a launch the Manager would refuse go ahead.
   */
  voteSourceUnread: boolean;
  admin: string;
  live: boolean;
  /** Every module the DAO has still uses the payment asset recorded at creation. */
  paymentAssetsMatch: boolean;
  /** An assurance drive is open: the DAO launches through it (launch_when_ready), not by launch_dao. */
  assurance: Assurance | null;
  /** The requested slug is already claimed by another launched DAO (launch would fail with SlugTaken). */
  slugTaken: boolean;
};
type RpcOptions = { rpcUrl: string; networkPassphrase: string; allowHttp: boolean };
/** The proposal threshold (token-weighted only) and a separate vote source's supply. */
async function readVoting(
  options: RpcOptions,
  governorId: string,
  daoId: string
): Promise<{
  proposalThreshold: bigint | null;
  voteSourceSupply: bigint | null;
  voteSource: string | null;
  voteSourceUnread: boolean;
}> {
  const governor = new GovernorClient({ ...options, contractId: governorId });
  // Governor 0.4.0 has no vote_source and always votes with the token. Any other failure (the RPC
  // is down) leaves the source unknown: an NQG tribe must not look token-weighted and launchable.
  let source: string;
  try {
    source = (await governor.vote_source()).result;
  } catch (error) {
    if (!isMissingFunction(error))
      return { proposalThreshold: null, voteSourceSupply: null, voteSource: null, voteSourceUnread: true };
    source = daoId;
  }
  if (source !== daoId) {
    const voteSourceSupply = await readVoteSourceSupply(options, source).catch(() => null);
    return {
      proposalThreshold: null,
      voteSourceSupply,
      voteSource: source,
      voteSourceUnread: voteSourceSupply === null
    };
  }
  const proposalThreshold = await governor.proposal_threshold().then(
    (tx) => tx.result,
    () => null
  );
  return { proposalThreshold, voteSourceSupply: null, voteSource: null, voteSourceUnread: false };
}

export async function readLaunchReadiness(daoId: string, config: DaoNetworkConfig): Promise<LaunchReadiness> {
  const deployment = getDeploymentConfig();
  if (deployment.name !== config.name) throw new Error('DAO network does not match the configured Manager');
  const options = {
    rpcUrl: config.rpcUrl,
    networkPassphrase: config.passphrase,
    allowHttp: config.rpcUrl.startsWith('http://')
  };
  const manager = new ManagerClient({ ...options, contractId: deployment.managerAddress });
  const token = new TokenClient({ ...options, contractId: daoId });
  const [pendingTx, supplyTx, adminTx, liveTx, assuranceTx] = await Promise.all([
    manager.get_pending_dao({ token_address: daoId }),
    token.total_supply(),
    token.admin(),
    token.is_live(),
    manager.get_assurance({ token_address: daoId })
  ]);
  const pending = pendingTx.result;
  let paymentAssetsMatch = false;
  let slugTaken = false;
  let voting: Awaited<ReturnType<typeof readVoting>> = {
    proposalThreshold: null,
    voteSourceSupply: null,
    voteSource: null,
    voteSourceUnread: false
  };
  if (pending) {
    // get_dao_by_slug resolves launched DAOs only; a hit for another DAO means
    // this request lost the race and launch_dao would fail (SlugTaken, 7123).
    const claimed = (await manager.get_dao_by_slug({ slug: pending.slug })).result;
    slugTaken = claimed.isOk() && claimed.unwrap() !== daoId;
    if (pending.addresses.token !== daoId) throw new Error('Manager returned a different DAO identity');
    // Each module the DAO has must still use the asset recorded when it was created (launch
    // refuses otherwise, PaymentAssetMismatch); a module it does not have has nothing to check.
    const { auction, marketplace, claims } = pending.addresses;
    const votingRead = readVoting(options, pending.addresses.governor, daoId).catch(() => voting);
    const checks = await Promise.all([
      auction
        ? new AuctionClient({ ...options, contractId: auction })
            .get_config()
            .then((tx) => tx.result.payment_token === pending.auction_payment_asset)
        : true,
      marketplace
        ? new MarketplaceClient({ ...options, contractId: marketplace })
            .get_config()
            .then((tx) => tx.result.payment_asset === pending.marketplace_payment_asset)
        : true,
      claims
        ? new ClaimMinterClient({ ...options, contractId: claims })
            .payment_asset()
            .then((tx) => tx.result === pending.claims_payment_asset)
        : true
    ]);
    paymentAssetsMatch = checks.every(Boolean);
    voting = await votingRead;
  }
  return {
    pending,
    supply: supplyTx.result,
    ...voting,
    admin: adminTx.result,
    live: liveTx.result,
    paymentAssetsMatch,
    assurance: assuranceTx.result ?? null,
    slugTaken
  };
}
export function launchReadinessIssues(readiness: LaunchReadiness, launchAdmin: string): string[] {
  if (readiness.live) return ['This tribe is already live. Refresh the overview.'];
  if (readiness.assurance)
    return [
      'This tribe is in a launch drive. Once enough people have claimed, anyone can launch it from the claims page.'
    ];
  const issues: string[] = [];
  if (!readiness.pending || readiness.pending.launch_admin !== launchAdmin)
    issues.push('Pending DAO admin rights could not be verified on this Manager.');
  if (readiness.admin !== launchAdmin) issues.push('Token admin no longer belongs to the launch administrator.');
  if (readiness.supply <= 0n)
    issues.push('Mint at least one founder token to a member (not the treasury) before launch.');
  if (readiness.voteSourceSupply === 0n)
    issues.push(
      'No one has voting power from the vote source yet. For NQG, mint founder tokens, then bring in its scores and wait for them to count.'
    );
  if (readiness.slugTaken && readiness.pending)
    issues.push(`Another tribe launched first with /dao/${readiness.pending.slug}. Choose a different link below.`);
  if (!readiness.paymentAssetsMatch)
    issues.push('Restore the payment assets set at creation in every module before launch.');
  return issues;
}

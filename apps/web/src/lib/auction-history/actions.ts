import type { Client as AuctionClient } from '@builder-stellar/auction-bindings';
import type { AssembledTransaction } from '@stellar/stellar-sdk/contract';
import { Buffer } from 'buffer';

import { commentBytes, MAX_COMMENT_BYTES, toOneLine } from '@/lib/comments';

import { settlementMethod, validateAuctionBid } from './state';
import type { CurrentAuction } from './types';

/** `create_bid` on an Auction older than sale gates (no `proof` argument). */
export type LegacyAuction = {
  create_bid: (args: {
    bidder: string;
    token_id: bigint;
    amount: bigint;
    comment: string;
  }) => Promise<AssembledTransaction<void>>;
};

export async function prepareBuyerAction(
  client: AuctionClient,
  snapshot: CurrentAuction,
  bidder: string,
  action: 'bid' | 'settle',
  amount: bigint | null,
  now = Math.floor(Date.now() / 1000),
  {
    comment = '',
    assetCode,
    gate,
    legacyClient
  }: {
    comment?: string;
    assetCode?: string;
    /** The bidder's admission: refused bids are never prepared; `proof` goes with the bid. */
    gate?: { admitted: boolean; legacy: boolean; proof: string[]; reason: string | null };
    /** An Auction on code older than sale gates takes no proof: its own on-chain spec builds the call. */
    legacyClient?: () => Promise<LegacyAuction>;
  } = {}
) {
  const [auctionTx, configTx, pausedTx] = await Promise.all([
    client.get_auction(),
    client.get_config(),
    client.paused()
  ]);
  const auction = auctionTx.result;
  const config = configTx.result;
  const live: CurrentAuction = {
    ...snapshot,
    paused: pausedTx.result,
    auction: {
      ...auction,
      token_id: auction.token_id.toString(),
      highest_bid: auction.highest_bid.toString(),
      start_time: auction.start_time.toString(),
      end_time: auction.end_time.toString()
    },
    config: { ...config, reserve_price: config.reserve_price.toString() }
  };
  if (
    live.auction?.token_id !== snapshot.auction?.token_id ||
    live.config.payment_token !== snapshot.config.payment_token
  )
    throw new Error('Auction or payment token changed. Refresh and review before signing.');
  if (action === 'bid') {
    if (amount === null) throw new Error('Enter a positive amount with up to 7 decimal places.');
    validateAuctionBid(live, snapshot.auction!.token_id, amount, now, assetCode);
    // Bid comments are one line of plain text, whatever the box let through.
    const line = toOneLine(comment).trim();
    if (commentBytes(line) > MAX_COMMENT_BYTES) throw new Error('Shorten your comment to send it with the bid.');
    if (gate && !gate.admitted) throw new Error(gate.reason ?? 'This wallet cannot bid in this auction.');
    const args = { bidder, token_id: auction.token_id, amount, comment: line };
    if (gate?.legacy) {
      if (!legacyClient) throw new Error('This auction runs older code. Refresh and try again.');
      return (await legacyClient()).create_bid(args);
    }
    return client.create_bid({ ...args, proof: (gate?.proof ?? []).map((hex) => Buffer.from(hex, 'hex')) });
  }
  const method = settlementMethod(live, now);
  // Do not silently turn a reviewed settle-only action into one that mints another token.
  if (!method || method !== settlementMethod(snapshot, now))
    throw new Error('Settlement state changed. Refresh and review it again.');
  return client[method]();
}

export async function prepareBuyerRefund(client: AuctionClient, bidder: string) {
  if ((await client.pending_refund({ bidder })).result <= 0n) throw new Error('No deferred refund to claim.');
  // No amount parameter: the current spec withdraws the bidder's whole pending balance.
  return client.withdraw_refund({ bidder });
}

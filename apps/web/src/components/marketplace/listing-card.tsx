'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { css } from 'styled-system/css';

import { AssetAllowHelp } from '@/components/asset-allow-help';
import { Button, ButtonLink, Crest } from '@/components/ui';
import type { NetworkName } from '@/config/networks';
import { useOptionalDaoContext } from '@/contexts/dao-context';
import { daoRoute } from '@/lib/dao-routes';
import { formatDateTime } from '@/lib/dates';
import { getExplorerTxUrl } from '@/lib/explorer-links';
import { formatMarketplaceAmount, marketplaceFee } from '@/lib/marketplace/amount';
import { marketplaceAssetLabel, marketplaceDisplayAmount } from '@/lib/marketplace/asset-label';
import { useMarketplaceReadiness } from '@/lib/marketplace/hooks';
import { formatListingEnd, isPendingListing } from '@/lib/marketplace/sell';
import type { MarketplaceAction, MarketplaceCommunity, MarketplaceListing } from '@/lib/marketplace/types';
import { GATE_LABEL } from '@/lib/sale-gates/gate';
import { useAuthSessionStore } from '@/stores/auth-session-store';

import { ListingComments } from './listing-comments';
import styles from './marketplace-styles';
import { TradeReview } from './trade-review';

const poolArt = css({ position: 'relative', display: 'block', width: '100%', height: '100%' });
const newBadge = css({
  position: 'absolute',
  top: '2',
  left: '2',
  px: '2',
  py: '0.5',
  borderRadius: 'full',
  bg: 'raised',
  color: 'ink',
  textStyle: 'micro',
  fontWeight: '600',
  boxShadow: 'raised'
});

export function ListingCard({
  listing,
  community,
  network,
  trading = false,
  initiallyExpanded = false,
  purchasesEnabled = true,
  onCancelled
}: {
  listing: MarketplaceListing;
  community: MarketplaceCommunity;
  network: NetworkName;
  trading?: boolean;
  initiallyExpanded?: boolean;
  purchasesEnabled?: boolean;
  /** The seller's cancel (or an ended listing's return) confirmed, with its hash. */
  onCancelled?: (hash: string) => void;
}) {
  const address = useAuthSessionStore((s) => s.address);
  // The tribe's image, when this card is on that tribe's own pages.
  const context = useOptionalDaoContext();
  const daoConfig = context?.daoConfig.tokenContractId === community.daoId ? context.daoConfig : null;
  const routeId = daoConfig && context ? context.routeId : community.daoId;
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const [action, setAction] = useState<MarketplaceAction | null>(null);
  const confirmedHash = useRef('');
  const readiness = useMarketplaceReadiness(
    listing.daoId,
    listing.paymentAsset,
    expanded && trading && listing.status === 'open'
  );
  const asset = marketplaceAssetLabel(network, listing.paymentAsset);
  // A pool past its closing time stops selling at once, even before anyone closes it on chain.
  const pending = isPendingListing(listing);
  const mine = Boolean(address) && listing.seller === address;
  const status = pending
    ? 'updating'
    : listing.status === 'awaiting-expiry'
      ? 'ended'
      : listing.status.replaceAll('-', ' ');
  let sellerProceeds: string | null = null;
  if (listing.kind === 'secondary') {
    try {
      sellerProceeds = marketplaceDisplayAmount(
        network,
        listing.paymentAsset,
        BigInt(listing.price) - marketplaceFee(listing.price, listing.feeBps)
      );
    } catch {
      /* Cancellation remains possible even if checked i128 fee math would reject a purchase. */
    }
  }
  const pool = listing.kind === 'pool' ? listing.pool : undefined;
  // An open pool with nothing stocked can be restocked by anyone while it has an unstocked rest.
  const needsStock = Boolean(pool && pool.inStock === 0 && pool.stocked < pool.size);
  function trade(type: 'buy' | 'cancel' | 'expire') {
    setAction({ action: type, id: listing.id, kind: listing.kind, eventId: listing.eventId });
  }
  function restock() {
    setAction({ action: 'restock', id: listing.id, kind: 'pool', eventId: listing.eventId });
  }
  return (
    <article className={styles.card}>
      <div className={styles.row}>
        <span className={styles.chip}>{pool ? 'Quick-buy pool' : 'Resale'}</span>
        {listing.gate && listing.gate !== 'open' ? (
          <span className={styles.chip}>{GATE_LABEL[listing.gate]}</span>
        ) : null}
        <span className={styles.status}>{status}</span>
      </div>
      <div className={styles.tokenArt} aria-hidden="true">
        {pool ? (
          // A pool sells new tokens from the tribe: its image, marked New, rather than an empty square.
          <span className={poolArt}>
            <Crest name={community.name} seed={community.daoId} src={daoConfig?.image || null} size="fill" />
            <span className={newBadge}>New</span>
          </span>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/render/${encodeURIComponent(community.daoId)}/${listing.tokenId}`} alt="" loading="lazy" />
        )}
      </div>
      <p className={styles.eyebrow}>{community.name}</p>
      <h3>{pool ? `New tokens · pool ${listing.id}` : `${community.name} #${listing.tokenId}`}</h3>
      <p className={styles.price}>
        {marketplaceDisplayAmount(network, listing.paymentAsset, listing.price)} <span>{asset}</span>
      </p>
      {pool && listing.status === 'open' ? (
        <p className={styles.price}>
          {(pool.size - pool.sold).toLocaleString()} <span>available</span>
        </p>
      ) : null}
      {pending ? (
        <p className={styles.muted} role="status">
          Your listing is confirmed. The market can take a few seconds to show its details.
        </p>
      ) : trading ? (
        <Button variant="secondary" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Hide details' : 'Details'}
        </Button>
      ) : (
        <ButtonLink
          variant="secondary"
          className={styles.cardFoot}
          href={daoRoute(
            routeId,
            `marketplace?kind=${listing.kind}&listing=${listing.id}&eventId=${encodeURIComponent(listing.eventId)}`
          )}
        >
          View in tribe
        </ButtonLink>
      )}
      {expanded ? (
        <div className={styles.stack}>
          <dl className={styles.details}>
            <dt>{pool ? 'Closes' : 'Ends'}</dt>
            <dd>{formatListingEnd(listing.expiresAt) ?? (pool ? 'No closing date' : 'No end date')}</dd>
            <dt>Payment asset</dt>
            <dd className={styles.address}>{listing.paymentAsset}</dd>
            <dt>Created</dt>
            <dd>{listing.createdAt ? formatDateTime(new Date(listing.createdAt)) : 'Time not available yet'}</dd>
            {listing.closedAt ? (
              <>
                <dt>Closed</dt>
                <dd>{formatDateTime(new Date(listing.closedAt))}</dd>
              </>
            ) : null}
            {listing.seller ? (
              <>
                <dt>Seller</dt>
                <dd className={styles.address}>{listing.seller}</dd>
                <dt>Seller receives after the resale fee</dt>
                <dd>
                  {sellerProceeds === null
                    ? 'This price is too large for the market to work out its fee.'
                    : `${sellerProceeds} ${asset}`}
                </dd>
              </>
            ) : null}
            {listing.buyer ? (
              <>
                <dt>Buyer</dt>
                <dd className={styles.address}>{listing.buyer}</dd>
              </>
            ) : null}
            {pool ? (
              <>
                <dt>Ready to buy</dt>
                <dd>{pool.inStock.toLocaleString()}</dd>
                <dt>Per wallet</dt>
                <dd>{pool.maxPerBuyer.toLocaleString()}</dd>
                <dt>Sold</dt>
                <dd>{pool.sold.toLocaleString()}</dd>
                <dt>Sales limit</dt>
                <dd>
                  {pool.maxSoldPerPeriod.toLocaleString()} every {Math.round(pool.periodSecs / 3600).toLocaleString()}h
                </dd>
              </>
            ) : null}
          </dl>
          {network !== 'local' ? (
            <a href={getExplorerTxUrl(network, listing.transactionHash)} target="_blank" rel="noreferrer">
              Creation transaction ↗
            </a>
          ) : null}
          {readiness.isLoading ? <p role="status">Checking your payment account…</p> : null}
          {readiness.error ? <p role="alert">{readiness.error.message}</p> : null}
          {readiness.data ? (
            <div className={styles.notice}>
              <p>
                Spendable: {formatMarketplaceAmount(readiness.data.available)} {readiness.data.assetCode}
              </p>
              {readiness.data.issues.map((issue) => (
                <p key={issue}>{issue}</p>
              ))}
              {readiness.data.canAddTrustline ? (
                <div>
                  <Button
                    variant="secondary"
                    onClick={() => setAction({ action: 'trustline', paymentAsset: listing.paymentAsset })}
                  >
                    Allow {readiness.data.assetCode} in your wallet
                  </Button>
                  <AssetAllowHelp code={readiness.data.assetCode} />
                </div>
              ) : null}
            </div>
          ) : null}
          {listing.status === 'open' && needsStock ? (
            <>
              <p>No tokens are ready to buy yet. Anyone can add the next tokens to the pool for the network fee.</p>
              <Button variant="secondary" onClick={restock} disabled={!purchasesEnabled}>
                Stock this pool
              </Button>
              {!purchasesEnabled ? <p className={styles.muted}>The market is paused or not open yet.</p> : null}
            </>
          ) : null}
          {listing.status === 'open' && !needsStock ? (
            <>
              {!['XLM', 'USDC'].includes(asset) ? (
                <p>You can buy with XLM or USDC here. This listing can still be cancelled, or cleared after it ends.</p>
              ) : null}
              <div className={styles.row}>
                <Button
                  onClick={() => trade('buy')}
                  disabled={
                    listing.seller === address ||
                    !['XLM', 'USDC'].includes(asset) ||
                    !purchasesEnabled ||
                    (listing.kind === 'secondary' && sellerProceeds === null)
                  }
                >
                  Buy for {marketplaceDisplayAmount(network, listing.paymentAsset, listing.price)} {asset}
                </Button>
                {listing.kind === 'secondary' && mine ? (
                  <Button variant="danger" onClick={() => trade('cancel')}>
                    Cancel listing
                  </Button>
                ) : null}
              </div>
              {!purchasesEnabled ? <p className={styles.muted}>The market is paused or not open yet.</p> : null}
            </>
          ) : null}
          {listing.status === 'sold-out' ? <p>This pool sold every token it was opened with.</p> : null}
          {listing.status === 'awaiting-expiry' && pool ? (
            <p>This pool has ended and no longer sells. Unsold tokens go back to the treasury once it is swept.</p>
          ) : null}
          {listing.status === 'awaiting-expiry' && !pool ? (
            mine ? (
              <>
                <p>Your listing ended without a sale. The market still holds your token until you return it.</p>
                <Button onClick={() => trade('expire')}>Return my token</Button>
              </>
            ) : (
              <>
                <p>This listing has ended. Anyone can close it, and the token goes back to its seller.</p>
                <Button variant="secondary" onClick={() => trade('expire')}>
                  Return the token to its seller
                </Button>
              </>
            )
          ) : null}
          {trading && !pool ? <ListingComments listing={listing} /> : null}
          <Link href={daoRoute(routeId, 'marketplace?status=all')}>All listings and sales</Link>
        </div>
      ) : null}
      {action ? (
        <TradeReview
          key={JSON.stringify(action)}
          daoId={listing.daoId}
          action={action}
          onClose={() => {
            setAction(null);
            // Hidden only once its review closes: hiding the card on confirmation would take the
            // review, with its confirmation and Done, away with it (BUG-012).
            if (confirmedHash.current) onCancelled?.(confirmedHash.current);
            confirmedHash.current = '';
          }}
          onConfirmed={(hash) => {
            if (action.action === 'cancel' || action.action === 'expire') confirmedHash.current = hash;
          }}
        />
      ) : null}
    </article>
  );
}

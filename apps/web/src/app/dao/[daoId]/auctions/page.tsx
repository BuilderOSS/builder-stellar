'use client';

import { Client as AuctionClient } from '@builder-stellar/auction-bindings';
import { contract } from '@stellar/stellar-sdk';
import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { css } from 'styled-system/css';

import { AuctionHistory } from '@/components/auction-history/history';
import { CommentInput } from '@/components/comments/comment-thread';
import { PageSection } from '@/components/page-section';
import {
  Address,
  Amount,
  AmountInput,
  Avatar,
  Button,
  Callout,
  Chip,
  Countdown,
  Disclosure,
  ErrorState,
  Field,
  FieldLabel,
  HelpTip,
  ListRow,
  Section,
  Skeleton
} from '@/components/ui';
import {
  type PendingConfirmation,
  UnconfirmedTransaction,
  useUnconfirmedTransaction
} from '@/components/unconfirmed-transaction';
import { getNetworkConfig } from '@/config/networks';
import { useDaoContext } from '@/contexts/dao-context';
import { relativeTime, shortAddress } from '@/lib/activity-feed';
import { paymentAssetCode } from '@/lib/assets-config';
import { type LegacyAuction, prepareBuyerAction, prepareBuyerRefund } from '@/lib/auction-history/actions';
import { auctionQueryKey, useBidGate, useBuyerRefund, useCurrentAuction } from '@/lib/auction-history/hooks';
import {
  assertAuctionWallet,
  auctionBuyerState,
  bidGateBlock,
  formatAuctionAmount,
  minimumAuctionBid,
  parseAuctionAmount,
  settlementMethod
} from '@/lib/auction-history/state';
import { commentBytes, MAX_COMMENT_BYTES, toOneLine } from '@/lib/comments';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { daoRoute } from '@/lib/dao-routes';
import { formatDateTime } from '@/lib/dates';
import { formatDuration } from '@/lib/duration';
import { restoreArchivedState } from '@/lib/restore-archived-client';
import { GATE_LABEL } from '@/lib/sale-gates/gate';
import { waitForConfirmation } from '@/lib/transaction-confirmation';
import { useTransactionFeedback } from '@/lib/transaction-feedback';
import { readSigningWallet, signWithWallet } from '@/lib/wallet-sign';
import { useAuthSessionStore } from '@/stores/auth-session-store';

const stage = css({
  display: 'grid',
  gap: { base: '6', md: '8' },
  md: { gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', alignItems: 'start' }
});
const art = css({
  aspectRatio: '1',
  borderRadius: 'sheet',
  overflow: 'hidden',
  bg: 'hover',
  outline: '1px solid',
  outlineColor: 'imageEdge',
  outlineOffset: '-1px',
  md: { position: 'sticky', top: '20' },
  '& img': { width: '100%', height: '100%', objectFit: 'cover' }
});
const panel = css({ display: 'grid', gap: '5', minW: '0' });
const tokenTitle = css({ textStyle: 'display', fontSize: { base: '2rem', md: '2.5rem' }, m: '0' });
const figures = css({ display: 'flex', flexWrap: 'wrap', gap: { base: '6', md: '10' } });
const figureLabel = css({ textStyle: 'caption', color: 'ink.muted', m: '0' });
const figureValue = css({
  textStyle: 'title',
  fontSize: '1.5rem',
  m: '0',
  mt: '0.5',
  fontVariantNumeric: 'tabular-nums'
});
const note = css({ textStyle: 'caption', color: 'ink.muted', m: '0' });
const bidComment = css({ display: 'block', color: 'ink', overflowWrap: 'anywhere' });

export default function AuctionsPage() {
  const { daoId, daoConfig } = useDaoContext();
  const address = useAuthSessionStore((state) => state.address);
  return (
    <AuctionBuyer
      key={JSON.stringify([...auctionQueryKey(daoConfig, daoId, 'view'), address])}
      config={daoConfig}
      daoId={daoId}
    />
  );
}

type BuyerAction = 'bid' | 'settle' | 'refund';
const CONFIRMED: Record<BuyerAction, string> = {
  bid: 'Bid confirmed',
  settle: 'Auction settled',
  refund: 'Refund claimed'
};
const FAILED: Record<BuyerAction, string> = {
  bid: 'Bid failed',
  settle: 'Settling failed',
  refund: 'Refund claim failed'
};
const SUBJECT: Record<BuyerAction, string> = {
  bid: 'Your bid',
  settle: 'Your settlement',
  refund: 'Your refund claim'
};

function AuctionBuyer({ config, daoId }: { config: DaoNetworkConfig; daoId: string }) {
  const { routeId } = useDaoContext();
  const session = useAuthSessionStore();
  const tx = useTransactionFeedback(config.name);
  const { data, error, isLoading, mutate } = useCurrentAuction(config, daoId);
  const refund = useBuyerRefund(config, daoId, session.address);
  const bidGate = useBidGate(config, daoId, session.address);
  const gateKind = bidGate.data?.gate.kind ?? 'open';
  // A wallet the gate refuses never gets a bid prepared; the contract checks again.
  const gateRefused = Boolean(session.address && bidGate.data && !bidGate.data.admitted);
  // The bidder's gate check is still loading: Place waits for it instead of refusing the click.
  const gateChecking = Boolean(session.address && !bidGate.data && !bidGate.error);
  const [amount, setAmount] = useState('');
  const [comment, setComment] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<'bid' | 'settle' | 'refund' | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [now, setNow] = useState(0);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  // Sent, but not confirmed within the wait: a recovery card, so no one bids or settles twice (BUG-080-12).
  const unconfirmed = useUnconfirmedTransaction<PendingConfirmation & { action: BuyerAction }>({
    rpcUrl: config.rpcUrl,
    onConfirmed: async (sent) => {
      tx.success(CONFIRMED[sent.action], sent.hash);
      if (sent.action === 'bid') {
        setAmount('');
        setComment('');
      }
      setHistoryRevision((value) => value + 1);
      await Promise.all([mutate(), refund.mutate()]);
    },
    onFailed: (sent, failure) => tx.fail(failure, FAILED[sent.action], 'auction'),
    onStillUnconfirmed: (sent) => tx.unconfirmed(sent.hash)
  });
  const blocked = Boolean(busy) || Boolean(unconfirmed.pending);
  const state = auctionBuyerState(config, data, now);
  const auction = data?.auction;
  // A custom payment asset has no known code; never show "SAC" to members.
  const paymentToken = paymentAssetCode(config.name, data?.config.payment_token) ?? 'tokens';
  const method = data ? settlementMethod(data, now) : null;
  const canSettle = method && !['disabled', 'setup', 'loading'].includes(state);
  const walletReady = Boolean(
    session.address && session.walletNetworkPassphrase === config.passphrase && !session.walletNetworkIssue
  );

  useEffect(() => {
    mounted.current = true;
    const update = () => setNow(Math.floor(Date.now() / 1000));
    const initial = window.setTimeout(update, 0);
    const timer = window.setInterval(update, 1000);
    return () => {
      mounted.current = false;
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, []);

  const submit = async (action: BuyerAction) => {
    if (inFlight.current || unconfirmed.pending) return;
    setMessage('');
    if (!walletReady) return setMessage(`Connect a wallet on ${getNetworkConfig(config.name).label} first.`);
    if (action !== 'refund' && (!data || state === 'setup' || state === 'disabled'))
      return setMessage("This tribe doesn't run auctions right now.");
    if (action === 'bid' && state !== 'active') return setMessage("This auction isn't taking bids.");
    if (action === 'settle' && !canSettle) return setMessage("This auction can't be settled yet.");
    const parsed = parseAuctionAmount(amount);
    if (action === 'bid' && (parsed === null || parsed < minimumAuctionBid(data!)))
      return setMessage(
        `Enter at least ${formatAuctionAmount(minimumAuctionBid(data!))} ${paymentToken}, up to 7 decimals.`
      );
    if (action === 'bid' && commentBytes(comment) > MAX_COMMENT_BYTES)
      return setMessage('Your comment is too long. Shorten it to place the bid.');
    const gateBlock = action === 'bid' ? bidGateBlock(bidGate) : null;
    if (gateBlock) {
      if (bidGate.error) void bidGate.mutate();
      return setMessage(gateBlock);
    }
    inFlight.current = true;
    setBusy(action);
    tx.start(
      action === 'bid' ? 'Placing your bid' : action === 'settle' ? 'Settling the auction' : 'Claiming your refund'
    );
    const bidder = session.address;
    const assertWallet = async () => {
      if (!mounted.current) throw new Error('Auction view changed. Review the current tribe before signing.');
      const current = useAuthSessionStore.getState();
      assertAuctionWallet(current.address, current.walletNetworkPassphrase, bidder, config.passphrase);
      const [wallet, network] = await readSigningWallet();
      assertAuctionWallet(wallet.address, network.networkPassphrase, bidder, config.passphrase);
      if (!mounted.current) throw new Error('Auction view changed.');
    };
    try {
      await assertWallet();
      const clientOptions = {
        contractId: config.auctionContractId,
        rpcUrl: config.rpcUrl,
        networkPassphrase: config.passphrase,
        publicKey: bidder,
        allowHttp: config.name === 'local',
        ...restoreArchivedState,
        signTransaction: async (xdr: string, opts?: { networkPassphrase?: string; address?: string }) => {
          await assertWallet();
          if (opts?.networkPassphrase && opts.networkPassphrase !== config.passphrase)
            throw new Error('Unexpected signing network.');
          if (opts?.address && opts.address !== bidder) throw new Error('Unexpected signing account.');
          return signWithWallet(xdr, { networkPassphrase: config.passphrase, address: bidder });
        }
      };
      const client = new AuctionClient(clientOptions);
      let assembled;
      if (action === 'refund') {
        assembled = await prepareBuyerRefund(client, bidder);
      } else {
        assembled = await prepareBuyerAction(client, data!, bidder, action, parsed, Math.floor(Date.now() / 1000), {
          comment: comment.trim(),
          assetCode: paymentAssetCode(config.name, data?.config.payment_token),
          gate: action === 'bid' ? bidGate.data : undefined,
          legacyClient: async () => (await contract.Client.from(clientOptions)) as unknown as LegacyAuction
        });
      }
      // Only this explicit user action opens the wallet. Reads never sign.
      const sent = await assembled.signAndSend();
      const hash = sent.sendTransactionResponse?.hash ?? '';
      tx.submitted(action === 'bid' ? 'Bid sent' : action === 'settle' ? 'Settlement sent' : 'Refund claim sent', hash);
      await waitForConfirmation(hash, config.rpcUrl);
      tx.success(CONFIRMED[action], hash);
      if (mounted.current) {
        setAmount('');
        setComment('');
        setHistoryRevision((value) => value + 1);
      }
      await Promise.all([mutate(), refund.mutate()]);
    } catch (error) {
      if (mounted.current) unconfirmed.hold(error, { action, subject: SUBJECT[action] });
      tx.fail(error, FAILED[action], 'auction');
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(null);
    }
  };

  const minimum = data && auction ? minimumAuctionBid(data) : null;
  const parsedAmount = parseAuctionAmount(amount);
  const bidReady = parsedAmount !== null && minimum !== null && parsedAmount >= minimum;
  const endsAt = auction ? Number(auction.end_time) : 0;
  const statusChip =
    state === 'active' ? (
      <Chip tone="live">Live</Chip>
    ) : state === 'expired' ? (
      <Chip tone="warning">Auction ended</Chip>
    ) : state === 'paused' ? (
      <Chip tone="warning">Paused</Chip>
    ) : state === 'settled' ? (
      <Chip tone="success">Settled</Chip>
    ) : null;

  return (
    <PageSection
      guide="guides/auctions/bid"
      title="Auction"
      description="One token at a time. The winner becomes a member and the bid funds the treasury."
    >
      {state === 'setup' ? (
        <Callout
          variant="warning"
          title="Auctions start after launch"
          description="This tribe is still in setup. Bidding opens once it launches."
        />
      ) : null}
      {state === 'disabled' ? (
        <Callout
          title="This tribe doesn't run auctions"
          description="People join another way, such as the market or claims."
        />
      ) : null}
      {state === 'not-launched' ? (
        <Callout
          title="The first auction hasn't started"
          description="It starts once the auction is launched or resumed."
        />
      ) : null}
      {state === 'paused' && !auction ? (
        <Callout
          variant="warning"
          title="Auctions are paused"
          description="There's nothing to bid on or settle right now."
        />
      ) : null}
      {error && !['setup', 'disabled'].includes(state) ? (
        <ErrorState
          title="The auction didn't load"
          cause={error.message}
          actions={
            <Button variant="secondary" onClick={() => void mutate()}>
              Try again
            </Button>
          }
        />
      ) : null}
      {refund.error ? (
        <Callout
          variant="warning"
          title="We couldn't check for a refund"
          description="Try again before assuming there isn't one."
        >
          <div>
            <Button variant="secondary" size="sm" onClick={() => void refund.mutate()}>
              Check again
            </Button>
          </div>
        </Callout>
      ) : null}
      {unconfirmed.pending ? (
        <UnconfirmedTransaction
          network={config.name}
          pending={unconfirmed.pending}
          checking={unconfirmed.checking}
          onCheck={() => void unconfirmed.check()}
        />
      ) : null}
      {refund.data !== undefined && refund.data > 0n ? (
        <Callout
          variant="success"
          badge="Refund waiting"
          title={`${formatAuctionAmount(refund.data)} ${paymentToken} is yours to claim`}
          description="You were outbid and the refund couldn't be sent automatically. Claiming returns all of it to your wallet."
        >
          <div>
            <Button
              onClick={() => void submit('refund')}
              disabled={blocked || !walletReady}
              loading={busy === 'refund'}
            >
              {busy === 'refund' ? 'Claiming' : 'Claim refund'}
            </Button>
          </div>
        </Callout>
      ) : null}

      {isLoading && !data && !['setup', 'disabled'].includes(state) ? (
        <div className={stage} role="status" aria-busy="true">
          <span className="sr-only">Loading the auction</span>
          <Skeleton className={css({ aspectRatio: '1', borderRadius: 'sheet' })} />
          <div className={css({ display: 'grid', gap: '3', alignContent: 'start' })}>
            <Skeleton className={css({ width: '48', height: '9' })} />
            <Skeleton className={css({ height: '20' })} />
            <Skeleton className={css({ height: '12' })} />
          </div>
        </div>
      ) : null}

      {auction && data && !['disabled', 'setup'].includes(state) ? (
        <div className={stage}>
          <div className={art}>
            <Image
              src={`/api/render/${encodeURIComponent(daoId)}/${auction.token_id}`}
              alt={`${config.tokenName} #${auction.token_id}`}
              width={560}
              height={560}
              unoptimized
              priority
            />
          </div>

          <div className={panel}>
            <div className={css({ display: 'grid', gap: '2' })}>
              <div>{statusChip}</div>
              <h2 className={tokenTitle}>
                {config.tokenName} #{auction.token_id}
              </h2>
            </div>

            <div className={figures}>
              <div>
                <p className={figureLabel}>
                  {auction.highest_bidder ? (state === 'expired' ? 'Winning bid' : 'Top bid') : 'Starting at'}
                </p>
                <p className={figureValue}>
                  <Amount
                    value={formatAuctionAmount(
                      auction.highest_bidder ? auction.highest_bid : data.config.reserve_price
                    )}
                    unit={paymentToken}
                  />
                </p>
              </div>
              <div>
                <p className={figureLabel}>{state === 'active' ? 'Ends in' : 'Ended'}</p>
                <p className={figureValue}>
                  {state === 'active' ? (
                    <Countdown endsAt={endsAt} endedLabel="Ending" />
                  ) : (
                    formatDateTime(new Date(endsAt * 1000))
                  )}
                </p>
              </div>
            </div>

            {auction.highest_bidder ? (
              <ListRow
                href={daoRoute(routeId, `members/${auction.highest_bidder}`)}
                media={<Avatar address={auction.highest_bidder} yours={auction.highest_bidder === session.address} />}
                title={
                  auction.highest_bidder === session.address
                    ? state === 'expired'
                      ? 'You won'
                      : "You're winning"
                    : shortAddress(auction.highest_bidder)
                }
                meta={state === 'expired' ? 'Winner' : 'Highest bidder'}
              />
            ) : null}

            {bidGate.error && !bidGate.data ? (
              <Callout
                variant="warning"
                title="We couldn't check who can bid"
                description="Bids stay closed on this page until the check works."
              >
                <div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void bidGate.mutate()}
                    loading={bidGate.isValidating}
                  >
                    Try again
                  </Button>
                </div>
              </Callout>
            ) : null}
            {gateKind !== 'open' ? (
              <Callout
                variant={gateRefused ? 'warning' : 'info'}
                badge={GATE_LABEL[gateKind]}
                title={gateKind === 'holders' ? 'Bidding is open to members' : 'Bidding is open to invited wallets'}
                description={
                  gateRefused
                    ? (bidGate.data?.reason ?? 'This wallet cannot bid in this auction.')
                    : gateKind === 'holders'
                      ? 'Wallets that already hold a membership can bid.'
                      : `Wallets on the tribe's published list can bid${bidGate.data?.listSize ? ` (${bidGate.data.listSize.toLocaleString()} wallets)` : ''}.`
                }
              />
            ) : null}
            {state === 'active' ? (
              <div className={css({ display: 'grid', gap: '3' })}>
                <Field>
                  <FieldLabel htmlFor="auction-bid">
                    Your bid{' '}
                    <HelpTip label="Your bid">
                      {minimum !== null ? `At least ${formatAuctionAmount(minimum)} ${paymentToken}. ` : ''}
                      Your full bid is held until you&apos;re outbid, then it comes back to you.{' '}
                      {Number(data?.config.time_buffer ?? 0) > 0
                        ? `A bid in the last ${formatDuration(Number(data?.config.time_buffer ?? 0), { style: 'long' })} moves the end to ${formatDuration(Number(data?.config.time_buffer ?? 0), { style: 'long' })} after that bid.`
                        : 'Bids near the end extend the auction.'}
                    </HelpTip>
                  </FieldLabel>
                  <AmountInput
                    id="auction-bid"
                    unit={paymentToken}
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    disabled={Boolean(busy)}
                    placeholder={minimum !== null ? formatAuctionAmount(minimum) : undefined}
                  />
                </Field>
                {minimum !== null && !amount ? (
                  <div>
                    <Button variant="secondary" size="sm" onClick={() => setAmount(formatAuctionAmount(minimum))}>
                      Bid the minimum
                    </Button>
                  </div>
                ) : null}
                <CommentInput
                  id="auction-bid-comment"
                  label="Comment (optional)"
                  value={comment}
                  onChange={setComment}
                  maxBytes={MAX_COMMENT_BYTES}
                  disabled={Boolean(busy)}
                  rows={2}
                  oneLine
                  helper="One line, stored with your bid. It can't be edited later."
                />
                <Button
                  block
                  size="lg"
                  onClick={() => void submit('bid')}
                  disabled={blocked || !walletReady || Boolean(error) || gateRefused || gateChecking}
                  loading={busy === 'bid'}
                >
                  {busy === 'bid'
                    ? 'Placing your bid'
                    : gateChecking
                      ? 'Checking who can bid'
                      : bidReady
                        ? `Place ${formatAuctionAmount(parsedAmount!)} ${paymentToken} bid`
                        : 'Place bid'}
                </Button>
              </div>
            ) : null}

            {state === 'paused' || state === 'expired' ? (
              <HelpTip label="Auction settlement">
                {auction.highest_bidder
                  ? 'Settlement sends the token to the winner and the bid to the treasury.'
                  : 'There were no bids. Settlement sends the token to the treasury.'}{' '}
                {data.paused ? 'Auctions are paused, so no new auction starts.' : 'Settlement starts the next auction.'}{' '}
                Anyone can settle an ended auction. A token with no bids is not burned.
              </HelpTip>
            ) : null}
            {canSettle ? (
              <Button
                block
                variant={state === 'active' ? 'secondary' : 'primary'}
                onClick={() => void submit('settle')}
                disabled={blocked || !walletReady || Boolean(error)}
                loading={busy === 'settle'}
              >
                {busy === 'settle'
                  ? 'Settling'
                  : method === 'settle_auction'
                    ? 'Settle (no new auction)'
                    : 'Settle and start the next auction'}
              </Button>
            ) : null}
            {!walletReady ? (
              <p className={note}>
                Connect a wallet on {getNetworkConfig(config.name).label} to bid, settle or claim a refund.
              </p>
            ) : null}

            <Section title="Bids" level={3}>
              {data.bids?.length ? (
                <div>
                  {data.bids.map((bid) => (
                    <ListRow
                      key={bid.event_id}
                      href={daoRoute(routeId, `members/${bid.bidder}`)}
                      media={<Avatar address={bid.bidder} size="sm" yours={bid.bidder === session.address} />}
                      title={bid.bidder === session.address ? 'You' : shortAddress(bid.bidder)}
                      meta={
                        bid.comment ? (
                          <>
                            <span className={bidComment}>{toOneLine(bid.comment)}</span>
                            {bid.timestamp ? relativeTime(bid.timestamp) : null}
                          </>
                        ) : bid.timestamp ? (
                          relativeTime(bid.timestamp)
                        ) : undefined
                      }
                      trailing={<Amount value={formatAuctionAmount(bid.amount)} unit={paymentToken} />}
                    />
                  ))}
                </div>
              ) : (
                <p className={note}>
                  {state === 'active'
                    ? 'No bids yet. New bids can take a moment to show up.'
                    : 'No one bid on this token.'}
                </p>
              )}
            </Section>

            <Disclosure title="Technical details">
              {data.config.payment_token ? <Address value={data.config.payment_token} label="Payment asset" /> : null}
              <Address value={config.auctionContractId} label="Auction contract" />
            </Disclosure>
          </div>
        </div>
      ) : null}

      {message ? <Callout variant="warning" title={message} /> : null}
      {config.auctionContractId ? <AuctionHistory key={historyRevision} config={config} daoId={daoId} /> : null}
    </PageSection>
  );
}

'use client';

import { Client as ManagerClient } from '@builder-stellar/manager-bindings';
import { Check, Link2, RefreshCw, Upload } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { css } from 'styled-system/css';
import { useSWRConfig } from 'swr';

import { ReleaseSlug } from '@/components/launch/release-slug';
import {
  Address,
  Badge,
  Button,
  ButtonLink,
  Callout,
  ConfirmAction,
  Disclosure,
  Field,
  FieldLabel,
  GuideLink,
  Pagination,
  ProgressBar,
  Textarea
} from '@/components/ui';
import {
  type PendingConfirmation,
  UnconfirmedTransaction,
  useUnconfirmedTransaction
} from '@/components/unconfirmed-transaction';
import { DEPLOYMENT_ID } from '@/config/deployments.generated';
import { useDaoContext } from '@/contexts/dao-context';
import { useDaoMembership } from '@/hooks/use-dao-membership';
import { formatStroops } from '@/lib/auction-values';
import { daoRoute } from '@/lib/dao-routes';
import { getDeploymentConfig } from '@/lib/deployment-config';
import { claimMinterClient } from '@/lib/minter/client';
import { sendAndConfirm, walletClientOptions } from '@/lib/minter/direct';
import {
  claimAmountLabel,
  claimListEndText,
  claimPriceLabel,
  formatClaimDate,
  freeListsPaused,
  LIST_PAUSED_MESSAGE,
  listForProof,
  listPhase,
  nextClaimCount,
  remainingAllocation
} from '@/lib/minter/display';
import { driveCodeText, useDriveCode } from '@/lib/minter/drive-code';
import {
  claimFetch,
  useClaimHistory,
  useClaimMinterCanCloseLists,
  useCurrentClaims,
  useOpenClaimLists
} from '@/lib/minter/hooks';
import { assertPreparedIdentity } from '@/lib/minter/identity';
import { inviteHref, readInvite } from '@/lib/minter/invite';
import { MAX_CLAIM_PER_CALL } from '@/lib/minter/limits';
import { parseProofFile, verifyClaimProof } from '@/lib/minter/proof';
import { isClaimRefreshKey } from '@/lib/minter/refresh';
import { assertClaimEnvelope } from '@/lib/minter/transaction';
import type { ClaimAction, ClaimListView, ClaimState, PreparedClaim } from '@/lib/minter/types';
import { ACTION_SOURCES } from '@/lib/proposal-actions/action-request';
import { getActionHandler } from '@/lib/proposal-actions/registry';
import { useProposeAction } from '@/lib/proposal-actions/use-propose-action';
import { withArchivedRestore } from '@/lib/restore-archived-client';
import { assertHolderSignedEnvelope, assertHolderWallet } from '@/lib/token-holder/transaction';
import { ConfirmationUnknownError, waitForConfirmation } from '@/lib/transaction-confirmation';
import { useTransactionFeedback } from '@/lib/transaction-feedback';
import { readSigningWallet, signWithWallet } from '@/lib/wallet-sign';
import { useAuthSessionStore } from '@/stores/auth-session-store';

import { ClaimListDraftForm } from './allocation-draft';
import styles from './claims-styles';
import { DownloadInviteLinks } from './download-invite-links';
import { FounderSupply } from './founder-supply';

type Entry = { amount: string; proof: string[] };
type Review = { action: ClaimAction; prepared: PreparedClaim; list: ClaimListView };

function listName(list: Pick<ClaimListView, 'listId' | 'assurance'>) {
  return list.assurance ? 'Launch drive' : `Claim list ${list.listId + 1}`;
}

/** How many tokens one claim with this entry mints now: the rest of the allocation, capped. */
function claimCount(list: ClaimListView, entry: Entry) {
  const left = BigInt(entry.amount) - BigInt(list.claimed ?? 0);
  const listLeft = BigInt(Math.max(0, list.total - list.minted));
  const counts = [left, listLeft, BigInt(MAX_CLAIM_PER_CALL)];
  return Number(counts.reduce((low, value) => (value < low ? value : low)));
}

export function Claims({ admin = false }: { admin?: boolean }) {
  const { daoConfig: config, routeId } = useDaoContext();
  const session = useAuthSessionStore();
  // Managing lists follows Manage: the launch admin in Setup, members once live (by proposal).
  const { canManage } = useDaoMembership(config);
  const address = session.authStatus === 'authenticated' ? session.address : null;
  const current = useCurrentClaims(config.tokenContractId, address);
  const [page, setPage] = useState(0);
  const history = useClaimHistory(config.tokenContractId, page);
  // Closing a list early needs a ClaimMinter release after 0.5.0 (`close_list`).
  const canCloseLists = useClaimMinterCanCloseLists(config, admin).data === true;
  const indexedLists = useOpenClaimLists(config.tokenContractId, Boolean(config.claimsContractId));
  const { propose: proposeAction } = useProposeAction();
  const { mutate } = useSWRConfig();
  const tx = useTransactionFeedback(config.name);
  // An invitation link (`?list=…&proof=…`, see lib/minter/invite.ts) opens the page ready to claim.
  const searchParams = useSearchParams();
  const invite = admin ? null : readInvite(searchParams);
  const [proofText, setProofText] = useState(() => (invite?.entry ? JSON.stringify(invite.entry) : ''));
  const [proofOpen, setProofOpen] = useState(Boolean(invite?.entry));
  const proofInput = useRef<HTMLInputElement>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [hash, setHash] = useState('');
  const lock = useRef(false);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const data = current.data;
  // The code holding a drive's payments, shown before anyone pays (the drive freezes it until launch).
  const driveOpen = Boolean(data && !data.live && data.lists.some((list) => list.assurance));
  const driveCode = useDriveCode(config, data?.claimsContractId, driveOpen);
  // During the drive a ClaimMinter with the freeze takes claims only on the drive; free lists reopen
  // at launch (`ListsFrozen`). One on 0.6.0 code has no freeze, so lists count as paused only once a
  // claim here has been refused with `ListsFrozen`.
  const [frozenSeen, setFrozenSeen] = useState(false);
  const paused = Boolean(data && freeListsPaused(data, config.treasuryContractId, frozenSeen));
  const signedIn = Boolean(
    !current.error &&
    !current.isLoading &&
    data?.authenticated &&
    data.address === address &&
    !session.walletNetworkIssue &&
    session.walletNetworkPassphrase === config.passphrase
  );
  const canClaim = signedIn && Boolean(data?.claimsContractId);
  const wrongNetwork = Boolean(
    data?.authenticated && (session.walletNetworkIssue || session.walletNetworkPassphrase !== config.passphrase)
  );

  // The review replaces the card's button: bring it into view, and to keyboard and screen reader users.
  useEffect(() => {
    if (review) reviewHeading.current?.focus();
  }, [review]);
  const api = `/api/dao/${encodeURIComponent(config.tokenContractId)}/claims`;

  async function refreshAll() {
    await mutate((key) => isClaimRefreshKey(key, DEPLOYMENT_ID, config.tokenContractId));
  }

  // Sent, but not confirmed within the wait: a recovery card, so no one claims twice (BUG-080-12).
  // `label` is the direct action's toast title; a claim has none and reports on the page.
  const unconfirmed = useUnconfirmedTransaction<PendingConfirmation & { label?: string }>({
    rpcUrl: config.rpcUrl,
    onConfirmed: async (sent) => {
      if (sent.label) tx.success(sent.label, sent.hash);
      else {
        setHash('');
        setMessage('Claim confirmed. Your claim history can take a moment to update.');
      }
      await refreshAll();
    },
    onFailed: (sent, error) => {
      if (sent.label) tx.fail(error, `${sent.label} failed`, sent.label === 'Launch the tribe' ? 'manager' : 'minter');
      else {
        setHash('');
        setMessage(error instanceof Error ? error.message : 'Claim failed.');
      }
    },
    onStillUnconfirmed: (sent) => tx.unconfirmed(sent.hash)
  });

  /** Simulate a claim of the next batch of this entry on the server, then check it before showing it. */
  async function prepare(list: ClaimListView, entry: Entry) {
    if (!canClaim || !data?.claimsContractId || !address || lock.current || hash) return;
    lock.current = true;
    setBusy(true);
    setReview(null);
    setMessage('Checking the list and preparing your claim…');
    try {
      if (listPhase(list, undefined, paused) === 'paused') throw new Error(LIST_PAUSED_MESSAGE);
      if (listPhase(list, undefined, paused) !== 'open') throw new Error('This list is not taking claims.');
      if (!verifyClaimProof(address, entry.amount, entry.proof, list.root))
        throw new Error(
          'This proof doesn’t match your account, amount or the list. Ask the person who manages the list for a new one.'
        );
      const mintNow = claimCount(list, entry);
      if (mintNow < 1) throw new Error('Nothing is left to claim on this list.');
      const action: ClaimAction = {
        listId: list.listId,
        leafAmount: entry.amount,
        mintNow,
        proof: entry.proof,
        maxPrice: list.price
      };
      const prepared = await withArchivedRestore(
        () =>
          claimFetch<PreparedClaim>(`${api}/prepare`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(action)
          }),
        { address, rpcUrl: config.rpcUrl, networkPassphrase: config.passphrase, onRestoring: setMessage }
      );
      const nowSession = useAuthSessionStore.getState();
      if (nowSession.authStatus !== 'authenticated') throw new Error('Authenticate again before reviewing.');
      assertPreparedIdentity(prepared, config, DEPLOYMENT_ID, nowSession.address, data.claimsContractId);
      if (prepared.asset !== list.asset || prepared.cost !== (BigInt(list.price) * BigInt(mintNow)).toString())
        throw new Error('The prepared price differs from the list. Nothing was signed.');
      const { TransactionBuilder } = await import('@stellar/stellar-sdk');
      assertClaimEnvelope(TransactionBuilder.fromXDR(prepared.xdr, config.passphrase), prepared, action);
      setReview({ action, prepared, list });
      setMessage('Checks passed. Nothing is signed or sent yet.');
    } catch (error) {
      // The ClaimMinter refused with `ListsFrozen`: its free lists are paused until launch.
      if (error instanceof Error && error.message === LIST_PAUSED_MESSAGE) setFrozenSeen(true);
      setMessage(error instanceof Error ? error.message : "We couldn't prepare your claim.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  /** The proof file names no list: use the open list whose root it proves against. */
  function prepareFromFile() {
    if (!data || !address) return;
    try {
      const entry = parseProofFile(proofText);
      const list = listForProof(
        data.lists,
        (item) => verifyClaimProof(address, entry.amount, entry.proof, item.root),
        paused
      );
      if (typeof list === 'string') throw new Error(list);
      void prepare(list, entry);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Invalid proof file.');
    }
  }

  async function sign() {
    if (!review || !canClaim || lock.current || hash) return;
    lock.current = true;
    setBusy(true);
    const { action, prepared, list } = review;
    try {
      const { TransactionBuilder, rpc } = await import('@stellar/stellar-sdk');
      const [[wallet, network], latest] = await Promise.all([readSigningWallet(), claimFetch<ClaimState>(api)]);
      const nowSession = useAuthSessionStore.getState();
      if (nowSession.authStatus !== 'authenticated' || nowSession.address !== prepared.address)
        throw new Error('Authenticate the reviewed account again.');
      assertHolderWallet(wallet.address, network.networkPassphrase, prepared.address, config.passphrase);
      assertPreparedIdentity(prepared, config, DEPLOYMENT_ID, nowSession.address, latest.claimsContractId ?? '');
      const again = latest.lists.find((item) => item.listId === prepared.listId);
      if (
        !latest.authenticated ||
        latest.address !== prepared.address ||
        latest.deploymentId !== DEPLOYMENT_ID ||
        latest.daoId !== prepared.daoId ||
        !again ||
        again.root !== list.root ||
        again.price !== list.price ||
        again.claimed !== list.claimed ||
        listPhase(again, undefined, freeListsPaused(latest, config.treasuryContractId, frozenSeen)) !== 'open'
      )
        throw new Error('The list or your claims changed. Refresh and try again.');
      const unsigned = TransactionBuilder.fromXDR(prepared.xdr, config.passphrase);
      assertClaimEnvelope(unsigned, prepared, action);
      setMessage('Waiting for your wallet signature…');
      const signed = await signWithWallet(prepared.xdr, {
        address: prepared.address,
        networkPassphrase: config.passphrase
      });
      if (signed.signerAddress && signed.signerAddress !== prepared.address)
        throw new Error('Wallet signed with another account. Nothing was submitted.');
      if (
        useAuthSessionStore.getState().address !== prepared.address ||
        useAuthSessionStore.getState().authStatus !== 'authenticated'
      )
        throw new Error('Session changed. Nothing was submitted.');
      const transaction = TransactionBuilder.fromXDR(signed.signedTxXdr, config.passphrase);
      const txHash = assertHolderSignedEnvelope(unsigned, transaction);
      setHash(txHash);
      setReview(null);
      setMessage('Submitting. Check this hash before any retry.');
      // A send whose answer never arrives may still land: treat it as unconfirmed, never as unsent.
      const submitted = await new rpc.Server(config.rpcUrl, { allowHttp: config.name === 'local' })
        .sendTransaction(transaction)
        .catch(() => {
          throw new ConfirmationUnknownError(txHash, 0);
        });
      if (submitted.hash !== txHash || submitted.status === 'ERROR' || submitted.status === 'TRY_AGAIN_LATER')
        throw new Error('Submission was not accepted. Check the transaction hash before retrying.');
      setMessage('Submitted. Waiting for confirmation…');
      await waitForConfirmation(txHash, config.rpcUrl);
      setHash('');
      setMessage('Claim confirmed. Your claim history can take a moment to update.');
      await refreshAll();
    } catch (error) {
      setReview(null);
      if (unconfirmed.hold(error, { subject: 'Your claim' })) setMessage('');
      else {
        // The network refused or failed it, so nothing was claimed: the claim buttons open again.
        setHash('');
        setMessage(error instanceof Error ? error.message : 'Claim failed.');
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  /** `refund` and `launch_when_ready` are open to anyone and move nothing but the caller's own refund. */
  async function direct(label: string, run: () => Promise<string>) {
    if (!signedIn || lock.current || unconfirmed.pending) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    try {
      tx.start(label);
      tx.success(label, await run());
      await refreshAll();
    } catch (error) {
      unconfirmed.hold(error, {
        label,
        subject: label === 'Launch the tribe' ? 'The launch' : 'Your refund request'
      });
      tx.fail(error, `${label} failed`, label === 'Launch the tribe' ? 'manager' : 'minter');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function refund(list: ClaimListView) {
    if (!address || !data?.claimsContractId) return;
    const client = claimMinterClient(walletClientOptions(config, address, data.claimsContractId));
    void direct('Take back your payment', async () =>
      sendAndConfirm(await client.refund({ list_id: list.listId, claimer: address }), config.rpcUrl)
    );
  }

  function launch() {
    if (!address) return;
    const manager = new ManagerClient(walletClientOptions(config, address, getDeploymentConfig().managerAddress));
    void direct('Launch the tribe', async () =>
      sendAndConfirm(await manager.launch_when_ready({ token_address: config.tokenContractId }), config.rpcUrl)
    );
  }

  /**
   * Close a list early: by proposal once the tribe is Live; in Setup the launch admin signs it. The
   * launch drive can't be closed before launch (its refunds and release depend on it).
   */
  function closeList(list: ClaimListView) {
    if (!data?.claimsContractId || !address) return;
    const name = list.assurance ? 'the launch drive' : `claim list ${list.listId + 1}`;
    if (data.live) {
      const handler = getActionHandler('close-claim-list');
      const draft = { listId: String(list.listId), claimsContractId: data.claimsContractId };
      const context = { config, session: { address, kit: null } };
      const left = Math.max(0, list.total - list.minted);
      const result = proposeAction({
        actions: [handler.serialize(draft, context)],
        source: ACTION_SOURCES.claims,
        note: `Close ${name} now. Claims on it stop, and its ${left.toLocaleString()} unclaimed ${left === 1 ? 'token' : 'tokens'} can no longer be minted from it.`
      });
      if (result.outcome === 'invalid') setMessage(result.message);
      return;
    }
    const client = claimMinterClient(walletClientOptions(config, address, data.claimsContractId));
    void direct(`Close ${name}`, async () =>
      sendAndConfirm(await client.close_list({ list_id: list.listId }), config.rpcUrl)
    );
  }

  /** Who can close this list from here, and how; null when nobody can. */
  function closeMode(list: ClaimListView): 'proposal' | 'direct' | null {
    if (!admin || !canCloseLists || !data?.claimsContractId || listPhase(list) !== 'open') return null;
    if (data.live) return canManage && signedIn ? 'proposal' : null;
    return !list.assurance && signedIn && data.admin === address ? 'direct' : null;
  }

  const setupListIds = new Set(
    (indexedLists.data?.lists ?? [])
      .filter((list) => list.openedInSetup && !list.isAssurance)
      .map((list) => list.listId)
  );
  const openLists = data?.lists.filter((list) => listPhase(list, undefined, paused) === 'open') ?? [];

  return (
    <div className={styles.surface}>
      <section className={styles.panel}>
        <h1>{admin ? 'Claim lists' : 'Claim your tokens'}</h1>
        <p>
          {admin
            ? 'Set aside tokens for specific wallets. People on a list claim their own tokens, free or at a price you set, until the list closes.'
            : 'A tribe can set aside tokens for specific people. If you are on one of its claim lists, claim your tokens here. Some lists are free; others charge a price per token. You also pay a small network fee in XLM.'}{' '}
          <GuideLink path={admin ? 'guides/claims/create' : 'guides/claims/claim'} />
        </p>
        <div className={styles.row}>
          {admin ? (
            <ButtonLink href={daoRoute(routeId, 'claims')} variant="secondary" size="sm">
              See the member view
            </ButtonLink>
          ) : canManage ? (
            <ButtonLink href={daoRoute(routeId, 'admin/claims')} variant="secondary" size="sm">
              {config.status === 'pending' ? 'Manage claim lists' : 'Propose a claim list'}
            </ButtonLink>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setReview(null);
              void current.mutate();
              void history.mutate();
            }}
          >
            <RefreshCw aria-hidden="true" />
            Refresh
          </Button>
        </div>
        {invite ? <InviteNote invite={invite} state={data} signedIn={signedIn} /> : null}
        {current.isLoading ? <p role="status">Checking what you can claim…</p> : null}
        {current.error ? (
          <Callout variant="error" title="Claims didn't load" description={current.error.message} />
        ) : null}
        {data && !data.claimsContractId ? <Callout variant="info" title="This tribe has no claims module" /> : null}
        {data?.claimsContractId ? (
          <FounderSupply
            daoId={config.tokenContractId}
            allowance={data.allowance}
            live={data.live}
            paused={paused}
            showError={admin}
          />
        ) : null}
        {data && !data.authenticated && !admin ? (
          <p>Connect the wallet that is on a claim list to see your tokens, or to take back a payment.</p>
        ) : null}
        {wrongNetwork ? (
          <Callout
            variant="warning"
            title="Switch your wallet to this tribe's network"
            description={session.walletNetworkIssue || 'Claims, launch and refunds sign on that network.'}
          />
        ) : null}
        {data ? (
          <Disclosure title="Technical details">
            <p>Tribe: {data.live ? 'live' : 'in setup'}</p>
            {data.claimsContractId ? <Address value={data.claimsContractId} label="Claims module" /> : null}
            <p>
              Mint allowance:{' '}
              {data.allowance === null
                ? 'none'
                : data.allowance >= 0xffffffff
                  ? 'unlimited'
                  : `${data.allowance.toLocaleString()} tokens`}
            </p>
            <Address value={data.tokenContractId} label="Token" />
            <Address value={data.admin} label="Admin" />
            {data.authenticated && data.address ? <Address value={data.address} label="Signed in as" /> : null}
            <p className={styles.muted}>
              Your claims are read from the claims module before you sign. The newest lists are shown here; older ones
              stay in the claim history.
            </p>
          </Disclosure>
        ) : null}
      </section>

      {data?.claimsContractId ? (
        data.lists.length ? (
          <div className={styles.grid}>
            {data.lists.map((list) => (
              <ClaimListCard
                key={list.listId}
                list={list}
                state={data}
                paused={paused}
                admin={admin}
                openedInSetup={setupListIds.has(list.listId)}
                closeMode={closeMode(list)}
                onCloseList={() => closeList(list)}
                disabled={!canClaim || busy || Boolean(hash)}
                onClaim={(entry) => void prepare(list, entry)}
                onRefund={() => refund(list)}
                onLaunch={launch}
                driveCode={driveCode}
                inviteLink={admin ? inviteHref(daoRoute(routeId, 'claims'), { listId: list.listId }) : null}
              />
            ))}
          </div>
        ) : admin ? null : (
          <section className={styles.panel}>
            <p>No claim lists yet.</p>
          </section>
        )
      ) : null}

      {review ? (
        <section className={`${styles.panel} ${styles.review}`} aria-label="Claim transaction review">
          <h2 ref={reviewHeading} tabIndex={-1} className={css({ outline: 'none' })}>
            Claim {review.prepared.mintNow} {review.prepared.mintNow === 1 ? 'token' : 'tokens'} from{' '}
            {review.list.assurance ? 'the launch drive' : `claim list ${review.list.listId + 1}`}
          </h2>
          <p>
            {BigInt(review.prepared.cost) === 0n
              ? 'The tokens are free.'
              : `You pay ${claimAmountLabel(config.name, review.prepared.asset, review.prepared.cost)}${
                  review.prepared.mintNow > 1
                    ? ` (${review.prepared.mintNow} × ${claimAmountLabel(config.name, review.prepared.asset, review.list.price)})`
                    : ''
                }${
                  review.list.assurance && !data?.live
                    ? ', held by the claims module until the tribe launches. If the drive fails, you can take it back.'
                    : ', sent to the tribe Treasury.'
                }`}{' '}
            Network fee: {formatStroops(review.prepared.fee)} XLM.
          </p>
          {BigInt(review.prepared.leafAmount) - BigInt(review.list.claimed ?? 0) > BigInt(review.prepared.mintNow) ? (
            <p>
              Your allocation is {review.prepared.leafAmount} tokens. One claim mints at most {MAX_CLAIM_PER_CALL};
              claim again for the rest.
            </p>
          ) : null}
          {review.list.assurance && !data?.live && BigInt(review.prepared.cost) > 0n ? (
            <DriveCodeNote driveCode={driveCode} />
          ) : null}
          <Disclosure title="Technical details">
            <p>
              {listName(review.list)}. Signing authorizes the claim, its payment and its mint; smart-account signing
              isn&apos;t supported.
            </p>
            <Address value={review.prepared.address} label="Recipient and signer" />
            <Address value={review.prepared.tokenContractId} label="Token" />
            <Address value={review.prepared.claimsContractId} label="Claims module" />
          </Disclosure>
          <div className={styles.row}>
            <Button variant="ghost" disabled={busy} onClick={() => setReview(null)}>
              Cancel
            </Button>
            <Button disabled={!canClaim} loading={busy} onClick={sign}>
              Sign and claim
            </Button>
          </div>
        </section>
      ) : null}

      {unconfirmed.pending ? (
        <UnconfirmedTransaction
          network={config.name}
          pending={unconfirmed.pending}
          checking={unconfirmed.checking}
          onCheck={() => void unconfirmed.check()}
        />
      ) : null}
      {message || (hash && !unconfirmed.pending) ? (
        <section className={styles.panel}>
          {message ? (
            <p role="status" aria-live="polite">
              {message}
            </p>
          ) : null}
          {hash && !unconfirmed.pending ? (
            <>
              <Address value={hash} label="Transaction" />
              <p>Don&apos;t claim again while this is confirming. Check the transaction before trying again.</p>
            </>
          ) : null}
        </section>
      ) : null}

      {admin && data?.claimsContractId ? (
        <section className={styles.panel}>
          <ClaimListDraftForm state={current.error ? undefined : data} onOpened={() => void refreshAll()} />
        </section>
      ) : null}

      {!admin && (openLists.length || invite?.entry) ? (
        <section className={styles.panel}>
          <Disclosure title="Have a proof file instead?" open={proofOpen} onOpenChange={setProofOpen}>
            <p>
              If a claim list can&apos;t be loaded, the organizer can give you a small proof file with your amount. We
              check it against the open lists before you sign.
            </p>
            <Field>
              <FieldLabel htmlFor="claim-proof-file">Proof file</FieldLabel>
              <div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy || Boolean(hash)}
                  onClick={() => proofInput.current?.click()}
                >
                  <Upload aria-hidden="true" />
                  Choose a proof file
                </Button>
              </div>
              <input
                ref={proofInput}
                id="claim-proof-file"
                type="file"
                hidden
                accept=".json,application/json"
                disabled={busy || Boolean(hash)}
                onChange={async (event) => {
                  setReview(null);
                  const file = event.target.files?.[0];
                  if (!file) return;
                  try {
                    if (file.size > 8192) throw new Error('Proof file exceeds 8 KB.');
                    const text = await file.text();
                    parseProofFile(text);
                    setProofText(text);
                    setMessage('Proof loaded. Check it to find its list.');
                  } catch (error) {
                    setProofText('');
                    setMessage(error instanceof Error ? error.message : 'Invalid proof file.');
                  }
                  event.target.value = '';
                }}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="claim-proof-text">Or paste it</FieldLabel>
              <Textarea
                id="claim-proof-text"
                className={css({ textStyle: 'mono', fontSize: '0.8125rem' })}
                value={proofText}
                placeholder={'{"amount":"5","proof":[]}'}
                disabled={busy || Boolean(hash)}
                onChange={(event) => {
                  setProofText(event.target.value);
                  setReview(null);
                }}
              />
            </Field>
            <div>
              <Button
                variant="secondary"
                disabled={!canClaim || busy || Boolean(hash) || !proofText}
                onClick={prepareFromFile}
              >
                Check proof
              </Button>
            </div>
          </Disclosure>
        </section>
      ) : null}

      <section className={styles.panel}>
        <h2>Past claims</h2>
        <p>Every successful claim, across all lists.</p>
        {history.error ? (
          <Callout variant="error" title="Past claims didn't load" description={history.error.message} />
        ) : history.isLoading ? (
          <p role="status">Loading past claims…</p>
        ) : history.data ? (
          <>
            <p>
              {history.data.total} {history.data.total === 1 ? 'claim' : 'claims'} so far.
            </p>
            {history.data.items.length ? (
              <ul className={styles.history}>
                {history.data.items.map((item) => {
                  const list = data?.lists.find((entry) => entry.listId === item.list_id);
                  const paid = item.paid && BigInt(item.paid) > 0n ? item.paid : null;
                  return (
                    <li key={item.claim_id}>
                      <p>
                        {item.amount === '1' ? '1 token' : `${item.amount ?? 'Some'} tokens`} from{' '}
                        {listName(list ?? { listId: item.list_id, assurance: null })}
                        {paid && list ? `, paid ${claimAmountLabel(config.name, list.asset, paid)}` : ''}
                        {item.escrowed ? ' (held until launch)' : ''}
                      </p>
                      {item.recipient ? <Address value={item.recipient} label="Recipient" compact /> : null}
                      {item.transaction_hash ? (
                        <Address value={item.transaction_hash} label="Transaction" compact />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p>No claims yet. A recent claim can take a moment to appear.</p>
            )}
            <Pagination
              label="Past claim pages"
              page={page + 1}
              hasPrevious={page > 0}
              hasNext={Boolean(history.data.hasMore) && page < 5000}
              onPrevious={() => setPage(page - 1)}
              onNext={() => setPage(page + 1)}
            />
          </>
        ) : null}
      </section>
    </div>
  );
}

type DriveCodeQuery = ReturnType<typeof useDriveCode>;

/** Which code holds a launch drive's payments, with its hash to check against the release. */
function DriveCodeNote({ driveCode }: { driveCode: DriveCodeQuery }) {
  const code = driveCode.data;
  return (
    <div>
      <p className={code && code.standing !== 'current' && code.standing !== 'latest' ? undefined : styles.muted}>
        {driveCodeText(code, Boolean(driveCode.error) || (driveCode.data === null && !driveCode.isLoading))}
      </p>
      {code ? (
        <Address value={code.hash} label="Claims code hash" compact explorerUrl="" copyLabel="Copy code hash" />
      ) : null}
    </div>
  );
}

/** One list: its terms, a launch drive's progress, and what the connected wallet can do on it. */
function ClaimListCard({
  list,
  state,
  paused,
  admin,
  openedInSetup,
  closeMode,
  onCloseList,
  disabled,
  onClaim,
  onRefund,
  onLaunch,
  driveCode,
  inviteLink
}: {
  list: ClaimListView;
  state: ClaimState;
  /** Free lists are paused for the drive: the ClaimMinter refused a claim with `ListsFrozen`. */
  paused: boolean;
  admin: boolean;
  /** A free list opened in Setup: what is left on it is founder supply. */
  openedInSetup: boolean;
  closeMode: 'proposal' | 'direct' | null;
  onCloseList: () => void;
  disabled: boolean;
  onClaim: (entry: Entry) => void;
  onRefund: () => void;
  onLaunch: () => void;
  driveCode: DriveCodeQuery;
  /** Admin view: the invitation link to this list (path and query on this host). */
  inviteLink: string | null;
}) {
  const { daoConfig: config } = useDaoContext();
  const phase = listPhase(list, undefined, paused);
  const entry = list.claimList.status === 'verified' ? list.claimList.entry : null;
  const next = nextClaimCount(list);
  const escrowed = BigInt(list.escrowed ?? 0);
  const drive = list.assurance;
  const left = Math.max(0, list.total - list.minted);
  return (
    <section className={styles.panel} aria-label={listName(list)}>
      <div className={styles.row}>
        <h2>{listName(list)}</h2>
        <Badge tone={phase === 'open' ? 'live' : phase === 'failed' ? 'danger' : 'neutral'}>
          {phase === 'open'
            ? 'Open'
            : phase === 'paused'
              ? 'Paused'
              : phase === 'expired'
                ? 'Closed'
                : phase === 'full'
                  ? 'All claimed'
                  : 'Failed'}
        </Badge>
      </div>
      {phase === 'paused' ? (
        <p className={styles.muted}>
          Paused during the launch drive, so the drive&apos;s tokens go only to the people it lists. Claims reopen when
          the tribe launches, until the list closes.
        </p>
      ) : null}
      <p>
        {claimPriceLabel(config.name, list)} · {list.minted.toLocaleString()} of {list.total.toLocaleString()} tokens
        claimed by {list.claimers.toLocaleString()} {list.claimers === 1 ? 'person' : 'people'} ·{' '}
        {claimListEndText(list.expiresAt)}
      </p>
      {drive ? (
        <>
          <ProgressBar value={list.claimers} max={drive.thresholdClaimers} label="People who have claimed" />
          <p>
            {drive.state === 'failed'
              ? 'The drive ended before the tribe launched. Everyone who paid can take their payment back.'
              : drive.state === 'met'
                ? state.live
                  ? 'Enough people claimed and the tribe launched.'
                  : 'Enough people have claimed. Anyone can launch the tribe now.'
                : `${list.claimers.toLocaleString()} of ${drive.thresholdClaimers.toLocaleString()} people needed${
                    formatClaimDate(drive.deadline) ? ` by ${formatClaimDate(drive.deadline)}` : ', with no deadline'
                  }. Payments are held until launch.`}
          </p>
          {!state.live && drive.state !== 'failed' ? <DriveCodeNote driveCode={driveCode} /> : null}
          {drive.state === 'met' && !state.live ? (
            <>
              <p>
                Launching starts the tribe with the choices its launch admin made, and moves the held payments to its
                treasury. It costs only the network fee.
              </p>
              <div>
                <Button disabled={!state.authenticated || disabled} onClick={onLaunch}>
                  Launch the tribe
                </Button>
              </div>
              {!state.authenticated ? <p className={styles.muted}>Connect a wallet to launch it.</p> : null}
            </>
          ) : null}
        </>
      ) : null}
      {list.claimList.status === 'unavailable' ? (
        <Callout
          variant="warning"
          title="Claim list unavailable"
          description={`${list.claimList.reason}${admin ? '' : ' You can still claim with a proof file from the organiser.'}`}
        />
      ) : list.claimList.status === 'verified' ? (
        <p className={styles.muted}>
          {list.claimList.recipients.toLocaleString()} people can claim {list.claimList.tokenTotal} tokens.
        </p>
      ) : null}
      {!admin && state.authenticated ? (
        entry ? (
          <>
            <p>
              {entry.amount} {String(entry.amount) === '1' ? 'token' : 'tokens'} for you · {list.claimed ?? 0} claimed
              {remainingAllocation(list) === 0n ? ' · all claimed' : ''}
            </p>
            {phase === 'open' && next > 0 ? (
              <div>
                <Button disabled={disabled} onClick={() => onClaim(entry)}>
                  Claim {next} {next === 1 ? 'token' : 'tokens'}
                </Button>
              </div>
            ) : null}
          </>
        ) : list.claimList.status === 'verified' ? (
          <p>You&apos;re not on this list.</p>
        ) : null
      ) : null}
      {!admin && phase === 'failed' && escrowed > 0n ? (
        <div>
          <Button variant="secondary" disabled={disabled} onClick={onRefund}>
            Take back {claimAmountLabel(config.name, list.asset, escrowed)}
          </Button>
        </div>
      ) : !admin && phase === 'failed' && BigInt(list.price) > 0n && (list.claimed ?? 0) > 0 ? (
        <p className={styles.muted}>Your payment has been returned.</p>
      ) : null}
      {openedInSetup && (phase === 'open' || phase === 'paused') && left > 0 ? (
        <p className={styles.muted}>
          Opened during setup: its {left.toLocaleString()} unclaimed {left === 1 ? 'token is' : 'tokens are'} founder
          supply, not yet in the token supply.
        </p>
      ) : null}
      {closeMode === 'proposal' ? (
        <div>
          <Button variant="secondary" size="sm" disabled={disabled} onClick={onCloseList}>
            Close in proposal
          </Button>
        </div>
      ) : closeMode === 'direct' ? (
        <div>
          <ConfirmAction
            trigger={
              <Button variant="secondary" size="sm" disabled={disabled}>
                Close this list
              </Button>
            }
            title={`Close ${listName(list).toLowerCase()}?`}
            description={`Claims on this list stop now. Its ${left.toLocaleString()} unclaimed ${left === 1 ? 'token' : 'tokens'} can no longer be minted from it, and the list cannot be opened again.`}
            confirmLabel="Close the list"
            onConfirm={onCloseList}
            busy={disabled}
          />
        </div>
      ) : null}
      {inviteLink && phase === 'open' ? <CopyInviteLink path={inviteLink} /> : null}
      {admin && (phase === 'open' || phase === 'paused') ? (
        <DownloadInviteLinks root={list.root} treeUri={list.treeUri} />
      ) : null}
      {drive ? <ReleaseSlug disabled={disabled} /> : null}
      <Disclosure title="List details">
        <p className={styles.address}>Root: {list.root}</p>
        <p className={styles.address}>Published list: {list.treeUri}</p>
        <Address value={list.asset} label="Payment asset" />
      </Disclosure>
    </section>
  );
}

/** What an invitation link says on the claims page: which list, and what to do first. */
function InviteNote({
  invite,
  state,
  signedIn
}: {
  invite: NonNullable<ReturnType<typeof readInvite>>;
  state: ClaimState | undefined;
  signedIn: boolean;
}) {
  if (invite.error)
    return <Callout variant="warning" title="This invitation link is damaged" description={invite.error} />;
  const list = invite.listId === null ? null : state?.lists.find((item) => item.listId === invite.listId);
  const anyOpen = Boolean(state?.lists.some((item) => listPhase(item) === 'open'));
  if (state && !anyOpen)
    return (
      <Callout
        variant="info"
        title="You have an invitation"
        description="No claim list is open yet. Keep this link, and open it again once the tribe opens its list."
      />
    );
  const where = list ? listName(list).toLowerCase() : 'a claim list';
  return (
    <Callout
      variant="info"
      title="You have an invitation"
      description={
        signedIn
          ? invite.entry
            ? `Your proof is filled in below. Check it to claim from ${where}.`
            : `Claim your tokens from ${where} below.`
          : `Connect the wallet this invitation was made for. Then claim your tokens from ${where}.`
      }
    />
  );
}

/** Admin view: copy the link that opens this list's claims page for an invitee. */
function CopyInviteLink({ path }: { path: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const link = typeof window === 'undefined' ? path : `${window.location.origin}${path}`;
  useEffect(() => {
    if (state !== 'copied') return;
    const timer = setTimeout(() => setState('idle'), 2_000);
    return () => clearTimeout(timer);
  }, [state]);
  async function copy() {
    try {
      // Unavailable outside a secure context, and the browser can refuse it.
      if (!navigator.clipboard) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(link);
      setState('copied');
    } catch {
      setState('failed');
    }
  }
  return (
    <div className={styles.row}>
      <Button variant="secondary" size="sm" onClick={() => void copy()}>
        {state === 'copied' ? <Check aria-hidden="true" /> : <Link2 aria-hidden="true" />}
        Copy invitation link
      </Button>
      <span role="status" className={styles.muted}>
        {state === 'copied' ? 'Link copied.' : state === 'failed' ? `Couldn't copy. The link is ${link}` : ''}
      </span>
    </div>
  );
}

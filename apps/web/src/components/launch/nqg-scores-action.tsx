'use client';

import { useRef, useState } from 'react';
import { css } from 'styled-system/css';
import useSWR from 'swr';

import { Button, Text } from '@/components/ui';
import { useDeadlineClock } from '@/hooks/use-deadline-clock';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { formatClaimDate } from '@/lib/minter/display';
import { anyMemberScored, NqgSyncError, syncNqg, type SyncResult, type SyncStep, variant } from '@/lib/nqg-sync';
import { nqgSyncApi, readHoldersAndScores } from '@/lib/nqg-sync-chain';
import { useTransactionFeedback } from '@/lib/transaction-feedback';
import { useAuthSessionStore } from '@/stores/auth-session-store';

const wrap = css({ display: 'grid', gap: '2', justifyItems: 'start' });
/**
 * Seconds Finish waits past the activation time. The network checks the wait against its own clock,
 * which can run behind this device's, so Finish turns on a little late rather than fail early.
 */
export const FINISH_GRACE_SECONDS = 30;

/** The line under the button for each place a sync can stop. */
export function syncResultText(result: SyncResult, now = Math.floor(Date.now() / 1000)): string {
  switch (result.status) {
    case 'activated':
      return 'Scores brought in. Members now have voting power.';
    case 'up-to-date':
      return 'Scores are up to date.';
    case 'waiting':
      return result.activatesAt <= now
        ? 'Scores copied. The network hasn’t reached the end of the wait yet. Try Finish again in a minute.'
        : `Scores copied. They can count from ${formatClaimDate(result.activatesAt) ?? 'later'}. Come back then and select Finish.`;
    case 'source-unavailable':
      return 'NQG hasn’t published scores for its current round yet. Try again once it has.';
    case 'empty-round':
      return 'NQG’s current round has no scores. Try again once NQG publishes a round with scores.';
    case 'empty-epoch':
      return 'No member had a score in NQG’s current round, so those scores can’t count. Once members are scored, bring the scores in again.';
  }
}

/** The progress line for the step the wallet is about to sign. */
export function syncStepText(step: SyncStep): string {
  if (step.method === 'open_epoch') return 'Starting the copy…';
  if (step.method === 'stage')
    return step.remaining ? `Copying scores (${step.remaining} left after this batch)…` : 'Copying the last scores…';
  if (step.method === 'activate') return 'Making the scores count…';
  return 'NQG changed its scores. Starting again…';
}

/**
 * The "Bring in voting power" action for an NQG tribe in setup: copies NQG's current round into the
 * tribe's vote source from the connected wallet, which signs each step and pays the fees. It stops at
 * the activation delay; the founder comes back to finish. Anyone may do this, not only the launch admin.
 */
export function NqgScoresAction({
  config,
  token,
  adapter,
  nqgSource,
  onSynced
}: {
  config: DaoNetworkConfig;
  token: string;
  adapter: string;
  nqgSource: string;
  onSynced: () => void;
}) {
  const session = useAuthSessionStore();
  const tx = useTransactionFeedback(config.name);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const lock = useRef(false);
  // Where a sync started earlier stands: a staged epoch waiting out the delay is shown on return.
  const pending = useSWR(['nqg-pending', adapter, config.rpcUrl], async () => {
    const api = await nqgSyncApi(config, null, adapter);
    const id = await api.pendingEpoch();
    if (id === null) return null;
    const epoch = await api.epoch(id);
    if (variant(epoch.state) !== 'Staged') return { id, activatesAt: null };
    return { id, activatesAt: Number(epoch.staged_at) + (await api.activationDelay()) };
  });

  const address = session.authStatus === 'authenticated' ? session.address : null;
  const canSign =
    Boolean(address) && !session.walletNetworkIssue && session.walletNetworkPassphrase === config.passphrase;
  const staged = pending.data?.activatesAt != null;
  // Re-renders when the delay ends, so Finish turns on without a reload.
  const finishAt = staged ? pending.data!.activatesAt! + FINISH_GRACE_SECONDS : null;
  const now = useDeadlineClock(finishAt);
  const label = staged ? 'Finish bringing in scores' : pending.data ? 'Continue copying scores' : 'Bring in scores';
  const tooEarly = finishAt !== null && finishAt > now;

  async function run() {
    if (!address || lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage(null);
    try {
      if (!pending.data) {
        // Copying a round that scores no member leaves an epoch that can never count: check first.
        const { holders, scores, published } = await readHoldersAndScores(config, token, nqgSource);
        if (published && !anyMemberScored(holders, scores)) {
          setMessage(
            'None of your members has an NQG score yet. Mint founder tokens to accounts that NQG has scored, then try again.'
          );
          return;
        }
      }
      const api = await nqgSyncApi(config, address, adapter);
      tx.start('Bringing in NQG scores');
      const result = await syncNqg(api, (step) => {
        setProgress(syncStepText(step));
        tx.start(syncStepText(step));
      });
      const text = syncResultText(result, Math.floor(Date.now() / 1000));
      tx.success(result.status === 'activated' ? 'Scores brought in' : 'Scores checked', '', text);
      setMessage(text);
      if (result.status === 'activated' || result.status === 'up-to-date') onSynced();
    } catch (error) {
      tx.fail(error, 'Couldn’t bring in the scores');
      if (error instanceof NqgSyncError) setMessage(error.message);
    } finally {
      setProgress(null);
      void pending.mutate();
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <div className={wrap}>
      <Text color="ink.muted">
        Copies NQG&apos;s current scores into your tribe&apos;s vote source. Your wallet asks you to approve each step,
        and you pay only the network fees. Only accounts that hold a membership now get voting power.
      </Text>
      {staged && !message ? (
        <Text color="ink.muted">
          {tooEarly
            ? `Scores copied. They can count from ${formatClaimDate(pending.data!.activatesAt!) ?? 'later'}. Come back then and select Finish.`
            : 'Scores copied. Select Finish to make them count.'}
        </Text>
      ) : null}
      <Button variant="primary" size="sm" disabled={!canSign || tooEarly} loading={busy} onClick={() => void run()}>
        {label}
      </Button>
      {progress ? <Text color="ink.muted">{progress}</Text> : null}
      {message ? <Text>{message}</Text> : null}
      {canSign ? null : <Text color="ink.muted">Connect a wallet on this tribe&apos;s network to do this.</Text>}
    </div>
  );
}

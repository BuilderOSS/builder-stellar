'use client';

import { useRef, useState } from 'react';
import { css } from 'styled-system/css';
import useSWR, { useSWRConfig } from 'swr';

import { Button, Text } from '@/components/ui';
import { useDeadlineClock } from '@/hooks/use-deadline-clock';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { formatClaimDate } from '@/lib/minter/display';
import {
  anyMemberScored,
  NqgSyncError,
  scoredNonMembers,
  syncNqg,
  type SyncResult,
  type SyncStep
} from '@/lib/nqg-sync';
import { nqgSyncApi, readHoldersAndScores, readSyncStatus } from '@/lib/nqg-sync-chain';
import { useTransactionFeedback } from '@/lib/transaction-feedback';
import { nqgEpochsKey } from '@/lib/vote-source';
import { useAuthSessionStore } from '@/stores/auth-session-store';

/** Nothing to bring in: the round that counts is NQG's latest. */
export const UP_TO_DATE = 'Up to date: NQG’s latest round already counts.';
/**
 * After a vote dropped NQG's latest round: it isn't copied again until NQG publishes a newer one.
 * Before launch, Copy scores again still restages it, so that case says so instead.
 */
export function droppedText(round: number, canCopyAgain = false): string {
  return canCopyAgain
    ? `NQG round ${round} was dropped by a vote. Before launch you can still copy it again, or wait for NQG’s next round.`
    : `NQG round ${round} was dropped by a vote, so it won’t be copied again. The next round can be brought in once NQG publishes it.`;
}
/** In setup, once a round counts: copying it again gives voting power to members minted since. */
export const COPY_AGAIN =
  'Minted founder tokens since the scores were copied? Copy them again so those members get voting power.';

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
      return UP_TO_DATE;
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
  if (step.method === 'prune') return 'Removing scores of accounts that no longer hold a membership…';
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
  onSynced,
  mode = 'setup'
}: {
  config: DaoNetworkConfig;
  token: string;
  adapter: string;
  nqgSource: string;
  onSynced: () => void;
  /** 'setup' in the launch checklist; 'manage' on Voting rules, for each new NQG round after launch. */
  mode?: 'setup' | 'manage';
}) {
  const session = useAuthSessionStore();
  const tx = useTransactionFeedback(config.name);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const lock = useRef(false);
  const { mutate } = useSWRConfig();
  // Where a sync started earlier stands (a staged epoch waiting out the delay), or that there's nothing new.
  const status = useSWR(['nqg-sync-status', adapter, config.rpcUrl], () => readSyncStatus(config, adapter), {
    revalidateOnFocus: true
  });
  const pending = status.data?.pending ?? null;

  const address = session.authStatus === 'authenticated' ? session.address : null;
  const canSign =
    Boolean(address) && !session.walletNetworkIssue && session.walletNetworkPassphrase === config.passphrase;
  const staged = pending?.activatesAt != null;
  // Re-renders when the delay ends, so Finish turns on without a reload.
  const finishAt = staged ? pending!.activatesAt! + FINISH_GRACE_SECONDS : null;
  const now = useDeadlineClock(finishAt);
  const label = staged
    ? 'Finish bringing in scores'
    : pending
      ? 'Continue copying scores'
      : mode === 'manage'
        ? 'Bring in new scores'
        : 'Bring in scores';
  const tooEarly = finishAt !== null && finishAt > now;
  const upToDate = Boolean(status.data?.upToDate);
  const dropped = status.data?.droppedRound ?? null;
  // Before launch anyone may copy the current round again (after launch that takes a proposal), on
  // an adapter with that rule: an older one refuses the restage, so it isn't offered there.
  const copyAgain = upToDate && mode === 'setup' && Boolean(status.data?.canRestage);
  const buttonLabel = copyAgain ? 'Copy scores again' : label;

  /** Scored accounts without a membership now, to prune from a complete copy before it counts. */
  async function pruneCandidates() {
    const members = await readHoldersAndScores(config, token, nqgSource);
    return members?.published ? scoredNonMembers(members.holders, members.scores) : [];
  }

  async function run() {
    if (!address || lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage(null);
    try {
      if (!pending) {
        // Copying a round that scores no member leaves an epoch that can never count: check first.
        const members = await readHoldersAndScores(config, token, nqgSource);
        if (members?.published && !anyMemberScored(members.holders, members.scores)) {
          setMessage(
            mode === 'manage'
              ? 'None of your members has a score in NQG’s current round, so it would give no one voting power.'
              : 'None of your members has an NQG score yet. Mint founder tokens to accounts that NQG has scored, then try again.'
          );
          return;
        }
      }
      const api = await nqgSyncApi(config, address, adapter);
      tx.start('Bringing in NQG scores');
      const result = await syncNqg(
        api,
        (step) => {
          setProgress(syncStepText(step));
          tx.start(syncStepText(step));
        },
        { restage: copyAgain, pruneCandidates }
      );
      const text = syncResultText(result, Math.floor(Date.now() / 1000));
      tx.success(result.status === 'activated' ? 'Scores brought in' : 'Scores checked', '', text);
      setMessage(text);
      if (result.status === 'activated' || result.status === 'up-to-date') onSynced();
    } catch (error) {
      tx.fail(error, 'Couldn’t bring in the scores');
      if (error instanceof NqgSyncError) setMessage(error.message);
    } finally {
      setProgress(null);
      void status.mutate();
      // The epoch notes (round age, when a copy counts) on this page and others.
      void mutate(nqgEpochsKey(config, adapter));
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <div className={wrap}>
      <Text color="ink.muted">
        {mode === 'manage'
          ? 'When NQG publishes a new round, anyone can bring it in. It counts once the wait has passed, and a proposal always uses the scores that counted when it was made.'
          : 'Copies NQG’s current scores into your tribe’s vote source.'}{' '}
        Your wallet asks you to approve each step, and you pay only the network fees. Only accounts that hold a
        membership at the time get voting power.
      </Text>
      {staged && !message ? (
        <Text color="ink.muted">
          {tooEarly
            ? `Scores copied. They can count from ${formatClaimDate(pending!.activatesAt!) ?? 'later'}. Come back then and select Finish.`
            : 'Scores copied. Select Finish to make them count.'}
        </Text>
      ) : null}
      {upToDate && !message ? (
        <Text color="ink.muted">{dropped !== null ? droppedText(dropped, copyAgain) : UP_TO_DATE}</Text>
      ) : null}
      {copyAgain && !message ? <Text color="ink.muted">{COPY_AGAIN}</Text> : null}
      <Button
        variant={mode === 'manage' || copyAgain ? 'secondary' : 'primary'}
        size="sm"
        disabled={!canSign || tooEarly || (upToDate && !copyAgain)}
        loading={busy}
        onClick={() => void run()}
      >
        {buttonLabel}
      </Button>
      {progress ? <Text color="ink.muted">{progress}</Text> : null}
      {message ? <Text>{message}</Text> : null}
      {canSign ? null : <Text color="ink.muted">Connect a wallet on this tribe&apos;s network to do this.</Text>}
    </div>
  );
}

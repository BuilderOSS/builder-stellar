'use client';

import type { Api } from '@stellar/stellar-sdk/rpc';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import type { Route } from 'next';
import { useRef, useState } from 'react';
import { css } from 'styled-system/css';

import { Button, ButtonLink, Callout } from '@/components/ui';
import type { DaoNetworkName } from '@/lib/dao-config';
import { getExplorerTxUrl } from '@/lib/explorer-links';
import { isConfirmationUnknown, waitForConfirmation } from '@/lib/transaction-confirmation';

const actions = css({ display: 'flex', flexWrap: 'wrap', gap: '2', mt: '2' });

/** A sent transaction whose outcome the page has not seen yet, and what it was for. */
export type PendingConfirmation = {
  hash: string;
  /** The subject of the sentence, for example "Your vote". */
  subject: string;
};

/**
 * Sent, but not confirmed within the wait. A recovery state, not a failure (DESIGN.md, Voice):
 * the transaction may still land, so the person checks it, and can check again here, before they
 * try the same action twice.
 */
export function UnconfirmedTransaction({
  network,
  pending,
  checking,
  onCheck
}: {
  network: DaoNetworkName;
  pending: PendingConfirmation;
  checking: boolean;
  onCheck: () => void;
}) {
  return (
    <Callout
      variant="info"
      role="status"
      title="Waiting for confirmation…"
      description={`${pending.subject} was sent, but the network hasn't confirmed it yet. Check the transaction before you try again.`}
    >
      <div className={actions}>
        <ButtonLink href={getExplorerTxUrl(network, pending.hash) as Route} external variant="secondary" size="sm">
          Check the transaction
          <ArrowUpRight aria-hidden="true" />
        </ButtonLink>
        <Button variant="ghost" size="sm" loading={checking} onClick={onCheck}>
          {checking ? null : <RefreshCw aria-hidden="true" />}
          Check again
        </Button>
      </div>
    </Callout>
  );
}

/**
 * The state behind `UnconfirmedTransaction` for a flow that sends one transaction at a time.
 * `hold` keeps a sent transaction after a `ConfirmationUnknownError`; `check` waits for it again, a
 * shorter wait, and hands the outcome to the flow: confirmed, failed, or still unknown (kept).
 */
export function useUnconfirmedTransaction<T extends PendingConfirmation = PendingConfirmation>({
  rpcUrl,
  onConfirmed,
  onFailed,
  onStillUnconfirmed
}: {
  rpcUrl: string;
  onConfirmed: (pending: T, confirmed: Api.GetSuccessfulTransactionResponse) => void | Promise<void>;
  onFailed: (pending: T, error: unknown) => void;
  onStillUnconfirmed?: (pending: T) => void;
}) {
  const [pending, setPending] = useState<T | null>(null);
  const [checking, setChecking] = useState(false);
  const busy = useRef(false);

  /** Keeps `sent` when `error` is an unknown confirmation; true when it did. */
  function hold(error: unknown, sent: Omit<T, 'hash'>): boolean {
    if (!isConfirmationUnknown(error)) return false;
    setPending({ ...sent, hash: error.hash } as T);
    return true;
  }

  async function check() {
    if (!pending || busy.current) return;
    const sent = pending;
    busy.current = true;
    setChecking(true);
    try {
      let confirmed: Api.GetSuccessfulTransactionResponse;
      try {
        confirmed = await waitForConfirmation(sent.hash, rpcUrl, { timeout: 15_000 });
      } catch (error) {
        if (isConfirmationUnknown(error)) onStillUnconfirmed?.(sent);
        else {
          setPending(null);
          onFailed(sent, error);
        }
        return;
      }
      setPending(null);
      await onConfirmed(sent, confirmed);
    } finally {
      busy.current = false;
      setChecking(false);
    }
  }

  return { pending, checking, hold, check, clear: () => setPending(null) };
}

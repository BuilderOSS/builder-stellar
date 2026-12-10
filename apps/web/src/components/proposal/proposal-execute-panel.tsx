import { css } from 'styled-system/css';

import { Button, Callout } from '@/components/ui';
import type { ExecutionCheck } from '@/lib/proposal-execution-check';

type ProposalExecutePanelProps = {
  busy: boolean;
  now: number;
  eta: number;
  expiresAt: number | null;
  disabled?: boolean;
  /** Why the button is off, when it isn't the proposal's own state. */
  reason?: string;
  actionCount: number;
  /** A test run of Execute before signing (`useExecutionCheck`); absent while it runs or when it couldn't. */
  check?: ExecutionCheck;
  onExecute: () => void;
};

/** What the test run found, for the warning above the button. */
export function executionWarning(check: ExecutionCheck | undefined, actionCount: number) {
  if (!check || check.ok) return null;
  const which =
    check.actionIndex === null
      ? 'This proposal would fail if it were executed now.'
      : actionCount === 1
        ? 'Its action would fail if it were executed now.'
        : `Action ${check.actionIndex + 1} of ${actionCount} would fail if it were executed now.`;
  const why = check.reason ?? 'The network refused it in a test run.';
  return {
    title: which,
    description: `${why}${check.code === null ? '' : ` (code ${check.code})`} Executing runs every action in one transaction, so nothing would change and your wallet would still pay the network fee.`
  };
}

/** The safety delay is over and the execution window is still open. */
export function ready(eta: number, expiresAt: number | null, now: number) {
  return eta > 0 && now >= eta * 1000 && !!expiresAt && now < expiresAt * 1000;
}

const note = css({ textStyle: 'caption', color: 'ink.muted', m: '0', mt: '2' });

export function ProposalExecutePanel({
  busy,
  now,
  eta,
  expiresAt,
  disabled,
  reason,
  actionCount,
  check,
  onExecute
}: ProposalExecutePanelProps) {
  const warning = ready(eta, expiresAt, now) ? executionWarning(check, actionCount) : null;
  const closed = !!expiresAt && now >= expiresAt * 1000;
  const isReady = ready(eta, expiresAt, now);
  const label = busy
    ? 'Executing'
    : isReady
      ? 'Execute now'
      : closed
        ? 'Execution window closed'
        : 'Waiting for the safety delay';

  return (
    <div>
      {warning ? (
        <div className={css({ mb: '3' })}>
          <Callout variant="warning" title={warning.title} description={warning.description} />
        </div>
      ) : null}
      <Button block onClick={onExecute} disabled={disabled || !isReady} loading={busy}>
        {label}
      </Button>
      {reason ? <p className={note}>{reason}</p> : null}
      <p className={note}>
        {actionCount === 1 ? 'Runs the action above' : `Runs all ${actionCount} actions above`} through the treasury.
        Anyone can do this; your wallet pays the network fee.
      </p>
    </div>
  );
}

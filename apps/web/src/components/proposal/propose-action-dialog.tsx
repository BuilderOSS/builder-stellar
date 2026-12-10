'use client';

import { css } from 'styled-system/css';

import { Button, Callout, Chip, Dialog } from '@/components/ui';
import type { ActionFinding } from '@/lib/proposal-actions/review';
import { useResolvePendingAction, useStartSeparateProposal } from '@/lib/proposal-actions/use-propose-action';
import { getProposalActionLabel } from '@/lib/proposal-call';
import { usePendingActionStore } from '@/stores/pending-action-store';
import { selectSetAsideDraft, useProposalComposerStore } from '@/stores/proposal-composer-store';

const summaryBox = css({ display: 'grid', gap: '1.5', p: '3.5', borderRadius: 'control', bg: 'raised' });
const summaryText = css({ textStyle: 'body', fontWeight: '600', color: 'ink', m: '0' });
const note = css({ textStyle: 'caption', color: 'ink.muted', m: '0' });
const recipientList = css({ display: 'grid', gap: '1', m: '0' });
const recipientValue = css({ textStyle: 'mono', color: 'ink', m: '0', wordBreak: 'break-all' });
const ACCOUNT = /^[GC][A-Z2-7]{55}$/;

/**
 * The full address of everyone an action pays or gives a token to. Summaries shorten addresses to
 * read well, but a payment that can't be undone is checked against the whole address.
 */
export function recipientsOf(actions: { type: string; recipient?: string }[]) {
  const seen = new Set<string>();
  for (const action of actions)
    if (action.type !== 'change-mint-allowance' && action.recipient && ACCOUNT.test(action.recipient))
      seen.add(action.recipient);
  return [...seen];
}
const FINDING_TITLE = {
  'high-risk': 'High-risk action',
  duplicate: 'Already in your proposal',
  conflict: 'Changes the same thing as another action',
  separate: 'Can’t share a proposal',
  order: 'Check the order'
} as const;

/** The same warning for several steps (e.g. three upgrades) reads once, with a count. */
function groupFindings(findings: ActionFinding[]) {
  const groups = new Map<string, { finding: ActionFinding; count: number }>();
  for (const finding of findings) {
    const key = `${finding.kind}:${finding.severity}:${finding.message}`;
    const group = groups.get(key);
    if (group) group.count += 1;
    else groups.set(key, { finding, count: 1 });
  }
  return [...groups.values()];
}

/**
 * The one review for an action that repeats, clashes or is high-risk, wherever it was made. Mounted once in
 * the tribe layout and driven by the pending-action store. Nothing is signed here.
 */
export function ProposeActionDialog() {
  const pending = usePendingActionStore((state) => state.pending);
  const openCount = usePendingActionStore((state) => state.openCount);
  const resolve = useResolvePendingAction();
  const startSeparate = useStartSeparateProposal();
  // One draft can be set aside per tribe; with one already there, a third can't start here.
  const setAside = useProposalComposerStore(selectSetAsideDraft(pending?.address ?? null, pending?.daoId ?? ''));
  const findings = pending?.findings ?? [];
  const actions = pending?.request.actions ?? [];
  const incoming = new Set(actions.map((action) => action.id));
  const recipients = recipientsOf(actions);
  // Only what clashes with the proposal so far asks a question; a plan's own steps were ordered by its page.
  const queued = (finding: ActionFinding) => finding.existingIds.some((id) => !incoming.has(id));
  const duplicate = findings.some((finding) => finding.kind === 'duplicate' && queued(finding));
  const conflict = findings.some((finding) => finding.kind === 'conflict' && queued(finding));
  // GOV-01: it can't go in this proposal at all, so it can only start a proposal of its own.
  const separate = findings.some((finding) => finding.kind === 'separate' && queued(finding));
  const bundle = pending?.request.bundle;
  const onlyUpgrades = actions.length > 0 && actions.every((action) => action.type === 'upgrade-dao-module');
  const repeatsOnly = duplicate && !conflict;
  const everyStepRepeats =
    repeatsOnly &&
    actions.every((action) =>
      findings.some((finding) => finding.actionId === action.id && finding.kind === 'duplicate' && queued(finding))
    );

  return (
    <Dialog
      // A fresh mount per review puts it above a sheet opened since (the composer's picker).
      key={openCount}
      open={Boolean(pending)}
      onOpenChange={(open) => {
        if (!open) resolve('cancel');
      }}
      title={
        separate
          ? 'This needs its own proposal'
          : conflict
            ? 'Replace the action already in your proposal?'
            : 'Add this to your proposal?'
      }
      description={
        separate
          ? setAside
            ? 'Nothing is added. You already have another proposal saved, so submit or discard one of your proposals first, then add this to a new one.'
            : 'Nothing is added to your current proposal. You can start a separate proposal with only this action. Your current proposal stays saved as it is.'
          : 'It is added to your proposal in this browser. Your wallet does not sign anything yet.'
      }
      footer={
        pending ? (
          <>
            <Button variant="ghost" onClick={() => resolve('cancel')}>
              Cancel
            </Button>
            {separate ? (
              setAside ? null : (
                <Button onClick={() => startSeparate()}>Start a separate proposal</Button>
              )
            ) : conflict ? (
              // Two values for one setting can never be submitted together, so there is no "keep both".
              <Button onClick={() => resolve('replace')}>Replace it</Button>
            ) : repeatsOnly ? (
              everyStepRepeats ? null : (
                <Button onClick={() => resolve('skip')}>Add the new ones</Button>
              )
            ) : (
              <Button onClick={() => resolve('add')}>Add to proposal</Button>
            )}
          </>
        ) : null
      }
    >
      {pending ? (
        <>
          <div>
            <Chip tone="outline">
              {bundle
                ? bundle.label
                : actions.length > 1
                  ? `${actions.length} actions`
                  : getProposalActionLabel(actions[0].type)}
            </Chip>
          </div>
          <div className={summaryBox}>
            {pending.summaries.map((summary, index) => (
              <p key={`${index}-${summary}`} className={summaryText}>
                {summary}
              </p>
            ))}
          </div>
          {recipients.length ? (
            <dl className={recipientList}>
              <dt className={note}>{recipients.length > 1 ? 'Recipients' : 'Recipient'}</dt>
              {recipients.map((address) => (
                <dd key={address} className={recipientValue}>
                  {address}
                </dd>
              ))}
            </dl>
          ) : null}
          {groupFindings(findings).map(({ finding, count }, index) => {
            // Manage only offers approved upgrades, so they read as information rather than a warning.
            const routineUpgrade = finding.kind === 'high-risk' && onlyUpgrades;
            const title = routineUpgrade ? 'Contract upgrade' : FINDING_TITLE[finding.kind];
            return (
              <Callout
                key={`${finding.kind}-${index}`}
                variant={finding.severity === 'error' ? 'error' : routineUpgrade ? 'info' : 'warning'}
                title={count > 1 ? `${title} (${count} steps)` : title}
                description={finding.message}
              />
            );
          })}
          {everyStepRepeats ? (
            <p className={note}>It&apos;s already in your proposal, so there is nothing new to add.</p>
          ) : null}
        </>
      ) : null}
    </Dialog>
  );
}

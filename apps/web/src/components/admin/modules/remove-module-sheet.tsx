'use client';

import { Check, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { css } from 'styled-system/css';

import { Button, Callout, Checkbox, FieldHelperText, Heading, Skeleton } from '@/components/ui';
import { Sheet } from '@/components/ui/sheet';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { MODULE_COPY, type ModuleKind } from '@/lib/modules/kinds';
import { actionCount, buildDetachPlan, type PlanStep, poolNeedsCleanup } from '@/lib/modules/plans';
import {
  type Cleanup,
  type CleanupChoices,
  type ModuleFacts,
  moduleReadiness,
  planEmptiesModule,
  type ReadinessRow
} from '@/lib/modules/readiness';
import { planActions } from '@/lib/modules/requests';
import { checkDetach, useModuleFacts } from '@/lib/modules/use-module-reads';
import type { ActionRequest } from '@/lib/proposal-actions/action-request';
import type { ProposeResult } from '@/lib/proposal-actions/propose-action';

import { afterTheVote, type CheckState, ModuleCheck, PlanList, useSafetyDelay } from './module-parts';

export type RemovableModule = { kind: ModuleKind; address: string; allowance: number; agent: boolean };

const stack = css({ display: 'grid', gap: '4' });
const rows = css({ display: 'grid' });
const item = css({
  display: 'grid',
  gridTemplateColumns: '20px 1fr',
  gap: '3',
  py: '3',
  borderBottomWidth: '1px',
  borderColor: 'rule',
  _last: { borderBottomWidth: '0' }
});
const itemTitle = css({ textStyle: 'body', fontWeight: '600', color: 'ink' });
const itemDetail = css({ textStyle: 'caption', color: 'ink.muted', mt: '0.5' });
const itemControl = css({ mt: '2.5' });
const ok = css({ color: 'success', width: '5', height: '5', mt: '0.5' });
const warn = css({ color: 'warning', width: '5', height: '5', mt: '0.5' });
const review = css({ display: 'grid', gap: '1' });
const delay = css({ textStyle: 'caption', color: 'ink.muted', m: '0' });

const ALL_CHOSEN: CleanupChoices = { pools: true, auction: true, listings: true, strays: true };

function cleanupLabel(row: ReadinessRow, facts: ModuleFacts) {
  switch (row.cleanup) {
    case 'pools': {
      const pools = facts.pools.filter(poolNeedsCleanup).length;
      return `Also close ${pools === 1 ? 'the pool' : 'the pools'} and sweep the memberships back to the treasury`;
    }
    case 'auction':
      return facts.paused ? 'Cancel the running auction first' : 'Pause and cancel the running auction first';
    case 'listings':
      return facts.listedTokens?.length === 1
        ? 'Pause the market and return the listed membership to its seller'
        : 'Pause the market and return each listed membership to its seller';
    default:
      return `Send ${facts.strayTokens?.length === 1 ? 'it' : 'them'} to the treasury`;
  }
}

export function RemoveModuleSheet({
  open,
  onOpenChange,
  config,
  daoId,
  address,
  module,
  propose
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: DaoNetworkConfig;
  daoId: string;
  address: string | null;
  module: RemovableModule | null;
  propose: (request: ActionRequest, options?: { onAdded?: () => void }) => ProposeResult;
  /** A problem to show beside the card, when the change could not be added. */
}) {
  const noun = module ? MODULE_COPY[module.kind].noun : 'the module';
  const safetyDelay = useSafetyDelay(daoId);
  const read = useModuleFacts(
    config,
    daoId,
    open && module
      ? { kind: module.kind, address: module.address, allowance: module.allowance, transferAgent: module.agent }
      : null,
    address
  );
  const [choices, setChoices] = useState<CleanupChoices>(ALL_CHOSEN);
  const [result, setResult] = useState<{ key: string; value: CheckState } | null>(null);
  const [submitError, setSubmitError] = useState('');

  // Closing resets the choices once the sheet has slid away, so its content never changes while it leaves.
  function handleOpenChange(next: boolean) {
    onOpenChange(next);
    if (next) return;
    setTimeout(() => {
      setChoices(ALL_CHOSEN);
      setSubmitError('');
    }, 250);
  }

  const checklist = useMemo(() => (read.facts ? moduleReadiness(read.facts) : []), [read.facts]);
  // A clean-up the module doesn't need counts as chosen; one it needs is the person's choice.
  const chosen = useMemo((): CleanupChoices => {
    const offered = new Set(checklist.map((row) => row.cleanup).filter(Boolean));
    const pick = (cleanup: Cleanup) => !offered.has(cleanup) || choices[cleanup];
    return { pools: pick('pools'), auction: pick('auction'), listings: pick('listings'), strays: pick('strays') };
  }, [checklist, choices]);
  const steps = useMemo((): PlanStep[] | null => {
    if (!module || !read.facts) return null;
    const facts = read.facts;
    return buildDetachPlan({
      kind: module.kind,
      address: module.address,
      pools: chosen.pools ? facts.pools : [],
      cancelAuction: facts.auctionRunning && chosen.auction,
      listings: chosen.listings ? (facts.listedTokens ?? []) : [],
      strays: chosen.strays ? (facts.strayTokens ?? []) : [],
      paused: facts.paused
    });
  }, [module, read.facts, chosen]);

  const moduleAddress = module?.address ?? '';
  // The Token removes a module without votes only once it is empty, so the check depends on whether
  // the chosen clean-up empties it.
  const emptiedByPlan = read.facts ? planEmptiesModule(read.facts, chosen) : false;
  const checkKey = open && moduleAddress && read.facts ? `${moduleAddress}:${address ?? ''}:${emptiedByPlan}` : '';
  useEffect(() => {
    if (!checkKey) return;
    let stale = false;
    const key = checkKey;
    void checkDetach({ config, address, module: moduleAddress, emptiedByPlan }).then((outcome) => {
      if (stale) return;
      setResult({
        key,
        value:
          outcome.state === 'ok'
            ? {
                state: 'ok',
                message: 'Checked just now. This should run as planned.',
                detail:
                  outcome.detail ??
                  'The removal was simulated on the chain. The clean-up steps depend on each other, so they run in order when it passes.'
              }
            : { state: 'fail', message: 'This would not run', detail: outcome.message }
      });
    });
    return () => {
      stale = true;
    };
    // The key stands for the inputs the check depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkKey]);
  const check: CheckState = submitError
    ? { state: 'fail', message: 'This would not run', detail: submitError }
    : result && result.key === checkKey
      ? result.value
      : { state: 'checking' };

  function submit() {
    if (!module || !steps || !address) return;
    setSubmitError('');
    const title = `Remove ${noun} from the tribe`;
    try {
      const request = planActions({
        steps,
        config,
        address,
        title,
        note: `${steps.map((entry) => entry.title).join('. ')}.`
      });
      // BUG-W09-5: the review dialog opens over this sheet, which closes once the steps are added. Closing
      // it first let its focus restore land after the dialog opened and dismiss it, adding nothing.
      const result = propose(request, { onAdded: () => handleOpenChange(false) });
      if (result.outcome === 'added') handleOpenChange(false);
      else if (result.outcome === 'invalid') setSubmitError(result.message);
      else if (result.outcome === 'no-wallet') setSubmitError('Connect your wallet to add this to a proposal.');
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Check the values.');
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={handleOpenChange}
      title={`Remove ${noun}?`}
      description="It stops being part of your tribe. The contract stays on the network, but it can no longer mint or hold memberships for you."
      footer={
        <Button disabled={!steps || !address || check.state !== 'ok'} onClick={submit}>
          {`Add ${steps ? actionCount(steps) : 'actions'} to your proposal`}
        </Button>
      }
    >
      <div className={stack}>
        {read.error ? (
          <Callout
            variant="error"
            title="This module could not be read"
            description="Close this and try again. Nothing was changed."
          />
        ) : read.isLoading || !read.facts ? (
          <Skeleton className={css({ height: '14rem' })} />
        ) : (
          <>
            <div className={rows} role="list" aria-label="Before you remove it">
              {checklist.map((row) => (
                <div key={row.id} className={item} role="listitem">
                  {row.tone === 'ok' ? (
                    <Check className={ok} aria-label="No issue" />
                  ) : (
                    <TriangleAlert className={warn} aria-label="Warning" />
                  )}
                  <div>
                    <div className={itemTitle}>{row.title}</div>
                    <div className={itemDetail}>{row.detail}</div>
                    {row.cleanup ? (
                      <div className={itemControl}>
                        <Checkbox
                          label={cleanupLabel(row, read.facts!)}
                          checked={choices[row.cleanup]}
                          onCheckedChange={(checked) =>
                            setChoices((current) => ({ ...current, [row.cleanup!]: checked }))
                          }
                        />
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            <div className={review}>
              <Heading size="heading">When this passes, in order</Heading>
              <p className={delay}>{afterTheVote(safetyDelay)}</p>
              {steps ? <PlanList steps={steps} label="Steps" /> : null}
            </div>
            <ModuleCheck value={check} />
            {checklist.some((row) => row.tone === 'warn') ? (
              <FieldHelperText>
                Warnings don’t stop you adding the removal. The proposal that members vote on lists them again.
              </FieldHelperText>
            ) : null}
          </>
        )}
      </div>
    </Sheet>
  );
}

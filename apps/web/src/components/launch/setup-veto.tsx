'use client';

import { Client as GovernorClient } from '@builder-stellar/governor-bindings';
import { useState } from 'react';

import { vetoIntentOf, vetoSetupOf } from '@/components/create-dao/launch-readiness';
import { Button, ButtonLink } from '@/components/ui';
import { useDaoContext } from '@/contexts/dao-context';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { daoAdminRoute } from '@/lib/dao-routes';
import { getDeploymentConfig } from '@/lib/deployment-config';
import { sendAndConfirm, walletClientOptions } from '@/lib/minter/direct';
import { useTransactionFeedback } from '@/lib/transaction-feedback';
import { useVetoer } from '@/lib/use-vetoer';
import { useCreateDaoStore } from '@/stores/create-dao-store';
import { preferenceScopeKey, useLocalPreferencesStore } from '@/stores/local-preferences-store';

import { LaunchStepRow } from './launch-step-row';

/**
 * Setup: the tribe's vetoer (docs/SECURITY_MODEL.md, "Vetoer"). No vetoer is a complete answer (members
 * can always veto by vote) and never
 * blocks launch. A vetoer chosen in the create flow is named here with `set_vetoer`; the named
 * address accepts with `accept_vetoer` (here, when it is the connected wallet, or in Manage).
 */
export function SetupVeto({ config, address }: { config: DaoNetworkConfig; address: string }) {
  const { routeId } = useDaoContext();
  const vetoer = useVetoer(config);
  const drafts = useCreateDaoStore((state) => state.drafts);
  // The creation draft holds the choice until the tribe is indexed; then the draft is retired and
  // the choice lives on in the saved launch record (the launch card loads that store).
  const key = `${preferenceScopeKey({ network: config.name, deployment: getDeploymentConfig().managerAddress, wallet: address || null })}:${config.tokenContractId}`;
  const saved = useLocalPreferencesStore((state) => state.launches[key]?.vetoer);
  const intent = vetoIntentOf(drafts, config.tokenContractId) ?? saved ?? null;
  const tx = useTransactionFeedback(config.name);
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now());
  const step = vetoSetupOf(vetoer.data, intent, address, now, Boolean(vetoer.error));

  async function act(kind: 'name' | 'accept') {
    if (!config.governorContractId) return;
    // The page may have been open for a while: recheck against the clock now, so a date that has
    // passed since it loaded is not sent (the Governor would refuse it, 7523).
    if (vetoSetupOf(vetoer.data, intent, address, Date.now()).next !== kind) {
      tx.fail(
        new Error('The end date can’t be used any more. Choose a new one in Voting rules.'),
        'Not sent',
        'governor'
      );
      return;
    }
    setBusy(true);
    tx.start(kind === 'name' ? 'Naming the vetoer' : 'Accepting the vetoer role');
    try {
      const governor = new GovernorClient(walletClientOptions(config, address, config.governorContractId));
      const assembled =
        kind === 'name' && intent
          ? await governor.set_vetoer({
              vetoer: intent.vetoer,
              until: intent.until === null ? null : BigInt(intent.until)
            })
          : await governor.accept_vetoer();
      const hash = await sendAndConfirm(assembled, config.rpcUrl);
      tx.success(kind === 'name' ? 'Vetoer named. It must accept the role' : 'You are now the vetoer', hash);
      await vetoer.mutate();
    } catch (cause) {
      tx.fail(cause, kind === 'name' ? 'Naming the vetoer failed' : 'Accepting failed', 'governor');
    } finally {
      setBusy(false);
    }
  }

  return (
    <LaunchStepRow
      status={step.status}
      title="Veto"
      detail={step.detail}
      action={
        step.next ? (
          <Button size="sm" variant="secondary" loading={busy} disabled={busy} onClick={() => void act(step.next!)}>
            {step.next === 'name' ? 'Name the vetoer' : 'Accept the role'}
          </Button>
        ) : vetoer.error && vetoer.data === undefined ? (
          <Button size="sm" variant="ghost" onClick={() => void vetoer.mutate()}>
            Try again
          </Button>
        ) : step.kind !== 'unsupported' && step.kind !== 'loading' ? (
          <ButtonLink href={daoAdminRoute(routeId, '/governance')} variant="ghost" size="sm">
            {step.kind === 'none' ? 'Name a vetoer' : 'Edit'}
          </ButtonLink>
        ) : null
      }
    />
  );
}

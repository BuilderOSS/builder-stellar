'use client';

import { Client as AuctionClient } from '@builder-stellar/auction-bindings';
import { Client as MarketplaceClient } from '@builder-stellar/marketplace-bindings';
import { useState } from 'react';
import { Stack } from 'styled-system/jsx';

import { OPEN_GATE_DRAFT, type SaleGateDraft, SaleGateFields } from '@/components/sale-gates/sale-gate-fields';
import { gateDraftError } from '@/components/sale-gates/sale-gate-fields';
import { Button, Callout, FieldHelperText } from '@/components/ui';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { sendAndConfirm, walletClientOptions } from '@/lib/minter/direct';
import { useTribeGates } from '@/lib/sale-gates/client';
import { GATE_LABEL, gateToChain, type SaleGateView } from '@/lib/sale-gates/gate';
import { useTransactionFeedback } from '@/lib/transaction-feedback';

import { LaunchStepRow } from './launch-step-row';

function draftOf(gate: SaleGateView | undefined): SaleGateDraft {
  if (!gate) return OPEN_GATE_DRAFT;
  return gate.kind === 'allowlist'
    ? { kind: 'allowlist', addresses: '', root: gate.root, treeUri: gate.treeUri }
    : { ...OPEN_GATE_DRAFT, kind: gate.kind };
}

function viewOf(draft: SaleGateDraft): SaleGateView {
  return draft.kind === 'allowlist'
    ? { kind: 'allowlist', root: draft.root, treeUri: draft.treeUri }
    : { kind: draft.kind };
}

/**
 * Setup: who can bid and who can buy resales (docs/designs/private-sales.md § 4). The launch admin
 * sets each gate directly before launch; afterwards only a vote changes it. Nothing can be bought or
 * bid before launch, so a private tribe is never open in between.
 */
export function SetupGates({ config, address }: { config: DaoNetworkConfig; address: string }) {
  const gates = useTribeGates(config);
  const tx = useTransactionFeedback(config.name);
  const [editing, setEditing] = useState<'bid' | 'resale' | null>(null);
  const [draft, setDraft] = useState<SaleGateDraft>(OPEN_GATE_DRAFT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const scope = { network: config.passphrase, token: config.tokenContractId };

  async function save(target: 'bid' | 'resale') {
    const problem = gateDraftError(draft);
    if (problem) return setError(problem);
    setError('');
    setBusy(true);
    tx.start(target === 'bid' ? 'Set who can bid' : 'Set who can buy resales');
    try {
      const gate = gateToChain(viewOf(draft)) as never;
      const assembled =
        target === 'bid'
          ? await new AuctionClient(walletClientOptions(config, address, config.auctionContractId)).set_gate({ gate })
          : await new MarketplaceClient(
              walletClientOptions(config, address, config.marketplaceContractId)
            ).set_resale_gate({ gate });
      const hash = await sendAndConfirm(assembled, config.rpcUrl);
      tx.success('Saved', hash);
      setEditing(null);
      await gates.mutate();
    } catch (cause) {
      tx.fail(cause, 'Not saved', target === 'bid' ? 'auction' : 'marketplace');
    } finally {
      setBusy(false);
    }
  }

  const rows = [
    config.auctionContractId ? { target: 'bid' as const, title: 'Who can bid', live: gates.data?.bid } : null,
    config.marketplaceContractId
      ? { target: 'resale' as const, title: 'Who can buy resales', live: gates.data?.resale }
      : null
  ].filter((row) => row !== null);
  if (!rows.length) return null;

  return (
    <>
      {rows.map(({ target, title, live }) => (
        <LaunchStepRow
          key={target}
          status={live ? 'done' : 'loading'}
          title={title}
          detail={
            live?.legacy
              ? 'This module runs a release without sale gates: anyone can take part. Upgrade it to choose.'
              : live
                ? `${GATE_LABEL[live.gate.kind]}.${target === 'resale' ? ' Pools set their own when they open.' : ''}`
                : 'Checking…'
          }
          action={
            live && !live.legacy && editing !== target ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setDraft(draftOf(live.gate));
                  setError('');
                  setEditing(target);
                }}
              >
                Change
              </Button>
            ) : null
          }
        >
          {editing === target ? (
            <Stack gap="3">
              <SaleGateFields
                id={`setup-gate-${target}`}
                label={title}
                value={draft}
                onChange={setDraft}
                disabled={busy}
                error={error}
                scope={scope}
              />
              <FieldHelperText>You sign this yourself now. After launch, only a vote can change it.</FieldHelperText>
              <Stack direction="row" gap="2">
                <Button size="sm" onClick={() => void save(target)} loading={busy} disabled={busy}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(null)} disabled={busy}>
                  Cancel
                </Button>
              </Stack>
            </Stack>
          ) : null}
        </LaunchStepRow>
      ))}
      {gates.error ? (
        <Callout variant="warning" title="We couldn't read who can join" description={gates.error.message} />
      ) : null}
    </>
  );
}

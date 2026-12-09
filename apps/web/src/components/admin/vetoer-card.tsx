'use client';

import { Client as GovernorClient } from '@builder-stellar/governor-bindings';
import { useState } from 'react';
import { css } from 'styled-system/css';
import { Stack } from 'styled-system/jsx';

import { Address, Badge, Button, Card, ConfirmAction, Heading, Text } from '@/components/ui';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { utcDate, VETO_BY_VOTE } from '@/lib/fast-track';
import { walletClientOptions } from '@/lib/minter/direct';
import { waitForConfirmation } from '@/lib/transaction-confirmation';
import { useTransactionFeedback } from '@/lib/transaction-feedback';
import { useVetoer } from '@/lib/use-vetoer';
import { vetoerExpired } from '@/lib/vetoer';

const actions = css({ display: 'flex', gap: '2', flexWrap: 'wrap' });

function formatDate(seconds: number) {
  try {
    return utcDate(seconds);
  } catch {
    return String(seconds);
  }
}

/**
 * The tribe's vetoer (docs/SECURITY_MODEL.md, "Vetoer"): who can stop a proposal before it runs,
 * until when, and any vetoer the tribe named that has not accepted yet. The named address accepts
 * here; the vetoer can also give the role up here. Naming or removing one is a separate setting.
 */
export function VetoerCard({
  config,
  viewer,
  launched
}: {
  config: DaoNetworkConfig;
  viewer: string;
  /** After launch only a vote names a vetoer; before it, the launch admin does. */
  launched: boolean;
}) {
  const { data: state, error, mutate } = useVetoer(config);
  const tx = useTransactionFeedback(config.name);
  const [busy, setBusy] = useState<'' | 'accept' | 'renounce'>('');
  // Read once per render of the page; the badge is refreshed with the vetoer itself.
  const [now] = useState(() => Date.now());

  if (state === null) {
    return (
      <Card p="5">
        <Stack gap="2">
          <Heading size="heading">Vetoer</Heading>
          <Text size="sm">
            This tribe’s Governor release has no veto, by a vetoer or by vote. Upgrade the Governor to add it.
          </Text>
        </Stack>
      </Card>
    );
  }
  if (!state) {
    return error ? (
      <Card p="5">
        <Stack gap="2">
          <Heading size="heading">Vetoer</Heading>
          <Text size="sm">The vetoer couldn’t be read right now. Try again in a moment.</Text>
        </Stack>
      </Card>
    ) : (
      <Card p="5">
        <Stack gap="2">
          <Heading size="heading">Vetoer</Heading>
          <Text size="sm" tone="muted">
            Reading the vetoer…
          </Text>
        </Stack>
      </Card>
    );
  }

  async function send(kind: 'accept' | 'renounce') {
    if (!viewer || !config.governorContractId) return;
    // The page may have been open a while: a nomination whose end date has passed since it loaded
    // can no longer be accepted (7523), so it is not sent.
    if (kind === 'accept' && state?.pending?.until && Date.now() >= state.pending.until * 1000) {
      tx.fail(
        new Error('This nomination’s end date has passed, so it can no longer be accepted.'),
        'Not sent',
        'governor'
      );
      await mutate();
      return;
    }
    setBusy(kind);
    const label = kind === 'accept' ? 'Accepting the vetoer role' : 'Giving up the vetoer role';
    tx.start(label);
    try {
      const governor = new GovernorClient(walletClientOptions(config, viewer, config.governorContractId));
      const assembled = kind === 'accept' ? await governor.accept_vetoer() : await governor.renounce_vetoer();
      const sent = await assembled.signAndSend();
      const hash = sent.sendTransactionResponse?.hash ?? '';
      tx.submitted(label, hash);
      await waitForConfirmation(hash, config.rpcUrl);
      await mutate();
      tx.success(kind === 'accept' ? 'You are now the vetoer' : 'You are no longer the vetoer', hash);
    } catch (err) {
      tx.fail(err, kind === 'accept' ? 'Accepting failed' : 'Giving up the role failed', 'governor');
    } finally {
      setBusy('');
    }
  }

  const expired = state.vetoer ? vetoerExpired(state, now) : false;
  const isVetoer = Boolean(viewer && state.vetoer === viewer);
  // A nomination whose end date has passed can never be accepted (7523): it has lapsed.
  const pendingLapsed = Boolean(state.pending?.until && now >= state.pending.until * 1000);
  const isPending = Boolean(viewer && state.pending?.vetoer === viewer && !pendingLapsed);

  return (
    <Card p="5">
      <Stack gap="3">
        <div>
          <Badge tone={state.vetoer && !expired ? 'warning' : 'outline'}>
            {state.vetoer && !expired ? 'Vetoer active' : 'No vetoer'}
          </Badge>
        </div>
        <Heading size="heading">Vetoer</Heading>
        {state.vetoer ? (
          <>
            <Text size="sm">
              {expired
                ? 'The vetoer’s end date has passed, so it can no longer stop proposals.'
                : 'The vetoer can stop any proposal before it runs, including one that would remove the vetoer.'}{' '}
              {state.until
                ? `${expired ? 'It ended' : 'It can veto until'} ${formatDate(state.until)}.`
                : 'It has no end date.'}
            </Text>
            <Address value={state.vetoer} label="Vetoer" />
          </>
        ) : (
          <Text size="sm">
            {launched
              ? 'No single address can stop a proposal. A vote can name one.'
              : 'No single address can stop a proposal. The launch admin can name one below.'}
          </Text>
        )}
        {state.pending ? (
          <>
            {pendingLapsed ? (
              <Text size="sm">
                Named, but its end date passed before it accepted, so it can no longer accept. A vote can name a vetoer
                again.
              </Text>
            ) : (
              <Text size="sm">
                Named and waiting to accept
                {state.pending.until ? `, to veto until ${formatDate(state.pending.until)}` : ''}. It becomes the vetoer
                only once it accepts. A nomination made before launch lapses at launch if it hasn’t been accepted.
              </Text>
            )}
            <Address value={state.pending.vetoer} label={pendingLapsed ? 'Lapsed nomination' : 'Waiting to accept'} />
          </>
        ) : null}
        <Text size="sm">{VETO_BY_VOTE}</Text>
        {isPending || isVetoer ? (
          <div className={actions}>
            {isPending ? (
              <Button
                size="sm"
                loading={busy === 'accept'}
                disabled={Boolean(busy)}
                onClick={() => void send('accept')}
              >
                Accept the vetoer role
              </Button>
            ) : null}
            {isVetoer ? (
              <ConfirmAction
                trigger={
                  <Button size="sm" variant="secondary" disabled={Boolean(busy)}>
                    Give up the vetoer role
                  </Button>
                }
                title="Give up the vetoer role?"
                description={
                  launched
                    ? 'You can no longer stop proposals. Only a vote can name a vetoer again.'
                    : 'You can no longer stop proposals. Before launch, the launch admin can name a vetoer again; after launch, only a vote can.'
                }
                confirmLabel="Give up the role"
                busy={busy === 'renounce'}
                onConfirm={() => send('renounce')}
              />
            ) : null}
          </div>
        ) : null}
      </Stack>
    </Card>
  );
}

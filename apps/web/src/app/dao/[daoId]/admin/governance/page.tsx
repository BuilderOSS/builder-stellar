'use client';

import { Client as GovernorClient } from '@builder-stellar/governor-bindings';
import { type SignTransaction } from '@stellar/stellar-sdk/contract';
import { useState } from 'react';
import { css } from 'styled-system/css';
import { Grid, Stack } from 'styled-system/jsx';
import { mutate as refreshCache } from 'swr';

import type { AdminValueDraft } from '@/components/admin/admin-action-forms';
import { FastTrackCard } from '@/components/admin/fast-track-card';
import { VetoerCard } from '@/components/admin/vetoer-card';
import { VoteSourceCard } from '@/components/admin/vote-source-card';
import { PageSection } from '@/components/page-section';
import { SettingActionCard } from '@/components/proposal-actions/setting-action-card';
import { SettingValuesContext } from '@/components/proposal-actions/setting-forms';
import { Badge, Button, Callout, Card, Heading, Text } from '@/components/ui';
import { useDaoContext } from '@/contexts/dao-context';
import { treasuryIsAdmin } from '@/lib/admin-proposals';
import { useContractAdmin, useGovernorSettings } from '@/lib/admin-queries';
import { formatDuration } from '@/lib/duration';
import { expiryToUnixSeconds } from '@/lib/expiry-time';
import { toContractFastTrack, utcDate } from '@/lib/fast-track';
import { getActionMeta } from '@/lib/proposal-actions/catalog';
import type { FastTrackDraft } from '@/lib/proposal-actions/fast-track-actions';
import type { VetoerDraft } from '@/lib/proposal-actions/vetoer-actions';
import { restoreArchivedState } from '@/lib/restore-archived-client';
import { waitForConfirmation } from '@/lib/transaction-confirmation';
import { useTransactionFeedback } from '@/lib/transaction-feedback';
import { useFastTrack } from '@/lib/use-fast-track';
import { useVetoer } from '@/lib/use-vetoer';
import { formatVoteCount, votesWord } from '@/lib/vote-format';
import { useVoteSource } from '@/lib/vote-source';
import { signWithWallet } from '@/lib/wallet-sign';
import { useAuthSessionStore } from '@/stores/auth-session-store';

type GovernorSettingType =
  'set-voting-delay' | 'set-voting-period' | 'set-proposal-threshold' | 'set-quorum-bps' | 'set-queue-delay';

/** The rules in the order members think about them, with what each card is called. */
const RULES: Array<{ type: GovernorSettingType; title: string }> = [
  { type: 'set-voting-delay', title: 'Wait before voting opens' },
  { type: 'set-voting-period', title: 'Voting period' },
  { type: 'set-proposal-threshold', title: 'Votes needed to propose' },
  { type: 'set-quorum-bps', title: 'Quorum' },
  { type: 'set-queue-delay', title: 'Safety delay' }
];

function formatSecondsValue(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? formatDuration(value) : 'Not available';
}

/** The rules as they stand, in words: shown to everyone, whether or not they can change them. */
function CurrentRules({
  settings,
  threshold
}: {
  settings: NonNullable<ReturnType<typeof useGovernorSettings>['data']>;
  threshold: string | null;
}) {
  return (
    <Stack gap="1">
      <Text size="sm">Wait before voting opens: {formatSecondsValue(settings.votingDelay)}</Text>
      <Text size="sm">Voting period: {formatSecondsValue(settings.votingPeriod)}</Text>
      <Text size="sm">
        Votes needed to propose: {threshold === null ? '…' : `${threshold} ${votesWord(threshold)}`}
      </Text>
      <Text size="sm">Quorum: {settings.quorumBps / 100}%</Text>
      <Text size="sm">
        Safety delay:{' '}
        {settings.queueDelay === undefined ? 'not available yet' : formatSecondsValue(settings.queueDelay)}
      </Text>
    </Stack>
  );
}

/** The Setup call for one rule, signed by the launch admin. */
function directCall(governor: GovernorClient, type: GovernorSettingType, value: string) {
  switch (type) {
    case 'set-voting-delay':
      return governor.set_voting_delay({ voting_delay: Number(value) });
    case 'set-voting-period':
      return governor.set_voting_period({ voting_period: Number(value) });
    case 'set-proposal-threshold':
      return governor.set_proposal_threshold({ proposal_threshold: BigInt(value) });
    case 'set-quorum-bps':
      return governor.set_quorum_bps({ quorum_bps: Number(value) });
    case 'set-queue-delay':
      return governor.set_queue_delay({ queue_delay: Number(value) });
  }
}

export default function GovernanceAdminPage() {
  const { daoId, daoConfig: config } = useDaoContext();
  const session = useAuthSessionStore();
  const [busy, setBusy] = useState(false);
  const [activeAction, setActiveAction] = useState<GovernorSettingType | 'set-vetoer' | 'set-fast-track' | ''>('');
  const tx = useTransactionFeedback(config.name);
  const {
    data: settings,
    mutate: refreshSettings,
    error: settingsError,
    isLoading: settingsLoading
  } = useGovernorSettings(config, session.address || config.launchAdmin, true);
  // NQG scores have decimals, and the threshold is stored in their units.
  // Undefined until the Governor names the vote source (or if that read fails): the threshold then
  // isn't shown or changed, so units are never read or saved as whole votes.
  const voteDecimals = useVoteSource(config).data?.decimals;
  const threshold =
    settings && voteDecimals !== undefined ? formatVoteCount(settings.proposalThreshold, voteDecimals) : null;
  const { data: governorAdmin } = useContractAdmin(config, 'governor', session.address || config.launchAdmin);
  const isAdmin = Boolean(session.address && governorAdmin === session.address);
  // The governor admin is the launch admin before launch and the Treasury afterwards.
  // There is no separate governor-authority role any more.
  const hasGovernanceAccess = isAdmin;
  const canProposeGovernance = Boolean(session.address && treasuryIsAdmin(config, governorAdmin));
  // A Governor from before the veto (null) has no set_vetoer: the action would fail when it runs.
  const vetoer = useVetoer(config).data;
  const governorHasVeto = vetoer != null;
  // The Governor's admin is the Treasury once the tribe is live.
  const launched = treasuryIsAdmin(config, governorAdmin);
  const vetoerNow: { draft: VetoerDraft; text: string } | null = vetoer
    ? vetoer.vetoer
      ? {
          draft: { mode: 'name', vetoer: vetoer.vetoer, until: vetoer.until === null ? '' : String(vetoer.until) },
          text: `${vetoer.vetoer.slice(0, 4)}…${vetoer.vetoer.slice(-4)}${vetoer.until === null ? '' : ` until ${utcDate(vetoer.until)}`}`
        }
      : { draft: { mode: 'name', vetoer: '', until: '' }, text: 'No vetoer' }
    : null;
  // null: a Governor from before the fast track, which has no set_fast_track.
  const fastTrack = useFastTrack(config).data;

  async function getGovernor() {
    if (
      session.walletNetworkIssue ||
      (session.walletNetworkPassphrase && session.walletNetworkPassphrase !== config.passphrase)
    )
      throw new Error('Switch your wallet to this tribe’s network first.');
    if (!session.address) {
      throw new Error('Connect the launch admin wallet first.');
    }

    if (!config.governorContractId) {
      throw new Error('This tribe’s voting contract couldn’t be found. Try again later.');
    }

    return new GovernorClient({
      contractId: config.governorContractId,
      rpcUrl: config.rpcUrl,
      networkPassphrase: config.passphrase,
      publicKey: session.address,
      ...restoreArchivedState,
      signTransaction: (async (xdr: string, opts?: { networkPassphrase?: string; address?: string }) =>
        signWithWallet(xdr, {
          networkPassphrase: opts?.networkPassphrase ?? config.passphrase,
          address: opts?.address ?? session.address
        })) as SignTransaction
    });
  }

  /** Setup: the launch admin names or removes the vetoer directly. A named vetoer must still accept. */
  async function applyVetoer(draft: VetoerDraft) {
    if (!hasGovernanceAccess || !session.address) return;
    setBusy(true);
    setActiveAction('set-vetoer');
    const remove = draft.mode === 'remove';
    tx.start(remove ? 'Removing the vetoer' : 'Naming the vetoer');
    try {
      const governor = await getGovernor();
      const until = remove || !draft.until.trim() ? null : expiryToUnixSeconds(draft.until);
      const assembled = await governor.set_vetoer({
        vetoer: remove ? null : draft.vetoer.trim(),
        until: until === null ? null : BigInt(until)
      });
      const sent = await assembled.signAndSend();
      const hash = sent.sendTransactionResponse?.hash ?? '';
      tx.submitted(remove ? 'Removing the vetoer' : 'Naming the vetoer', hash);
      await waitForConfirmation(hash, config.rpcUrl);
      await refreshCache((key) => Array.isArray(key) && key[0] === 'governor-vetoer');
      tx.success(remove ? 'Vetoer removed' : 'Vetoer named. It must accept the role', hash);
    } catch (error) {
      tx.fail(error, remove ? 'Removing the vetoer failed' : 'Naming the vetoer failed', 'governor');
    } finally {
      setBusy(false);
      setActiveAction('');
    }
  }

  /** Setup: the launch admin turns the fast track on, changes it, or turns it off directly. */
  async function applyFastTrack(draft: FastTrackDraft) {
    if (!hasGovernanceAccess || !session.address) return;
    setBusy(true);
    setActiveAction('set-fast-track');
    const off = draft.mode === 'off';
    tx.start(off ? 'Turning the fast track off' : 'Setting the fast track');
    try {
      const governor = await getGovernor();
      const assembled = await governor.set_fast_track({ config: off ? null : toContractFastTrack(draft) });
      const sent = await assembled.signAndSend();
      const hash = sent.sendTransactionResponse?.hash ?? '';
      tx.submitted(off ? 'Turning the fast track off' : 'Setting the fast track', hash);
      await waitForConfirmation(hash, config.rpcUrl);
      await refreshCache((key) => Array.isArray(key) && key[0] === 'governor-fast-track');
      tx.success(off ? 'Fast track turned off' : 'Fast track set', hash);
    } catch (error) {
      tx.fail(error, off ? 'Turning the fast track off failed' : 'Setting the fast track failed', 'governor');
    } finally {
      setBusy(false);
      setActiveAction('');
    }
  }

  async function apply(type: GovernorSettingType, title: string, value: string) {
    if (!hasGovernanceAccess || !session.address) return;
    setBusy(true);
    setActiveAction(type);
    tx.start(`Applying ${title.toLowerCase()}`);
    try {
      const governor = await getGovernor();
      const sent = await (await directCall(governor, type, value)).signAndSend();
      const hash = sent.sendTransactionResponse?.hash ?? '';
      tx.submitted(`${title} submitted`, hash);
      await waitForConfirmation(hash, config.rpcUrl);
      await refreshSettings();
      tx.success(`${title} updated`, hash);
    } catch (error) {
      tx.fail(error, `${title} update failed`);
    } finally {
      setBusy(false);
      setActiveAction('');
    }
  }

  if (!hasGovernanceAccess && !canProposeGovernance) {
    return (
      <PageSection
        guide="guides/manage/governance"
        title="Voting rules"
        description="How proposals are timed and decided."
      >
        {settingsError ? (
          <Callout variant="error" title="Voting rules didn't load" description={settingsError.message} />
        ) : null}
        <Callout
          variant="warning"
          badge="Access restricted"
          title={
            session.address
              ? 'Only the launch admin can change voting rules'
              : 'Connect a wallet to change voting rules'
          }
          description="During setup, the launch admin changes these directly. After launch, each change goes to a vote."
        >
          {settings ? <CurrentRules settings={settings} threshold={threshold} /> : null}
        </Callout>
        <VoteSourceCard config={config} />
        <VetoerCard config={config} viewer={session.address} launched={launched} />
        <FastTrackCard config={config} daoId={daoId} />
      </PageSection>
    );
  }

  return (
    <PageSection
      guide="guides/manage/governance"
      title="Voting rules"
      description={
        hasGovernanceAccess
          ? 'Setup: change one rule at a time, directly.'
          : 'Requires DAO governance: change one rule at a time. Each change goes up for a vote.'
      }
    >
      <Stack gap="4">
        <Card p="5">
          <Stack gap="3">
            <div className={css({ display: 'flex', justifyContent: 'space-between', gap: '3', flexWrap: 'wrap' })}>
              <Stack gap="3">
                <div>
                  <Badge tone="live">Live values</Badge>
                </div>
                <Heading size="heading">Current rules</Heading>
              </Stack>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void refreshSettings()}
                disabled={settingsLoading}
              >
                {settingsLoading ? 'Refreshing…' : 'Refresh'}
              </Button>
            </div>
            {settingsError ? <Callout variant="error" title={settingsError.message} /> : null}
            {settings ? <CurrentRules settings={settings} threshold={threshold} /> : null}
            {settings?.queueDelay === undefined ? (
              <Text size="sm">
                The safety delay can&apos;t be read from the contract yet, so enter the delay you want.
              </Text>
            ) : null}
          </Stack>
        </Card>

        <VoteSourceCard config={config} />
        <VetoerCard config={config} viewer={session.address} launched={launched} />
        <FastTrackCard config={config} daoId={daoId} />

        <SettingValuesContext.Provider value={{ governor: settings, voteDecimals, fastTrack }}>
          <Grid columns={{ base: 1, xl: 2 }} gap="4">
            {RULES.map((rule) => (
              <SettingActionCard<AdminValueDraft>
                key={rule.type}
                type={rule.type}
                title={rule.title}
                current={
                  (getActionMeta(rule.type).currentValue?.({ governor: settings, voteDecimals }) ?? null) as {
                    draft: AdminValueDraft;
                    text: string;
                  } | null
                }
                direct={hasGovernanceAccess}
                canAct={
                  rule.type === 'set-queue-delay' ||
                  (Boolean(settings) && (rule.type !== 'set-proposal-threshold' || voteDecimals !== undefined))
                }
                busy={busy}
                loading={busy && activeAction === rule.type}
                onApply={(draft) => apply(rule.type, rule.title, draft.value.trim())}
              />
            ))}
            {governorHasVeto ? (
              <SettingActionCard<VetoerDraft>
                type="set-vetoer"
                title="Change the vetoer"
                current={vetoerNow}
                direct={hasGovernanceAccess}
                canAct
                busy={busy}
                loading={busy && activeAction === 'set-vetoer'}
                onApply={(draft) => applyVetoer(draft)}
              />
            ) : null}
            {fastTrack ? (
              <SettingActionCard<FastTrackDraft>
                type="set-fast-track"
                title="Change the fast track"
                current={
                  (getActionMeta('set-fast-track').currentValue?.({ fastTrack }) ?? null) as {
                    draft: FastTrackDraft;
                    text: string;
                  } | null
                }
                direct={hasGovernanceAccess}
                canAct
                busy={busy}
                loading={busy && activeAction === 'set-fast-track'}
                onApply={(draft) => applyFastTrack(draft)}
              />
            ) : null}
          </Grid>
        </SettingValuesContext.Provider>
      </Stack>
    </PageSection>
  );
}

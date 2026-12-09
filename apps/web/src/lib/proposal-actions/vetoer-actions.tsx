'use client';

import { StrKey } from '@stellar/stellar-sdk';
import { useContext } from 'react';
import { Stack } from 'styled-system/jsx';
import useSWR from 'swr';

import type { ProposalListResponse } from '@/components/proposal/types';
import { SettingValuesContext } from '@/components/proposal-actions/setting-forms';
import {
  AddressInput,
  Callout,
  FieldHelperText,
  FieldLabel,
  Input,
  SegmentedControl,
  Select,
  Text
} from '@/components/ui';
import { useOptionalDaoContext } from '@/contexts/dao-context';
import { MAX_VETOER_TERM_SECONDS } from '@/lib/create-dao-schema';
import { expiryInputValue, expiryToUnixSeconds } from '@/lib/expiry-time';
import { percentOfVotes } from '@/lib/fast-track';
import { ProposalState, proposalStateDisplay } from '@/lib/proposal-state';

import type { ActionFormProps, ActionHandler, ValidationResult } from './types';

/**
 * Name, replace or remove the Governor's vetoer (`set_vetoer`, docs/SECURITY_MODEL.md "Vetoer").
 * Naming a vetoer takes effect only once that address accepts the role (`accept_vetoer`, on
 * Manage > Voting rules); removing it takes effect when the proposal runs. A proposal that removes
 * the vetoer can itself be vetoed: the end date is what bounds the role.
 */
export type VetoerDraft = {
  mode: 'name' | 'remove';
  /** The new vetoer: an account (G…) or a contract account (C…). */
  vetoer: string;
  /** When the role ends: datetime-local text, or unix seconds. Required, at most a year ahead. */
  until: string;
};

function invalid(message: string, field?: string): ValidationResult {
  return { valid: false, message, ...(field ? { fields: { [field]: message } } : {}) };
}

function fieldError(props: Pick<ActionFormProps<unknown>, 'validationErrors'>, field: string) {
  return props.validationErrors && !props.validationErrors.valid ? props.validationErrors.fields?.[field] : undefined;
}

function VetoerForm(props: ActionFormProps<VetoerDraft>) {
  // While the fast track is on, the Governor names a vetoer by vote only from a proposal that reached it.
  const fast = useContext(SettingValuesContext).fastTrack?.effective ?? null;
  const { value, onChange, disabled, direct } = props;
  const set = (patch: Partial<VetoerDraft>) => onChange({ ...value, ...patch });
  const vetoerError = fieldError(props, 'vetoer');
  const untilError = fieldError(props, 'until');
  return (
    <Stack gap="3">
      <SegmentedControl
        label="Name or remove the vetoer"
        value={value.mode}
        onValueChange={(mode) => set({ mode: mode as VetoerDraft['mode'] })}
        options={[
          { value: 'name', label: 'Name a vetoer' },
          { value: 'remove', label: 'Remove the vetoer' }
        ]}
        disabled={disabled}
      />
      {value.mode === 'name' ? (
        <>
          <Stack gap="2">
            <FieldLabel htmlFor="vetoer-address">Vetoer</FieldLabel>
            <AddressInput
              id="vetoer-address"
              value={value.vetoer}
              placeholder="G… or C…"
              disabled={disabled}
              aria-invalid={Boolean(vetoerError) || undefined}
              onChange={(vetoer) => set({ vetoer })}
            />
            {vetoerError ? <FieldHelperText tone="error">{vetoerError}</FieldHelperText> : null}
            <FieldHelperText>
              One address. For a group, use a Stellar account with several signers or a contract account. It must accept
              the role before it can veto.
            </FieldHelperText>
          </Stack>
          <Stack gap="2">
            <FieldLabel htmlFor="vetoer-until">Can veto until</FieldLabel>
            <Input
              id="vetoer-until"
              type="datetime-local"
              value={expiryInputValue(value.until)}
              disabled={disabled}
              aria-invalid={Boolean(untilError) || undefined}
              onChange={(event) => set({ until: event.target.value })}
            />
            {untilError ? <FieldHelperText tone="error">{untilError}</FieldHelperText> : null}
            <FieldHelperText>
              {direct
                ? 'In your local time. Required, at least an hour from now and at most a year from now. The vetoer can veto a proposal that would remove it, so the end date is what limits the role. A later vote can renew it.'
                : 'In your local time. Required, at most a year from now, and after this proposal can run. The vetoer can veto a proposal that would remove it, so the end date is what limits the role. A later vote can renew it.'}
            </FieldHelperText>
          </Stack>
          {fast && !direct ? (
            <FieldHelperText>
              It runs only if members holding {percentOfVotes(fast.thresholdBps)} of all votes vote For, so this
              proposal is urgent.
            </FieldHelperText>
          ) : null}
        </>
      ) : direct ? null : (
        <Callout
          title="The vetoer can veto this proposal"
          description="Until its end date, the vetoer can stop any proposal, including this one. If it does, the vetoer stays."
        />
      )}
    </Stack>
  );
}

export const setVetoerHandler: ActionHandler<VetoerDraft> = {
  type: 'set-vetoer',
  label: 'Name or remove the vetoer',
  description: 'Who can stop a proposal before it runs, and until when',
  group: 'Rules',
  FormComponent: VetoerForm,
  getDefaultValues: () => ({ mode: 'name', vetoer: '', until: '' }),
  validate: (data, context) => {
    if (data.mode === 'remove') return { valid: true };
    const vetoer = (data.vetoer ?? '').trim();
    if (!StrKey.isValidEd25519PublicKey(vetoer) && !StrKey.isValidContract(vetoer))
      return invalid('Enter a Stellar address (G… or C…).', 'vetoer');
    const config = context.config;
    if (vetoer === config.treasuryContractId || vetoer === config.governorContractId)
      return invalid('The vetoer must be someone other than the tribe’s own contracts.', 'vetoer');
    // The Governor needs an end date at most MAX_VETOER_TERM after the proposal runs. The run is
    // later than now, so a date within a year of now always fits when it runs on time.
    if (!data.until.trim()) return invalid('Choose when the vetoer’s power ends.', 'until');
    const until = expiryToUnixSeconds(data.until);
    if (until === null) return invalid('Enter a date and time.', 'until');
    if (until * 1000 <= Date.now()) return invalid('Choose a date in the future.', 'until');
    // The Governor checks the date again when the proposal runs, at the earliest after the wait
    // before voting, the voting period and the safety delay: an end date before then fails the
    // whole proposal (7523). Allow an hour more for queueing and execution.
    // A Setup change runs now: the same hour of margin applies, with no voting cycle before it.
    const earliestRun =
      Math.floor(Date.now() / 1000) + (context.direct ? 0 : (context.proposalRunDelaySeconds ?? 0)) + 3_600;
    if (until <= earliestRun)
      return invalid(
        context.direct
          ? 'Choose a date at least an hour from now.'
          : 'Choose a date after this proposal can run: past the wait before voting, the voting period and the safety delay.',
        'until'
      );
    if (until - Math.floor(Date.now() / 1000) > MAX_VETOER_TERM_SECONDS)
      return invalid('Choose a date at most a year from now. A later vote can renew it.', 'until');
    return { valid: true };
  },
  serialize: (data) => {
    const until = data.mode === 'name' && data.until.trim() ? expiryToUnixSeconds(data.until) : null;
    return {
      id: crypto.randomUUID(),
      type: 'set-vetoer',
      recipient: data.mode === 'name' ? data.vetoer.trim() : '',
      amount: '',
      mode: data.mode,
      vetoer: data.mode === 'name' ? data.vetoer.trim() : '',
      until: until === null ? '' : String(until)
    };
  },
  deserialize: (action) => ({
    mode: action.mode === 'remove' ? 'remove' : 'name',
    vetoer: String(action.vetoer ?? action.recipient ?? ''),
    until: String(action.until ?? '')
  }),
  buildCallVector: (data, context) => {
    const remove = data.mode === 'remove';
    const until = remove || !data.until.trim() ? null : expiryToUnixSeconds(data.until);
    return {
      target: context.governorContractId,
      function: 'set_vetoer',
      args: [remove ? null : data.vetoer.trim(), until === null ? null : String(until)]
    };
  }
};

/**
 * Veto another proposal by vote (`governor.veto(proposal_id, treasury)`). When this proposal runs,
 * the Treasury is the caller, so it works whether or not the tribe has a vetoer, and the vetoer's
 * end date does not apply. With the fast track off a simple majority can pass it; with it on, it runs
 * only from a proposal that reached the fast-track threshold (`VetoNotFastTrack`, `VetoBelowThreshold`).
 * On the normal timings it usually runs too late to stop a proposal that is already queued.
 */
export type VetoProposalDraft = {
  /** The proposal to veto: its 64-character hex id. */
  proposalId: string;
  /** Its number and title, for the summary members read. */
  title: string;
};

/** States the Governor's `veto` accepts. */
const VETOABLE = new Set<number>([
  ProposalState.Pending,
  ProposalState.Active,
  ProposalState.Succeeded,
  ProposalState.Queued
]);

const PROPOSAL_ID = /^[0-9a-f]{64}$/i;

/** The indexed states `veto` accepts, as the proposals API filters them. */
const VETOABLE_STATUSES = ['pending', 'active', 'succeeded', 'queued'];

/** Every proposal the Governor's `veto` accepts, one request per state, newest first. */
async function fetchVetoable(base: string) {
  const lists = await Promise.all(
    VETOABLE_STATUSES.map(async (status) => {
      const response = await fetch(`${base}?status=${status}&limit=100`, { cache: 'no-store' });
      if (!response.ok) throw new Error('Proposals did not load.');
      return ((await response.json()) as ProposalListResponse).items;
    })
  );
  return lists
    .flat()
    .filter((item) => item.state !== null && VETOABLE.has(item.state))
    .sort((a, b) => b.proposalNumber - a.proposalNumber);
}

function VetoProposalForm(props: ActionFormProps<VetoProposalDraft>) {
  const { value, onChange, disabled } = props;
  const dao = useOptionalDaoContext();
  const { data, error, isLoading } = useSWR(
    dao ? `/api/dao/${encodeURIComponent(dao.daoId)}/proposals` : null,
    fetchVetoable
  );
  const fieldErrorText = fieldError(props, 'proposalId');
  // With the fast track on, the Governor runs a veto by vote only from a proposal that reached it.
  const fast = useContext(SettingValuesContext).fastTrack?.effective ?? null;
  const items = data ?? [];
  const missing = value.proposalId && !items.some((item) => item.proposalId === value.proposalId);
  return (
    <Stack gap="2">
      <FieldLabel htmlFor="veto-proposal">Proposal to veto</FieldLabel>
      <Select
        id="veto-proposal"
        value={value.proposalId}
        disabled={disabled || isLoading}
        aria-invalid={Boolean(fieldErrorText) || undefined}
        onChange={(event) => {
          const item = items.find((entry) => entry.proposalId === event.target.value);
          onChange({
            proposalId: event.target.value,
            title: item ? `Proposal ${item.proposalNumber}: ${item.metadata.title || 'Untitled'}` : ''
          });
        }}
      >
        <option value="">Choose a proposal</option>
        {missing ? <option value={value.proposalId}>{value.title || value.proposalId}</option> : null}
        {items.map((item) => (
          <option key={item.proposalId} value={item.proposalId}>
            Proposal {item.proposalNumber}: {item.metadata.title || 'Untitled'} ({proposalStateDisplay(item.stateLabel)}
            )
          </option>
        ))}
      </Select>
      {fieldErrorText ? <FieldHelperText tone="error">{fieldErrorText}</FieldHelperText> : null}
      {error ? (
        <Callout variant="warning" title="Proposals didn’t load" description="Reload the page to try again." />
      ) : !isLoading && data && !items.length ? (
        <Text size="sm">No proposal is waiting, voting, passed, or queued right now.</Text>
      ) : null}
      {fast ? (
        <FieldHelperText>
          When this proposal runs, the chosen one stops permanently, even if it passed. It runs only if members holding{' '}
          {percentOfVotes(fast.thresholdBps)} of all votes vote For, so this proposal is urgent.
        </FieldHelperText>
      ) : (
        <FieldHelperText>
          When this proposal runs, the chosen one stops permanently, even if it passed. It must not have run yet. With
          the usual timings this proposal often runs too late to stop one that is already queued.
        </FieldHelperText>
      )}
      <Callout
        variant="warning"
        title="Propose this on its own"
        description="If the chosen proposal has already run, ended or been cancelled when this one runs, the veto fails, and every other action in this proposal fails with it."
      />
    </Stack>
  );
}

export const vetoProposalHandler: ActionHandler<VetoProposalDraft> = {
  type: 'veto-proposal',
  label: 'Veto a proposal',
  description: 'Stop another proposal before it runs, by vote',
  group: 'Rules',
  FormComponent: VetoProposalForm,
  getDefaultValues: () => ({ proposalId: '', title: '' }),
  validate: (data) =>
    PROPOSAL_ID.test((data.proposalId ?? '').trim())
      ? { valid: true }
      : invalid('Choose the proposal to veto.', 'proposalId'),
  serialize: (data) => ({
    id: crypto.randomUUID(),
    type: 'veto-proposal',
    recipient: '',
    amount: '',
    proposalId: data.proposalId.trim().toLowerCase(),
    title: data.title
  }),
  deserialize: (action) => ({ proposalId: String(action.proposalId ?? ''), title: String(action.title ?? '') }),
  buildCallVector: (data, context) => ({
    target: context.governorContractId,
    function: 'veto',
    // The Treasury runs the proposal, so it is the caller (the members' veto).
    args: [data.proposalId.trim().toLowerCase(), context.treasuryAddress]
  })
};

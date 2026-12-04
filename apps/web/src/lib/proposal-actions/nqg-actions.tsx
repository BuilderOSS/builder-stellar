'use client';

import { StrKey } from '@stellar/stellar-sdk';
import { useContext } from 'react';
import { Stack } from 'styled-system/jsx';

import { SettingValuesContext } from '@/components/proposal-actions/setting-forms';
import { Callout, DurationInput, FieldHelperText, FieldLabel, Input, Select, Text } from '@/components/ui';
import { useOptionalDaoContext } from '@/contexts/dao-context';
import { formatDuration } from '@/lib/duration';
import { formatClaimDate } from '@/lib/minter/display';
import { MAX_NQG_ACTIVATION_DELAY, MIN_NQG_ACTIVATION_DELAY, minNqgActivationDelay } from '@/lib/nqg';
import { useNqgCountedEpochs, useNqgSource } from '@/lib/vote-source';

import type { ActionFormProps, ActionHandler, BuildContext, FormContext, ValidationResult } from './types';

/**
 * Proposals to a tribe's NQG vote source (`nqg-votes`, docs/designs/nqg-compatibility.md). After
 * launch its admin is the Treasury, so these run by vote: copy the current round again
 * (`open_epoch(true)`), switch the NQG contract (`set_source`), change the wait before new scores
 * count (`set_activation_delay`), drop a copy in progress (`abandon_epoch`), and restore an earlier
 * copy (`reinstate_epoch`). The composer offers them only when the tribe's vote source is an NQG
 * adapter (`config.nqgAdapterContractId`, read in the browser).
 */

/** The adapter a draft was made for; a draft never runs against another. */
type Scoped = { adapter?: string };
export type NqgRestageDraft = Scoped;
export type NqgSourceDraft = Scoped & { source: string };
export type NqgDelayDraft = Scoped & { value: string };
export type NqgEpochDraft = Scoped & { epoch: string };

export const NOT_NQG = 'This tribe doesn’t vote with NQG scores.';
export const NQG_ADAPTER_CHANGED = 'This action was set up for another NQG vote source. Set it up again.';

const long = (seconds: number) => formatDuration(seconds, { style: 'long', maxUnits: 4 });

function invalid(message: string, field?: string): ValidationResult {
  return { valid: false, message, ...(field ? { fields: { [field]: message } } : {}) };
}

/** Why the action can't be made for this tribe's NQG vote source, or null. */
function scopeProblem(data: Scoped, adapter: string | undefined): string | null {
  if (!adapter) return NOT_NQG;
  if (data.adapter && data.adapter !== adapter) return NQG_ADAPTER_CHANGED;
  return null;
}

/** The adapter the call goes to: the tribe's, and the one the draft was made for. */
function target(data: Scoped, context: BuildContext): string {
  const adapter = context.config.nqgAdapterContractId;
  const problem = scopeProblem(data, adapter);
  if (problem) throw new Error(problem);
  return adapter!;
}

/** A copy's id as the adapter takes it (u32, from 1), or null. */
export function nqgEpochId(value: unknown): number | null {
  const text = String(value ?? '').trim();
  if (!/^\d{1,10}$/.test(text)) return null;
  const id = Number(text);
  return id >= 1 && id <= 0xffffffff ? id : null;
}

/** The checks every NQG action shares: the tribe votes with NQG, and with the adapter the draft names. */
function validateScope(data: Scoped, context: FormContext): ValidationResult | null {
  const problem = scopeProblem(data, context.config.nqgAdapterContractId);
  return problem ? invalid(problem) : null;
}

function scoped(data: Scoped, context: FormContext) {
  return { adapter: data.adapter || context.config.nqgAdapterContractId || '' };
}

function fieldError(props: Pick<ActionFormProps<unknown>, 'validationErrors'>, field: string) {
  return props.validationErrors && !props.validationErrors.valid ? props.validationErrors.fields?.[field] : undefined;
}

// Forms -----------------------------------------------------------------------------------------

function RestageForm() {
  const nqg = useContext(SettingValuesContext).nqg;
  const active = nqg?.epochs?.active;
  return (
    <Stack gap="2">
      {active ? <Text size="sm">Voting power comes from NQG round {active.round} now.</Text> : null}
      <Text size="sm" color="ink.muted">
        When the proposal runs, it starts a new copy of the round NQG publishes then, even if that round counts now.
        Members who joined since the last copy get voting power from it. Any copy in progress is dropped. Anyone then
        finishes bringing the scores in from Manage → Voting rules, and they count
        {nqg ? ` ${long(nqg.activationDelay)} after the copy is complete` : ' once the wait has passed'}.
      </Text>
    </Stack>
  );
}

function SourceForm(props: ActionFormProps<NqgSourceDraft>) {
  const nqg = useContext(SettingValuesContext).nqg;
  const source = props.value.source ?? '';
  const check = useNqgSource(source.trim());
  const error = fieldError(props, 'source');
  return (
    <Stack gap="2">
      <FieldLabel htmlFor="nqg-source">New NQG contract</FieldLabel>
      <Input
        id="nqg-source"
        value={source}
        placeholder="C…"
        spellCheck={false}
        autoComplete="off"
        disabled={props.disabled}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby="nqg-source-hint"
        onChange={(event) => props.onChange({ ...props.value, source: event.target.value.trim() })}
      />
      {error ? (
        <FieldHelperText tone="error">{error}</FieldHelperText>
      ) : check.isLoading ? (
        <Text size="sm" color="ink.muted">
          Checking the contract…
        </Text>
      ) : check.error ? (
        <FieldHelperText tone="error">
          This address doesn’t answer as an NQG contract. Check it and try again.
        </FieldHelperText>
      ) : check.data ? (
        <Text size="sm" color="ink.muted">
          {check.data.scored === null
            ? `Round ${check.data.round}. Scores for this round aren’t published yet.`
            : `Round ${check.data.round}. ${check.data.scored} ${check.data.scored === 1 ? 'account has' : 'accounts have'} a score.`}
        </Text>
      ) : null}
      {nqg && source.trim() === nqg.source ? (
        <Text size="sm" color="ink.muted">
          This is the NQG contract the tribe uses now. Switching to it again drops any copy in progress, and lets its
          current round be copied again.
        </Text>
      ) : null}
      <FieldHelperText id="nqg-source-hint">
        Later rounds are copied from this contract. The scores that count now keep counting until the next copy, and any
        copy in progress is dropped.
      </FieldHelperText>
      <Callout variant="warning" title="The NQG contract’s administrator decides every score">
        Whoever runs this contract sets each member’s score, so members trust them with their voting power.
      </Callout>
    </Stack>
  );
}

function DelayForm(props: ActionFormProps<NqgDelayDraft>) {
  const governor = useContext(SettingValuesContext).governor;
  const error = fieldError(props, 'value');
  const seconds = Number(props.value.value);
  const shortest =
    governor?.votingDelay !== undefined && governor.votingPeriod !== undefined && governor.queueDelay !== undefined
      ? minNqgActivationDelay({
          votingDelay: governor.votingDelay,
          votingPeriod: governor.votingPeriod,
          queueDelay: governor.queueDelay
        })
      : null;
  return (
    <Stack gap="1">
      <DurationInput
        id="nqg-activation-delay"
        label="Wait before new scores count"
        value={props.value.value}
        disabled={props.disabled}
        showSeconds={false}
        invalid={Boolean(error)}
        helperText="Members can check each new round during this wait, and vote to drop it. Between 1 day and 30 days. It applies to rounds copied from then on."
        onChange={(next) => props.onChange({ ...props.value, value: String(next) })}
      />
      {error ? <FieldHelperText tone="error">{error}</FieldHelperText> : null}
      {shortest !== null && Number.isFinite(seconds) && seconds > 0 && seconds < shortest ? (
        <Callout
          variant="warning"
          title={`Shorter than ${long(shortest)}`}
          description="That is the wait before voting opens, the voting period, and the safety delay together, plus 1 day. With a shorter wait, a proposal to drop a bad round may not run before the round counts."
        />
      ) : null}
    </Stack>
  );
}

function AbandonForm(props: ActionFormProps<NqgEpochDraft>) {
  const nqg = useContext(SettingValuesContext).nqg;
  const id = nqgEpochId(props.value.epoch);
  const pending = nqg?.epochs?.pending;
  const error = fieldError(props, 'epoch');
  return (
    <Stack gap="2">
      {id === null ? (
        <Text size="sm">No copy of NQG scores is in progress.</Text>
      ) : pending && pending.id === id ? (
        <Text size="sm">
          The copy of NQG round {pending.round} in progress
          {pending.activatesAt
            ? `, which can count from ${formatClaimDate(pending.activatesAt) ?? 'a later date'}`
            : ''}
          .
        </Text>
      ) : (
        <Text size="sm">Copy {id} of NQG scores.</Text>
      )}
      {error ? <FieldHelperText tone="error">{error}</FieldHelperText> : null}
      <FieldHelperText>
        When the proposal runs, this copy is dropped and never counts. A new round can be copied after it. If the copy
        has already counted or been dropped by then, this action fails and the proposal doesn’t run.
      </FieldHelperText>
    </Stack>
  );
}

function ReinstateForm(props: ActionFormProps<NqgEpochDraft>) {
  const config = useOptionalDaoContext()?.daoConfig;
  const nqg = useContext(SettingValuesContext).nqg;
  const active = nqg?.epochs?.active ?? null;
  const counted = useNqgCountedEpochs(
    config ?? { rpcUrl: '', passphrase: '' },
    config ? nqg?.address : null,
    active?.id
  );
  const epochs = counted.data ?? [];
  const chosen = nqgEpochId(props.value.epoch);
  const missing = chosen !== null && !epochs.some((epoch) => epoch.id === chosen);
  const error = fieldError(props, 'epoch');
  return (
    <Stack gap="2">
      <FieldLabel htmlFor="nqg-reinstate">Round to restore</FieldLabel>
      <Select
        id="nqg-reinstate"
        value={chosen === null ? '' : String(chosen)}
        onChange={(event) => props.onChange({ ...props.value, epoch: event.target.value })}
        disabled={props.disabled || counted.isLoading}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby="nqg-reinstate-hint"
      >
        <option value="">{counted.isLoading ? 'Loading earlier rounds…' : 'Choose a round'}</option>
        {missing ? <option value={String(chosen)}>Copy {chosen}</option> : null}
        {epochs.map((epoch) => {
          const date = epoch.copiedAt > 0 ? formatClaimDate(epoch.copiedAt) : null;
          return (
            <option key={epoch.id} value={String(epoch.id)}>
              NQG round {epoch.round}
              {date ? `, copied ${date}` : ''} (copy {epoch.id})
            </option>
          );
        })}
      </Select>
      {error ? <FieldHelperText tone="error">{error}</FieldHelperText> : null}
      {counted.error ? (
        <Callout variant="warning" title="Earlier rounds could not be loaded" description={counted.error.message} />
      ) : !counted.isLoading && counted.data && !epochs.length ? (
        <Text size="sm">No earlier NQG round has counted in this tribe.</Text>
      ) : null}
      <FieldHelperText id="nqg-reinstate-hint">
        Proposals made after this one runs count votes with the round you choose. Proposals already open keep the voting
        power they started with. Memberships must still be locked when it runs.
      </FieldHelperText>
    </Stack>
  );
}

// Handlers --------------------------------------------------------------------------------------

/** Copy NQG's current round again, so members who joined since the last copy get voting power sooner. */
export const restageNqgRoundHandler: ActionHandler<NqgRestageDraft> = {
  type: 'restage-nqg-round',
  label: 'Copy the current NQG round again',
  description: 'Start a new copy of NQG’s current round, so members who joined since the last copy get voting power',
  group: 'Rules',
  FormComponent: RestageForm,
  getDefaultValues: () => ({}),
  validate: (data, context) => validateScope(data, context) ?? { valid: true },
  serialize: (data, context) => ({
    id: crypto.randomUUID(),
    type: 'restage-nqg-round',
    recipient: '',
    amount: '',
    ...scoped(data, context)
  }),
  deserialize: (action) => ({ adapter: action.adapter || undefined }),
  buildCallVector: (data, context) => ({ target: target(data, context), function: 'open_epoch', args: [true] })
};

/** Point the vote source at another NQG contract. */
export const setNqgSourceHandler: ActionHandler<NqgSourceDraft> = {
  type: 'set-nqg-source',
  label: 'Switch the NQG contract',
  description: 'Copy later NQG rounds from another NQG contract',
  group: 'Rules',
  FormComponent: SourceForm,
  getDefaultValues: () => ({ source: '' }),
  validate: (data, context) => {
    const scope = validateScope(data, context);
    if (scope) return scope;
    const source = (data.source ?? '').trim();
    if (!StrKey.isValidContract(source)) return invalid('Enter the address of an NQG contract (C…).', 'source');
    if (source === context.config.nqgAdapterContractId)
      return invalid('That is the tribe’s own vote source. Enter the NQG contract that publishes scores.', 'source');
    return { valid: true };
  },
  serialize: (data, context) => ({
    id: crypto.randomUUID(),
    type: 'set-nqg-source',
    recipient: '',
    amount: '',
    source: data.source.trim(),
    ...scoped(data, context)
  }),
  deserialize: (action) => ({ source: String(action.source ?? ''), adapter: action.adapter || undefined }),
  buildCallVector: (data, context) => ({
    target: target(data, context),
    function: 'set_source',
    args: [data.source.trim()]
  })
};

/** Change how long a copied round waits before it counts. */
export const setNqgActivationDelayHandler: ActionHandler<NqgDelayDraft> = {
  type: 'set-nqg-activation-delay',
  label: 'Change the wait before new NQG scores count',
  description: 'How long a copied NQG round waits before it counts, so members can check it',
  group: 'Rules',
  FormComponent: DelayForm,
  getDefaultValues: () => ({ value: '' }),
  validate: (data, context) => {
    const scope = validateScope(data, context);
    if (scope) return scope;
    const text = (data.value ?? '').trim();
    if (!/^\d+$/.test(text)) return invalid('The wait must be a whole number of seconds.', 'value');
    const seconds = Number(text);
    // nqg-votes InvalidActivationDelay (7903): MIN_NQG_ACTIVATION_DELAY..=MAX_NQG_ACTIVATION_DELAY.
    if (seconds < MIN_NQG_ACTIVATION_DELAY || seconds > MAX_NQG_ACTIVATION_DELAY)
      return invalid('The wait must be between 1 day and 30 days.', 'value');
    return { valid: true };
  },
  serialize: (data, context) => ({
    id: crypto.randomUUID(),
    type: 'set-nqg-activation-delay',
    recipient: '',
    amount: data.value.trim(),
    value: data.value.trim(),
    ...scoped(data, context)
  }),
  deserialize: (action) => ({
    value: String(action.value ?? action.amount ?? ''),
    adapter: action.adapter || undefined
  }),
  buildCallVector: (data, context) => ({
    target: target(data, context),
    function: 'set_activation_delay',
    args: [data.value.trim()]
  })
};

function epochHandler(
  type: 'abandon-nqg-round' | 'reinstate-nqg-round',
  copy: { label: string; description: string; missing: string },
  functionName: 'abandon_epoch' | 'reinstate_epoch',
  FormComponent: ActionHandler<NqgEpochDraft>['FormComponent']
): ActionHandler<NqgEpochDraft> {
  return {
    type,
    label: copy.label,
    description: copy.description,
    group: 'Rules',
    FormComponent,
    getDefaultValues: () => ({ epoch: '' }),
    validate: (data, context) => {
      const scope = validateScope(data, context);
      if (scope) return scope;
      return nqgEpochId(data.epoch) === null ? invalid(copy.missing, 'epoch') : { valid: true };
    },
    serialize: (data, context) => ({
      id: crypto.randomUUID(),
      type,
      recipient: '',
      amount: '',
      epoch: String(nqgEpochId(data.epoch) ?? ''),
      ...scoped(data, context)
    }),
    deserialize: (action) => ({ epoch: String(action.epoch ?? ''), adapter: action.adapter || undefined }),
    buildCallVector: (data, context) => {
      const id = nqgEpochId(data.epoch);
      if (id === null) throw new Error(copy.missing);
      return { target: target(data, context), function: functionName, args: [id] };
    }
  };
}

/** Drop a copy in progress before it counts: how members reject a bad round. */
export const abandonNqgRoundHandler = epochHandler(
  'abandon-nqg-round',
  {
    label: 'Drop a copied NQG round',
    description: 'Stop a copy of NQG scores before it counts',
    missing: 'Choose the copy to drop.'
  },
  'abandon_epoch',
  AbandonForm
);

/** Make an earlier copy count again, for proposals made from then on. */
export const reinstateNqgRoundHandler = epochHandler(
  'reinstate-nqg-round',
  {
    label: 'Restore an earlier NQG round',
    description: 'Make an earlier NQG round count again, for proposals made from then on',
    missing: 'Choose the round to restore.'
  },
  'reinstate_epoch',
  ReinstateForm
);

export const nqgHandlers: ActionHandler[] = [
  restageNqgRoundHandler,
  setNqgSourceHandler,
  setNqgActivationDelayHandler,
  abandonNqgRoundHandler,
  reinstateNqgRoundHandler
];

/** The NQG vote source actions, which the composer offers only to tribes that vote with NQG scores. */
export const NQG_ACTION_TYPES = new Set(nqgHandlers.map((handler) => handler.type));

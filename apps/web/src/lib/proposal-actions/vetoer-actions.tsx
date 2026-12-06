'use client';

import { StrKey } from '@stellar/stellar-sdk';
import { Stack } from 'styled-system/jsx';

import { AddressInput, Callout, FieldHelperText, FieldLabel, Input, SegmentedControl } from '@/components/ui';
import { expiryInputValue, expiryToUnixSeconds } from '@/lib/expiry-time';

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
  /** When the role ends: datetime-local text, or unix seconds; empty for no end date. */
  until: string;
};

function invalid(message: string, field?: string): ValidationResult {
  return { valid: false, message, ...(field ? { fields: { [field]: message } } : {}) };
}

function fieldError(props: Pick<ActionFormProps<unknown>, 'validationErrors'>, field: string) {
  return props.validationErrors && !props.validationErrors.valid ? props.validationErrors.fields?.[field] : undefined;
}

function VetoerForm(props: ActionFormProps<VetoerDraft>) {
  const { value, onChange, disabled } = props;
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
              Choose a date well after this proposal could run. Leave it empty for no end date, which we don’t
              recommend: the vetoer can veto a proposal that would remove it.
            </FieldHelperText>
          </Stack>
        </>
      ) : (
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
    if (data.until.trim()) {
      const until = expiryToUnixSeconds(data.until);
      if (until === null) return invalid('Enter a date and time.', 'until');
      if (until * 1000 <= Date.now()) return invalid('Choose a date in the future.', 'until');
    }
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

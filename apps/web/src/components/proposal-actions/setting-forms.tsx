'use client';

import { createContext, useContext, useEffect } from 'react';
import { Stack } from 'styled-system/jsx';

import type { AdminReservePriceDraft, AdminValueDraft } from '@/components/admin/admin-action-forms';
import { PercentageInput } from '@/components/admin/percentage-input';
import { AmountInput, DurationInput, FieldHelperText, FieldLabel, HelpTip, Input } from '@/components/ui';
import { MIN_RESERVE_PRICE_TOKENS } from '@/lib/auction-values';
import type { SettingValues } from '@/lib/proposal-actions/catalog';
import type { ActionFormProps } from '@/lib/proposal-actions/types';
import { unitsToVotesText, wholeVotesToUnits } from '@/lib/vote-format';

/** The tribe's live settings, for forms that need a unit or a current value beyond their own draft. */
export const SettingValuesContext = createContext<SettingValues>({});

function fieldError(props: ActionFormProps<AdminValueDraft>) {
  return props.validationErrors && !props.validationErrors.valid ? props.validationErrors.fields?.value : undefined;
}

/** A duration setting in days, hours and minutes, stored as whole seconds like the contract takes it. */
export function durationSettingForm({
  id,
  label,
  helper,
  showSeconds = true
}: {
  id: string;
  label: string;
  helper: string;
  showSeconds?: boolean;
}) {
  return function DurationSettingForm(props: ActionFormProps<AdminValueDraft>) {
    const error = fieldError(props);
    return (
      <Stack gap="1">
        <DurationInput
          id={id}
          label={label}
          value={props.value.value}
          disabled={props.disabled}
          showSeconds={showSeconds}
          helperAsTooltip
          helperText={helper}
          onChange={(seconds) => props.onChange({ value: String(seconds) })}
        />
        {error ? <FieldHelperText tone="error">{error}</FieldHelperText> : null}
      </Stack>
    );
  };
}

/** Quorum as a percentage, stored as basis points. */
export function QuorumSettingForm(props: ActionFormProps<AdminValueDraft>) {
  const error = fieldError(props);
  return (
    <Stack gap="1">
      <PercentageInput
        id="setting-quorum"
        label="Quorum"
        value={props.value.value}
        disabled={props.disabled}
        min={0.01}
        max={50}
        error={error}
        rangeMessage="Enter from 0.01% to 50%."
        helperAsTooltip
        helperText="Share of all votes that must be For or Abstain for a proposal to pass. With 100 votes, 10% means at least 10."
        onChange={(bps) => props.onChange({ value: String(bps) })}
      />
    </Stack>
  );
}

/** A whole-number setting: votes needed to propose, the minimum bid increase. */
export function wholeNumberSettingForm({ id, label, helper }: { id: string; label: string; helper: string }) {
  return function WholeNumberSettingForm(props: ActionFormProps<AdminValueDraft>) {
    const error = fieldError(props);
    return (
      <Stack gap="2">
        <FieldLabel htmlFor={id}>
          {label}
          <HelpTip label={label}>{helper}</HelpTip>
        </FieldLabel>
        <Input
          id={id}
          inputMode="numeric"
          autoComplete="off"
          value={props.value.value}
          disabled={props.disabled}
          aria-invalid={error ? true : undefined}
          onChange={(event) => props.onChange({ value: event.target.value })}
        />
        {error ? <FieldHelperText tone="error">{error}</FieldHelperText> : null}
      </Stack>
    );
  };
}

/**
 * Votes needed to propose. The Governor stores it in the vote source's units, so on a tribe that
 * votes with NQG scores (9 decimal places) the member types whole votes and the draft keeps units.
 */
export function ProposalThresholdSettingForm(props: ActionFormProps<AdminValueDraft>) {
  // Unknown until the Governor names the vote source: the form waits rather than guess token votes,
  // which would save an NQG tribe's whole votes as units (a billionth of what was meant).
  const decimals = useContext(SettingValuesContext).voteDecimals;
  const { value: draft, onChange } = props;
  // A draft made before the decimals were known (a current value, a restored draft) carries them
  // too, so its summary reads in votes.
  useEffect(() => {
    if (decimals !== undefined && decimals > 0 && draft.voteDecimals !== decimals) {
      onChange({ ...draft, voteDecimals: decimals });
    }
  }, [decimals, draft, onChange]);
  const error = fieldError(props);
  const id = 'setting-proposal-threshold';
  const label = 'Votes needed to propose';
  const known = decimals !== undefined;
  return (
    <Stack gap="2">
      <FieldLabel htmlFor={id}>
        {label}
        <HelpTip label={label}>
          {decimals !== undefined && decimals > 0
            ? 'The NQG score a member needs to make a proposal, in whole votes. At least 1. A higher number reduces spam proposals.'
            : 'How many votes someone needs to make a proposal. At least 1. A higher number reduces spam proposals.'}
        </HelpTip>
      </FieldLabel>
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        value={known ? unitsToVotesText(draft.value, decimals) : ''}
        disabled={props.disabled || !known}
        aria-invalid={error ? true : undefined}
        onChange={(event) =>
          known &&
          onChange({
            value: wholeVotesToUnits(event.target.value, decimals),
            ...(decimals > 0 ? { voteDecimals: decimals } : {})
          })
        }
      />
      {!known ? <FieldHelperText>Checking how this tribe counts votes…</FieldHelperText> : null}
      {error ? <FieldHelperText tone="error">{error}</FieldHelperText> : null}
    </Stack>
  );
}

/** The auction's starting price, in the asset bids are paid in. */
export function StartingPriceSettingForm(props: ActionFormProps<AdminReservePriceDraft>) {
  const unit = useContext(SettingValuesContext).auction?.assetCode;
  const error =
    props.validationErrors && !props.validationErrors.valid ? props.validationErrors.fields?.reservePrice : undefined;
  return (
    <Stack gap="2">
      <FieldLabel htmlFor="setting-starting-price">Starting price</FieldLabel>
      <AmountInput
        id="setting-starting-price"
        unit={unit || 'units'}
        value={props.value.reservePrice}
        disabled={props.disabled}
        aria-invalid={error ? true : undefined}
        onChange={(event) =>
          props.onChange({ ...props.value, reservePrice: event.target.value, ...(unit ? { assetCode: unit } : {}) })
        }
      />
      <FieldHelperText tone={error ? 'error' : undefined}>
        {error ?? `At least ${MIN_RESERVE_PRICE_TOKENS}, up to 7 decimal places.`}
      </FieldHelperText>
    </Stack>
  );
}

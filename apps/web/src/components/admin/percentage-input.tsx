'use client';

import { useState } from 'react';
import { Stack } from 'styled-system/jsx';

import { FieldHelperText, FieldLabel, HelpTip, Input, Text } from '@/components/ui';

type PercentageInputProps = {
  id: string;
  label: string;
  value: number | string | null | undefined;
  onChange: (bps: number) => void;
  helperText?: string;
  helperAsTooltip?: boolean;
  showSummary?: boolean;
  disabled?: boolean;
  min?: number;
  max?: number;
  /** An error from the form's own validation, shown under the field and announced with it. */
  error?: string;
  /** What to say when the typed value is out of range. Defaults to "Enter from {min}% to {max}%." */
  rangeMessage?: string;
};

const bpsToPercent = (bps: number): string => {
  return (bps / 100).toFixed(2);
};

const percentToBps = (percent: number): number => {
  return Math.round(percent * 100);
};

function parseValue(value: number | string | null | undefined): number {
  const parsed = typeof value === 'string' ? Number(value) : Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

/** Why the typed text can't be used, or undefined. Null text: nothing typed yet, the stored value shows. */
export function percentInputError(text: string | null, min: number, max: number, rangeMessage?: string) {
  if (text === null) return undefined;
  const typed = text.trim() === '' ? Number.NaN : Number(text);
  if (Number.isNaN(typed)) return 'Enter a percentage.';
  if (typed < min || typed > max) return rangeMessage ?? `Enter from ${min}% to ${max}%.`;
  return undefined;
}

/** "75%", "12.5%": the share without trailing zeros. */
const plainPercent = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;

/**
 * A percentage field stored as basis points. The member can type anything: a value out of range
 * is still passed on, so the form's validation refuses it, and the field says why and is marked invalid.
 */
export function PercentageInput({
  id,
  label,
  value,
  onChange,
  helperText,
  helperAsTooltip = false,
  showSummary = true,
  disabled,
  min = 0,
  max = 100,
  error,
  rangeMessage
}: PercentageInputProps) {
  const bps = parseValue(value);
  // The typed text, kept while it doesn't match the stored value, so a half-typed number survives.
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? bpsToPercent(bps);
  const localError = percentInputError(text, min, max, rangeMessage);
  const message = localError ?? error;
  const errorId = `${id}-error`;

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const next = event.target.value;
    setText(next);
    const percentage = next.trim() === '' ? Number.NaN : Number(next);
    if (Number.isNaN(percentage)) return;
    onChange(percentToBps(percentage));
  }

  return (
    <Stack gap="2">
      <div>
        <FieldLabel htmlFor={id}>
          {label}
          {helperAsTooltip && helperText ? <HelpTip label={label}>{helperText}</HelpTip> : null}
        </FieldLabel>
        {helperText && !helperAsTooltip ? <FieldHelperText>{helperText}</FieldHelperText> : null}
      </div>

      <Stack gap="2">
        <Input
          id={id}
          type="number"
          min={String(min)}
          max={String(max)}
          step="0.01"
          value={shown}
          onChange={handleChange}
          onBlur={() => {
            if (!localError) setText(null);
          }}
          disabled={disabled}
          placeholder="0.00"
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? errorId : undefined}
        />
        {message ? (
          <FieldHelperText id={errorId} tone="error">
            {message}
          </FieldHelperText>
        ) : showSummary ? (
          <Text size="sm" tone="muted">
            {plainPercent(bps)} of all votes
          </Text>
        ) : null}
      </Stack>
    </Stack>
  );
}

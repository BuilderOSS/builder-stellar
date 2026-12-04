// src/lib/proposal-actions/actions/mint-governance-token/component.tsx

'use client';

import { Stack } from 'styled-system/jsx';

import { AddressInput, FieldHelperText, FieldLabel, Input } from '@/components/ui';

import type { ActionFormProps } from '../../types';
import type { MintGovernanceTokenData } from './types';

export function MintGovernanceTokenForm({
  value,
  onChange,
  disabled,
  validationErrors
}: ActionFormProps<MintGovernanceTokenData>) {
  return (
    <Stack gap="3">
      <Stack gap="2">
        <FieldLabel htmlFor="recipient">Recipient</FieldLabel>
        <AddressInput
          id="recipient"
          value={value.recipient}
          onChange={(recipient) => onChange({ ...value, recipient })}
          placeholder="Recipient address (G… or C…) or name"
          disabled={disabled}
          aria-invalid={!!(validationErrors && !validationErrors.valid && validationErrors.fields?.recipient)}
          aria-describedby={
            validationErrors && !validationErrors.valid && validationErrors.fields?.recipient
              ? 'recipient-error'
              : undefined
          }
        />
        {validationErrors && !validationErrors.valid && validationErrors.fields?.recipient ? (
          <FieldHelperText id="recipient-error" tone="error">
            {validationErrors.fields.recipient}
          </FieldHelperText>
        ) : (
          <FieldHelperText>A Stellar address starting with G or C, or a name such as alice.xlm</FieldHelperText>
        )}
      </Stack>

      <Stack gap="2">
        <FieldLabel htmlFor="amount">Amount</FieldLabel>
        <Input
          id="amount"
          value={value.amount}
          onChange={(e) => onChange({ ...value, amount: e.target.value })}
          placeholder="1"
          disabled
          aria-invalid={!!(validationErrors && !validationErrors.valid && validationErrors.fields?.amount)}
          aria-describedby={
            validationErrors && !validationErrors.valid && validationErrors.fields?.amount
              ? 'amount-error'
              : 'amount-helper'
          }
        />
        {validationErrors && !validationErrors.valid && validationErrors.fields?.amount ? (
          <FieldHelperText id="amount-error" tone="error">
            {validationErrors.fields.amount}
          </FieldHelperText>
        ) : (
          <FieldHelperText id="amount-helper">
            This action mints 1 token. To mint more, use Mint membership tokens.
          </FieldHelperText>
        )}
      </Stack>
    </Stack>
  );
}

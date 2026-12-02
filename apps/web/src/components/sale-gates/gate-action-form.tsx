'use client';

import { Stack } from 'styled-system/jsx';

import { FieldHelperText, FieldLabel, Input } from '@/components/ui';
import { useOptionalDaoContext } from '@/contexts/dao-context';
import type { ActionFormProps } from '@/lib/proposal-actions/types';

import { type SaleGateDraft, SaleGateFields } from './sale-gate-fields';

/** A gate change as a proposal draft: the gate, and the pool for a pool's gate. */
export type GateActionDraft = SaleGateDraft & { poolId?: string };

/** "Who can join" inside a proposal, bound to this tribe's network and Token. */
export function DaoSaleGateFields(props: Omit<Parameters<typeof SaleGateFields>[0], 'scope'>) {
  const dao = useOptionalDaoContext();
  return (
    <SaleGateFields
      {...props}
      scope={dao ? { network: dao.daoConfig.passphrase, token: dao.daoConfig.tokenContractId } : null}
    />
  );
}

function gateActionForm(target: 'bid' | 'pool' | 'resale') {
  return function GateActionForm({ value, onChange, disabled, validationErrors }: ActionFormProps<GateActionDraft>) {
    const fields = validationErrors && !validationErrors.valid ? validationErrors.fields : undefined;
    return (
      <Stack gap="3">
        {target === 'pool' ? (
          <Stack gap="2">
            <FieldLabel htmlFor="gate-pool-id">Pool</FieldLabel>
            <Input
              id="gate-pool-id"
              value={value.poolId ?? ''}
              onChange={(event) => onChange({ ...value, poolId: event.target.value })}
              inputMode="numeric"
              disabled={disabled}
            />
            {fields?.poolId ? <FieldHelperText tone="error">{fields.poolId}</FieldHelperText> : null}
          </Stack>
        ) : null}
        <DaoSaleGateFields
          id={`gate-${target}`}
          label={
            target === 'bid' ? 'Who can bid' : target === 'pool' ? 'Who can buy from this pool' : 'Who can buy resales'
          }
          value={value}
          onChange={(gate) => onChange({ ...value, ...gate })}
          disabled={disabled}
          error={fields?.gate}
        />
        {target === 'bid' ? (
          <FieldHelperText>
            Auctions must be paused when this runs: add “Pause auctions” before it in this proposal and “Resume
            auctions” after it. The current top bidder keeps their place.
          </FieldHelperText>
        ) : (
          <FieldHelperText>
            The change applies to the next purchase. Listings and stock already in the market stay where they are.
          </FieldHelperText>
        )}
      </Stack>
    );
  };
}

export const BidGateForm = gateActionForm('bid');
export const PoolGateForm = gateActionForm('pool');
export const ResaleGateForm = gateActionForm('resale');

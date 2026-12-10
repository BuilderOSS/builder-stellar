'use client';

import { useContext } from 'react';
import { Stack } from 'styled-system/jsx';

import { FastTrackFields } from '@/components/proposal-actions/fast-track-fields';
import { SettingValuesContext } from '@/components/proposal-actions/setting-forms';
import { Callout, SegmentedControl } from '@/components/ui';
import { useOptionalDaoContext } from '@/contexts/dao-context';
import {
  DEFAULT_FAST_TRACK,
  type FastTrackConfig,
  fastTrackErrors,
  type NormalTimings,
  toContractFastTrack
} from '@/lib/fast-track';
import { useVetoer } from '@/lib/use-vetoer';

import type { ActionFormProps, ActionHandler, ProposalQueuedAction } from './types';

/**
 * Turn the supermajority fast track on, change it, or turn it off (`governor.set_fast_track`,
 * docs/designs/supermajority-fast-track.md). Applies to proposals made after this one runs; open
 * proposals keep the rule they were made with.
 */
export type FastTrackDraft = FastTrackConfig & { mode: 'on' | 'off' };

export function normalTimings(
  governor: { votingDelay: number; votingPeriod: number; queueDelay?: number } | undefined
) {
  return governor && governor.queueDelay !== undefined
    ? ({
        votingDelay: governor.votingDelay,
        votingPeriod: governor.votingPeriod,
        queueDelay: governor.queueDelay
      } satisfies NormalTimings)
    : undefined;
}

function FastTrackForm(props: ActionFormProps<FastTrackDraft>) {
  const { value, onChange, disabled, direct } = props;
  const values = useContext(SettingValuesContext);
  // Turning the fast track on by vote clears a vetoer nomination that hasn't been accepted.
  const pendingVetoer = useVetoer(useOptionalDaoContext()?.daoConfig).data?.pending ?? null;
  const clearsNomination = !direct && value.mode === 'on' && values.fastTrack?.config === null && pendingVetoer;
  const errors = props.validationErrors && !props.validationErrors.valid ? (props.validationErrors.fields ?? {}) : {};
  return (
    <Stack gap="4">
      <SegmentedControl
        label="Fast track"
        value={value.mode}
        onValueChange={(mode) => onChange({ ...value, mode: mode as FastTrackDraft['mode'] })}
        options={[
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' }
        ]}
        disabled={disabled}
      />
      {value.mode === 'on' ? (
        <FastTrackFields
          id="set-fast-track"
          value={value}
          onChange={(config) => onChange({ ...config, mode: 'on' })}
          errors={errors}
          normal={normalTimings(values.governor)}
          disabled={disabled}
        />
      ) : null}
      {clearsNomination ? (
        <Callout
          variant="warning"
          title="Turning it on clears the pending vetoer nomination"
          description="The vetoer named by vote hasn’t accepted yet. When this proposal runs, that nomination ends, and a new vote must name a vetoer again."
        />
      ) : null}
      {value.mode === 'on' ? null : (
        <Callout
          title="Every proposal takes the full voting and queue times"
          description="Proposals already open keep the rule they were made with: an urgent one still needs its threshold. Vetoing by vote then needs a simple majority, except from proposals made while it was on."
        />
      )}
    </Stack>
  );
}

const number = (value: unknown, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/** The draft from a queued action (or a restored draft), field by field. */
export function fastTrackDraftFrom(action: Partial<ProposalQueuedAction> | Partial<FastTrackDraft>): FastTrackDraft {
  const source = action as Record<string, unknown>;
  return {
    mode: source.mode === 'off' ? 'off' : 'on',
    thresholdBps: number(source.thresholdBps, DEFAULT_FAST_TRACK.thresholdBps),
    votingDelay: number(source.votingDelay, DEFAULT_FAST_TRACK.votingDelay),
    votingPeriod: number(source.votingPeriod, DEFAULT_FAST_TRACK.votingPeriod),
    queueDelay: number(source.queueDelay, DEFAULT_FAST_TRACK.queueDelay),
    earlyDecision: source.earlyDecision === true || source.earlyDecision === 'true'
  };
}

export const setFastTrackHandler: ActionHandler<FastTrackDraft> = {
  type: 'set-fast-track',
  label: 'Change the fast track',
  description: 'Let urgent proposals pass within hours when enough of all votes are For',
  group: 'Rules',
  FormComponent: FastTrackForm,
  getDefaultValues: () => ({ ...DEFAULT_FAST_TRACK, mode: 'on' }),
  validate: (data) => {
    if (data.mode === 'off') return { valid: true };
    const fields = fastTrackErrors(data);
    const first = Object.values(fields)[0];
    return first ? { valid: false, message: first, fields } : { valid: true };
  },
  serialize: (data) => ({
    id: crypto.randomUUID(),
    type: 'set-fast-track',
    recipient: '',
    amount: '',
    mode: data.mode,
    thresholdBps: data.thresholdBps,
    votingDelay: data.votingDelay,
    votingPeriod: data.votingPeriod,
    queueDelay: data.queueDelay,
    earlyDecision: data.earlyDecision
  }),
  deserialize: (action) => fastTrackDraftFrom(action),
  buildCallVector: (data, context) => ({
    target: context.governorContractId,
    function: 'set_fast_track',
    args: [data.mode === 'off' ? null : toContractFastTrack(data)]
  })
};

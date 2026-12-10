'use client';

import { Stack } from 'styled-system/jsx';

import { PercentageInput } from '@/components/admin/percentage-input';
import { Callout, Checkbox, DurationInput, FieldHelperText, Text } from '@/components/ui';
import { formatDuration } from '@/lib/duration';
import {
  effectiveFastTrack,
  FAST_TRACK_WARN_BELOW_BPS,
  type FastTrackConfig,
  type NormalTimings,
  percentOfVotes
} from '@/lib/fast-track';

const long = (seconds: number) => formatDuration(seconds, { style: 'long' });

/**
 * The fast track's values: the threshold, the urgent timings and early decision. Shared by the
 * `set-fast-track` proposal action, the create flow and launch setup. With the tribe's normal
 * timings it shows the values proposals will use, since each fast timing is capped at its normal one.
 */
export function FastTrackFields({
  id,
  value,
  onChange,
  errors = {},
  normal,
  disabled
}: {
  id: string;
  value: FastTrackConfig;
  onChange: (value: FastTrackConfig) => void;
  errors?: Partial<Record<keyof FastTrackConfig, string>>;
  normal?: NormalTimings;
  disabled?: boolean;
}) {
  const set = (patch: Partial<FastTrackConfig>) => onChange({ ...value, ...patch });
  const effective = effectiveFastTrack(value, normal);
  const capped = (['votingDelay', 'votingPeriod', 'queueDelay'] as const).filter(
    (key) => effective[key] !== value[key]
  );
  return (
    <Stack gap="4">
      <Stack gap="1">
        <PercentageInput
          id={`${id}-threshold`}
          label="For votes needed"
          value={String(value.thresholdBps)}
          disabled={disabled}
          min={50.01}
          showSummary={false}
          error={errors.thresholdBps}
          rangeMessage="Enter more than 50% and at most 100%."
          helperAsTooltip
          helperText="Share of all votes, not only of votes cast, that must vote For. Members who don't vote count against it. More than 50%."
          onChange={(bps) => set({ thresholdBps: bps })}
        />
        {!errors.thresholdBps && value.thresholdBps < FAST_TRACK_WARN_BELOW_BPS ? (
          <Callout
            variant="warning"
            title="Below two thirds of all votes"
            description="A smaller group can pass proposals within hours. Most tribes choose 75% or more."
          />
        ) : null}
      </Stack>
      <Stack gap="1">
        <DurationInput
          id={`${id}-voting-delay`}
          label="Wait before an urgent vote opens"
          value={value.votingDelay}
          disabled={disabled}
          invalid={Boolean(errors.votingDelay)}
          helperAsTooltip
          helperText="Notice members get before voting on an urgent proposal opens. Between 5 minutes and 30 days."
          onChange={(votingDelay) => set({ votingDelay })}
        />
        {errors.votingDelay ? <FieldHelperText tone="error">{errors.votingDelay}</FieldHelperText> : null}
      </Stack>
      <Stack gap="1">
        <DurationInput
          id={`${id}-voting-period`}
          label="How long an urgent vote stays open"
          value={value.votingPeriod}
          disabled={disabled}
          invalid={Boolean(errors.votingPeriod)}
          helperAsTooltip
          helperText="Between 5 minutes and 30 days. An urgent proposal that hasn't reached the threshold by then doesn't pass."
          onChange={(votingPeriod) => set({ votingPeriod })}
        />
        {errors.votingPeriod ? <FieldHelperText tone="error">{errors.votingPeriod}</FieldHelperText> : null}
      </Stack>
      <Stack gap="1">
        <DurationInput
          id={`${id}-queue-delay`}
          label="Safety delay after reaching the threshold"
          value={value.queueDelay}
          disabled={disabled}
          invalid={Boolean(errors.queueDelay)}
          helperAsTooltip
          helperText="How long a proposal that reached the threshold waits after it's queued. Between 1 hour and 30 days."
          onChange={(queueDelay) => set({ queueDelay })}
        />
        {errors.queueDelay ? <FieldHelperText tone="error">{errors.queueDelay}</FieldHelperText> : null}
      </Stack>
      <Checkbox
        label="Let normal proposals pass early when they reach the threshold"
        description="Voting then closes as soon as a proposal reaches it, before its usual end."
        checked={value.earlyDecision}
        disabled={disabled}
        onCheckedChange={(earlyDecision) => set({ earlyDecision })}
      />
      {capped.length ? (
        <Callout
          title="Some values are capped by the normal timings"
          description={`Fast is never slower than normal. Proposals will use: wait ${long(effective.votingDelay)}, vote ${long(effective.votingPeriod)}, safety delay ${long(effective.queueDelay)}.`}
        />
      ) : null}
    </Stack>
  );
}

/**
 * What the fast track does, for summaries. An urgent proposal passes only when For reaches the
 * threshold; a normal one passes early at the threshold only with early decision on.
 */
export function fastTrackSummary(config: FastTrackConfig) {
  const pct = percentOfVotes(config.thresholdBps);
  const normal = config.earlyDecision
    ? ` Normal proposals that reach ${pct} pass early too.`
    : ' Normal proposals keep the full timings.';
  return `Urgent proposals need ${pct} of all votes For to pass. Voting opens ${long(config.votingDelay)} after one is made and stays open ${long(config.votingPeriod)}; a passed one waits ${long(config.queueDelay)} before it can run.${normal}`;
}

export function FastTrackSummaryText({ config }: { config: FastTrackConfig | null }) {
  return (
    <Text size="sm">
      {config ? fastTrackSummary(config) : 'Off: every proposal takes the full voting and queue times.'}
    </Text>
  );
}

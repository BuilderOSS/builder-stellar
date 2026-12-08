'use client';

import { Stack } from 'styled-system/jsx';

import { Switch, Text } from '@/components/ui';
import { formatDuration } from '@/lib/duration';
import { type FastTrackConfig, percentOfVotes } from '@/lib/fast-track';

const long = (seconds: number) => formatDuration(seconds, { style: 'long' });

/** What an urgent proposal needs and when it runs, in plain words (design §7, composer). */
export function urgentTerms(fast: FastTrackConfig) {
  return `This proposal passes only if members holding ${percentOfVotes(fast.thresholdBps)} of all votes vote For, and For and Abstain together meet the quorum. Voting opens in ${long(fast.votingDelay)} and closes ${long(fast.votingPeriod)} later.`;
}

/**
 * The composer's "Make this urgent" choice, shown only when the tribe's fast track is on. `fast` is
 * the fast track as proposals made now use it (`fast_track_effective`). A proposal that vetoes
 * another or names a vetoer must be urgent while the fast track is on (`locked`): a normal one could pass and then
 * fail at execution (`VetoBelowThreshold`).
 */
export function UrgentChoice({
  fast,
  urgent,
  locked,
  disabled,
  onChange
}: {
  fast: FastTrackConfig;
  urgent: boolean;
  locked: boolean;
  disabled?: boolean;
  onChange: (urgent: boolean) => void;
}) {
  return (
    <Stack gap="1">
      <Switch
        label="Make this urgent"
        description={urgentTerms(fast)}
        checked={urgent || locked}
        disabled={disabled || locked}
        onCheckedChange={onChange}
      />
      <Text size="sm">Fast track: a supermajority proposal (DAO).</Text>
      {locked ? (
        <Text size="sm">
          A proposal that cancels another or names a vetoer is always urgent while the fast track is on: it runs only if
          it reaches the threshold.
        </Text>
      ) : null}
    </Stack>
  );
}

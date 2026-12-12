'use client';

import { fastTrackSummary } from '@/components/proposal-actions/fast-track-fields';
import { Button, ButtonLink } from '@/components/ui';
import { useDaoContext } from '@/contexts/dao-context';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { daoAdminRoute } from '@/lib/dao-routes';
import { FAST_TRACK_WARN_BELOW_BPS } from '@/lib/fast-track';
import { useFastTrack } from '@/lib/use-fast-track';

import { LaunchStepRow } from './launch-step-row';

/**
 * Setup: the supermajority fast track (docs/designs/supermajority-fast-track.md). The create flow
 * sets it with the tribe, so this is a review, never a step that blocks launch: off is a complete
 * answer, and the launch admin can change it directly in Voting rules until launch.
 */
export function SetupFastTrack({ config }: { config: DaoNetworkConfig }) {
  const { routeId } = useDaoContext();
  const fastTrack = useFastTrack(config);
  // An older Governor has no fast track: nothing to review.
  if (fastTrack.data === null) return null;
  const set = fastTrack.data?.config ?? null;
  const loading = fastTrack.data === undefined && !fastTrack.error;
  const detail = fastTrack.error
    ? 'The fast track could not be read.'
    : loading
      ? 'Reading the fast track.'
      : set
        ? `On. ${fastTrackSummary(fastTrack.data!.effective ?? set)}`
        : 'Off: every proposal takes the full voting and queue times.';
  const caution =
    set && set.thresholdBps < FAST_TRACK_WARN_BELOW_BPS
      ? 'Below two thirds of all votes: a smaller group can pass proposals within hours.'
      : set
        ? 'Founder tokens count in the total: if few members vote, the threshold may never be reached.'
        : undefined;
  return (
    <LaunchStepRow
      status={loading ? 'loading' : 'done'}
      title="Fast track"
      detail={detail}
      caution={caution}
      action={
        fastTrack.error && fastTrack.data === undefined ? (
          <Button size="sm" variant="ghost" onClick={() => void fastTrack.mutate()}>
            Try again
          </Button>
        ) : loading ? null : (
          <ButtonLink href={daoAdminRoute(routeId, '/governance')} variant="ghost" size="sm">
            {set ? 'Edit' : 'Turn on'}
          </ButtonLink>
        )
      }
    />
  );
}

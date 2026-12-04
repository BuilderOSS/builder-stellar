'use client';

import { Text } from '@/components/ui';
import { useDeadlineClock } from '@/hooks/use-deadline-clock';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { formatDuration } from '@/lib/duration';
import { formatClaimDate } from '@/lib/minter/display';
import { nqgEpochLines } from '@/lib/nqg';
import { useNqgEpochs, useVoteSource } from '@/lib/vote-source';

/** "3 days", "5 hours": one unit is enough for how old a round is. */
const age = (seconds: number) => formatDuration(seconds, { style: 'long', maxUnits: 1 });

/**
 * For a tribe that votes with NQG scores: which NQG round counts now and how long ago it was copied
 * in, and when a copy in progress can count (docs/designs/nqg-compatibility.md §9). Renders nothing
 * for another vote source or while the adapter is being read. `adapter` skips the Governor read when
 * the caller already knows the vote source. `copyInProgress={false}` leaves out the line about a copy in
 * progress, where the "Bring in scores" action next to it already says where that copy stands.
 */
export function NqgEpochNote({
  config,
  adapter,
  copyInProgress = true
}: {
  config: Pick<DaoNetworkConfig, 'governorContractId' | 'tokenContractId' | 'rpcUrl' | 'passphrase'>;
  adapter?: string | null;
  copyInProgress?: boolean;
}) {
  const { voteSource } = useVoteSource(adapter === undefined ? config : { ...config, governorContractId: '' });
  const address = adapter !== undefined ? adapter : voteSource && !voteSource.isToken ? voteSource.address : null;
  const { data } = useNqgEpochs(config, address);
  // Re-renders when a waiting copy's time comes, so the line changes without a reload.
  const now = useDeadlineClock(data?.pending?.activatesAt ?? null);
  if (!data) return null;
  return (
    <div>
      {nqgEpochLines(copyInProgress ? data : { ...data, pending: null }, now, age, formatClaimDate).map((line) => (
        <Text key={line} size="sm" color="ink.muted">
          {line}
        </Text>
      ))}
    </div>
  );
}

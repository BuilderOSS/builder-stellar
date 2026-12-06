'use client';
import { css } from 'styled-system/css';
import { Stack } from 'styled-system/jsx';

import { Address, Badge, Button, Card, Heading, Skeleton, Text } from '@/components/ui';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { formatDuration } from '@/lib/duration';
import { nqgWaitPhrase } from '@/lib/nqg';
import { useNqgAdapter, useVoteSource } from '@/lib/vote-source';

import { NqgScoresAction } from '../launch/nqg-scores-action';
import { NqgEpochNote } from './nqg-epoch-note';

/**
 * Where the tribe's voting power comes from (docs/designs/governance-adapter.md). Read from the
 * Governor; fixed when the tribe was created. An NQG tribe can bring in each new NQG round here.
 */
export function VoteSourceCard({ config }: { config: DaoNetworkConfig }) {
  // The Governor's answer, not the token default `voteSource` holds until then: an NQG tribe is never
  // described as token-weighted while it loads.
  const { data: voteSource, error } = useVoteSource(config);
  const adapter = useNqgAdapter(config, voteSource && !voteSource.isToken ? voteSource.address : null);
  const nqg = adapter.data ?? null;
  // Still finding out whether the source is an NQG adapter: don't describe it as another kind yet.
  const loading = !voteSource || (!voteSource.isToken && adapter.data === undefined && !adapter.error);
  if (loading && !error) {
    return (
      <Card p="5" role="status" aria-busy="true">
        <Stack gap="2">
          <span className="sr-only">Loading how votes are counted</span>
          <Heading size="heading">How votes are counted</Heading>
          <Skeleton className={css({ height: '4', maxW: '28rem' })} />
          <Skeleton className={css({ height: '4', maxW: '20rem' })} />
        </Stack>
      </Card>
    );
  }
  if (!voteSource) {
    return error ? (
      <Card p="5">
        <Stack gap="2">
          <Heading size="heading">How votes are counted</Heading>
          <Text size="sm">The vote source couldn&apos;t be read right now. Try again in a moment.</Text>
        </Stack>
      </Card>
    ) : null;
  }
  return (
    <Card p="5">
      <Stack gap="2">
        <div>
          <Badge tone="outline">Fixed at creation</Badge>
        </div>
        <Heading size="heading">How votes are counted</Heading>
        {voteSource.isToken ? (
          <Text size="sm">Token-weighted: each membership is one vote, and members can delegate their votes.</Text>
        ) : nqg ? (
          <>
            <Text size="sm">
              Neural Quorum Governance: each member&apos;s voting power is their NQG score, copied in one round at a
              time. A new round counts {nqgWaitPhrase(nqg.activationDelay, (t) => formatDuration(t, { style: 'long' }))}
              , and a proposal always uses the round that counted when it was made. A vote can switch to another NQG
              contract or change the wait.
            </Text>
            <NqgEpochNote config={config} adapter={voteSource.address} copyInProgress={false} />
            <Address value={nqg.source} label="NQG contract" />
            <Address value={voteSource.address} label="Vote source" />
            {config.tokenContractId ? (
              <NqgScoresAction
                mode="manage"
                config={config}
                token={config.tokenContractId}
                adapter={voteSource.address}
                nqgSource={nqg.source}
                onSynced={() => void adapter.mutate()}
              />
            ) : null}
          </>
        ) : adapter.error ? (
          // Not known to be NQG or not: say so, rather than describe an NQG tribe as another source.
          <>
            <Text size="sm">This vote source&apos;s details couldn&apos;t be read right now.</Text>
            <Address value={voteSource.address} label="Vote source" />
            <div>
              <Button
                variant="secondary"
                size="sm"
                loading={adapter.isValidating}
                onClick={() => void adapter.mutate()}
              >
                Try again
              </Button>
            </div>
          </>
        ) : (
          <>
            <Text size="sm">
              Voting power comes from an approved vote source, not from memberships. Delegating a membership
              doesn&apos;t move votes here.
              {voteSource.decimals > 0 ? ` Votes have ${voteSource.decimals} decimal places.` : ''}
            </Text>
            <Address value={voteSource.address} label="Vote source" />
          </>
        )}
      </Stack>
    </Card>
  );
}

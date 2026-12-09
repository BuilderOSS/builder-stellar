'use client';

import { contract } from '@stellar/stellar-sdk';
import { Stack } from 'styled-system/jsx';
import useSWR from 'swr';

import type { ProposalListResponse } from '@/components/proposal/types';
import { fastTrackSummary, FastTrackSummaryText } from '@/components/proposal-actions/fast-track-fields';
import { Badge, Callout, Card, Heading, Text } from '@/components/ui';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { highestForShareBps, percentOfVotes } from '@/lib/fast-track';
import { useFastTrack } from '@/lib/use-fast-track';
import { useVoteSource } from '@/lib/vote-source';

/** How many recent proposals the turnout hint looks at. */
const RECENT = 10;

/** Today's voting supply of the tribe's vote source (token or adapter): `voting_supply_at_previous_ledger`. */
async function fetchSupply([, address, rpcUrl, passphrase]: readonly [string, string, string, string]) {
  const source = await contract.Client.from({
    contractId: address,
    rpcUrl,
    networkPassphrase: passphrase,
    allowHttp: rpcUrl.startsWith('http://')
  });
  const tx = await (
    source as unknown as { voting_supply_at_previous_ledger: () => Promise<{ result: bigint }> }
  ).voting_supply_at_previous_ledger();
  return BigInt(tx.result);
}

async function fetchRecent(url: string) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error('Proposals did not load.');
  return ((await response.json()) as ProposalListResponse).items;
}

/**
 * Manage → Voting rules: the tribe's fast track (docs/designs/supermajority-fast-track.md), the
 * values proposals use now (each timing capped at the normal one), and a turnout hint: the best For
 * share of the voting supply over the last ten proposals, next to the threshold. Changing it is the
 * `set-fast-track` setting beside this card.
 */
export function FastTrackCard({ config, daoId }: { config: DaoNetworkConfig; daoId: string }) {
  const { data: state, error } = useFastTrack(config);
  const voteSource = useVoteSource(config).voteSource;
  const on = Boolean(state?.config);
  const supply = useSWR(
    on && voteSource ? (['vote-source-supply', voteSource.address, config.rpcUrl, config.passphrase] as const) : null,
    fetchSupply
  );
  const recent = useSWR(on ? `/api/dao/${encodeURIComponent(daoId)}/proposals?limit=${RECENT}` : null, fetchRecent);

  if (state === null)
    return (
      <Card p="5">
        <Stack gap="2">
          <Heading size="heading">Fast track</Heading>
          <Text size="sm">This tribe’s Governor release has no fast track. Upgrade the Governor to add it.</Text>
        </Stack>
      </Card>
    );
  if (!state)
    return error ? (
      <Card p="5">
        <Stack gap="2">
          <Heading size="heading">Fast track</Heading>
          <Text size="sm">The fast track couldn’t be read right now. Try again in a moment.</Text>
        </Stack>
      </Card>
    ) : (
      <Card p="5">
        <Stack gap="2">
          <Heading size="heading">Fast track</Heading>
          <Text size="sm" tone="muted">
            Reading the fast track…
          </Text>
        </Stack>
      </Card>
    );

  const config_ = state.config;
  const effective = state.effective;
  const capped =
    config_ &&
    effective &&
    (effective.votingDelay !== config_.votingDelay ||
      effective.votingPeriod !== config_.votingPeriod ||
      effective.queueDelay !== config_.queueDelay);
  const voted = (recent.data ?? []).filter((item) => item.voteTotals).map((item) => item.voteTotals!.forVotes);
  const best = supply.data !== undefined ? highestForShareBps(voted, supply.data) : null;

  return (
    <Card p="5">
      <Stack gap="3">
        <div>
          <Badge tone={config_ ? 'live' : 'neutral'}>{config_ ? 'On' : 'Off'}</Badge>
        </div>
        <Heading size="heading">Fast track</Heading>
        <Text size="sm">
          Urgent proposals can pass within hours when enough of all votes are For. A supermajority rule.
        </Text>
        <FastTrackSummaryText config={config_} />
        {capped && effective ? (
          <Text size="sm">Capped by the normal timings, proposals use these values: {fastTrackSummary(effective)}</Text>
        ) : null}
        {config_ ? (
          best !== null ? (
            <Callout
              variant={best < config_.thresholdBps ? 'warning' : undefined}
              title={`Best For turnout in the last ${voted.length === 1 ? 'proposal' : `${voted.length} proposals`}: about ${percentOfVotes(best)} of all votes`}
              description={
                best < config_.thresholdBps
                  ? `No recent proposal reached the ${percentOfVotes(config_.thresholdBps)} threshold. Members who don’t vote count against it, so urgent proposals and vetoing by vote may be out of reach. Measured against today’s votes.`
                  : `The ${percentOfVotes(config_.thresholdBps)} threshold has been reached before. Measured against today’s votes.`
              }
            />
          ) : recent.data && !voted.length ? (
            <Text size="sm">No proposal has been voted on yet, so turnout can’t be estimated.</Text>
          ) : null
        ) : null}
      </Stack>
    </Card>
  );
}

'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { HStack } from 'styled-system/jsx';

import { Button, ButtonLink, Callout, FieldHelperText } from '@/components/ui';
import { useDaoContext } from '@/contexts/dao-context';
import { daoRoute } from '@/lib/dao-routes';
import { membershipChange } from '@/lib/nqg';
import { ACTION_SOURCES } from '@/lib/proposal-actions/action-request';
import { restageNqgRoundHandler } from '@/lib/proposal-actions/nqg-actions';
import { useProposeAction } from '@/lib/proposal-actions/use-propose-action';
import { getProposalActionSummary } from '@/lib/proposal-call';
import { ProposalState } from '@/lib/proposal-state';
import { useNqgAdapterAddress, useNqgEpochs, useVoteSource } from '@/lib/vote-source';

/** States in which the proposal's actions never run. */
const NEVER_RUNS = new Set<ProposalState>([ProposalState.Defeated, ProposalState.Canceled, ProposalState.Expired]);

/** The notice's words, by what the proposal does and whether it has run. Null when there is nothing to say. */
export function nqgResyncCopy(change: 'now' | 'later' | null, state: ProposalState | undefined) {
  if (!change || (state !== undefined && NEVER_RUNS.has(state))) return null;
  const ran = state === ProposalState.Executed;
  const title =
    change === 'now'
      ? ran
        ? 'This proposal changed who holds a membership. Bring in NQG scores again.'
        : 'This proposal changes who holds a membership. Bring in NQG scores again once it runs.'
      : ran
        ? 'This proposal opened a way to join. Bring in NQG scores again as people join.'
        : 'This proposal opens a way to join. Bring in NQG scores again as people join.';
  const description =
    'A new member gets voting power only from the next copy of NQG scores. A member who leaves loses their voting power immediately, but their score still counts toward quorum until that copy. Anyone can bring in a new NQG round from Voting rules. To give new members voting power sooner, copying the current round again takes its own proposal.';
  return { title, description };
}

/**
 * On a proposal that mints, moves or recalls memberships, or opens a claim list or a sale, in a tribe
 * that votes with NQG scores: voting power follows the change only once scores are copied in again
 * (docs/designs/nqg-compatibility.md §6), so this says so and links to the in-app sync on Voting rules.
 */
export function NqgResyncNotice({
  targets,
  functions,
  state
}: {
  targets: string[];
  functions: string[];
  state: ProposalState | undefined;
}) {
  const { routeId, daoConfig } = useDaoContext();
  const router = useRouter();
  const copy = nqgResyncCopy(membershipChange(targets, functions, daoConfig), state);
  const { voteSource } = useVoteSource(daoConfig);
  // Read only for a proposal that needs the notice; confirms the vote source is an NQG adapter.
  const nqg = useNqgEpochs(daoConfig, copy && voteSource && !voteSource.isToken ? voteSource.address : null).data;
  const adapter = useNqgAdapterAddress(daoConfig);
  const { propose, canPropose } = useProposeAction();
  const [problem, setProblem] = useState('');
  if (!copy || !nqg) return null;

  const composer = daoRoute(routeId, 'proposals/create');
  function proposeRestage() {
    const config = { ...daoConfig, nqgAdapterContractId: adapter };
    const action = restageNqgRoundHandler.serialize({}, { config, session: { address: null, kit: null } });
    const result = propose(
      { actions: [action], source: ACTION_SOURCES.composer, note: `${getProposalActionSummary(action)}.` },
      { onAdded: () => router.push(composer) }
    );
    if (result.outcome === 'added') setProblem('');
    else if (result.outcome === 'invalid') setProblem(result.message);
  }

  return (
    <Callout title={copy.title} description={copy.description}>
      <HStack gap="2" flexWrap="wrap">
        <ButtonLink href={daoRoute(routeId, 'admin/governance')} variant="secondary" size="sm">
          Go to Voting rules
        </ButtonLink>
        {adapter && canPropose ? (
          <Button variant="secondary" size="sm" onClick={proposeRestage}>
            Propose copying the round again
          </Button>
        ) : null}
      </HStack>
      {problem ? <FieldHelperText tone="error">{problem}</FieldHelperText> : null}
    </Callout>
  );
}

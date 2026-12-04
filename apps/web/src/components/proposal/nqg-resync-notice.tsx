'use client';

import { ButtonLink, Callout } from '@/components/ui';
import { useDaoContext } from '@/contexts/dao-context';
import { daoRoute } from '@/lib/dao-routes';
import { membershipChange } from '@/lib/nqg';
import { ProposalState } from '@/lib/proposal-state';
import { useNqgEpochs, useVoteSource } from '@/lib/vote-source';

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
    'A new member gets voting power only from the next copy of NQG scores. A member who leaves loses their voting power immediately, but their score still counts toward quorum until that copy. Anyone can bring in a new NQG round from Voting rules. Copying the current round again takes its own proposal, which this app doesn’t prepare yet.';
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
  const copy = nqgResyncCopy(membershipChange(targets, functions, daoConfig), state);
  const { voteSource } = useVoteSource(daoConfig);
  // Read only for a proposal that needs the notice; confirms the vote source is an NQG adapter.
  const nqg = useNqgEpochs(daoConfig, copy && voteSource && !voteSource.isToken ? voteSource.address : null).data;
  if (!copy || !nqg) return null;
  return (
    <Callout title={copy.title} description={copy.description}>
      <div>
        <ButtonLink href={daoRoute(routeId, 'admin/governance')} variant="secondary" size="sm">
          Go to Voting rules
        </ButtonLink>
      </div>
    </Callout>
  );
}

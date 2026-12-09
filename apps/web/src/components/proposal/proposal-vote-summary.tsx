import { CircleCheck, CircleDashed } from 'lucide-react';
import { css, cx } from 'styled-system/css';

import { GlossaryTerm } from '@/components/help/glossary';
import { Avatar, VoteTally } from '@/components/ui';
import { formatVoteCount, votesWord } from '@/lib/vote-format';

type ProposalVoteSummaryProps = {
  totals: { for: string; against: string; abstain: string };
  quorumVotes: string | null;
  /** Most recent voters, newest first (for the avatar row). */
  voters?: string[];
  viewer?: string;
  /** Play the "your vote lands" moment once, right after this wallet votes. */
  celebrateViewer?: boolean;
  /** Where voting stands: before it opens, while it's open, or after it closed. */
  phase?: 'upcoming' | 'open' | 'closed';
  /** Decimal places of the tribe's votes: 9 for NQG scores, 0 (the default) for token votes. */
  voteDecimals?: number;
  /**
   * Its fast-track record: the For votes it needs to pass early, and whether it is urgent (then it
   * passes only at them, whatever the majority). Null for a proposal without one.
   */
  fastTrack?: { fastVotes: string; urgent: boolean } | null;
};

const wrap = css({ display: 'grid', gap: '4' });
const statusList = css({ display: 'grid', gap: '2', listStyle: 'none', m: '0', p: '0' });
const status = css({
  display: 'flex',
  alignItems: 'center',
  gap: '2',
  textStyle: 'caption',
  fontSize: '0.875rem',
  color: 'ink.muted',
  '& > svg': { width: '4', height: '4', flexShrink: '0' },
  '&[data-met] > svg': { color: 'success' }
});
const votersRow = css({
  display: 'flex',
  alignItems: 'center',
  '& > *:not(:first-child)': { ml: '-1.5' },
  '& > *': { boxShadow: '0 0 0 2px token(colors.surface)' }
});
const land = css({
  animation: 'voteLand 420ms token(easings.out) both',
  '@media (prefers-reduced-motion: reduce)': { animation: 'fadeIn 150ms linear both' }
});

function toBigInt(value: string) {
  try {
    return BigInt(value);
  } catch {
    return 0n;
  }
}

function quorumLine(
  quorum: bigint | null,
  participation: bigint,
  met: boolean,
  phase: 'upcoming' | 'open' | 'closed',
  decimals: number
) {
  if (quorum === null) return 'Quorum unavailable';
  const format = (value: bigint) => formatVoteCount(value, decimals);
  // "5 votes, 1 needed": "(5 of 1)" read backwards (BUG-CAP-10).
  if (met)
    return `Quorum reached: ${format(participation)} ${votesWord(format(participation))}, ${format(quorum)} needed`;
  const missing = quorum > participation ? quorum - participation : 0n;
  const votes = votesWord(format(missing));
  if (phase === 'upcoming')
    return `Needs ${format(quorum)} For or Abstain ${votesWord(format(quorum))} to reach quorum`;
  if (phase === 'closed') return `Missed quorum by ${format(missing)} ${votes}`;
  return `${format(missing)} more For or Abstain ${votes} to reach quorum`;
}

/**
 * The split, the quorum line and whether it would pass, in words.
 * Quorum counts For and Abstain; passing needs more For than Against.
 */
/** The fast-track line: how far For is from the threshold, and why there is no tick when it has reached it. */
export function fastTrackLine({
  forVotes,
  fastVotes,
  urgent,
  closed,
  met,
  waitingForQuorum
}: {
  forVotes: string;
  fastVotes: string;
  urgent: boolean;
  closed: boolean;
  met: boolean;
  waitingForQuorum: boolean;
}) {
  const needed = `For: ${forVotes} of ${fastVotes} ${votesWord(fastVotes)} needed`;
  const kind = urgent ? ' (urgent)' : ' to pass early';
  if (closed) return `${needed}${kind}: ${met ? 'reached' : 'not reached'}`;
  if (waitingForQuorum) return `${needed}${kind}: reached, waiting for the quorum`;
  return urgent ? `${needed} to pass (urgent)` : `${needed} to pass early`;
}

export function ProposalVoteSummary({
  totals,
  quorumVotes,
  voters = [],
  viewer,
  celebrateViewer,
  phase = 'open',
  voteDecimals = 0,
  fastTrack = null
}: ProposalVoteSummaryProps) {
  const forVotes = toBigInt(totals.for);
  const againstVotes = toBigInt(totals.against);
  const abstainVotes = toBigInt(totals.abstain);
  const quorum = quorumVotes === null ? null : toBigInt(quorumVotes);
  const participation = forVotes + abstainVotes;
  const quorumMet = quorum !== null && quorum > 0n && participation >= quorum;
  const approvalMet = forVotes > againstVotes;
  const fastVotes = fastTrack ? toBigInt(fastTrack.fastVotes) : null;
  // As the Governor decides it: For at the threshold and For + Abstain at the quorum (GOV-08).
  const fastMet =
    fastVotes !== null && fastVotes > 0n && forVotes >= fastVotes && (quorum === null || participation >= quorum);
  const format = (value: bigint) => formatVoteCount(value, voteDecimals);
  const shownVoters = voters.slice(0, 8);

  return (
    <div className={wrap}>
      <VoteTally
        forVotes={forVotes}
        againstVotes={againstVotes}
        abstainVotes={abstainVotes}
        quorum={quorum && quorum > 0n ? quorum : null}
        formatValue={(value) => formatVoteCount(value, voteDecimals)}
      />
      <ul className={statusList}>
        <li className={status} data-met={quorumMet ? '' : undefined}>
          {quorumMet ? <CircleCheck aria-hidden="true" /> : <CircleDashed aria-hidden="true" />}
          {quorumLine(quorum, participation, quorumMet, phase, voteDecimals)}
          <GlossaryTerm term="quorum" />
        </li>
        {fastTrack?.urgent ? null : (
          <li className={status} data-met={approvalMet ? '' : undefined}>
            {approvalMet ? <CircleCheck aria-hidden="true" /> : <CircleDashed aria-hidden="true" />}
            {approvalMet
              ? 'More For than Against'
              : phase === 'closed'
                ? 'Not more For than Against'
                : 'Needs more For than Against votes'}
          </li>
        )}
        {fastVotes !== null ? (
          <li className={status} data-met={fastMet ? '' : undefined}>
            {fastMet ? <CircleCheck aria-hidden="true" /> : <CircleDashed aria-hidden="true" />}
            {/* Counts, not shares: the voting supply at the snapshot isn't indexed, fast_votes is. */}
            {fastTrackLine({
              forVotes: format(forVotes),
              fastVotes: format(fastVotes),
              urgent: Boolean(fastTrack?.urgent),
              closed: phase === 'closed',
              met: fastMet,
              // For reached the threshold, but For + Abstain hasn't reached the quorum yet.
              waitingForQuorum: !fastMet && forVotes >= fastVotes && fastVotes > 0n
            })}
          </li>
        ) : null}
      </ul>
      {shownVoters.length ? (
        <div className={votersRow} aria-label={`${voters.length} members voted`}>
          {shownVoters.map((address) => {
            const isViewer = Boolean(viewer && address === viewer);
            return (
              <span key={address} className={cx(isViewer && celebrateViewer ? land : undefined)}>
                <Avatar address={address} size="sm" yours={isViewer} />
              </span>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

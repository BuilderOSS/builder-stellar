import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ProposalVoteSummary } from './proposal-vote-summary';

describe('ProposalVoteSummary quorum line', () => {
  beforeEach(() => vi.stubGlobal('React', React));

  it('says how many votes there are and how many are needed (BUG-CAP-10)', () => {
    const html = renderToStaticMarkup(
      <ProposalVoteSummary totals={{ for: '5', against: '0', abstain: '0' }} quorumVotes="1" />
    );
    expect(html).toContain('Quorum reached: 5 votes, 1 needed');
    expect(html).not.toContain('(5 of 1)');
  });

  it('uses the singular for one vote', () => {
    const html = renderToStaticMarkup(
      <ProposalVoteSummary totals={{ for: '1', against: '0', abstain: '0' }} quorumVotes="1" />
    );
    expect(html).toContain('Quorum reached: 1 vote, 1 needed');
  });

  it('shows NQG scores in score units, not the vote source’s raw units', () => {
    const html = renderToStaticMarkup(
      <ProposalVoteSummary
        totals={{ for: '359200000000', against: '0', abstain: '0' }}
        quorumVotes="48120000000"
        voteDecimals={9}
        phase="closed"
      />
    );
    expect(html).toContain('Quorum reached: 359.2 votes, 48.12 needed');
    expect(html).not.toContain('359,200,000,000');
  });

  it('says how far a closed NQG vote missed quorum, in score units', () => {
    const html = renderToStaticMarkup(
      <ProposalVoteSummary
        totals={{ for: '1000000000', against: '0', abstain: '0' }}
        quorumVotes="2000000000"
        voteDecimals={9}
        phase="closed"
      />
    );
    expect(html).toContain('Missed quorum by 1 vote');
  });
});

describe('ProposalVoteSummary fast track', () => {
  beforeEach(() => vi.stubGlobal('React', React));

  it('shows progress towards passing early, beside the majority', () => {
    const html = renderToStaticMarkup(
      <ProposalVoteSummary
        totals={{ for: '5', against: '1', abstain: '0' }}
        quorumVotes="1"
        fastTrack={{ fastVotes: '8', urgent: false }}
      />
    );
    expect(html).toContain('For: 5 of 8 votes needed to pass early');
    expect(html).toContain('More For than Against');
  });

  it('drops the majority line for an urgent proposal: only the threshold counts', () => {
    const html = renderToStaticMarkup(
      <ProposalVoteSummary
        totals={{ for: '5', against: '1', abstain: '0' }}
        quorumVotes="1"
        fastTrack={{ fastVotes: '8', urgent: true }}
        phase="closed"
      />
    );
    // Closed: the line says whether it reached the threshold, not what it still needs.
    expect(html).toContain('For: 5 of 8 votes needed (urgent): not reached');
    expect(html).not.toContain('More For than Against');
  });

  it('marks the threshold met only once the quorum is met too, as the Governor decides (GOV-08)', () => {
    const fastLine = (quorumVotes: string) => {
      const html = renderToStaticMarkup(
        <ProposalVoteSummary
          totals={{ for: '8', against: '0', abstain: '0' }}
          quorumVotes={quorumVotes}
          fastTrack={{ fastVotes: '8', urgent: false }}
        />
      );
      return html.match(/<li[^>]*>(?:(?!<li).)*needed to pass early[^<]*/)?.[0] ?? '';
    };
    expect(fastLine('9')).not.toContain('data-met');
    expect(fastLine('9')).toContain('reached, waiting for the quorum');
    expect(fastLine('8')).toContain('data-met');
  });
});

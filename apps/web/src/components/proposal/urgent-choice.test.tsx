import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { UrgentChoice, urgentTerms } from './urgent-choice';

// The existing Vitest config uses classic JSX, while Next uses the automatic runtime.
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());

const fast = { thresholdBps: 7_500, votingDelay: 3_600, votingPeriod: 21_600, queueDelay: 3_600, earlyDecision: false };

describe('urgentTerms', () => {
  it('names the threshold, the quorum, and the urgent timings', () => {
    const text = urgentTerms(fast);
    expect(text).toContain('75% of all votes vote For');
    expect(text).toContain('For and Abstain together meet the quorum');
    expect(text).toContain('Voting opens in 1 hour');
  });
});

describe('UrgentChoice', () => {
  it('says why a locked proposal is urgent, naming vetoes and vetoer nominations', () => {
    const html = renderToStaticMarkup(<UrgentChoice fast={fast} urgent={false} locked onChange={() => {}} />);
    expect(html).toContain('cancels another or names a vetoer is always urgent');
  });

  it('gives no lock reason when the member chooses', () => {
    const html = renderToStaticMarkup(<UrgentChoice fast={fast} urgent={false} locked={false} onChange={() => {}} />);
    expect(html).not.toContain('always urgent');
  });
});

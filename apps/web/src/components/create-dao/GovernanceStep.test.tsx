import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ADAPTER = `C${'B'.repeat(55)}`;
const state = vi.hoisted(() => ({
  approved: [] as Array<{ source: string; name: string; decimals: number }>,
  voteSource: '',
  /** Custom timings (no pace) open Advanced settings. */
  votingDelay: 86400,
  nqgAvailable: false,
  nqgEnabled: false,
  nqgSource: '',
  nqgRead: undefined as undefined | { round: number; scored: number | null },
  nqgError: undefined as undefined | Error,
  transfersLocked: false,
  vetoerEnabled: false
}));

vi.mock('@/lib/vote-source', () => ({
  useApprovedVoteSources: () => ({ data: state.approved }),
  useNqgAvailable: () => ({ data: state.nqgAvailable }),
  useNqgSource: () => ({ data: state.nqgRead, isLoading: false, error: state.nqgError })
}));
vi.mock('@/stores/create-dao-store', () => {
  const store = {
    governance: { votingDelay: 86400, votingPeriod: 259200, queueDelay: 3600, quorumBps: 1000, proposalThreshold: 1 },
    auction: { duration: 86400, timeBuffer: 900 },
    tokenSettings: { transfersLocked: false },
    validationErrors: {},
    updateGovernance: () => undefined,
    clearValidationError: () => undefined
  };
  const useCreateDaoStore = (select: (s: typeof store) => unknown) =>
    select({
      ...store,
      governance: {
        ...store.governance,
        votingDelay: state.votingDelay,
        voteSource: state.voteSource,
        nqgEnabled: state.nqgEnabled,
        nqgSource: state.nqgSource,
        nqgActivationDelay: 86400,
        vetoerEnabled: state.vetoerEnabled,
        vetoer: '',
        vetoerUntil: null
      },
      tokenSettings: { transfersLocked: state.transfersLocked }
    } as typeof store);
  useCreateDaoStore.getState = () => store;
  return { useCreateDaoStore };
});

vi.stubGlobal('React', React);
const { GovernanceStep, voteTypeOptions } = await import('./GovernanceStep');

describe('governance type choice', () => {
  beforeEach(() => {
    state.approved = [];
    state.voteSource = '';
    state.votingDelay = 86400;
    state.nqgAvailable = false;
    state.nqgEnabled = false;
    state.nqgSource = '';
    state.nqgRead = undefined;
    state.nqgError = undefined;
    state.transfersLocked = false;
  });

  const NO_NQG = { available: false, locked: false, chosen: false };

  it('offers token-weighted voting and shows NQG as coming where the platform has no NQG code', () => {
    const options = voteTypeOptions('', [], NO_NQG);
    expect(options.map((option) => [option.value, Boolean(option.disabled)])).toEqual([
      ['token', false],
      ['nqg', true]
    ]);
    expect(options[1]!.description).toBe('Coming once NQG is available on this network.');
    expect(options[1]!.badge).toBe('Soon');
  });

  it('offers NQG only to tribes with locked memberships', () => {
    const unlocked = voteTypeOptions('', [], { available: true, locked: false, chosen: false })[1]!;
    expect(unlocked.disabled).toBe(true);
    expect(unlocked.description).toContain('Membership step');
    const locked = voteTypeOptions('', [], { available: true, locked: true, chosen: false })[1]!;
    expect(locked.disabled).toBe(false);
    expect(locked.badge).toBeUndefined();
  });

  it('keeps a chosen NQG option selectable, so the Voting step can show why it is invalid', () => {
    expect(voteTypeOptions('', [], { available: true, locked: false, chosen: true })[1]!.disabled).toBe(false);
  });

  it('adds the chosen approved source as the selected way votes are counted', () => {
    const options = voteTypeOptions(ADAPTER, [{ source: ADAPTER, name: 'Mock adapter', decimals: 0 }], NO_NQG);
    expect(options.at(-1)).toMatchObject({ value: ADAPTER, label: 'Mock adapter' });
  });

  it('shows the NQG contract, its round and the trust it needs when NQG is chosen', () => {
    Object.assign(state, { nqgAvailable: true, transfersLocked: true, nqgEnabled: true, nqgSource: ADAPTER });
    state.votingDelay = 4000; // custom timings keep Advanced open, with the threshold's hint
    state.nqgRead = { round: 4, scored: 12 };
    const html = renderToStaticMarkup(<GovernanceStep />);
    expect(html).toContain('NQG contract');
    expect(html).toContain('Round 4. 12 accounts have a score.');
    expect(html).toContain('Wait before new scores count');
    expect(html).toContain('administrator decides every score');
    expect(html).toContain('Whole votes from NQG scores');
    state.nqgRead = { round: 5, scored: null };
    expect(renderToStaticMarkup(<GovernanceStep />)).toContain('Scores for this round aren&#x27;t published yet.');
  });

  it('tells a contract that is not NQG apart from one that could not be read', async () => {
    const { NOT_NQG_CONTRACT } = await import('@/lib/nqg');
    Object.assign(state, { nqgAvailable: true, transfersLocked: true, nqgEnabled: true, nqgSource: ADAPTER });
    state.nqgError = new Error(NOT_NQG_CONTRACT);
    let html = renderToStaticMarkup(<GovernanceStep />);
    expect(html).toContain('doesn’t answer as an NQG contract');
    expect(html).toContain('aria-describedby="nqgSource-error"');
    state.nqgError = new Error('fetch failed');
    html = renderToStaticMarkup(<GovernanceStep />);
    expect(html).toContain('We couldn’t read this contract.');
    expect(html).not.toContain('doesn’t answer as an NQG contract');
  });

  it('says at once when NQG is chosen but memberships are unlocked', () => {
    Object.assign(state, { nqgAvailable: true, transfersLocked: false, nqgEnabled: true, nqgSource: ADAPTER });
    expect(renderToStaticMarkup(<GovernanceStep />)).toContain('Lock them on the Membership step.');
    state.transfersLocked = true;
    expect(renderToStaticMarkup(<GovernanceStep />)).not.toContain('Lock them on the Membership step.');
  });

  it('asks for shorter timings when the NQG wait could not fit under 30 days', () => {
    Object.assign(state, { nqgAvailable: true, transfersLocked: true, nqgEnabled: true, nqgSource: ADAPTER });
    state.votingDelay = 2_592_000; // with the 3-day period and 1-hour safety delay, over 29 days
    const html = renderToStaticMarkup(<GovernanceStep />);
    expect(html).toContain(
      'NQG needs the voting delay, voting period, and safety delay to add up to at most 29 days. Shorten them to use NQG.'
    );
    expect(html).not.toContain('Up to 30 days.');
    state.votingDelay = 86400;
    const fits = renderToStaticMarkup(<GovernanceStep />);
    expect(fits).not.toContain('Shorten them to use NQG.');
    expect(fits).toContain('Up to 30 days.');
  });

  it('hides the NQG settings for token-weighted voting', () => {
    state.nqgAvailable = true;
    state.transfersLocked = true;
    expect(renderToStaticMarkup(<GovernanceStep />)).not.toContain('NQG contract');
  });

  it('renders the choice, and hides the vote source picker until a source is approved', () => {
    const html = renderToStaticMarkup(<GovernanceStep />);
    expect(html).toContain('How are votes counted?');
    expect(html).toContain('Token-weighted');
    expect(html).toContain('Neural Quorum Governance (NQG)');
    expect(html).not.toContain('Vote source');
  });

  it('warns that a chosen vote source is permanent', () => {
    state.approved = [{ source: ADAPTER, name: 'Mock adapter', decimals: 0 }];
    state.voteSource = ADAPTER;
    const html = renderToStaticMarkup(<GovernanceStep />);
    expect(html).toContain('Mock adapter');
    expect(html).toContain('This contract decides every member&#x27;s voting power');
  });

  it('lists approved sources in Advanced settings', () => {
    state.approved = [{ source: ADAPTER, name: 'Mock adapter', decimals: 0 }];
    state.votingDelay = 4000; // custom timings keep Advanced open
    const html = renderToStaticMarkup(<GovernanceStep />);
    expect(html).toContain('Only sources the platform approved are listed.');
  });

  it('hides the approved-source picker while NQG is chosen', () => {
    state.approved = [{ source: ADAPTER, name: 'Mock adapter', decimals: 0 }];
    Object.assign(state, { nqgAvailable: true, transfersLocked: true, nqgEnabled: true, votingDelay: 4000 });
    const html = renderToStaticMarkup(<GovernanceStep />);
    expect(html).toContain('Advanced settings');
    expect(html).not.toContain('Only sources the platform approved are listed.');
  });

  it('shows no picker in Advanced settings when nothing is approved', () => {
    state.votingDelay = 4000;
    const html = renderToStaticMarkup(<GovernanceStep />);
    expect(html).toContain('Advanced settings');
    expect(html).not.toContain('Only sources the platform approved are listed.');
  });
});

describe('the veto choice', () => {
  beforeEach(() => {
    state.vetoerEnabled = false;
  });

  it('is off by default, shown as a choice rather than a missing value', () => {
    const html = renderToStaticMarkup(<GovernanceStep />);
    expect(html).toContain('No vetoer');
    expect(html).toContain('No single address can stop a proposal on its own. Members can veto a proposal by vote.');
    expect(html).not.toContain('Can veto until');
  });

  it('asks for the vetoer and an end date once turned on', () => {
    state.vetoerEnabled = true;
    const html = renderToStaticMarkup(<GovernanceStep />);
    expect(html).toContain('Can veto until');
    expect(html).toContain('G… or C…');
  });
});

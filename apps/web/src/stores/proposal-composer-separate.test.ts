import { afterEach, describe, expect, it } from 'vitest';

import { startSeparateProposal } from '@/lib/proposal-actions/propose-action';
import type { ActionFinding } from '@/lib/proposal-actions/review';
import { action, wallet } from '@/lib/proposal-actions/test-fixtures';

import { usePendingActionStore } from './pending-action-store';
import { selectDraft, selectSetAsideDraft, useProposalComposerStore } from './proposal-composer-store';

const address = wallet(3);
const daoId = 'separate-proposal-test';
const current = () => selectDraft(address, daoId)(useProposalComposerStore.getState());
const setAside = () => selectSetAsideDraft(address, daoId)(useProposalComposerStore.getState());

afterEach(() => {
  useProposalComposerStore.setState({ draftsByWallet: {}, setAsideByWallet: {} });
  usePendingActionStore.getState().close();
});

describe('GOV-01: start a separate proposal', () => {
  it('sets the current draft aside as it is and starts one with only the new action', () => {
    const store = useProposalComposerStore.getState();
    const veto = action('veto-proposal', { proposalId: 'ab'.repeat(32) });
    store.updateMetadata(address, daoId, { title: 'Veto the grant', description: 'Why' });
    store.addActions(address, daoId, [veto]);
    store.setStep(address, daoId, 2);
    const fastTrack = action('set-fast-track', { mode: 'off' });

    expect(store.startSeparate(address, daoId, [fastTrack])).toBe(true);
    expect(setAside()).toMatchObject({ step: 2, metadata: { title: 'Veto the grant' }, queuedActions: [veto] });
    expect(current()).toMatchObject({ step: 1, metadata: { title: '', description: '' }, queuedActions: [fastTrack] });
  });

  it('keeps one draft aside at most, and changes nothing when one is there', () => {
    const store = useProposalComposerStore.getState();
    const first = action('veto-proposal');
    store.addActions(address, daoId, [first]);
    expect(store.startSeparate(address, daoId, [action('set-fast-track')])).toBe(true);
    const before = current();
    expect(store.startSeparate(address, daoId, [action('set-vetoer')])).toBe(false);
    expect(current()).toBe(before);
    expect(setAside()?.queuedActions).toEqual([first]);
  });

  it('switches back and forth, and drops an empty draft rather than setting it aside', () => {
    const store = useProposalComposerStore.getState();
    const first = action('veto-proposal');
    const second = action('set-fast-track');
    store.addActions(address, daoId, [first]);
    store.startSeparate(address, daoId, [second]);

    store.switchToSetAside(address, daoId);
    expect(current().queuedActions).toEqual([first]);
    expect(setAside()?.queuedActions).toEqual([second]);

    // The separate proposal was submitted: its draft is cleared, and switching leaves nothing aside.
    store.switchToSetAside(address, daoId);
    store.reset(address, daoId);
    expect(setAside()?.queuedActions).toEqual([first]);
    store.switchToSetAside(address, daoId);
    expect(current().queuedActions).toEqual([first]);
    expect(setAside()).toBeNull();
  });

  it('answers the dialog: the pending action starts the new draft and the dialog closes', () => {
    const veto = action('veto-proposal');
    const fastTrack = action('set-fast-track', { mode: 'off' });
    useProposalComposerStore.getState().addActions(address, daoId, [veto]);
    let added = 0;
    const finding = { kind: 'separate', severity: 'error', existingIds: [veto.id] } as unknown as ActionFinding;
    usePendingActionStore.getState().open({
      address,
      daoId,
      request: { actions: [fastTrack] } as never,
      findings: [finding],
      summaries: ['Turn the fast track off'],
      onAdded: () => (added += 1)
    });

    expect(startSeparateProposal()).toBe(true);
    expect(usePendingActionStore.getState().pending).toBeNull();
    expect(current().queuedActions).toEqual([fastTrack]);
    expect(setAside()?.queuedActions).toEqual([veto]);
    expect(added).toBe(1);
  });

  it('keeps the dialog open when a draft is already set aside', () => {
    const store = useProposalComposerStore.getState();
    store.addActions(address, daoId, [action('veto-proposal')]);
    store.startSeparate(address, daoId, [action('set-fast-track')]);
    usePendingActionStore.getState().open({
      address,
      daoId,
      request: { actions: [action('set-vetoer')] } as never,
      findings: [],
      summaries: []
    });
    expect(startSeparateProposal()).toBe(false);
    expect(usePendingActionStore.getState().pending).not.toBeNull();
  });
});

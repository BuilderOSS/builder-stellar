/**
 * Governance security review, 2026-12 (docs/audits/governance-security-review-2026-12.md).
 *
 * Tests for the review's web findings (GOV-02, GOV-05), written as proofs of
 * concept that failed before the fixes and now guard them.
 */
import { describe, expect, it } from 'vitest';

import { analyzeProposalDraft, isHighRiskProposalAction } from '@/lib/proposal-action-identity';
import { inspectProposalAdminCall } from '@/lib/proposal-action-inspection';
import type { ProposalQueuedAction } from '@/lib/proposal-actions/types';

import { ALICE, config, TREASURY } from './minter/test-fixtures';

const GOVERNOR = config.governorContractId;
const PROPOSAL_ID = 'ab'.repeat(32);

describe('GOV-02: review shows the fast-track gate bypass without a High risk note', () => {
  // The bypass proposal (GOV-01): [set_fast_track(None), veto(id, treasury) | set_vetoer(Some), set_fast_track(Some)].
  it('marks turning the fast track off as high risk', () => {
    const inspection = inspectProposalAdminCall(GOVERNOR, 'set_fast_track', [null], config);
    expect(inspection?.risk).toMatch(/^High risk/);
  });

  it('describes a veto by vote, with a High risk note', () => {
    const inspection = inspectProposalAdminCall(GOVERNOR, 'veto', [PROPOSAL_ID, TREASURY], config);
    expect(inspection).not.toBeNull();
    expect(inspection?.risk).toMatch(/^High risk/);
  });

  it('describes naming a vetoer, with a High risk note', () => {
    const inspection = inspectProposalAdminCall(GOVERNOR, 'set_vetoer', [ALICE, 2_000_000_000], config);
    expect(inspection).not.toBeNull();
    expect(inspection?.risk).toMatch(/^High risk/);
  });

  it('flags a composer step that turns the fast track off as high risk', () => {
    const off = { id: 'a1', type: 'set-fast-track', mode: 'off' } as unknown as ProposalQueuedAction;
    expect(isHighRiskProposalAction(off)).toBe(true);
  });
});

describe('GOV-02: one proposal cannot change the fast track and veto or name a vetoer', () => {
  const action = (fields: Record<string, unknown>) => fields as unknown as ProposalQueuedAction;
  const off = action({ id: 'f', type: 'set-fast-track', mode: 'off' });
  const veto = action({ id: 'v', type: 'veto-proposal', proposalId: PROPOSAL_ID });
  const name = action({ id: 'n', type: 'set-vetoer', mode: 'name', vetoer: ALICE, until: 2_000_000_000 });
  const remove = action({ id: 'r', type: 'set-vetoer', mode: 'remove' });
  const clash = (actions: ProposalQueuedAction[]) =>
    analyzeProposalDraft(actions).filter((finding) => finding.severity === 'error' && finding.kind === 'conflict');

  it('refuses the change with a veto or a nomination, in either order', () => {
    expect(clash([off, veto])).toHaveLength(1);
    expect(clash([veto, off])).toHaveLength(1);
    expect(clash([name, off])).toHaveLength(1);
  });

  it('allows removing the vetoer alongside a fast-track change', () => {
    expect(clash([off, remove])).toHaveLength(0);
  });
});

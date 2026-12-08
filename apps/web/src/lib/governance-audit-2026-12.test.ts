/**
 * Governance security review, 2026-12 (docs/audits/governance-security-review-2026-12.md).
 *
 * Proof-of-concept tests for the review's web findings. Each `it.fails` asserts
 * the behaviour the review recommends and fails on today's code, so the suite
 * stays green; once a fix lands the test passes, `it.fails` reports it, and it
 * becomes a plain `it`.
 */
import { describe, expect, it } from 'vitest';

import { isHighRiskProposalAction } from '@/lib/proposal-action-identity';
import { inspectProposalAdminCall } from '@/lib/proposal-action-inspection';
import type { ProposalQueuedAction } from '@/lib/proposal-actions/types';

import { ALICE, config, TREASURY } from './minter/test-fixtures';

const GOVERNOR = config.governorContractId;
const PROPOSAL_ID = 'ab'.repeat(32);

describe('GOV-02: review shows the fast-track gate bypass without a High risk note', () => {
  // The bypass proposal (GOV-01): [set_fast_track(None), veto(id, treasury) | set_vetoer(Some), set_fast_track(Some)].
  it.fails('marks turning the fast track off as high risk', () => {
    const inspection = inspectProposalAdminCall(GOVERNOR, 'set_fast_track', [null], config);
    expect(inspection?.risk).toMatch(/^High risk/);
  });

  it.fails('describes a veto by vote, with a High risk note', () => {
    const inspection = inspectProposalAdminCall(GOVERNOR, 'veto', [PROPOSAL_ID, TREASURY], config);
    expect(inspection).not.toBeNull();
    expect(inspection?.risk).toMatch(/^High risk/);
  });

  it.fails('describes naming a vetoer, with a High risk note', () => {
    const inspection = inspectProposalAdminCall(GOVERNOR, 'set_vetoer', [ALICE, 2_000_000_000], config);
    expect(inspection).not.toBeNull();
    expect(inspection?.risk).toMatch(/^High risk/);
  });

  it.fails('flags a composer step that turns the fast track off as high risk', () => {
    const off = { id: 'a1', type: 'set-fast-track', mode: 'off' } as unknown as ProposalQueuedAction;
    expect(isHighRiskProposalAction(off)).toBe(true);
  });
});

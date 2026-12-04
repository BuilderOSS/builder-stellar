import { describe, expect, it } from 'vitest';

import {
  encodeProposalMetadata,
  PROPOSAL_DESCRIPTION_MAX_BYTES,
  proposalDescriptionBytes,
  PROPOSER_SUFFIX_BYTES,
  validateProposalMetadataDraft
} from './proposal-metadata';

describe('proposal description budget', () => {
  it('counts the bytes of exactly what is submitted, the proposer suffix included', () => {
    const draft = { title: 'Fund it', description: 'Café ☕', url: '' };
    const proposer = `G${'A'.repeat(55)}`;
    expect(proposalDescriptionBytes(draft)).toBe(
      new TextEncoder().encode(encodeProposalMetadata(draft, proposer)).length
    );
    expect(proposalDescriptionBytes(draft)).toBe(
      new TextEncoder().encode(encodeProposalMetadata(draft)).length + PROPOSER_SUFFIX_BYTES
    );
  });

  it('rejects a proposal the Governor would refuse', () => {
    const fits = { title: 'Fund it', description: 'x'.repeat(3900), url: '' };
    expect(validateProposalMetadataDraft(fits).valid).toBe(true);
    // Fits on its own, but not with the 66 bytes reserved for the proposer suffix.
    const json = new TextEncoder().encode(encodeProposalMetadata(fits)).length;
    const nearLimit = { ...fits, description: 'x'.repeat(3900 + PROPOSAL_DESCRIPTION_MAX_BYTES - json - 1) };
    expect(new TextEncoder().encode(encodeProposalMetadata(nearLimit)).length).toBeLessThan(
      PROPOSAL_DESCRIPTION_MAX_BYTES
    );
    expect(validateProposalMetadataDraft(nearLimit).valid).toBe(false);
    const tooLong = { ...fits, description: 'x'.repeat(PROPOSAL_DESCRIPTION_MAX_BYTES) };
    expect(validateProposalMetadataDraft(tooLong)).toEqual({
      valid: false,
      message: 'This proposal is too long to submit. Shorten the text or move detail to the link.'
    });
  });
});

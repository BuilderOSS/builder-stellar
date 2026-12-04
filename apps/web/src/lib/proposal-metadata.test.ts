import { describe, expect, it } from 'vitest';

import {
  decodeProposalMetadata,
  encodeProposalMetadata,
  normalizeUrl,
  parseProposalMetadata,
  PROPOSER_SUFFIX_BYTES,
  splitProposerSuffix,
  validateProposalMetadataDraft
} from './proposal-metadata';

const draft = (url: string) => ({ title: 'Fund the garden', description: 'Seeds and tools.', url });

describe('proposal links', () => {
  // The chain stores any text, so a proposal made outside the app can carry any link.
  it('drops a link with an unsafe scheme when a proposal is read', () => {
    for (const url of [
      'javascript:alert(1)',
      ' JavaScript:alert(1)',
      'data:text/html,<b>x</b>',
      'vbscript:x',
      'file:///etc/passwd'
    ]) {
      const description = JSON.stringify({ title: 'T', description: 'D', url });
      expect(decodeProposalMetadata(description)?.url, url).toBe('');
      expect(parseProposalMetadata(description).url, url).toBe('');
    }
  });

  it('drops an unsafe link from the loose decoder too', () => {
    expect(decodeProposalMetadata('{"title":"T","url":"javascript:alert(1)"')?.url).toBe('');
  });

  it('keeps web and IPFS links and completes a bare address', () => {
    expect(normalizeUrl('https://forum.example/t/1')).toBe('https://forum.example/t/1');
    expect(normalizeUrl('http://forum.example')).toBe('http://forum.example');
    expect(normalizeUrl('ipfs://bafyplan')).toBe('ipfs://bafyplan');
    expect(normalizeUrl('forum.example/t/1')).toBe('https://forum.example/t/1');
    expect(normalizeUrl('localhost:3000/plan')).toBe('https://localhost:3000/plan');
  });

  it('never writes an unsafe link and says why it was refused', () => {
    expect(JSON.parse(encodeProposalMetadata(draft('javascript:alert(1)'))).url).toBe('');
    expect(validateProposalMetadataDraft(draft('javascript:alert(1)'))).toEqual({
      valid: false,
      message: 'Links must start with https://, http://, or ipfs://.'
    });
    expect(validateProposalMetadataDraft(draft('https://forum.example')).valid).toBe(true);
    expect(validateProposalMetadataDraft(draft('')).valid).toBe(true);
  });
});

describe('proposer suffix', () => {
  const proposer = `G${'B'.repeat(55)}`;

  it('appends #proposer=<address> when a proposer is given', () => {
    const encoded = encodeProposalMetadata(draft(''), proposer);
    expect(encoded.endsWith(`#proposer=${proposer}`)).toBe(true);
    expect(encoded.length - encodeProposalMetadata(draft('')).length).toBe(PROPOSER_SUFFIX_BYTES);
    expect(splitProposerSuffix(encoded)).toEqual({ body: encodeProposalMetadata(draft('')), proposer });
  });

  it('decodes descriptions with and without the suffix the same way', () => {
    const withSuffix = encodeProposalMetadata(draft('https://forum.example'), proposer);
    const without = encodeProposalMetadata(draft('https://forum.example'));
    expect(decodeProposalMetadata(withSuffix)).toEqual(decodeProposalMetadata(without));
    expect(parseProposalMetadata(withSuffix).title).toBe('Fund the garden');
    // Plain text that is not JSON keeps its text, without the suffix.
    expect(parseProposalMetadata(`Plain words#proposer=${proposer}`).description).toBe('Plain words');
  });

  it('leaves text that only looks like a suffix alone', () => {
    for (const value of [
      'note #proposer=GABC',
      `#proposer=${proposer} and more`,
      `#proposer=${proposer.toLowerCase()}`
    ]) {
      expect(splitProposerSuffix(value)).toEqual({ body: value, proposer: null });
    }
  });
});

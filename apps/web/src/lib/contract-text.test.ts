import { describe, expect, it } from 'vitest';

import { isContractArtworkName, isContractRendererBase, isSafeContractText } from './contract-text';

// The same cases as `common::is_safe_text` and the Metadata contract tests.
const unsafe = [
  'say "hi"',
  'back\\slash',
  'tab\there',
  'nul\u0000',
  'del\u007f',
  'c1\u0085',
  'bidi\u202egpj',
  'iso\u2066',
  'lone\ud800'
];

describe('contract text rules', () => {
  it('accepts plain and non-Latin text, including emoji', () => {
    expect(isSafeContractText('Gold hat')).toBe(true);
    expect(isSafeContractText('Caf\u00e9 \u{1f3a9}')).toBe(true);
    expect(isSafeContractText("5'10 <b>")).toBe(true);
    expect(isSafeContractText('')).toBe(true);
  });
  it('refuses quotes, backslashes, control characters, bidi controls, and lone surrogates', () => {
    for (const value of unsafe) expect(isSafeContractText(value), JSON.stringify(value)).toBe(false);
  });
  it('caps artwork names at 64 bytes and refuses empty or unsafe names', () => {
    expect(isContractArtworkName('a'.repeat(64))).toBe(true);
    expect(isContractArtworkName('a'.repeat(65))).toBe(false);
    expect(isContractArtworkName('\u00e9'.repeat(33))).toBe(false);
    expect(isContractArtworkName('')).toBe(false);
    for (const value of unsafe) expect(isContractArtworkName(value)).toBe(false);
  });
  it('accepts only lower-case http and https renderer bases of safe text within 256 bytes', () => {
    expect(isContractRendererBase('https://renderer.example/render')).toBe(true);
    expect(isContractRendererBase('http://localhost:3000/api/render')).toBe(true);
    expect(isContractRendererBase(`https://r.example/${'a'.repeat(238)}`)).toBe(true);
    expect(isContractRendererBase(`https://r.example/${'a'.repeat(239)}`)).toBe(false);
    for (const value of [
      'javascript:alert(1)',
      'data:text/html,hi',
      'ipfs://renderer',
      'HTTPS://renderer.example',
      ' https://renderer.example',
      'renderer.example/render',
      'https://r.example/"q',
      'https://r.example/\u202e'
    ])
      expect(isContractRendererBase(value), value).toBe(false);
  });
});

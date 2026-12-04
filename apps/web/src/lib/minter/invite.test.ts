import { describe, expect, it } from 'vitest';

import { decodeInviteProof, encodeInviteProof, inviteHref, inviteLinksCsv, readInvite } from './invite';
import { parseProofFile } from './proof';

const A = 'a'.repeat(64);
const B = 'B'.repeat(64);
const entry = { amount: '5', proof: [A, B.toLowerCase()] };

describe('invite proofs', () => {
  it('round-trips an allocation and its proof', () => {
    const encoded = encodeInviteProof({ amount: '5', proof: [A, B] });
    expect(encoded).toBe(`5.${A}.${B.toLowerCase()}`);
    expect(decodeInviteProof(encoded)).toEqual(entry);
  });

  it('accepts a proof with no siblings (a list of one)', () => {
    expect(decodeInviteProof('1')).toEqual({ amount: '1', proof: [] });
  });

  it('fills in a proof the claims page accepts', () => {
    const decoded = decodeInviteProof(`5.${A}.${B}`);
    expect(parseProofFile(JSON.stringify(decoded))).toEqual({ amount: '5', proof: [A, B.toLowerCase()] });
  });

  it.each([
    ['a zero amount', { amount: '0', proof: [A] }],
    ['a proof deeper than 32', { amount: '5', proof: Array(33).fill(A) }],
    ['a short hash', { amount: '5', proof: ['abcd'] }]
  ])('refuses to encode %s', (_label, value) => {
    expect(() => encodeInviteProof(value)).toThrow();
  });

  it.each([
    ['a zero amount', `0.${A}`],
    ['a missing amount', `.${A}`],
    ['a short hash', '5.abcd'],
    ['a non-hex hash', `5.${'z'.repeat(64)}`],
    ['a proof deeper than 32', ['5', ...Array(33).fill(A)].join('.')]
  ])('refuses %s', (_label, value) => {
    expect(() => decodeInviteProof(value)).toThrow();
  });
});

describe('inviteHref', () => {
  it('links to the claims page on a site and on tribes.build', () => {
    expect(inviteHref('/claims', { listId: 2 })).toBe('/claims?list=2');
    expect(inviteHref('/dao/builder-claims/claims', { listId: 0 })).toBe('/dao/builder-claims/claims?list=0');
    expect(inviteHref('/claims', {})).toBe('/claims');
  });

  it('carries one invitee’s proof', () => {
    expect(inviteHref('/claims', { entry })).toBe(`/claims?proof=5.${A}.${B.toLowerCase()}`);
  });
});

describe('readInvite', () => {
  it('is null without an invitation', () => {
    expect(readInvite(new URLSearchParams(''))).toBeNull();
    expect(readInvite(null)).toBeNull();
  });

  it('reads the list and proof', () => {
    expect(readInvite(new URLSearchParams(`list=3&proof=5.${A}`))).toEqual({
      listId: 3,
      entry: { amount: '5', proof: [A] },
      error: null
    });
  });

  it('ignores a list that is not a number', () => {
    expect(readInvite(new URLSearchParams('list=abc'))).toEqual({ listId: null, entry: null, error: null });
  });

  it('reports a damaged proof instead of throwing', () => {
    expect(readInvite(new URLSearchParams('proof=5.abc'))).toMatchObject({ entry: null, error: /incomplete/ });
  });
});

describe('inviteLinksCsv', () => {
  it('writes one personal link per invitee', () => {
    const csv = inviteLinksCsv('https://club.showcase.tribes.build', '/claims', { GALICE: entry });
    expect(csv).toBe(
      `address,amount,invitation link\nGALICE,5,https://club.showcase.tribes.build/claims?proof=5.${A}.${B.toLowerCase()}\n`
    );
  });
});

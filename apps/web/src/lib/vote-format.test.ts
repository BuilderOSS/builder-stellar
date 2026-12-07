import { describe, expect, it } from 'vitest';

import { formatVoteCount, unitsToVotesText, votesWord, wholeVotesToUnits } from '@/lib/vote-format';

describe('vote counts', () => {
  it('groups token votes like other counts', () => {
    expect(formatVoteCount(1234n, 0)).toBe(new Intl.NumberFormat().format(1234));
    expect(formatVoteCount('7', 0)).toBe('7');
    expect(formatVoteCount(3, 0)).toBe('3');
  });

  it('shows NQG units as scores, up to 4 decimal places', () => {
    expect(formatVoteCount(359_200_000_000n, 9)).toBe('359.2');
    expect(formatVoteCount('126200000000', 9)).toBe('126.2');
    expect(formatVoteCount(1_000_000_000n, 9)).toBe('1');
    expect(formatVoteCount(123_456_789n, 9)).toBe('0.1234');
    expect(formatVoteCount(1_234_500_000_000n, 9)).toBe(`${new Intl.NumberFormat().format(1234)}.5`);
  });

  it('shows a positive count too small for 4 places as "<0.0001", not "0"', () => {
    expect(formatVoteCount(1n, 9, { locale: 'en-US' })).toBe('<0.0001');
    expect(formatVoteCount(99_999n, 9, { locale: 'en-US' })).toBe('<0.0001');
    expect(formatVoteCount(100_000n, 9, { locale: 'en-US' })).toBe('0.0001');
    expect(formatVoteCount(0n, 9, { locale: 'en-US' })).toBe('0');
  });

  it('uses the locale’s decimal separator as well as its grouping', () => {
    expect(formatVoteCount(1_234_500_000_000n, 9, { locale: 'de-DE' })).toBe('1.234,5');
    expect(formatVoteCount(1_234_500_000_000n, 9, { locale: 'en-US' })).toBe('1,234.5');
    expect(formatVoteCount(1n, 9, { locale: 'de-DE' })).toBe('<0,0001');
  });

  it('keeps every decimal place when asked, for records', () => {
    expect(formatVoteCount(1_234_567_891n, 9, { locale: 'en-US', fullPrecision: true })).toBe('1.234567891');
    expect(formatVoteCount(1n, 9, { locale: 'en-US', fullPrecision: true })).toBe('0.000000001');
    expect(formatVoteCount(2_000_000_000n, 9, { locale: 'en-US', fullPrecision: true })).toBe('2');
  });

  it('keeps text that is not a number as it is', () => {
    expect(formatVoteCount('n/a', 9)).toBe('n/a');
  });

  it('uses the singular only for exactly one vote', () => {
    expect(votesWord('1')).toBe('vote');
    expect(votesWord('1.5')).toBe('votes');
    expect(votesWord('0')).toBe('votes');
  });
});

describe('the votes needed to propose, edited in whole votes', () => {
  it('turns whole votes into the vote source units and back', () => {
    expect(wholeVotesToUnits('2', 9)).toBe('2000000000');
    expect(unitsToVotesText('2000000000', 9)).toBe('2');
    expect(unitsToVotesText('1500000000', 9)).toBe('1.5');
  });

  it('leaves token votes and text that is not a whole number alone', () => {
    expect(wholeVotesToUnits('2', 0)).toBe('2');
    expect(wholeVotesToUnits('1.5', 9)).toBe('1.5');
    expect(wholeVotesToUnits('', 9)).toBe('');
    expect(unitsToVotesText('', 9)).toBe('');
    expect(unitsToVotesText('abc', 9)).toBe('abc');
  });
});

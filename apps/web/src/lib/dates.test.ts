import { describe, expect, it } from 'vitest';

import { formatDate, formatDateTime } from './dates';

describe('dates', () => {
  const date = new Date(Date.UTC(2026, 2, 3, 14, 5));

  it('writes the day before the month, with the month in words', () => {
    expect(formatDate(date)).toMatch(/^\d{1,2} March 2026$/);
  });

  it('adds the time and names the zone', () => {
    expect(formatDateTime(date)).toMatch(/^\d{1,2} March 2026( at|,) \d{2}:\d{2} \S+$/);
  });

  it('is empty for an invalid date', () => {
    expect(formatDate(new Date(Number.NaN))).toBe('');
    expect(formatDateTime(new Date(Number.NaN))).toBe('');
  });
});

import { describe, expect, it } from 'vitest';

import { expiryInputValue } from '@/lib/expiry-time';

import {
  approvalExpiry,
  approvalInputBounds,
  approvalInputIn,
  latestApprovalLedger,
  ledgerAt,
  ledgerDate,
  maxApprovalDays
} from './approval-expiry';

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
// Testnet's maximum entry TTL: 180 days of 5-second ledgers.
const position = { sequence: 1_000_000, at: NOW, maxEntryTtl: 3_110_400 };
const input = (ms: number) => expiryInputValue(String(Math.floor(ms / 1000)));

describe('approval expiry', () => {
  it('turns a date into the ledger that closes then, at 5 seconds a ledger', () => {
    expect(ledgerAt(NOW + 10 * 60_000, position)).toBe(position.sequence + 120);
    expect(ledgerAt(NOW + 120 * 86_400_000, position)).toBe(position.sequence + 120 * 17_280);
    // A part ledger rounds up, so the approval lasts at least until the chosen time.
    expect(ledgerAt(NOW + 7_000, position)).toBe(position.sequence + 2);
    expect(ledgerDate(position.sequence + 120, position).getTime()).toBe(NOW + 600_000);
  });

  it('accepts a time in the future and shows when it ends', () => {
    const result = approvalExpiry(input(NOW + 86_400_000), position, NOW);
    expect(result.ok).toBe(true);
    expect(result.ledger).toBe(position.sequence + 17_280);
    expect(result.endsAt?.getTime()).toBe(NOW + 86_400_000);
  });

  it('refuses an empty, unreadable, or past time', () => {
    expect(approvalExpiry('', position, NOW)).toEqual({ ok: false, error: 'Choose when the approval ends.' });
    expect(approvalExpiry('soon', position, NOW).ok).toBe(false);
    expect(approvalExpiry(input(NOW - 60_000), position, NOW)).toEqual({
      ok: false,
      error: 'Choose a date and time in the future.'
    });
  });

  it('refuses an end past the network’s longest life for a temporary entry', () => {
    expect(latestApprovalLedger(position)).toBe(position.sequence + 3_110_399);
    expect(maxApprovalDays(position)).toBe(180);
    expect(approvalExpiry(input(NOW + 179 * 86_400_000), position, NOW).ok).toBe(true);
    expect(approvalExpiry(input(NOW + 181 * 86_400_000), position, NOW)).toEqual({
      ok: false,
      error: 'The network keeps an approval for at most 180 days. Choose an earlier date.'
    });
  });

  it('offers input bounds whose latest time still converts within the limit', () => {
    const { min, max } = approvalInputBounds(position, NOW);
    expect(min).toBe(input(NOW));
    expect(approvalExpiry(max!, position, NOW).ok).toBe(true);
    expect(approvalInputBounds(null, NOW).max).toBeUndefined();
  });

  it('suggests an end a set time from now, to the next minute', () => {
    const tenMinutes = approvalInputIn(10 * 60_000, NOW + 30_000);
    expect(tenMinutes).toBe(input(NOW + 11 * 60_000));
    expect(approvalExpiry(tenMinutes, position, NOW + 30_000).ok).toBe(true);
  });
});

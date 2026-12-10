/**
 * A token approval ends at a ledger, but people choose a date. These turn a date and time typed in a
 * `datetime-local` input into the ledger the approval ends at, from the network's latest ledger and
 * its close time, and check it is in the future and within the network's longest life for a
 * temporary entry (an approval is one, so the network refuses a later end).
 */
import { expiryInputValue, expiryToUnixSeconds } from '@/lib/expiry-time';
import { LEDGERS_PER_DAY, SECONDS_PER_LEDGER } from '@/lib/ttl-expiry';

/** The network's position when it was read, and how long it keeps a temporary entry. */
export type LedgerPosition = {
  /** The latest closed ledger. */
  sequence: number;
  /** When that ledger was read, in milliseconds. */
  at: number;
  /** The network's maximum entry TTL, in ledgers. */
  maxEntryTtl: number;
};

export type ApprovalExpiry =
  { ok: true; ledger: number; endsAt: Date } | { ok: false; error: string; ledger?: undefined; endsAt?: undefined };

const LEDGER_MS = SECONDS_PER_LEDGER * 1000;

/** The last ledger an approval may end at: the network keeps a temporary entry `maxEntryTtl` ledgers, counting this one. */
export function latestApprovalLedger(position: LedgerPosition) {
  return position.sequence + position.maxEntryTtl - 1;
}

/** The ledger expected to close at `targetMs`, rounded up so the approval lasts at least until then. */
export function ledgerAt(targetMs: number, position: Pick<LedgerPosition, 'sequence' | 'at'>) {
  return position.sequence + Math.ceil((targetMs - position.at) / LEDGER_MS);
}

/** When a ledger is expected to close. */
export function ledgerDate(ledger: number, position: Pick<LedgerPosition, 'sequence' | 'at'>) {
  return new Date(position.at + (ledger - position.sequence) * LEDGER_MS);
}

/** The longest approval the network allows, in whole days, for the field's error and help. */
export function maxApprovalDays(position: Pick<LedgerPosition, 'maxEntryTtl'>) {
  return Math.floor(position.maxEntryTtl / LEDGERS_PER_DAY);
}

/** The approval end for a typed date and time, or the reason it can't be used. */
export function approvalExpiry(value: string, position: LedgerPosition, nowMs = Date.now()): ApprovalExpiry {
  if (!value.trim()) return { ok: false, error: 'Choose when the approval ends.' };
  const seconds = expiryToUnixSeconds(value);
  if (seconds === null) return { ok: false, error: 'Enter a date and time, for example 3 March 2026 at 14:00.' };
  const targetMs = seconds * 1000;
  if (targetMs <= nowMs) return { ok: false, error: 'Choose a date and time in the future.' };
  const ledger = ledgerAt(targetMs, position);
  if (ledger <= position.sequence) return { ok: false, error: 'Choose a date and time in the future.' };
  if (ledger > latestApprovalLedger(position))
    return {
      ok: false,
      error: `The network keeps an approval for at most ${maxApprovalDays(position)} days. Choose an earlier date.`
    };
  return { ok: true, ledger, endsAt: ledgerDate(ledger, position) };
}

/** The `min` and `max` for the date input: from now to the network's longest approval. */
export function approvalInputBounds(position: LedgerPosition | null, nowMs = Date.now()) {
  const min = expiryInputValue(String(Math.ceil(nowMs / 1000)));
  if (!position) return { min };
  // Floor to the minute so the latest time the input offers still converts within the limit.
  const latestMs = ledgerDate(latestApprovalLedger(position), position).getTime();
  return { min, max: expiryInputValue(String(Math.floor(latestMs / 60_000) * 60)) };
}

/** The input text for an end `ms` from now, rounded up to the next minute. */
export function approvalInputIn(ms: number, nowMs = Date.now()) {
  return expiryInputValue(String(Math.ceil((nowMs + ms) / 60_000) * 60));
}

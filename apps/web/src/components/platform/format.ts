import { formatStroops } from '@/lib/auction-values';
import { estimateDate, SECONDS_PER_LEDGER } from '@/lib/chain-reads/renewal';
import { formatDateTime } from '@/lib/dates';
import { formatDuration } from '@/lib/duration';

/** "3 March 2026 at 14:14 GMT+1" for a ledger, estimated at 5 seconds per ledger. */
export function whenLedger(ledger: number, latestLedger: number) {
  return formatDateTime(estimateDate(ledger, latestLedger, Date.now()));
}

/** "7d", "2d 4h": a span of ledgers as time. */
export function ledgerSpan(ledgers: number) {
  return formatDuration(ledgers * SECONDS_PER_LEDGER);
}

export function xlm(stroops: bigint) {
  return `${formatStroops(stroops)} XLM`;
}

export const shortHash = (hash: string) => `${hash.slice(0, 8)}…`;

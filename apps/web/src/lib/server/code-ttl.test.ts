import { xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';

import type { LedgerRead } from '@/lib/chain-reads/renewal';
import { LEDGERS_PER_DAY } from '@/lib/ttl-expiry';

import { codeNeedingRenewal, codeTtlReport } from './code-ttl';
import { bearerMatches } from './cron-auth';

const HEALTHY = 'aa'.repeat(32);
const SOON = 'bb'.repeat(32);
const GONE = 'cc'.repeat(32);
const LATEST = 1_000_000;

const codeKey = (hash: string) =>
  xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, 'hex') })).toXDR('base64');
const DAYS = new Map([
  [codeKey(HEALTHY), 120],
  [codeKey(SOON), 30]
]);

const read: LedgerRead = async (keys) => {
  const entries = new Map();
  for (const key of keys) {
    const days = DAYS.get(key.toXDR('base64')) ?? null;
    if (days !== null) {
      entries.set(key.toXDR('base64'), {
        liveUntil: LATEST + days * LEDGERS_PER_DAY,
        bytes: 1,
        val: {} as xdr.LedgerEntryData
      });
    }
  }
  return { latestLedger: LATEST, entries };
};

describe('codeTtlReport', () => {
  it('reports days left per hash and flags anything under 60 days or archived', async () => {
    const report = await codeTtlReport(
      new Map([
        [HEALTHY, 'Manager (running)'],
        [SOON, 'token (new tribes)'],
        [GONE, 'run by a tribe']
      ]),
      read
    );
    expect(report.rows.map((r) => r.daysLeft)).toEqual([120, 30, null]);
    expect(codeNeedingRenewal(report).map((r) => r.hash)).toEqual([SOON, GONE]);
  });
});

describe('bearerMatches', () => {
  it('accepts only the exact bearer', () => {
    expect(bearerMatches('Bearer s3cret', 's3cret')).toBe(true);
    expect(bearerMatches('Bearer s3cret ', 's3cret')).toBe(false);
    expect(bearerMatches('s3cret', 's3cret')).toBe(false);
    expect(bearerMatches(null, 's3cret')).toBe(false);
  });
});

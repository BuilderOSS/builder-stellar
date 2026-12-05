import { CODE_WARN_DAYS } from '@/lib/chain-reads/renewal';
import { getDeploymentConfig } from '@/lib/deployment-config';
import { checkPlatformCode, codeNeedingRenewal } from '@/lib/server/code-ttl';
import { cronAuthFailure, cronJson } from '@/lib/server/cron-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * The weekly shared-code check (docs/MONITORING.md), called by Vercel Cron on Mondays: how long each code
 * hash the platform keeps alive has left. Read-only; it sends nothing. Answers 500 when any hash is under
 * 60 days or archived, or a read failed, so the run shows as failed. Renew with `scripts/renew-code-ttl.mjs`
 * or from /platform/storage.
 */
export async function GET(request: Request) {
  const unauthorised = cronAuthFailure(request);
  if (unauthorised) return unauthorised;
  try {
    const report = await checkPlatformCode(getDeploymentConfig());
    const renew = codeNeedingRenewal(report);
    for (const row of report.rows) {
      console.info(
        `[code-ttl] ${row.hash.slice(0, 12)} ${row.label}: ${row.daysLeft === null ? 'archived or missing' : `${row.daysLeft} days left`}`
      );
    }
    for (const error of report.errors) console.error(`[code-ttl] read failed: ${error}`);
    const failed = renew.length > 0 || report.errors.length > 0 || report.rows.length === 0;
    console.info(`[code-ttl] ${report.rows.length} hash(es), ${renew.length} under ${CODE_WARN_DAYS} days`);
    return cronJson({ thresholdDays: CODE_WARN_DAYS, renew, ...report }, failed ? 500 : 200);
  } catch (error) {
    console.error('[code-ttl] check failed:', error instanceof Error ? error.message : error);
    return cronJson({ message: 'The shared-code check could not read the chain.' }, 500);
  }
}

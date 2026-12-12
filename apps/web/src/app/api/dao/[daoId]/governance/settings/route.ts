import { NextResponse } from 'next/server';

import type { GovernanceSettings } from '@/generated/prisma/client';
import { internalErrorResponse } from '@/lib/api-error';
import { directoryScope } from '@/lib/member-directory/query';
import { prisma } from '@/lib/prisma';
import { beforeMigration } from '@/lib/schema-guard';

export const dynamic = 'force-dynamic';

const FAST_TRACK_COLUMNS = {
  fastTrackBps: true,
  fastVotingDelaySeconds: true,
  fastVotingPeriodSeconds: true,
  fastQueueDelaySeconds: true,
  fastTrackEarlyDecision: true,
  fastTrackUpdatedLedger: true
} as const;
type FastTrackColumn = keyof typeof FAST_TRACK_COLUMNS;
type SettingsRow = Omit<GovernanceSettings, FastTrackColumn> & Partial<Pick<GovernanceSettings, FastTrackColumn>>;

/**
 * The fast track now (migration 0021): null when it is off, undefined before 0021 (not known).
 * Timings in seconds; thresholdBps in basis points of the voting supply.
 */
function fastTrack(row: SettingsRow) {
  if (row.fastTrackBps === undefined) return undefined;
  if (row.fastTrackBps === null) return null;
  return {
    thresholdBps: row.fastTrackBps,
    votingDelay: row.fastVotingDelaySeconds == null ? null : Number(row.fastVotingDelaySeconds),
    votingPeriod: row.fastVotingPeriodSeconds == null ? null : Number(row.fastVotingPeriodSeconds),
    queueDelay: row.fastQueueDelaySeconds == null ? null : Number(row.fastQueueDelaySeconds),
    earlyDecision: row.fastTrackEarlyDecision ?? false
  };
}

/** Current Governor configuration from governance.settings (constructor values + latest setter events). */
export async function GET(_request: Request, { params }: { params: Promise<{ daoId: string }> }) {
  try {
    const { daoId } = await params;
    const scope = await directoryScope(daoId);
    const where = {
      deploymentId: scope.deploymentId,
      daoId: scope.daoId,
      governorContract: scope.config.governorContractId
    };
    // Before migration 0021 the view has no fast-track columns: read without them (fast track unknown).
    const row: SettingsRow | null = await beforeMigration(
      () => prisma.governanceSettings.findFirst({ where }),
      () => prisma.governanceSettings.findFirst({ where, omit: FAST_TRACK_COLUMNS })
    );
    if (!row) return NextResponse.json({ settings: null }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json(
      {
        settings: {
          admin: row.admin,
          votingDelay: row.votingDelaySeconds === null ? null : Number(row.votingDelaySeconds),
          votingPeriod: row.votingPeriodSeconds === null ? null : Number(row.votingPeriodSeconds),
          queueDelay: row.queueDelaySeconds === null ? null : Number(row.queueDelaySeconds),
          proposalThreshold: row.proposalThreshold === null ? null : row.proposalThreshold.toFixed(0),
          quorumBps: row.quorumBps,
          updatedLedger: row.updatedLedger === null ? null : Number(row.updatedLedger),
          fastTrack: fastTrack(row)
        }
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return internalErrorResponse('governance-settings', error, {
      settings: null,
      message: 'Governance settings are unavailable. Try again.'
    });
  }
}

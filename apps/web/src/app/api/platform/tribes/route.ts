import { NextResponse } from 'next/server';

import { indexedTribes } from '@/lib/platform/indexed';
import { cachedTribeChecks } from '@/lib/server/platform-tribe-health';

export const dynamic = 'force-dynamic';

/**
 * Every tribe of this deployment with the contracts its storage check reads (public chain data), and
 * the checks the server still holds from the last few minutes, so the page shows them without waiting.
 */
export async function GET() {
  try {
    const tribes = await indexedTribes();
    return NextResponse.json(
      { tribes, checks: await cachedTribeChecks(tribes) },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('Platform tribe lookup failed:', error);
    return NextResponse.json(
      { message: 'The tribe index is unavailable right now.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

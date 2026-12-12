import { NextResponse } from 'next/server';

import { limitApiRequest } from '@/lib/api-rate-limit';
import { checkTribeHealth, platformTribes } from '@/lib/server/platform-tribe-health';
import { invalidateCached } from '@/lib/server-cache';

export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };

/**
 * One tribe's storage health for Platform → Tribes, from the server's few-minute cache, or read from
 * chain now with `fresh=1` ("Check again"). Only tribes of this deployment, by daoId: the contracts
 * read come from the index, never from the request.
 */
export async function GET(request: Request) {
  const limited = await limitApiRequest(request, 'platform-tribes');
  if (limited) return limited;
  const params = new URL(request.url).searchParams;
  const daoId = params.get('daoId')?.trim();
  if (!daoId) return NextResponse.json({ message: 'Say which tribe to check.' }, { status: 400, headers });
  try {
    let tribe = (await platformTribes()).find((entry) => entry.daoId === daoId);
    if (!tribe) {
      // A tribe newer than the cached list.
      invalidateCached('platform:tribes:');
      tribe = (await platformTribes()).find((entry) => entry.daoId === daoId);
    }
    if (!tribe) return NextResponse.json({ message: 'No tribe has this id.' }, { status: 404, headers });
    const check = await checkTribeHealth(tribe, { fresh: params.get('fresh') === '1' });
    return NextResponse.json({ check }, { headers });
  } catch (error) {
    console.error('Platform tribe health check failed:', error);
    return NextResponse.json({ message: 'The storage check didn’t finish. Try again.' }, { status: 503, headers });
  }
}

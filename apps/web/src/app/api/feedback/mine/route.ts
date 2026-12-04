import { MineQuerySchema } from '@/lib/feedback/contract';
import { feedbackCaller, feedbackErrorResponse, isCaller, json } from '@/lib/feedback/http';
import { listMine } from '@/lib/feedback/reports';

export const dynamic = 'force-dynamic';

/** The tester's own flags, newest first. Never the fixed-in link. */
export async function GET(request: Request) {
  const caller = await feedbackCaller(request, 'tester');
  if (!isCaller(caller)) return caller;
  try {
    const params = Object.fromEntries(new URL(request.url).searchParams);
    return json(await listMine(caller.address, MineQuerySchema.parse(params)));
  } catch (error) {
    return feedbackErrorResponse(error);
  }
}

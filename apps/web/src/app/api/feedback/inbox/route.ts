import { InboxQuerySchema } from '@/lib/feedback/contract';
import { feedbackCaller, feedbackErrorResponse, isCaller, json } from '@/lib/feedback/http';
import { listInbox } from '@/lib/feedback/reports';

export const dynamic = 'force-dynamic';

/** The inbox, for the platform admin: newest first, filtered by status and kind. */
export async function GET(request: Request) {
  const caller = await feedbackCaller(request, 'admin');
  if (!isCaller(caller)) return caller;
  try {
    const params = Object.fromEntries(new URL(request.url).searchParams);
    return json(await listInbox(InboxQuerySchema.parse(params)));
  } catch (error) {
    return feedbackErrorResponse(error);
  }
}

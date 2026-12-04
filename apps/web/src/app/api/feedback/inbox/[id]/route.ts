import { z } from 'zod';

import { FeedbackUpdateSchema } from '@/lib/feedback/contract';
import { feedbackCaller, feedbackErrorResponse, isCaller, json, readJsonBody } from '@/lib/feedback/http';
import { getReport, updateReport } from '@/lib/feedback/reports';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

const notFound = () => json({ code: 'NOT_FOUND', message: 'That report is gone.' }, 404);

/** One report in full, for the platform admin. */
export async function GET(request: Request, { params }: Context) {
  const caller = await feedbackCaller(request, 'admin');
  if (!isCaller(caller)) return caller;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();
  try {
    return json({ report: await getReport(id) });
  } catch (error) {
    return feedbackErrorResponse(error);
  }
}

/** Triage: the status, the note the tester sees, and the fixed-in link only the admin sees. */
export async function PATCH(request: Request, { params }: Context) {
  const caller = await feedbackCaller(request, 'admin', { write: true });
  if (!isCaller(caller)) return caller;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();
  try {
    const body = FeedbackUpdateSchema.parse(await readJsonBody(request, 8 * 1024));
    return json({ report: await updateReport(caller.address, id, body) });
  } catch (error) {
    return feedbackErrorResponse(error);
  }
}

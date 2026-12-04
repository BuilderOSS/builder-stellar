import { after } from 'next/server';

import { getAuthOrigin } from '@/lib/auth/server';
import { feedbackCaller, feedbackErrorResponse, isCaller, json, readJsonBody } from '@/lib/feedback/http';
import { notifyNewFlag } from '@/lib/feedback/notify';
import { serverEnvironment, submitReport } from '@/lib/feedback/reports';

export const dynamic = 'force-dynamic';

/** Three screenshots of 600 KB as base64, plus the message, marks and context. */
const MAX_BODY_BYTES = 3 * 1024 * 1024;

/** A tester sends a flag. 30 an hour each; the optional webhook goes out after the response. */
export async function POST(request: Request) {
  const caller = await feedbackCaller(request, 'tester', { write: true });
  if (!isCaller(caller)) return caller;
  const body = await readJsonBody(request, MAX_BODY_BYTES);
  if (body === null) return json({ code: 'INVALID', message: 'That flag is too large or unreadable.' }, 413);
  try {
    const report = await submitReport(caller.address, body as never);
    const origin = getAuthOrigin(request);
    after(() =>
      notifyNewFlag(
        {
          id: report.id,
          kind: report.kind,
          reporter: caller.address,
          path: report.path,
          message: report.message,
          environment: serverEnvironment()
        },
        origin
      )
    );
    return json({ report }, 201);
  } catch (error) {
    return feedbackErrorResponse(error);
  }
}

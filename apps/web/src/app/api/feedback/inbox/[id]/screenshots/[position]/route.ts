import { z } from 'zod';

import { feedbackCaller, feedbackErrorResponse, isCaller, json } from '@/lib/feedback/http';
import { readScreenshot } from '@/lib/feedback/reports';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string; position: string }> };

/**
 * A screenshot's bytes, for the platform admin only; testers never read them back, not even their
 * own. Private and uncached, and never rendered as anything but the image it is.
 */
export async function GET(request: Request, { params }: Context) {
  const caller = await feedbackCaller(request, 'admin');
  if (!isCaller(caller)) return caller;
  const { id, position } = await params;
  const at = Number(position);
  if (!z.uuid().safeParse(id).success || !Number.isInteger(at) || at < 0 || at > 2) {
    return json({ code: 'NOT_FOUND', message: 'No screenshot there.' }, 404);
  }
  try {
    const shot = await readScreenshot(id, at);
    return new Response(new Uint8Array(shot.data), {
      headers: {
        'Content-Type': shot.mime,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `inline; filename="flag-${id.slice(0, 8)}-${at + 1}"`
      }
    });
  } catch (error) {
    return feedbackErrorResponse(error);
  }
}

import { appdataEnabled } from '@/lib/appdata/db';
import { getAuthSession } from '@/lib/auth/server';
import { accessFor } from '@/lib/feedback/access';
import type { FeedbackAccess } from '@/lib/feedback/contract';
import { feedbackErrorResponse, json } from '@/lib/feedback/http';

export const dynamic = 'force-dynamic';

const NONE: FeedbackAccess = { enabled: false, tester: false, admin: false };

/** Whether the signed-in account sees the Flag it tab, and whether it reads the inbox. Never an error for a visitor. */
export async function GET() {
  if (!appdataEnabled()) return json(NONE);
  const session = await getAuthSession();
  if (!session.address) return json({ ...NONE, enabled: true });
  try {
    return json({ enabled: true, ...(await accessFor(session.address)) } satisfies FeedbackAccess);
  } catch (error) {
    return feedbackErrorResponse(error);
  }
}

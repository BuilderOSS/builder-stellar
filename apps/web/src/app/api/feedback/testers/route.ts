import { TesterAddSchema } from '@/lib/feedback/contract';
import { feedbackCaller, feedbackErrorResponse, isCaller, json, readJsonBody } from '@/lib/feedback/http';
import { addTester, listTesters } from '@/lib/feedback/testers';

export const dynamic = 'force-dynamic';

/** Who has the Flag it tab, besides the platform admin. */
export async function GET(request: Request) {
  const caller = await feedbackCaller(request, 'admin');
  if (!isCaller(caller)) return caller;
  try {
    return json({ testers: await listTesters() });
  } catch (error) {
    return feedbackErrorResponse(error);
  }
}

/** Give an account the tab. It grants nothing else. Audited. */
export async function POST(request: Request) {
  const caller = await feedbackCaller(request, 'admin', { write: true });
  if (!isCaller(caller)) return caller;
  try {
    const { address, label } = TesterAddSchema.parse(await readJsonBody(request, 4 * 1024));
    return json({ tester: await addTester(caller.address, address, label) }, 201);
  } catch (error) {
    return feedbackErrorResponse(error);
  }
}

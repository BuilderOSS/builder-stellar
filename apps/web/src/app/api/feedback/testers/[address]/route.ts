import { AccountSchema } from '@/lib/feedback/contract';
import { feedbackCaller, feedbackErrorResponse, isCaller, json } from '@/lib/feedback/http';
import { removeTester } from '@/lib/feedback/testers';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ address: string }> };

/** Take the tab away. Their flags stay. Audited. */
export async function DELETE(request: Request, { params }: Context) {
  const caller = await feedbackCaller(request, 'admin', { write: true });
  if (!isCaller(caller)) return caller;
  const { address } = await params;
  if (!AccountSchema.safeParse(address).success) {
    return json({ code: 'NOT_FOUND', message: 'That account is not a tester.' }, 404);
  }
  try {
    await removeTester(caller.address, address);
    return json({ address });
  } catch (error) {
    return feedbackErrorResponse(error);
  }
}

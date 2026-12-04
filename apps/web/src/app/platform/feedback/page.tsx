import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';

import { FeedbackInbox } from '@/components/platform/feedback-inbox';
import { appdataEnabled } from '@/lib/appdata/db';
import { getAuthSession } from '@/lib/auth/server';
import { isPlatformAdmin } from '@/lib/feedback/access';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Flag it inbox', robots: { index: false, follow: false } };

/**
 * The platform admin's Flag it inbox. Unlike the rest of /platform it holds private data, so the
 * server checks the signed-in account against the Manager's admin and shows anyone else a 404.
 */
export default async function FeedbackInboxPage() {
  if (!appdataEnabled()) notFound();
  const session = await getAuthSession();
  if (!session.address || !(await isPlatformAdmin(session.address))) notFound();
  return (
    <Suspense>
      <FeedbackInbox admin={session.address} />
    </Suspense>
  );
}

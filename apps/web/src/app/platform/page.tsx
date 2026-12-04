import type { Metadata } from 'next';

import { PlatformOverview } from '@/components/platform/platform-overview';

export const metadata: Metadata = { title: 'Platform' };

/** The operator's overview: one status per area, what needs attention, and Flag it. */
export default function PlatformPage() {
  return <PlatformOverview />;
}

import type { Metadata } from 'next';

import { PlatformStoragePage } from '@/components/platform/platform-pages';

export const metadata: Metadata = { title: 'Shared storage · Platform' };

export default function Page() {
  return <PlatformStoragePage />;
}

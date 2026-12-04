import type { Metadata } from 'next';

import { PlatformTribesPage } from '@/components/platform/platform-pages';

export const metadata: Metadata = { title: 'Tribes · Platform' };

export default function Page() {
  return <PlatformTribesPage />;
}

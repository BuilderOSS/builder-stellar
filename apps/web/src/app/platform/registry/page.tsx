import type { Metadata } from 'next';

import { PlatformRegistryPage } from '@/components/platform/platform-pages';

export const metadata: Metadata = { title: 'Registry · Platform' };

export default function Page() {
  return <PlatformRegistryPage />;
}

import type { Metadata } from 'next';

import { PlatformFactoryPage } from '@/components/platform/platform-pages';

export const metadata: Metadata = { title: 'Factory and admin · Platform' };

export default function Page() {
  return <PlatformFactoryPage />;
}

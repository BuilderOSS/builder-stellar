import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { PlatformShell } from '@/components/platform/platform-shell';

// Public chain data, but operator pages: linked only for the platform admin, kept out of search.
export const metadata: Metadata = { robots: { index: false, follow: false } };

/** The Platform pages: shared storage, every tribe's storage, the registry, the factory and Flag it. */
export default function PlatformLayout({ children }: { children: ReactNode }) {
  return <PlatformShell>{children}</PlatformShell>;
}

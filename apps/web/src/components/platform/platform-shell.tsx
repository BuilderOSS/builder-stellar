'use client';

import type { ReactNode } from 'react';
import { css } from 'styled-system/css';

import { Callout } from '@/components/ui';

import { PlatformDataProvider, usePlatformData } from './platform-data';
import { PlatformNav } from './platform-nav';

const layout = css({
  display: 'grid',
  gap: { base: '5', lg: '10' },
  lg: { gridTemplateColumns: '200px minmax(0, 1fr)', alignItems: 'start' }
});
const content = css({ display: 'grid', gap: '6', minW: '0' });

function NetworkNotice() {
  const { admin, networkReady } = usePlatformData();
  if (!admin || networkReady) return null;
  return (
    <Callout
      variant="warning"
      title="Switch your wallet's network"
      description="Reading works, but changes are blocked until your wallet is on the same network as Tribe Builder."
    />
  );
}

/** Every Platform page shares the chain data, the side navigation and the wallet network notice. */
export function PlatformShell({ children }: { children: ReactNode }) {
  return (
    <PlatformDataProvider>
      <div className={layout}>
        <PlatformNav />
        <div className={content}>
          <NetworkNotice />
          {children}
        </div>
      </div>
    </PlatformDataProvider>
  );
}

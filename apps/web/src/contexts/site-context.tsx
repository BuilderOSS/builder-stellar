'use client';

import { createContext, type ReactNode, useContext } from 'react';

import type { PublicSite } from '@/lib/site-config/schema';

const SiteContext = createContext<PublicSite | null>(null);

/** The white-label site this page is served on, set by the root layout from middleware's header. */
export function SiteProvider({ site, children }: { site: PublicSite | null; children: ReactNode }) {
  return <SiteContext.Provider value={site}>{children}</SiteContext.Provider>;
}

/** The site this page is on, or null on tribes.build (and previews). */
export function useSite(): PublicSite | null {
  return useContext(SiteContext);
}

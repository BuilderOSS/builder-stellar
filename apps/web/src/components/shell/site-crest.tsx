'use client';

import { Crest } from '@/components/ui';
import { useSite } from '@/contexts/site-context';

/** The site's own crest (its logo, or its initials), for pages outside the tribe's shell. */
export function SiteCrest({ size = 'xl' }: { size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const site = useSite();
  if (!site) return null;
  return <Crest name={site.name} seed={site.daoId} src={site.logo} size={size} />;
}

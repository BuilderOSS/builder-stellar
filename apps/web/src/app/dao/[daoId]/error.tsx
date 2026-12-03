'use client';

import { RouteError } from '@/components/route-error';
import { useSite } from '@/contexts/site-context';

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // On a white-label site, home is the tribe's own home page.
  const site = useSite();
  const homeLabel = site ? 'Go to the home page' : 'Go to Tribe Builder home';
  return <RouteError error={error} reset={reset} title="This page didn't load" homeLabel={homeLabel} />;
}

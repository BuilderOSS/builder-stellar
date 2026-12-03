import { headers } from 'next/headers';

import { siteOrigin } from '@/lib/site-config/metadata';
import { currentSite } from '@/lib/site-config/server';

/** A white-label site, as a share card names it: its name, and the host the card links back to. */
export type CardSite = { name: string; host: string };

/** What a tribe card says when the tribe has no description of its own. */
export const TRIBE_FALLBACK_SUBTITLE = 'A tribe on Tribe Builder.';
/** The same, on a white-label site, which never names the platform. */
export const SITE_TRIBE_FALLBACK_SUBTITLE = 'A tribe on Stellar.';

/**
 * The site a share image is drawn for, from the request's host, or null on tribes.build. For the
 * tribe image routes, which render per request.
 */
export async function currentCardSite(): Promise<CardSite | null> {
  const site = await currentSite();
  if (!site) return null;
  return { name: site.name, host: siteOrigin(site, (await headers()).get('host')).host };
}

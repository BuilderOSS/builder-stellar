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
 * The site a tribe's share image is drawn for, from the request's host: null on tribes.build, or
 * 'other-tribe' when a site host is asked for another tribe's image. Pages link a site's images by
 * its Token address (the route the middleware rewrites to), so anything else on a site host is
 * someone dressing another tribe in the site's name: the routes answer 404.
 */
export async function shareCardSite(routeId: string): Promise<CardSite | null | 'other-tribe'> {
  const site = await currentSite();
  if (!site) return null;
  if (routeId !== site.daoId) return 'other-tribe';
  return { name: site.name, host: siteOrigin(site, (await headers()).get('host')).host };
}

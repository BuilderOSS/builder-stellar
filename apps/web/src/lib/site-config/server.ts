import { headers } from 'next/headers';

import { SITE_HEADER, SITE_PATH_HEADER, siteById } from './registry';
import type { SiteConfig } from './schema';

/**
 * The site serving this request, from the header middleware set (never the visitor's: middleware
 * removes theirs first). Null on tribes.build. Page code only: API routes are not matched by the
 * middleware, so they must not read this.
 */
export async function currentSite(): Promise<SiteConfig | null> {
  return siteById((await headers()).get(SITE_HEADER));
}

/** The path and query the visitor asked for on a site host, before middleware rewrote it. */
export async function requestedSitePath(): Promise<string | null> {
  return (await headers()).get(SITE_PATH_HEADER);
}

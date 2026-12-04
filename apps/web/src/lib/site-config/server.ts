import { headers } from 'next/headers';

import { SITE_PATH_HEADER, siteForHost } from './registry';
import type { SiteConfig } from './schema';

/**
 * The site serving this request, worked out from its Host (or SITE_ID), the same way middleware
 * does. It never reads a header a visitor could send: some pages, such as a 404 under /images/,
 * render without the middleware running. Null on tribes.build.
 */
export async function currentSite(): Promise<SiteConfig | null> {
  return siteForHost((await headers()).get('host'));
}

/** The path and query the visitor asked for on a site host, before middleware rewrote it. */
export async function requestedSitePath(): Promise<string | null> {
  return (await headers()).get(SITE_PATH_HEADER);
}

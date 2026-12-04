import { SITE_SOURCES } from '@/config/sites.generated';
import { LEGACY_SITE_ORIGIN, PRODUCTION_SITE_ORIGIN } from '@/lib/site';

import { type NetworkName, parseSiteSources, type SiteConfig, type SiteSource } from './schema';
import { parseSiteTheme } from './theme';

/** Request header middleware sets to the path the visitor asked for, before any rewrite. */
export const SITE_PATH_HEADER = 'x-site-path';

/**
 * Every site in sites/, checked against the platform's own hosts. Not NEXT_PUBLIC_SITE_URL: a
 * deployment that serves one site sets that to the site's own origin.
 */
export function parseSites(sources: ReadonlyArray<SiteSource>): SiteConfig[] {
  return parseSiteSources(sources, [PRODUCTION_SITE_ORIGIN, LEGACY_SITE_ORIGIN], parseSiteTheme);
}

let registered: { sites: SiteConfig[] } | { error: unknown } | undefined;

/**
 * Every site in sites/, parsed once. Codegen already refused an invalid site, so a failure here
 * means the generated file was edited by hand; it is remembered rather than re-parsed per request.
 */
export function registeredSites(): SiteConfig[] {
  if (!registered) {
    try {
      registered = { sites: parseSites(SITE_SOURCES) };
    } catch (error) {
      registered = { error };
    }
  }
  if ('error' in registered) throw registered.error;
  return registered.sites;
}

/** The network this deployment serves (NEXT_PUBLIC_NETWORK). */
export function deploymentNetwork(): NetworkName {
  return (process.env.NEXT_PUBLIC_NETWORK?.trim() || 'testnet') as NetworkName;
}

export function siteById(id: string | null | undefined, sites = registeredSites()): SiteConfig | null {
  if (!id) return null;
  return sites.find((site) => site.id === id) ?? null;
}

/**
 * The host a request was sent to: its Host header, else its URL's host. Next's own URL can name the
 * server (localhost) rather than the host the visitor used, so the header comes first.
 */
export function requestHost(request: { headers: Headers; url: string }): string {
  return request.headers.get('host') ?? new URL(request.url).host;
}

/** The host name of a Host header or URL host: lowercase, without port or trailing dot. */
export function hostNameOf(host: string | null | undefined): string {
  if (!host) return '';
  const value = host.trim().toLowerCase();
  // IPv6 literals ([::1]:4242) never name a site.
  if (value.startsWith('[')) return '';
  return value.replace(/:\d+$/, '').replace(/\.$/, '');
}

/**
 * The site serving a request, or null for the platform (tribes.build, previews and every host not
 * listed in a site). Only sites on this deployment's network count: a testnet deployment never
 * serves a public-network site's host, or the reverse.
 *
 * SITE_ID set: the deployment serves only that site, on every host (one deployment per customer).
 * An unknown SITE_ID, or one for another network, throws, so a misconfigured deployment fails
 * loudly instead of showing the platform.
 */
export function siteForHost(
  host: string | null | undefined,
  sites = registeredSites(),
  siteId = process.env.SITE_ID?.trim(),
  network = deploymentNetwork()
): SiteConfig | null {
  if (siteId) {
    const site = siteById(siteId, sites);
    if (!site) throw new Error(`SITE_ID "${siteId}" doesn't match any site in sites/.`);
    if (site.network !== network) {
      throw new Error(`SITE_ID "${siteId}" is a ${site.network} site; this deployment is on ${network}.`);
    }
    return site;
  }
  const name = hostNameOf(host);
  if (!name) return null;
  return (
    sites.find((site) => site.network === network && (site.hosts.includes(name) || site.devHosts.includes(name))) ??
    null
  );
}

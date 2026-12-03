import { SITE_SOURCES } from '@/config/sites.generated';

import { type SiteConfig, siteConfigSchema } from './schema';

/** Request header middleware sets to the site serving the request. Never trusted from the client. */
export const SITE_HEADER = 'x-site-id';
/** Request header middleware sets to the path the visitor asked for, before any rewrite. */
export const SITE_PATH_HEADER = 'x-site-path';

/**
 * Parses every site and checks that ids, hosts and tribes are unique. Throws with the site's file
 * on the first problem, so a bad site.json fails codegen-time tests and the build, not a request.
 */
export function parseSites(sources: ReadonlyArray<{ file: string; config: unknown }>): SiteConfig[] {
  const sites: SiteConfig[] = [];
  const seenIds = new Map<string, string>();
  const seenHosts = new Map<string, string>();

  for (const { file, config } of sources) {
    const parsed = siteConfigSchema.safeParse(config);
    if (!parsed.success) {
      throw new Error(
        `${file}: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.message}`).join('; ')}`
      );
    }
    const site = parsed.data;
    const folder = file.split('/').at(-2);
    if (folder && folder !== site.id) throw new Error(`${file}: id "${site.id}" must match its folder "${folder}".`);
    if (seenIds.has(site.id)) throw new Error(`${file}: id "${site.id}" is also used by ${seenIds.get(site.id)}.`);
    seenIds.set(site.id, file);
    for (const host of [...site.hosts, ...site.devHosts]) {
      if (seenHosts.has(host)) throw new Error(`${file}: host "${host}" is also used by ${seenHosts.get(host)}.`);
      seenHosts.set(host, file);
    }
    sites.push(site);
  }
  return sites;
}

let registered: SiteConfig[] | undefined;

/** Every site in sites/, parsed once. */
export function registeredSites(): SiteConfig[] {
  registered ??= parseSites(SITE_SOURCES);
  return registered;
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
 * listed in a site).
 *
 * SITE_ID set: the deployment serves only that site, on every host (one deployment per customer).
 * An unknown SITE_ID throws, so a misconfigured deployment fails loudly instead of showing the platform.
 */
export function siteForHost(
  host: string | null | undefined,
  sites = registeredSites(),
  siteId = process.env.SITE_ID?.trim()
): SiteConfig | null {
  if (siteId) {
    const site = siteById(siteId, sites);
    if (!site) throw new Error(`SITE_ID "${siteId}" doesn't match any site in sites/.`);
    return site;
  }
  const name = hostNameOf(host);
  if (!name) return null;
  return sites.find((site) => site.hosts.includes(name) || site.devHosts.includes(name)) ?? null;
}

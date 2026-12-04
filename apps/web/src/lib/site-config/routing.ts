/**
 * How a site host maps the path a visitor asked for onto the app's routes.
 *
 * A site serves its tribe at clean paths: `/` is the tribe home and `/proposals/3` is
 * `/dao/<tribe>/proposals/3`. Middleware rewrites those (the address bar keeps the clean path). Every
 * other top-level platform page (Discover, Create, the platform market) is not part of a site, and
 * becomes a tribe path that doesn't exist, so it is a 404.
 *
 * A path that already starts with `/dao/` is left alone here: the tribe layout checks it is this
 * site's own tribe (redirecting to the clean path) or answers 404 (see app/dao/[daoId]/layout.tsx).
 * Middleware can't tell a slug from another tribe's without the read model.
 */

/** Paths served as they are on a site host: the API, build output, public files and legal pages. */
const PASS_THROUGH_PREFIXES = [
  '/api/',
  '/_next/',
  '/images/',
  '/assets/',
  '/site-assets/',
  '/samples/',
  '/pwa-icons/',
  '/dao/'
];
const PASS_THROUGH_PATHS = new Set([
  '/favicon.ico',
  '/icon.svg',
  '/manifest.webmanifest',
  '/robots.txt',
  '/sitemap.xml',
  // The software's terms apply on every host until a site links its own (see the site docs).
  '/terms',
  '/privacy',
  '/disclaimer'
]);

export type SiteRoute = { kind: 'pass' } | { kind: 'rewrite'; pathname: string };

export function routeSitePath(pathname: string, daoId: string): SiteRoute {
  if (PASS_THROUGH_PATHS.has(pathname) || pathname.startsWith('/apple-icon')) return { kind: 'pass' };
  if (PASS_THROUGH_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return { kind: 'pass' };
  const rest = pathname === '/' ? '' : pathname.replace(/\/+$/, '');
  return { kind: 'rewrite', pathname: `/dao/${encodeURIComponent(daoId)}${rest}` };
}

/**
 * For a `/dao/<id>/<rest>` request on a site host (path and query as the visitor sent them): the clean
 * path to send the visitor to, or null when it is not a tribe page. Share images and other generated
 * files keep their `/dao/` path, because that is where Next links them from the page metadata.
 */
export function cleanPathFor(requested: string): string | null {
  const queryAt = requested.indexOf('?');
  const pathname = queryAt === -1 ? requested : requested.slice(0, queryAt);
  const search = queryAt === -1 ? '' : requested.slice(queryAt);
  const match = /^\/dao\/[^/]+(\/.*)?$/.exec(pathname);
  if (!match) return null;
  const rest = match[1] ?? '';
  if (/\/(opengraph-image|twitter-image)[^/]*$/.test(rest)) return null;
  // Exactly one leading slash and no backslash, so the redirect can never leave the site
  // (`//host` and `/\host` are other hosts to a browser), whatever the server normalised first.
  const clean = `/${rest.replace(/\\/g, '/').replace(/^\/+/, '')}`;
  return `${clean}${search}`;
}

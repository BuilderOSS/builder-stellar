import type { Route } from 'next';

/**
 * The route id a tribe has on its own white-label site (see docs/WHITE_LABEL_SITES.md). There the
 * tribe lives at the root, so `daoRoute(SITE_ROUTE_ID, 'proposals')` is `/proposals`. DaoProvider
 * hands it out as `routeId` when the page is on the tribe's own site; it never appears in a URL.
 * A slug can't contain `~`, so it can't collide with one.
 */
export const SITE_ROUTE_ID = '~site';

/**
 * A page of a tribe. Build every tribe link with this (or the helpers below): it is the one place
 * that knows a tribe's path, on tribes.build (`/dao/<id>/…`) and on the tribe's own site (`/…`).
 * A test fails on `/dao/` paths written anywhere else (dao-routes.guard.test.ts).
 */
export function daoRoute(daoId: string, path = ''): Route {
  const normalizedPath = path ? `/${path.replace(/^\/+/, '')}` : '';
  if (daoId === SITE_ROUTE_ID) return (normalizedPath || '/') as Route;
  return `/dao/${encodeURIComponent(daoId)}${normalizedPath}` as Route;
}

/**
 * The delegate step for one of the viewer's tokens: delegation lives on the token page
 * (components/token-holder), opened with the delegate step chosen and scrolled to it.
 */
export function tokenDelegateRoute(routeId: string, tokenId: string | number): Route {
  return daoRoute(routeId, `token/${tokenId}?action=delegate#holder-controls-title`);
}

/** The id a DAO's URLs should use: its claimed slug once launched, otherwise the token address. */
export function daoRouteId(dao: { daoId: string; slug?: string | null }) {
  return dao.slug || dao.daoId;
}

/** Whether a path is a tribe page on tribes.build. */
export function isDaoPath(pathname: string) {
  return pathname.startsWith('/dao/');
}

/** A tribe's link as people read it on tribes.build, such as `/dao/lantern-club`, for copy, not hrefs. */
export function daoPathLabel(slug: string | null | undefined) {
  return `/dao/${slug ?? ''}`;
}

/**
 * The same page under the DAO's canonical id, or null when the URL already uses it.
 * Keeps the sub-path, query and hash: /dao/CABC…/proposals?x=1 → /dao/lantern-club/proposals?x=1
 * On the tribe's own site the URL has no id to swap, so this is always null there.
 */
export function canonicalDaoUrl(url: { pathname: string; search?: string; hash?: string }, routeId: string) {
  if (routeId === SITE_ROUTE_ID) return null;
  const match = /^\/dao\/([^/]+)(.*)$/.exec(url.pathname);
  if (!match) return null;
  let current = match[1];
  try {
    current = decodeURIComponent(current);
  } catch {
    // Leave a malformed segment as-is; it simply won't match.
  }
  if (current === routeId) return null;
  return `/dao/${encodeURIComponent(routeId)}${match[2]}${url.search ?? ''}${url.hash ?? ''}`;
}

export function daoAdminRoute(daoId: string, section = ''): Route {
  return daoRoute(daoId, `/admin${section}`);
}

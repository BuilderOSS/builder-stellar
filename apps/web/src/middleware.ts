import { type NextRequest, NextResponse } from 'next/server';

import type { NetworkName } from '@/config/networks';
import { buildContentSecurityPolicy, createNonce, cspMode } from '@/lib/content-security-policy';
import { requestHost, SITE_PATH_HEADER, siteForHost } from '@/lib/site-config/registry';
import { routeSitePath } from '@/lib/site-config/routing';

function isPrefetch(request: NextRequest) {
  return request.headers.has('next-router-prefetch') || request.headers.get('purpose') === 'prefetch';
}

/**
 * Two jobs, for every page request:
 *
 * 1. Sites. On a host listed in sites/ (or every host, when SITE_ID is set), the tribe is served at
 *    clean paths: `/proposals` is rewritten to `/dao/<tribe>/proposals`, and the request carries the
 *    path the visitor asked for in `x-site-path` for the tribe layout (any copy the visitor sent is
 *    removed first). Layouts work out the site from the host themselves. Prefetches are rewritten
 *    too, or the router would cache the platform's page for a site path. See
 *    docs/WHITE_LABEL_SITES.md.
 *
 * 2. Content-Security-Policy. Every page response gets a fresh script nonce and its policy. Next
 *    reads the nonce from the request's `content-security-policy` header and puts it on its own
 *    scripts; the root layout reads `x-nonce` for the theme boot script. The policy is enforced
 *    unless CSP_MODE=report-only. Pages get exactly one CSP header, this one: Next copies a
 *    middleware's response headers onto the request, so a second, nonce-free policy (here or in
 *    next.config.mjs) would hide the nonce from Next. Prefetches return no HTML of their own and get
 *    none. API routes and static files get their headers from next.config.mjs instead.
 */
export function middleware(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete(SITE_PATH_HEADER);

  let rewriteTo: URL | null = null;
  const site = siteForHost(requestHost(request));
  // The operator page is /platform; /admin is where people look for it first. Not on a site, where
  // /admin is the tribe's own Manage page.
  if (!site && request.nextUrl.pathname === '/admin') {
    const to = request.nextUrl.clone();
    to.pathname = '/platform';
    return NextResponse.redirect(to, 307);
  }
  if (site) {
    requestHeaders.set(SITE_PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
    const route = routeSitePath(request.nextUrl.pathname, site.daoId);
    if (route.kind === 'rewrite') {
      rewriteTo = request.nextUrl.clone();
      rewriteTo.pathname = route.pathname;
    }
  }

  const forward = (headers: Headers) =>
    rewriteTo ? NextResponse.rewrite(rewriteTo, { request: { headers } }) : NextResponse.next({ request: { headers } });

  if (isPrefetch(request)) return forward(requestHeaders);

  const nonce = createNonce();
  const mode = cspMode(process.env.CSP_MODE);
  const network = (process.env.NEXT_PUBLIC_NETWORK || 'testnet') as NetworkName;
  const policy = buildContentSecurityPolicy({
    nonce,
    network,
    dev: process.env.NODE_ENV === 'development',
    walletConnect: Boolean(process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim()) && network !== 'local',
    upgradeInsecureRequests: mode === 'enforce' && request.nextUrl.protocol === 'https:'
  });

  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('content-security-policy', policy);
  const response = forward(requestHeaders);
  response.headers.set(mode === 'enforce' ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only', policy);
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only, prefetches included: not API routes, build assets or public files. Every
      // exclusion is anchored at the root, so no tribe slug in a path can match one. Share images
      // do pass through.
      source:
        '/((?!api/|_next/static|_next/image|images/|assets/|site-assets/|samples/|pwa-icons/|favicon\\.ico|icon\\.svg|apple-icon|manifest\\.webmanifest).*)'
    }
  ]
};

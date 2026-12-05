import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

const { DAO } = vi.hoisted(() => ({ DAO: `C${'A'.repeat(55)}` }));

vi.mock('@/config/sites.generated', () => ({
  SITE_SOURCES: [
    {
      file: 'sites/lantern/site.json',
      config: { id: 'lantern', name: 'Lantern Club', network: 'testnet', daoId: DAO, devHosts: ['lantern.localhost'] }
    }
  ]
}));

import { middleware } from './middleware';

function request(url: string, headers: Record<string, string> = {}) {
  return new NextRequest(url, { headers });
}

/** The request headers middleware forwarded to the page, as Next encodes them on the response. */
function forwarded(response: Response, name: string) {
  return response.headers.get(`x-middleware-request-${name}`);
}

describe('middleware on the platform', () => {
  it('serves the page as it is, with a CSP nonce', () => {
    const response = middleware(request('http://localhost:4242/discover'));
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(forwarded(response, 'x-nonce')).toBeTruthy();
    expect(response.headers.get('content-security-policy')).toContain('nonce-');
  });

  it("removes a visitor's own site path header", () => {
    const response = middleware(request('http://localhost:4242/discover', { 'x-site-path': '/dao/x' }));
    expect(forwarded(response, 'x-site-path')).toBeNull();
  });

  it('stays the platform whatever site header a visitor sends', () => {
    const response = middleware(request('http://localhost:4242/discover', { 'x-site-id': 'lantern' }));
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
  });
});

describe('/admin', () => {
  it('sends the platform admin page to /platform on the platform', () => {
    const response = middleware(request('http://localhost:4242/admin'));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost:4242/platform');
  });

  it("is the tribe's own Manage page on a site", () => {
    const response = middleware(request('http://lantern.localhost:4242/admin'));
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('x-middleware-rewrite')).toBe(`http://lantern.localhost:4242/dao/${DAO}/admin`);
  });
});

describe('middleware on a site host', () => {
  it('serves the tribe at clean paths and passes on the path the visitor asked for', () => {
    const response = middleware(request('http://lantern.localhost:4242/proposals/3?tab=votes'));
    expect(response.headers.get('x-middleware-rewrite')).toBe(
      `http://lantern.localhost:4242/dao/${DAO}/proposals/3?tab=votes`
    );
    expect(forwarded(response, 'x-site-path')).toBe('/proposals/3?tab=votes');
    expect(response.headers.get('content-security-policy')).toContain('nonce-');
  });

  it('serves the tribe home at the root', () => {
    const response = middleware(request('http://lantern.localhost:4242/'));
    expect(response.headers.get('x-middleware-rewrite')).toBe(`http://lantern.localhost:4242/dao/${DAO}`);
  });

  it('rewrites prefetches too, so the router never caches a platform page for a site path', () => {
    const response = middleware(request('http://lantern.localhost:4242/marketplace', { 'next-router-prefetch': '1' }));
    expect(response.headers.get('x-middleware-rewrite')).toBe(`http://lantern.localhost:4242/dao/${DAO}/marketplace`);
    expect(response.headers.get('content-security-policy')).toBeNull();
  });

  it('replaces a forged path header with the real path', () => {
    const response = middleware(request('http://lantern.localhost:4242/', { 'x-site-path': '/dao/other' }));
    expect(forwarded(response, 'x-site-path')).toBe('/');
  });

  it('leaves /dao/ paths for the tribe layout to check', () => {
    const response = middleware(request(`http://lantern.localhost:4242/dao/${DAO}/treasury`));
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(forwarded(response, 'x-site-path')).toBe(`/dao/${DAO}/treasury`);
  });
});

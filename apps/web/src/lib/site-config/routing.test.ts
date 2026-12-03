import { describe, expect, it } from 'vitest';

import { cleanPathFor, routeSitePath } from './routing';

const DAO = `C${'A'.repeat(55)}`;

describe('routeSitePath', () => {
  it.each([
    ['/', `/dao/${DAO}`],
    ['/proposals', `/dao/${DAO}/proposals`],
    ['/proposals/3/', `/dao/${DAO}/proposals/3`],
    ['/marketplace', `/dao/${DAO}/marketplace`],
    ['/opengraph-image', `/dao/${DAO}/opengraph-image`],
    // Platform pages become tribe paths that don't exist, so the site answers 404.
    ['/discover', `/dao/${DAO}/discover`],
    ['/create', `/dao/${DAO}/create`]
  ])('serves %s from the tribe at %s', (path, rewritten) => {
    expect(routeSitePath(path, DAO)).toEqual({ kind: 'rewrite', pathname: rewritten });
  });

  it.each([
    '/api/dao/x/claims',
    '/_next/static/chunk.js',
    '/images/dao-logo.png',
    '/pwa-icons/192',
    '/site-assets/example/logo.svg',
    '/favicon.ico',
    '/manifest.webmanifest',
    '/apple-icon',
    '/terms',
    '/privacy',
    '/disclaimer',
    `/dao/${DAO}/proposals`
  ])('leaves %s as it is', (path) => {
    expect(routeSitePath(path, DAO)).toEqual({ kind: 'pass' });
  });
});

describe('cleanPathFor', () => {
  it('drops the /dao/<id> prefix and keeps the query', () => {
    expect(cleanPathFor(`/dao/${DAO}`)).toBe('/');
    expect(cleanPathFor('/dao/lantern-club/proposals/3?tab=votes')).toBe('/proposals/3?tab=votes');
  });

  it('never sends a visitor off the site', () => {
    expect(cleanPathFor('/dao/lantern-club//evil.example/a')).toBe('/evil.example/a');
    expect(cleanPathFor('/dao/lantern-club/\\evil.example')).toBe('/evil.example');
    expect(cleanPathFor('/dao/lantern-club///\\evil.example?x=1')).toBe('/evil.example?x=1');
  });

  it('leaves share images and non-tribe paths alone', () => {
    expect(cleanPathFor('/dao/lantern-club/opengraph-image-1a2b3c')).toBeNull();
    expect(cleanPathFor('/dao/lantern-club/proposals/3/twitter-image')).toBeNull();
    expect(cleanPathFor('/proposals')).toBeNull();
    expect(cleanPathFor('')).toBeNull();
  });
});

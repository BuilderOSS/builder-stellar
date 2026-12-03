import { describe, expect, it } from 'vitest';

import {
  canonicalDaoUrl,
  daoAdminRoute,
  daoPathLabel,
  daoRoute,
  daoRouteId,
  isDaoPath,
  SITE_ROUTE_ID,
  tokenDelegateRoute
} from './dao-routes';

const ADDRESS = `C${'A'.repeat(55)}`;

describe('daoRouteId', () => {
  it('uses the claimed slug once launched, the address otherwise', () => {
    expect(daoRouteId({ daoId: ADDRESS, slug: 'lantern-club' })).toBe('lantern-club');
    expect(daoRouteId({ daoId: ADDRESS, slug: null })).toBe(ADDRESS);
    expect(daoRouteId({ daoId: ADDRESS })).toBe(ADDRESS);
  });
});

describe('canonicalDaoUrl', () => {
  it('swaps the address for the slug and keeps path, query and hash', () => {
    expect(
      canonicalDaoUrl(
        { pathname: `/dao/${ADDRESS}/proposals/3`, search: '?tab=votes', hash: '#reason' },
        'lantern-club'
      )
    ).toBe('/dao/lantern-club/proposals/3?tab=votes#reason');
  });

  it('returns null when the URL is already canonical or not a DAO page', () => {
    expect(canonicalDaoUrl({ pathname: '/dao/lantern-club/treasury' }, 'lantern-club')).toBeNull();
    expect(canonicalDaoUrl({ pathname: '/discover' }, 'lantern-club')).toBeNull();
  });

  it('sends a requested (unclaimed) slug back to the address', () => {
    expect(canonicalDaoUrl({ pathname: '/dao/maybe-mine' }, ADDRESS)).toBe(`/dao/${ADDRESS}`);
  });
});

describe('tokenDelegateRoute', () => {
  it('opens the token page on the delegate step', () => {
    expect(tokenDelegateRoute('lantern-club', 7)).toBe(
      '/dao/lantern-club/token/7?action=delegate#holder-controls-title'
    );
  });
});

describe('tribe links on its own white-label site', () => {
  it('drop the /dao/<id> prefix', () => {
    expect(daoRoute(SITE_ROUTE_ID)).toBe('/');
    expect(daoRoute(SITE_ROUTE_ID, 'proposals/3')).toBe('/proposals/3');
    expect(daoRoute(SITE_ROUTE_ID, '/proposals')).toBe('/proposals');
    expect(daoAdminRoute(SITE_ROUTE_ID, '/claims')).toBe('/admin/claims');
    expect(tokenDelegateRoute(SITE_ROUTE_ID, 7)).toBe('/token/7?action=delegate#holder-controls-title');
  });

  it('never swap the address bar to a /dao/ path', () => {
    expect(canonicalDaoUrl({ pathname: '/proposals' }, SITE_ROUTE_ID)).toBeNull();
    expect(canonicalDaoUrl({ pathname: '/dao/lantern-club/proposals' }, SITE_ROUTE_ID)).toBeNull();
  });

  it('keep tribes.build links unchanged', () => {
    expect(daoRoute('lantern-club', 'proposals')).toBe('/dao/lantern-club/proposals');
    expect(daoRoute('lantern-club')).toBe('/dao/lantern-club');
  });
});

describe('isDaoPath and daoPathLabel', () => {
  it('recognise and spell tribes.build tribe paths', () => {
    expect(isDaoPath('/dao/lantern-club/treasury')).toBe(true);
    expect(isDaoPath('/discover')).toBe(false);
    expect(daoPathLabel('lantern-club')).toBe('/dao/lantern-club');
  });
});

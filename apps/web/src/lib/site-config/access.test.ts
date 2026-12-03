import { describe, expect, it } from 'vitest';

import { isOpenTribePath, siteAccess, tribeSubpath } from './access';

const SIGNED_OUT = {
  sessionLoading: false,
  address: null,
  membershipLoading: false,
  isMember: false,
  canManage: false
};
const MEMBER = { ...SIGNED_OUT, address: 'GMEMBER', isMember: true };
const VISITOR = { ...SIGNED_OUT, address: 'GVISITOR' };

describe('tribeSubpath', () => {
  it.each([
    ['/', '/'],
    ['/proposals', '/proposals'],
    ['/proposals/', '/proposals'],
    ['/dao/builder-claims', '/'],
    ['/dao/builder-claims/', '/'],
    ['/dao/builder-claims/claims', '/claims'],
    ['/dao/CABC/proposals/3', '/proposals/3']
  ])('%s is %s inside the tribe', (pathname, expected) => {
    expect(tribeSubpath(pathname)).toBe(expected);
  });
});

describe('isOpenTribePath', () => {
  it('keeps the claims page open, on a site and on tribes.build', () => {
    expect(isOpenTribePath('/claims')).toBe(true);
    expect(isOpenTribePath('/claims/')).toBe(true);
    expect(isOpenTribePath('/dao/builder-claims/claims')).toBe(true);
  });

  it('closes every other tribe page', () => {
    for (const path of ['/', '/proposals', '/treasury', '/members', '/claimsx', '/admin/claims']) {
      expect(isOpenTribePath(path)).toBe(false);
    }
  });
});

describe('siteAccess', () => {
  it('opens every page of a public site, or of tribes.build', () => {
    expect(siteAccess({ access: 'public', pathname: '/proposals', ...SIGNED_OUT })).toBe('open');
    expect(siteAccess({ access: undefined, pathname: '/proposals', ...SIGNED_OUT })).toBe('open');
  });

  it('shows the landing page to a signed-out visitor on a members-only site', () => {
    expect(siteAccess({ access: 'members-only', pathname: '/', ...SIGNED_OUT })).toBe('landing');
    expect(siteAccess({ access: 'members-only', pathname: '/proposals/3', ...SIGNED_OUT })).toBe('landing');
  });

  it('keeps the claims page open to everyone, so invitees can join', () => {
    expect(siteAccess({ access: 'members-only', pathname: '/claims', ...SIGNED_OUT })).toBe('open');
    expect(siteAccess({ access: 'members-only', pathname: '/claims', ...VISITOR })).toBe('open');
  });

  it('waits while the session loads instead of flashing the landing page', () => {
    expect(siteAccess({ access: 'members-only', pathname: '/', ...SIGNED_OUT, sessionLoading: true })).toBe('checking');
  });

  it('waits while membership loads for a signed-in visitor', () => {
    expect(siteAccess({ access: 'members-only', pathname: '/', ...VISITOR, membershipLoading: true })).toBe('checking');
  });

  it('shows the landing page to a signed-in visitor without a membership', () => {
    expect(siteAccess({ access: 'members-only', pathname: '/treasury', ...VISITOR })).toBe('landing');
  });

  it('opens the site to members, even while membership refreshes', () => {
    expect(siteAccess({ access: 'members-only', pathname: '/treasury', ...MEMBER })).toBe('open');
    expect(siteAccess({ access: 'members-only', pathname: '/', ...MEMBER, membershipLoading: true })).toBe('open');
  });

  it('opens the site to the launch admin in Setup, before anyone holds a membership', () => {
    expect(siteAccess({ access: 'members-only', pathname: '/setup', ...VISITOR, canManage: true })).toBe('open');
  });
});

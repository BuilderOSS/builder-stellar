import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it, vi } from 'vitest';

const wallet = vi.hoisted(() => ({ isAuthenticated: false, isAuthBusy: false, connect: vi.fn() }));
vi.mock('./wallet-session', () => ({ useWalletSession: () => wallet }));

import { MembersOnlyLanding, SiteSectionNotFound } from './members-only-landing';

// The existing Vitest config uses classic JSX, while Next uses the automatic runtime.
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());

const render = (claims: { href: string; label: string } | null = { href: '/claims', label: 'Join' }) =>
  renderToStaticMarkup(<MembersOnlyLanding name="Builder Claims" seed="CTOKEN" claims={claims} />).replace(
    /<!-- -->/g,
    ''
  );

describe('MembersOnlyLanding', () => {
  it('names the tribe, explains invitations, and says the data stays public', () => {
    wallet.isAuthenticated = false;
    const html = render();
    expect(html).toContain('Builder Claims is for members');
    expect(html).toContain('ask a member for an invitation');
    expect(html).toContain('the join page');
    expect(html).toContain('anyone can read them');
  });

  it('offers a signed-out visitor sign-in and the invitation page', () => {
    wallet.isAuthenticated = false;
    const html = render();
    expect(html).toContain('Connect wallet');
    expect(html).toContain('href="/claims"');
    expect(html).toContain('Claim with an invitation');
  });

  it('tells a signed-in visitor without a membership, and offers to claim one', () => {
    wallet.isAuthenticated = true;
    const html = render();
    expect(html).not.toContain('Connect wallet');
    expect(html).toContain('doesn&#x27;t hold a membership');
    expect(html).toContain('Claim a membership');
  });

  it('leaves out the claims link when the tribe takes no claims', () => {
    wallet.isAuthenticated = false;
    const html = render(null);
    expect(html).not.toContain('Claim with an invitation');
    expect(html).not.toContain('claims page');
    expect(html).toContain('ask a member how to become one');
  });
});

describe('SiteSectionNotFound', () => {
  it('says the page is not part of this site and links home', () => {
    const html = renderToStaticMarkup(<SiteSectionNotFound homeHref="/" />);
    expect(html).toContain('Page not found');
    expect(html).toContain('href="/"');
  });
});

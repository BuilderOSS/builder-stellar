import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const requestHeaders = vi.hoisted(() => ({ value: new Headers() }));
const passthrough = vi.hoisted(
  () =>
    ({ children }: { children?: unknown }) =>
      children
);
vi.mock('next/headers', () => ({ headers: async () => requestHeaders.value }));
vi.mock('@builder-stellar/design-tokens/fonts', () => ({ fontVariables: 'fonts' }));
vi.mock('@/components/shell/app-shell', () => ({ GlobalShell: passthrough }));
vi.mock('@/components/shell/wallet-session', () => ({ WalletSessionProvider: passthrough }));
vi.mock('@/components/warm-ink-theme', () => ({ WarmInkThemeRuntime: () => null }));
vi.mock('@/components/app-toaster', () => ({ AppToaster: () => null }));
vi.mock('@/components/agentation-dev-toolbar', () => ({ AgentationDevToolbar: () => null }));

import RootLayout, { generateMetadata, generateViewport } from './layout';
import manifest from './manifest';

describe('RootLayout', () => {
  beforeEach(() => vi.stubGlobal('React', React));

  it("puts the request's CSP nonce on the theme boot script", async () => {
    requestHeaders.value = new Headers({ 'x-nonce': 'bm9uY2Utb25lLXR3bw==' });
    const html = renderToStaticMarkup(await RootLayout({ children: <p>page</p> }));
    expect(html).toMatch(/<script nonce="bm9uY2Utb25lLXR3bw==">\(\(\)=>/);
    expect(html).toContain('<p>page</p>');
  });

  it('renders without a nonce when the middleware did not run', async () => {
    requestHeaders.value = new Headers();
    expect(renderToStaticMarkup(await RootLayout({ children: null }))).not.toContain('nonce=');
  });

  it("on a white-label site, adds the site's colours with the nonce and starts from its default mode", async () => {
    requestHeaders.value = new Headers({ 'x-nonce': 'bm9uY2U=', host: 'example.localhost:4242' });
    const html = renderToStaticMarkup(await RootLayout({ children: null }));
    expect(html).toMatch(/<html[^>]* data-theme="light" data-theme-scope="site" data-theme-default="light"/);
    expect(html).toMatch(/<style nonce="bm9uY2U=">:root\[data-theme=light\]\{--colors-canvas:#[0-9A-F]{6};/);
    expect(html).toContain('tribes-site-theme');
  });

  it('on tribes.build, adds no site colours and keeps the shared cookie', async () => {
    requestHeaders.value = new Headers({ 'x-nonce': 'bm9uY2U=' });
    const html = renderToStaticMarkup(await RootLayout({ children: null }));
    expect(html).toMatch(/<html[^>]* data-theme="dark" data-theme-scope="platform"/);
    expect(html).not.toContain('<style');
    expect(html).not.toContain('tribes-site-theme');
  });
});

describe('root metadata and manifest per host', () => {
  it("names the site and uses its origin and icons on the site's host", async () => {
    requestHeaders.value = new Headers({ host: 'example.localhost:4242' });
    const metadata = await generateMetadata();
    expect(metadata.title).toEqual({ default: 'Example Market', template: '%s · Example Market' });
    expect(metadata.metadataBase?.host).toBe('example.localhost:4242');
    expect(JSON.stringify(metadata.icons)).toContain('/site-assets/example/');
    const siteColours = (await generateViewport()).themeColor;
    requestHeaders.value = new Headers();
    expect(siteColours).not.toEqual((await generateViewport()).themeColor);
  });

  it('is Tribe Builder elsewhere', async () => {
    requestHeaders.value = new Headers({ host: 'tribes.build' });
    expect((await generateMetadata()).applicationName).toBe('Tribe Builder');
  });

  it("serves the site's manifest by Host", async () => {
    requestHeaders.value = new Headers({ host: 'example.localhost:4242' });
    expect((await manifest()).name).toBe('Example Market');
    requestHeaders.value = new Headers({ host: 'tribes.build' });
    expect((await manifest()).name).toBe('Tribe Builder');
  });
});

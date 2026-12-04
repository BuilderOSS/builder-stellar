import { semanticColorDefaults } from '@builder-stellar/design-tokens/colors';
import { describe, expect, it } from 'vitest';

import { rootMetadata, rootViewport, siteNameFor, siteOrigin, webManifest } from './metadata';
import type { SiteConfig } from './schema';

const hex = (value: string) => `#${value}`;

const SITE: SiteConfig = {
  id: 'lantern',
  name: 'Lantern Club',
  network: 'testnet',
  daoId: `C${'A'.repeat(55)}`,
  hosts: ['lantern.example.org'],
  devHosts: ['lantern.localhost'],
  sections: {},
  access: 'public',
  theme: { defaultMode: 'light', light: { canvas: hex('EEF4F1') }, dark: { canvas: hex('0E1714') } },
  assets: {
    icon: '/site-assets/lantern/icon.svg?v=1',
    appleIcon: '/site-assets/lantern/apple-icon.png?v=2',
    logo: '/site-assets/lantern/logo.svg?v=3'
  }
};

describe('siteOrigin', () => {
  it("is the host the visitor used when it is one of the site's, with APP_URL's scheme", () => {
    expect(siteOrigin(SITE, 'Lantern.example.org', 'https://tribes.build').href).toBe('https://lantern.example.org/');
    expect(siteOrigin(SITE, 'lantern.localhost:4242', 'http://localhost:4242').href).toBe(
      'http://lantern.localhost:4242/'
    );
  });

  it('defaults to https for public hosts and http for dev hosts without APP_URL', () => {
    expect(siteOrigin(SITE, 'lantern.example.org', '').protocol).toBe('https:');
    expect(siteOrigin(SITE, 'lantern.localhost:3000', '').href).toBe('http://lantern.localhost:3000/');
  });

  it('never takes a port from the request for a public host', () => {
    expect(siteOrigin(SITE, 'lantern.example.org:1337', 'https://tribes.build').href).toBe(
      'https://lantern.example.org/'
    );
  });

  it("never trusts a host outside the site's list: APP_URL instead", () => {
    expect(siteOrigin(SITE, 'evil.example', 'https://lantern.example.org').href).toBe('https://lantern.example.org/');
    expect(siteOrigin(SITE, 'lantern.example.org.evil.example', 'https://lantern.example.org').host).toBe(
      'lantern.example.org'
    );
  });
});

describe('rootMetadata', () => {
  const origin = new URL('https://lantern.example.org');

  it("names the site in the title, share details and app name, at the site's origin", () => {
    const metadata = rootMetadata(SITE, origin);
    expect(metadata.title).toEqual({ default: 'Lantern Club', template: '%s · Lantern Club' });
    expect(metadata.applicationName).toBe('Lantern Club');
    expect(metadata.openGraph).toMatchObject({ siteName: 'Lantern Club', title: 'Lantern Club' });
    expect(metadata.metadataBase?.href).toBe('https://lantern.example.org/');
    expect(JSON.stringify(metadata)).not.toContain('Tribe Builder');
  });

  it("points the icons at the site's own files", () => {
    expect(rootMetadata(SITE, origin).icons).toEqual({
      icon: [{ url: SITE.assets?.icon, type: 'image/svg+xml' }],
      apple: [{ url: SITE.assets?.appleIcon, sizes: '180x180', type: 'image/png' }]
    });
    expect(rootMetadata({ ...SITE, assets: undefined }, origin).icons).toBeUndefined();
  });

  it("keeps the platform's icon for whichever kind a site doesn't supply", () => {
    const onlyIcon = rootMetadata({ ...SITE, assets: { icon: SITE.assets?.icon } }, origin).icons;
    expect(onlyIcon).toMatchObject({ apple: [{ url: '/apple-icon' }] });
    const onlyApple = rootMetadata({ ...SITE, assets: { appleIcon: SITE.assets?.appleIcon } }, origin).icons;
    expect(onlyApple).toMatchObject({ icon: [{ url: '/icon.svg' }], apple: [{ url: SITE.assets?.appleIcon }] });
  });

  it('is Tribe Builder on the platform', () => {
    const metadata = rootMetadata(null, new URL('https://tribes.build'));
    expect(metadata.title).toEqual({ default: 'Tribe Builder', template: '%s · Tribe Builder' });
    expect(metadata.openGraph).toMatchObject({ siteName: 'Tribe Builder' });
    expect(metadata.icons).toBeUndefined();
  });

  it('gives tribe pages the right siteName', () => {
    expect(siteNameFor(SITE)).toBe('Lantern Club');
    expect(siteNameFor(null)).toBe('Tribe Builder');
  });
});

describe('rootViewport', () => {
  it('is the canvas of the appearance a site opens in, when it opens in a fixed one', () => {
    expect(rootViewport(SITE).themeColor).toBe(hex('EEF4F1'));
    const dark = { ...SITE, theme: { ...SITE.theme, defaultMode: 'dark' as const } };
    expect(rootViewport(dark).themeColor).toBe(hex('0E1714'));
  });

  it("follows the device's setting for a site that does", () => {
    const system = { ...SITE, theme: { ...SITE.theme, defaultMode: 'system' as const } };
    expect(rootViewport(system).themeColor).toEqual([
      { media: '(prefers-color-scheme: dark)', color: hex('0E1714') },
      { media: '(prefers-color-scheme: light)', color: hex('EEF4F1') }
    ]);
  });

  it("is Warm Ink's canvas on the platform", () => {
    expect(rootViewport(null).themeColor).toEqual([
      { media: '(prefers-color-scheme: dark)', color: semanticColorDefaults('dark').canvas },
      { media: '(prefers-color-scheme: light)', color: semanticColorDefaults('light').canvas }
    ]);
  });
});

describe('webManifest', () => {
  it("is the site's name, icons and colours on a site", () => {
    const manifest = webManifest(SITE);
    expect(manifest).toMatchObject({ name: 'Lantern Club', start_url: '/', theme_color: hex('EEF4F1') });
    expect(manifest.background_color).toBe(hex('EEF4F1'));
    expect(manifest.icons).toEqual([
      { src: SITE.assets?.icon, sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      { src: SITE.assets?.appleIcon, sizes: '180x180', type: 'image/png', purpose: 'any' }
    ]);
    expect(JSON.stringify(manifest)).not.toContain('Tribe Builder');
  });

  it("uses the platform's icons for a site without its own, and its dark canvas by default", () => {
    const manifest = webManifest({ ...SITE, assets: undefined, theme: { dark: { canvas: hex('0E1714') } } });
    expect(manifest.icons).toEqual(webManifest(null).icons);
    expect(manifest.theme_color).toBe(hex('0E1714'));
  });

  it('is unchanged on the platform', () => {
    expect(webManifest(null)).toMatchObject({
      name: 'Tribe Builder',
      short_name: 'Tribe',
      theme_color: semanticColorDefaults('dark').canvas
    });
  });
});

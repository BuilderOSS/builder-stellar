import type { Metadata, MetadataRoute, Viewport } from 'next';

import { SITE_DESCRIPTION, SITE_NAME, siteUrl } from '@/lib/site';

import { hostNameOf } from './registry';
import type { SiteConfig } from './schema';
import { themePalette } from './theme';

/**
 * Page metadata, viewport colours and the web manifest for tribes.build or a white-label site. The
 * root layout and app/manifest.ts call these with the site serving the request (null on tribes.build).
 */

const PLATFORM_OG_DESCRIPTION = 'Build a tribe on Stellar. Members share a treasury and vote on decisions together.';

/**
 * The public origin of a site for this request: the host the visitor used when it is one of the
 * site's own hosts, so share links and images point back to the same site. Any other host (a SITE_ID
 * deployment reached by its preview URL) uses APP_URL, which such a deployment sets to the site's
 * origin. A Host header is never trusted beyond the site's list: a public host takes the scheme of
 * APP_URL (else https) and never a port from the request; a dev host (.localhost) keeps its port,
 * and is http unless APP_URL says otherwise.
 */
export function siteOrigin(site: SiteConfig, host: string | null | undefined, appUrl = process.env.APP_URL): URL {
  const configured = appUrl?.trim() ? new URL(appUrl.trim()) : null;
  const name = hostNameOf(host);
  if (host && name && site.hosts.includes(name)) {
    return new URL(`${configured?.protocol ?? 'https:'}//${name}`);
  }
  if (host && name && site.devHosts.includes(name)) {
    const port = /:(\d+)$/.exec(host.trim())?.[1];
    return new URL(`${configured?.protocol ?? 'http:'}//${name}${port ? `:${port}` : ''}`);
  }
  return configured ? new URL(configured.origin) : siteUrl();
}

/** A one-line description for a site's pages that don't describe themselves (legal pages, errors). */
export function siteDescription(site: SiteConfig): string {
  return `${site.name}: a tribe on Stellar, with a shared treasury and decisions made together.`;
}

/** The platform's own icons (app/icon.svg, app/apple-icon.tsx), for a site without its own. */
const PLATFORM_ICON = { url: '/icon.svg', type: 'image/svg+xml' };
const PLATFORM_APPLE_ICON = { url: '/apple-icon', sizes: '180x180', type: 'image/png' };

/**
 * A site's tab and iOS icons. Next adds the platform's file icons only when metadata names none, so
 * a site with one of its own icons gets the platform's for the other kind here.
 */
function siteIcons(site: SiteConfig): Metadata['icons'] | undefined {
  const { icon, appleIcon } = site.assets ?? {};
  if (!icon && !appleIcon) return undefined;
  return {
    icon: [icon ? { url: icon, type: icon.includes('.svg') ? 'image/svg+xml' : 'image/png' } : PLATFORM_ICON],
    apple: [appleIcon ? { url: appleIcon, sizes: '180x180', type: 'image/png' } : PLATFORM_APPLE_ICON]
  };
}

export function rootMetadata(site: SiteConfig | null, origin: URL): Metadata {
  if (!site) {
    return {
      metadataBase: origin,
      title: { default: SITE_NAME, template: `%s · ${SITE_NAME}` },
      description: SITE_DESCRIPTION,
      applicationName: SITE_NAME,
      openGraph: { title: SITE_NAME, description: PLATFORM_OG_DESCRIPTION, siteName: SITE_NAME, type: 'website' },
      // X reads og:image and og:title; this asks for the large card.
      twitter: { card: 'summary_large_image' }
    };
  }
  const description = siteDescription(site);
  const icons = siteIcons(site);
  return {
    metadataBase: origin,
    title: { default: site.name, template: `%s · ${site.name}` },
    description,
    applicationName: site.name,
    openGraph: { title: site.name, description, siteName: site.name, type: 'website' },
    twitter: { card: 'summary_large_image' },
    ...(icons ? { icons } : {})
  };
}

/** The share-card and page `siteName`: the site's name on a site, else Tribe Builder. */
export function siteNameFor(site: Pick<SiteConfig, 'name'> | null): string {
  return site?.name ?? SITE_NAME;
}

/**
 * Browser chrome can't read CSS variables, so themeColor takes the canvas colour. A site that opens
 * in a fixed appearance gets that appearance's canvas, so its browser bar matches its first page;
 * otherwise each appearance's canvas follows the device's setting.
 */
export function rootViewport(site: SiteConfig | null): Viewport {
  const fixed = site?.theme?.defaultMode;
  if (fixed === 'light' || fixed === 'dark') {
    return { themeColor: themePalette(site?.theme, fixed).canvas, viewportFit: 'cover' };
  }
  return {
    themeColor: [
      { media: '(prefers-color-scheme: dark)', color: themePalette(site?.theme, 'dark').canvas },
      { media: '(prefers-color-scheme: light)', color: themePalette(site?.theme, 'light').canvas }
    ],
    viewportFit: 'cover'
  };
}

/** The appearance a site opens in when the visitor has no choice stored, for the manifest's colours. */
function manifestMode(site: SiteConfig | null): 'light' | 'dark' {
  return site?.theme?.defaultMode === 'light' ? 'light' : 'dark';
}

export function webManifest(site: SiteConfig | null): MetadataRoute.Manifest {
  const canvas = themePalette(site?.theme, manifestMode(site)).canvas;
  if (!site) {
    return {
      name: SITE_NAME,
      short_name: 'Tribe',
      description: SITE_DESCRIPTION,
      start_url: '/',
      display: 'standalone',
      background_color: canvas,
      theme_color: canvas,
      icons: [
        { src: '/pwa-icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/pwa-icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/pwa-icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
      ]
    };
  }
  const { icon, appleIcon } = site.assets ?? {};
  const icons: NonNullable<MetadataRoute.Manifest['icons']> = [];
  if (icon) {
    icons.push(
      icon.includes('.svg')
        ? { src: icon, sizes: 'any', type: 'image/svg+xml', purpose: 'any' }
        : { src: icon, type: 'image/png', purpose: 'any' }
    );
  }
  if (appleIcon) icons.push({ src: appleIcon, sizes: '180x180', type: 'image/png', purpose: 'any' });
  return {
    name: site.name,
    short_name: site.name.length <= 12 ? site.name : site.name.split(/\s+/)[0].slice(0, 12),
    description: siteDescription(site),
    start_url: '/',
    display: 'standalone',
    background_color: canvas,
    theme_color: canvas,
    // A site without icons of its own uses the platform's, rather than none.
    icons: icons.length ? icons : (webManifest(null).icons ?? [])
  };
}

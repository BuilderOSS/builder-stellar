import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { type Browser, expect, type Page } from '@playwright/test';

import { appliedTheme, type Theme } from './fixtures.ts';
import { E2E_BASE_URL } from './network.ts';
import { E2E_ROOT } from './run.ts';

/**
 * The showcase white-label sites (sites/<id>/site.json, docs/WHITE_LABEL_SITES.md) for W18 to W20.
 *
 * Each site is reached by its `*.localhost` dev host on the walkthrough server's port: browsers
 * resolve every `*.localhost` name to this computer, and the app picks the site from the Host header.
 * The three tribes live on the builder testnet Manager, so these walkthroughs need the sites build
 * (`pnpm --dir apps/e2e build:sites`), which indexes that Manager. See docs/qa/WALKTHROUGHS.md.
 */

export type ShowcaseSite = {
  id: string;
  name: string;
  daoId: string;
  /** The tribe's slug on tribes.build, for the `/dao/<slug>` checks. */
  slug: string;
  devHost: string;
  access: 'public' | 'members-only';
  /** sites/<id>/theme.json, when the site has one. */
  theme: SiteTheme | null;
};

type SiteTheme = { defaultMode?: Theme | 'system'; light?: Record<string, string>; dark?: Record<string, string> };

const SLUGS: Record<string, string> = {
  market: 'builder-market',
  auctions: 'builder-auctions',
  club: 'builder-claims'
};

export function showcaseSite(id: keyof typeof SLUGS): ShowcaseSite {
  const config = JSON.parse(readFileSync(resolve(E2E_ROOT, '../../sites', id, 'site.json'), 'utf8')) as {
    id: string;
    name: string;
    daoId: string;
    devHosts: string[];
    access?: 'public' | 'members-only';
  };
  const themeFile = resolve(E2E_ROOT, '../../sites', id, 'theme.json');
  const theme = existsSync(themeFile) ? (JSON.parse(readFileSync(themeFile, 'utf8')) as SiteTheme) : null;
  const devHost = config.devHosts[0];
  if (!devHost) throw new Error(`sites/${id}/site.json has no dev host.`);
  return {
    id: config.id,
    name: config.name,
    daoId: config.daoId,
    slug: SLUGS[id]!,
    devHost,
    access: config.access ?? 'public',
    theme
  };
}

/** True when the suite runs against a local build, where `*.localhost` hosts reach it. */
export const SITES_REACHABLE = new URL(E2E_BASE_URL).hostname === 'localhost';

/** An absolute URL on a site's dev host, on the walkthrough server's port. */
export function siteUrl(site: ShowcaseSite, path = '/') {
  const base = new URL(E2E_BASE_URL);
  return `${base.protocol}//${site.devHost}:${base.port}${path}`;
}

/** Every link on the page, as written in its href. */
export async function pageHrefs(page: Page) {
  return page.locator('a[href]').evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
}

/** A site never links to a `/dao/…` path: its tribe lives at clean paths. */
export async function expectCleanLinks(page: Page) {
  const hrefs = await pageHrefs(page);
  expect(hrefs.length, 'the page has links').toBeGreaterThan(0);
  expect(
    hrefs.filter((href) => /^(https?:\/\/[^/]+)?\/dao\//.test(href)),
    'links with /dao/'
  ).toEqual([]);
}

/** A tribe section link in the visible navigation (the rail on desktop, the tab bar on phones). */
export function navLink(page: Page, site: ShowcaseSite, label: string) {
  return page
    .getByRole('navigation', { name: `${site.name} sections` })
    .getByRole('link', { name: label, exact: true })
    .filter({ visible: true })
    .first();
}

/** Platform pages that a site host never serves. */
export const PLATFORM_ONLY_PATHS = ['/discover', '/create', '/platform', '/drafts', '/design'];

/** The colour tokens the page resolved, and the body's background, for the theme checks. */
async function pageColours(page: Page) {
  return page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const token = (name: string) => root.getPropertyValue(`--colors-${name}`).trim().toUpperCase();
    return {
      canvas: token('canvas'),
      primary: token('primary'),
      ink: token('ink'),
      body: getComputedStyle(document.body).backgroundColor
    };
  });
}

function rgb(hex: string) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * The site's colours in the appearance the page shows: its theme.json values where it sets them, and
 * tribes.build's Warm Ink everywhere else (read from the platform page in the same appearance).
 */
export async function expectSiteColours(page: Page, site: ShowcaseSite) {
  const mode = (await appliedTheme(page)) as Theme;
  expect(await page.locator('html').getAttribute('data-theme-scope'), 'site theme scope').toBe('site');
  const onSite = await pageColours(page);
  const set = site.theme?.[mode] ?? {};
  if (set.canvas) {
    expect(onSite.canvas, `${site.id} canvas in ${mode}`).toBe(set.canvas.toUpperCase());
    expect(onSite.body, `${site.id} page background in ${mode}`).toBe(rgb(set.canvas));
  }
  if (set.primary) expect(onSite.primary, `${site.id} primary in ${mode}`).toBe(set.primary.toUpperCase());
  if (set.ink) expect(onSite.ink, `${site.id} ink in ${mode}`).toBe(set.ink.toUpperCase());

  // Tokens the theme leaves alone keep Warm Ink: compare with tribes.build in the same appearance.
  const unset = (['canvas', 'primary', 'ink'] as const).filter((token) => !set[token]);
  if (!unset.length) return;
  const back = page.url();
  await page.goto(`${E2E_BASE_URL}/discover`);
  expect(await appliedTheme(page)).toBe(mode);
  const platform = await pageColours(page);
  for (const token of unset)
    expect(onSite[token], `${site.id} ${token} keeps Warm Ink in ${mode}`).toBe(platform[token]);
  await page.goto(back);
}

/**
 * The site's own logo and icons, not Tribe Builder's: the tab icon and iOS icon in the head, the
 * logo in the menu, and the web manifest's name and icon. Every showcase site has all three.
 */
export async function expectSiteBranding(page: Page, site: ShowcaseSite) {
  const assets = `/site-assets/${site.id}/`;
  expect(await page.locator('link[rel="icon"]').first().getAttribute('href'), `${site.id} tab icon`).toContain(assets);
  expect(
    await page.locator('link[rel="apple-touch-icon"]').first().getAttribute('href'),
    `${site.id} iOS icon`
  ).toContain(assets);
  // The logo sits in the side menu, which shows from the medium breakpoint; phones use the tab bar.
  const logo = page.locator(`img[src*="${assets}logo"]`).first();
  if ((page.viewportSize()?.width ?? 0) >= 768) await expect(logo, `${site.id} logo in the menu`).toBeVisible();
  else await expect(logo, `${site.id} logo in the page`).toBeAttached();
  const manifest = await (await page.request.get(siteUrl(site, '/manifest.webmanifest'))).json();
  expect(manifest.name, `${site.id} manifest name`).toBe(site.name);
  expect(JSON.stringify(manifest.icons), `${site.id} manifest icons`).toContain(assets);
}

/**
 * A first visit (no stored choice) opens in the site's `defaultMode`, dark when it sets none, whatever
 * the device's own setting: checked with the browser set to light and to dark, so a site's light
 * default can't pass by matching the device. `system` follows the device.
 */
export async function expectDefaultAppearance(browser: Browser, site: ShowcaseSite) {
  for (const colorScheme of ['light', 'dark'] as const) {
    const context = await browser.newContext({ colorScheme });
    try {
      const page = await context.newPage();
      await page.goto(siteUrl(site, '/'));
      const mode = site.theme?.defaultMode;
      const expected = !mode ? 'dark' : mode === 'system' ? colorScheme : mode;
      expect(await appliedTheme(page), `${site.id} first visit on a ${colorScheme} device`).toBe(expected);
    } finally {
      await context.close();
    }
  }
}

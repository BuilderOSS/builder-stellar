import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, type Page } from '@playwright/test';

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
};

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
  const devHost = config.devHosts[0];
  if (!devHost) throw new Error(`sites/${id}/site.json has no dev host.`);
  return {
    id: config.id,
    name: config.name,
    daoId: config.daoId,
    slug: SLUGS[id]!,
    devHost,
    access: config.access ?? 'public'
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

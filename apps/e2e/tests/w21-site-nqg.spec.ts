import { appliedTheme, expect, expectNoHorizontalScroll, test } from '../src/fixtures.ts';
import {
  expectCleanLinks,
  expectDefaultAppearance,
  expectSiteBranding,
  expectSiteColours,
  navLink,
  PLATFORM_ONLY_PATHS,
  showcaseSite,
  siteUrl,
  SITES_REACHABLE
} from '../src/sites.ts';
import { waitForVisible } from '../src/waits.ts';

/**
 * W21 · The Builder NQG showcase site (sites/nqg, preset nqg), read only.
 *
 * A tribe that votes with NQG scores. The site enables Proposals, Join (claims), Treasury, and
 * Members, and leaves out the auction and the market. It is public, in an indigo theme that opens
 * in dark. The checks hold while the tribe is in Setup and after it launches.
 */

const site = showcaseSite('nqg');
const other = showcaseSite('market');

test.describe('W21 NQG site', { tag: '@sites' }, () => {
  test.skip(!SITES_REACHABLE, 'Site walkthroughs need a local build: *.localhost hosts do not reach a preview.');

  test('uses its theme.json colours (indigo, opening in dark)', async ({ page, browser, theme }) => {
    await page.goto(siteUrl(site, '/'));
    expect(await appliedTheme(page)).toBe(theme);
    await expectSiteColours(page, site);
    await expectSiteBranding(page, site);
    await expectDefaultAppearance(browser, site);
  });

  test('serves the tribe at the root, with its four sections and clean links', async ({ page, theme }) => {
    expect(site.access).toBe('public');
    await page.goto(siteUrl(site, '/'));
    expect(await appliedTheme(page)).toBe(theme);
    await waitForVisible(page.getByRole('heading', { name: site.name, level: 1 }).first(), `${site.name} heading`);
    await expectCleanLinks(page);
    await expectNoHorizontalScroll(page);

    const links = page.getByRole('navigation', { name: `${site.name} sections` }).getByRole('link');
    for (const label of ['Auction', 'Market', 'Claims']) {
      await expect(links.filter({ hasText: new RegExp(`^${label}$`) })).toHaveCount(0);
    }
    // Join (claims) is in the rail on desktop and under More on phones: open it directly.
    await page.goto(siteUrl(site, '/claims'));
    await waitForVisible(page.getByRole('heading', { name: 'Claim your tokens', level: 1 }), 'Join page');
    await page.goto(siteUrl(site, '/'));

    await navLink(page, site, 'Proposals').click();
    await expect(page).toHaveURL(siteUrl(site, '/proposals'));
    await waitForVisible(page.getByRole('heading', { name: 'Proposals', level: 1 }), 'Proposals heading');
    await expectCleanLinks(page);
  });

  test('shows "Page not found" for the auction and the market, which the site leaves out', async ({ page }) => {
    for (const path of ['/auctions', '/marketplace']) {
      await page.goto(siteUrl(site, path));
      await waitForVisible(page.getByText('Page not found'), `${path} not found`);
    }
    await page.getByRole('link', { name: 'Go to the home page' }).click();
    await expect(page).toHaveURL(siteUrl(site, '/'));
  });

  test('answers 404 for platform pages and other tribes', async ({ page }) => {
    for (const path of PLATFORM_ONLY_PATHS) {
      const response = await page.request.get(siteUrl(site, path), { maxRedirects: 0 });
      expect(response.status(), `${path} on ${site.devHost}`).toBe(404);
    }
    const response = await page.request.get(siteUrl(site, `/dao/${other.slug}/proposals`), { maxRedirects: 0 });
    expect(response.status(), 'another tribe').toBe(404);
  });
});

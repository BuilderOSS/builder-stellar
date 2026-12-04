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
 * W19 · The Builder Auctions showcase site (sites/auctions, preset auctions-public), read only.
 *
 * The home leads with the auction; Auction and Proposals open at clean paths; the site hides Claims,
 * which it doesn't enable; platform pages and other tribes answer 404.
 */

const site = showcaseSite('auctions');
const other = showcaseSite('market');

test.describe('W19 auctions site', { tag: '@sites' }, () => {
  test.skip(!SITES_REACHABLE, 'Site walkthroughs need a local build: *.localhost hosts do not reach a preview.');

  test('uses its theme.json colours (copper, opening in dark)', async ({ page, browser, theme }) => {
    await page.goto(siteUrl(site, '/'));
    expect(await appliedTheme(page)).toBe(theme);
    await expectSiteColours(page, site);
    await expectSiteBranding(page, site);
    await expectDefaultAppearance(browser, site);
  });

  test('serves the tribe at the root, with clean links to the auction and proposals', async ({ page, theme }) => {
    await page.goto(siteUrl(site, '/'));
    expect(await appliedTheme(page)).toBe(theme);
    await waitForVisible(page.getByRole('heading', { name: site.name, level: 1 }).first(), `${site.name} heading`);
    await expectCleanLinks(page);
    await expectNoHorizontalScroll(page);

    // Claims are not enabled for this site, so they are not in the menu.
    await expect(
      page.getByRole('navigation', { name: `${site.name} sections` }).getByRole('link', { name: 'Claims' })
    ).toHaveCount(0);

    await navLink(page, site, 'Auction').click();
    await expect(page).toHaveURL(siteUrl(site, '/auctions'));
    await expectCleanLinks(page);

    await navLink(page, site, 'Proposals').click();
    await expect(page).toHaveURL(siteUrl(site, '/proposals'));
    await waitForVisible(page.getByRole('heading', { name: 'Proposals', level: 1 }), 'Proposals heading');
    await expectCleanLinks(page);
  });

  test('shows "Page not found" for a section the site turns off, with a link home', async ({ page }) => {
    // The site doesn't enable Claims, so its page is gone from the site, not only from the menu.
    await page.goto(siteUrl(site, '/claims'));
    await waitForVisible(page.getByText('Page not found'), 'section not found');
    await expect(page.getByRole('heading', { name: 'Claim your tokens' })).toHaveCount(0);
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

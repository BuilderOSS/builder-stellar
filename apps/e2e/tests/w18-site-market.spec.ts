import { appliedTheme, expect, expectNoHorizontalScroll, test } from '../src/fixtures.ts';
import {
  expectCleanLinks,
  expectDefaultAppearance,
  expectSiteBranding,
  expectSiteColours,
  navLink,
  pageHrefs,
  PLATFORM_ONLY_PATHS,
  showcaseSite,
  siteUrl,
  SITES_REACHABLE
} from '../src/sites.ts';
import { waitForVisible } from '../src/waits.ts';

/**
 * W18 · The Builder Market showcase site (sites/market, preset market-public), read only.
 *
 * The site serves one tribe at clean paths on its own host: the home, a click through to Proposals,
 * no `/dao/` link anywhere, platform pages and other tribes answer 404, and a `/dao/<own slug>/…`
 * path redirects to its clean path. A platform regression checks tribes.build (`localhost`) still
 * serves the same tribe at `/dao/<slug>/…`.
 */

const site = showcaseSite('market');
const other = showcaseSite('auctions');

test.describe('W18 market site', { tag: '@sites' }, () => {
  test.skip(!SITES_REACHABLE, 'Site walkthroughs need a local build: *.localhost hosts do not reach a preview.');

  test('uses its theme.json colours (green, opening in light)', async ({ page, browser, theme }) => {
    await page.goto(siteUrl(site, '/'));
    expect(await appliedTheme(page)).toBe(theme);
    await expectSiteColours(page, site);
    await expectSiteBranding(page, site);
    await expectDefaultAppearance(browser, site);
  });

  test('serves the tribe at the root, with clean links through to Proposals', async ({ page, theme }) => {
    await page.goto(siteUrl(site, '/'));
    expect(await appliedTheme(page)).toBe(theme);
    await waitForVisible(page.getByRole('heading', { name: site.name, level: 1 }).first(), `${site.name} heading`);
    await expect(page).toHaveTitle(new RegExp(site.name));
    await expectCleanLinks(page);
    await expectNoHorizontalScroll(page);

    // The site enables Market; the platform's Discover and other tribes are not offered.
    await expect(navLink(page, site, 'Market')).toBeVisible();
    await expect(page.getByRole('link', { name: /switch tribe/i })).toHaveCount(0);

    await navLink(page, site, 'Proposals').click();
    await expect(page).toHaveURL(siteUrl(site, '/proposals'));
    await waitForVisible(page.getByRole('heading', { name: 'Proposals', level: 1 }), 'Proposals heading');
    await expectCleanLinks(page);
  });

  test('answers 404 for platform pages and other tribes, and redirects its own /dao/ paths', async ({ page }) => {
    for (const path of PLATFORM_ONLY_PATHS) {
      const response = await page.request.get(siteUrl(site, path), { maxRedirects: 0 });
      expect(response.status(), `${path} on ${site.devHost}`).toBe(404);
    }
    for (const id of [other.slug, other.daoId]) {
      const response = await page.request.get(siteUrl(site, `/dao/${id}`), { maxRedirects: 0 });
      expect(response.status(), `another tribe (${id}) on ${site.devHost}`).toBe(404);
    }
    for (const id of [site.slug, site.daoId]) {
      const response = await page.request.get(siteUrl(site, `/dao/${id}/proposals`), { maxRedirects: 0 });
      expect(response.status(), `its own tribe (${id}) by /dao/`).toBe(308);
      // Next sends the clean path relative to the site's own host.
      const location = new URL(response.headers().location ?? '', siteUrl(site, '/'));
      expect(location.href).toBe(siteUrl(site, '/proposals'));
    }
  });

  test("opens the tribe's own Manage at /admin, and a Page not found that leads back to the tribe", async ({
    page
  }) => {
    const admin = await page.request.get(siteUrl(site, '/admin'), { maxRedirects: 0 });
    expect(admin.status(), '/admin on a site is Manage, not the platform page').toBe(200);

    for (const path of ['/platform', '/no-such-page']) {
      await page.goto(siteUrl(site, path));
      await waitForVisible(page.getByRole('heading', { name: 'Page not found', level: 1 }), `404 on ${path}`);
      await expect(page.getByRole('link', { name: `Back to ${site.name}` })).toBeVisible();
      await expectNoHorizontalScroll(page);
    }
  });

  test('leaves the platform unchanged on tribes.build', async ({ page }) => {
    await page.goto(`/dao/${site.slug}`);
    await waitForVisible(page.getByRole('heading', { name: site.name, level: 1 }).first(), `${site.name} heading`);
    const hrefs = await pageHrefs(page);
    expect(hrefs).toContain(`/dao/${site.slug}/proposals`);
    expect(hrefs).not.toContain('/proposals');
    const discover = await page.request.get('/discover');
    expect(discover.status()).toBe(200);
    const admin = await page.request.get('/admin', { maxRedirects: 0 });
    expect(admin.status(), '/admin on the platform goes to /platform').toBe(307);
    expect(admin.headers().location).toMatch(/\/platform$/);
  });
});

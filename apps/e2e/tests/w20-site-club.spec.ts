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
 * W20 · The Builder Claims showcase site (sites/club, preset invite-only), read only.
 *
 * The site is members-only: a signed-out visitor sees a landing page on every tribe page, with only
 * Home and Join in the menu. The Join (claims) page stays open, and an invitation link opens it with
 * a note. This hides pages, not data: the walkthrough checks the API still answers.
 */

const site = showcaseSite('club');

const landing = (page: import('@playwright/test').Page) =>
  page.getByRole('heading', { name: `${site.name} is for members`, level: 1 });

test.describe('W20 members-only club site', { tag: '@sites' }, () => {
  test.skip(!SITES_REACHABLE, 'Site walkthroughs need a local build: *.localhost hosts do not reach a preview.');

  test('uses its theme.json colours (plum, opening in the system setting)', async ({ page, browser, theme }) => {
    await page.goto(siteUrl(site, '/'));
    expect(await appliedTheme(page)).toBe(theme);
    await expectSiteColours(page, site);
    await expectSiteBranding(page, site);
    await expectDefaultAppearance(browser, site);
  });

  test('shows a signed-out visitor the landing page instead of tribe pages', async ({ page, theme }) => {
    expect(site.access).toBe('members-only');
    await page.goto(siteUrl(site, '/'));
    expect(await appliedTheme(page)).toBe(theme);
    await waitForVisible(landing(page), 'members-only landing');
    // The landing's own button (the top bar has one too).
    await expect(page.getByRole('main').getByRole('button', { name: 'Connect wallet' })).toBeVisible();
    await expectCleanLinks(page);
    await expectNoHorizontalScroll(page);

    // Only Home and Join are in the menu.
    const links = page.getByRole('navigation', { name: `${site.name} sections` }).getByRole('link');
    for (const label of ['Proposals', 'Treasury', 'Members']) {
      await expect(links.filter({ hasText: label })).toHaveCount(0);
    }
    await expect(navLink(page, site, 'Join')).toBeVisible();

    // Every other tribe page shows the same landing.
    for (const path of ['/proposals', '/treasury', '/members']) {
      await page.goto(siteUrl(site, path));
      await waitForVisible(landing(page), `landing on ${path}`);
    }
  });

  test('keeps the claims page open, and opens it from an invitation link', async ({ page }) => {
    await page.goto(siteUrl(site, '/'));
    await waitForVisible(landing(page), 'members-only landing');
    await page.getByRole('link', { name: 'Claim with an invitation' }).click();
    await expect(page).toHaveURL(siteUrl(site, '/claims'));
    await waitForVisible(page.getByRole('heading', { name: 'Claim your tokens', level: 1 }), 'claims heading');
    await expect(landing(page)).toHaveCount(0);
    // The menu follows the visitor, not the page: still only Home and Join here.
    const links = page.getByRole('navigation', { name: `${site.name} sections` }).getByRole('link');
    for (const label of ['Proposals', 'Treasury', 'Members']) {
      await expect(links.filter({ hasText: label })).toHaveCount(0);
    }

    await page.goto(siteUrl(site, '/claims?list=0'));
    await waitForVisible(page.getByText('You have an invitation'), 'invitation note');
    await expectCleanLinks(page);
  });

  test('hides pages, not data: platform pages 404 and the API stays public', async ({ page }) => {
    for (const path of PLATFORM_ONLY_PATHS) {
      const response = await page.request.get(siteUrl(site, path), { maxRedirects: 0 });
      expect(response.status(), `${path} on ${site.devHost}`).toBe(404);
    }
    const api = await page.request.get(siteUrl(site, `/api/dao/${site.daoId}/claims`));
    expect(api.status(), 'the claims API answers without a session').toBe(200);
  });
});

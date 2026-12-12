import type { Page } from '@playwright/test';

import { expect, expectNoHorizontalScroll, test } from '../src/fixtures.ts';
import { E2E_BASE_URL } from '../src/network.ts';
import { waitForVisible } from '../src/waits.ts';

/**
 * W22 · Tribes that vote with NQG scores (docs/designs/nqg-compatibility.md), read only.
 *
 * The two NQG tribes launched on dev.tribes.build: `release-061-nqg` (contracts 0.6.1) and
 * `release-070-nqg` (0.7.0). The walkthrough keys `alice` and `testnet-dev` are members of both, and
 * proposal 2 of the 0.6.1 tribe passed with NQG-weighted votes. A visitor without a wallet sees:
 *
 *   - Voting rules: the NQG card (never "Token-weighted" for an NQG tribe), the round that counts, the
 *     NQG contract, "Bring in new scores" asking for a wallet, and the threshold in whole votes;
 *   - the home page: which NQG round counts, on the membership card;
 *   - a member's profile: their score and the round it comes from;
 *   - the members list, with no sort by token votes;
 *   - proposals: tallies, the quorum line, and each vote in score units, not raw units.
 *
 * Nothing signs. Bringing in a round, the composer's NQG settings, and a dropped round each need a
 * transaction, so they are covered by unit tests in apps/web, not here.
 *
 * The tribes exist only on dev.tribes.build's Manager: run with E2E_BASE_URL=https://dev.tribes.build,
 * or E2E_NQG_TRIBES=1 against a build that indexes the dev Manager.
 */

const NQG_TRIBES = [
  { slug: 'release-061-nqg', contracts: '0.6.1' },
  { slug: 'release-070-nqg', contracts: '0.7.0' }
] as const;
/** `stellar keys address alice`: a member of both tribes with a score. */
const ALICE = 'GBCHDAHPSQH6OLWFTV5HEEDKATZ3ITBBJXICJSSDFGXIRI6HJXH7RASI';
/** The 0.6.1 tribe's proposal decided with NQG-weighted votes (359.2 For). */
const NQG_PROPOSAL = { slug: 'release-061-nqg', number: 2 };

const REACHABLE = new URL(E2E_BASE_URL).hostname === 'dev.tribes.build' || process.env.E2E_NQG_TRIBES === '1';

/** NQG scores have 9 decimal places: a vote count of 10 or more digits is raw units, not a score. */
const RAW_UNITS = /\b\d{1,3}(,\d{3}){3,}\b|\b\d{10,}\b/;

const loaded = { governingS: 0, factor: 1, slackS: 45 };

async function votingRules(page: Page, slug: string) {
  await page.goto(`/dao/${slug}/admin/governance`);
  await waitForVisible(page.getByText(/Neural Quorum Governance: each member/), `${slug} NQG card`, loaded);
}

test.describe('W22 NQG tribes', { tag: '@matrix' }, () => {
  test.skip(!REACHABLE, 'The NQG tribes live on the dev Manager: set E2E_BASE_URL=https://dev.tribes.build.');

  for (const tribe of NQG_TRIBES) {
    test(`Voting rules explains NQG on the ${tribe.contracts} tribe, to a visitor`, async ({ page }) => {
      await votingRules(page, tribe.slug);
      const main = page.getByRole('main');
      await expect(main.getByText('Token-weighted')).toHaveCount(0);
      await expect(main.getByText(/approved vote source, not from memberships/)).toHaveCount(0);
      await expect(main.getByText(/Voting power comes from NQG round \d+/).first()).toBeVisible();
      await expect(main.getByText('NQG contract', { exact: true })).toBeVisible();
      // Anyone may bring in a round, but only from a wallet.
      await expect(main.getByText("Connect a wallet on this tribe's network to do this.")).toBeVisible();
      await expect(
        main.getByRole('button', { name: /Bring in new scores|Finish bringing in scores|Continue copying scores/ })
      ).toBeDisabled();
      // The threshold is stored in score units; the page shows whole votes.
      const threshold = main.getByText(/Votes needed to propose:/);
      await expect(threshold).toBeVisible();
      await expect(threshold).not.toHaveText(RAW_UNITS);
      await expectNoHorizontalScroll(page);
    });
  }

  test('the home page says which NQG round counts, without a wallet', async ({ page }) => {
    await page.goto(`/dao/${NQG_TRIBES[1].slug}`);
    const card = page.getByRole('region', { name: 'Your membership' });
    await waitForVisible(card.getByText('Connect your wallet to see your tokens and votes here.'), 'membership card');
    await expect(card.getByText(/Voting power comes from NQG round \d+/)).toBeVisible({ timeout: 45_000 });
    await expectNoHorizontalScroll(page);
  });

  for (const tribe of NQG_TRIBES) {
    test(`a member's profile shows their score and its round on the ${tribe.contracts} tribe`, async ({ page }) => {
      await page.goto(`/dao/${tribe.slug}/members/${ALICE}`);
      await waitForVisible(page.getByText(/Voting power comes from NQG round \d+/), 'NQG round note', loaded);
      // The score is shown as a score (126.2), never in the vote source's units.
      await expect(page.getByRole('main')).not.toContainText(RAW_UNITS);
      // NQG has no delegation.
      await expect(page.getByRole('heading', { name: 'Delegate your votes' })).toHaveCount(0);
      await expectNoHorizontalScroll(page);
    });
  }

  test('the members list has no sort by token votes', async ({ page }) => {
    await page.goto(`/dao/${NQG_TRIBES[0].slug}/members`);
    await waitForVisible(page.getByText(/Votes come from another source the tribe chose/), 'members note', loaded);
    await waitForVisible(page.getByRole('link', { name: /GBCH…RASI/ }).first(), 'a member row', loaded);
    await expect(page.getByText('Votes: highest first')).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });

  test('proposals show NQG votes in score units', async ({ page }) => {
    await page.goto(`/dao/${NQG_PROPOSAL.slug}/proposals`);
    const row = page.getByRole('link', { name: new RegExp(`^#${NQG_PROPOSAL.number}(?!\\d)`) });
    await waitForVisible(row, 'the NQG-weighted proposal', loaded);
    await expect(row).toContainText('359.2');
    await expect(row).not.toContainText(RAW_UNITS);

    await page.goto(`/dao/${NQG_PROPOSAL.slug}/proposals/${NQG_PROPOSAL.number}`);
    const results = page.getByRole('region', { name: 'Results' });
    await waitForVisible(results.getByText(/^Quorum reached:/), 'quorum line', loaded);
    await expect(results.getByText(/^Quorum reached:/)).toHaveText(/Quorum reached: 359\.2 votes, [\d.]+ needed/);
    await expect(results).not.toContainText(RAW_UNITS);
    const history = page.getByText(/votes · /);
    await expect(history.first()).toBeVisible();
    for (const line of await history.allTextContents()) expect(line).not.toMatch(RAW_UNITS);
    await expectNoHorizontalScroll(page);
  });
});

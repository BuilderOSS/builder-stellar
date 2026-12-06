import type { Page } from '@playwright/test';

import { allowAddresses, snap } from '../src/capture.ts';
import { signedTransactions, signInAs } from '../src/connect.ts';
import { expect, test as base } from '../src/fixtures.ts';
import { E2E_IDENTITIES, loadIdentity, timelineKeyName } from '../src/identities.ts';
import { choose } from '../src/tribe.ts';
import { waitForUi, waitForVisible } from '../src/waits.ts';

/**
 * The NQG guides (apps/docs/content/guides/setup/nqg-scores.mdx and guides/nqg/*): screens of the two
 * launched NQG tribes on the dev Manager, `release-061-nqg` (NqgVotes 0.6.1) and `release-070-nqg`
 * (NqgVotes 0.7.0). Read only: the members `alice` and `testnet-dev` sign in (SEP-53, a message, not a
 * transaction), forms are filled and never sent, and the wallet refuses every transaction.
 *
 *   E2E_SKIP_PREFLIGHT=1 pnpm --dir apps/e2e capture capture/15-nqg.capture.ts
 *
 * The tribe pages read the dev read model. Without it locally, run them against the deployed dev site,
 * which has no test wallet, so they are taken as a visitor and the shots that need a wallet are skipped:
 *
 *   E2E_BASE_URL=https://dev.tribes.build E2E_SKIP_PREFLIGHT=1 pnpm --dir apps/e2e capture capture/15-nqg.capture.ts
 */
const EXTERNAL = Boolean(process.env.E2E_BASE_URL?.trim());
const NQG_061 = 'release-061-nqg';
const NQG_070 = 'release-070-nqg';
/** The NQG demo contract both tribes copy their scores from (configs/release-0.7.0-nqg-dao.json). */
const NQG_SOURCE = 'CBRY35HKQFVPU7FZQFW7GU3SRZ2QTMQBVP7ITG5C4V3RRBYYQZJATH2Z';
const MEMBERS = ['alice', 'testnet-dev'] as const;

/** Signs in as a member on the local capture build; on the deployed site, stays a visitor. */
async function signIn(page: Page, wallet: Parameters<typeof signInAs>[1], name: string) {
  if (!EXTERNAL) await signInAs(page, wallet, name);
}

const test = base.extend({
  identities: async ({}, use) => {
    const roles = E2E_IDENTITIES.map((role) => [role, { ...loadIdentity(timelineKeyName(role)), name: role }]);
    const members = MEMBERS.map((name) => [name, loadIdentity(name)]);
    await use(Object.fromEntries([...roles, ...members]));
  }
});

test.describe('NQG tribes: read only', () => {
  test.beforeEach(({ identities, wallet }) => {
    test.setTimeout(15 * 60_000);
    allowAddresses(Object.values(identities).map((identity) => identity.address));
    // Nothing is sent: any transaction the page asks for is refused, as a person would refuse it.
    wallet.rejectNext('signTransaction', Number.POSITIVE_INFINITY);
  });

  test.afterEach(({ wallet }) => {
    for (const name of MEMBERS) expect(signedTransactions(wallet, name)).toBe(0);
  });

  test('the create flow with NQG chosen', async ({ page, wallet }) => {
    test.skip(EXTERNAL, 'needs the test wallet');
    await page.goto('/drafts');
    await signInAs(page, wallet, 'e2e-founder');
    await page.goto('/create');
    const name = page.getByLabel('Tribe name');
    const created = page.getByRole('region', { name: 'Creating your tribe' });
    await waitForUi('a draft opens', (timeout) => expect(name.or(created)).toBeVisible({ timeout }));
    if (await created.isVisible()) {
      await page.goto('/drafts');
      await page.getByRole('link', { name: 'Build another tribe' }).click();
    }
    await name.fill('Riverside Commons');
    await page.getByLabel('Symbol').fill('RIVER');
    await page.getByLabel('Link', { exact: true }).fill('riverside-commons-example');
    await page.getByRole('textbox', { name: 'Description' }).fill('A neighbourhood group that votes with NQG scores.');
    await page.getByRole('button', { name: 'Continue to Membership' }).click();
    const rules = page.getByRole('radiogroup', { name: 'Who can hold a membership?' });
    await waitForVisible(rules, 'membership');
    await choose(page, 'Who can hold a membership?', 'Members-only club');
    await page.getByRole('button', { name: 'Continue to Voting' }).click();
    const counted = page.getByRole('radiogroup', { name: 'How are votes counted?' });
    await waitForVisible(counted, 'voting');
    await choose(page, 'How are votes counted?', 'Neural Quorum Governance (NQG)');
    const contract = page.getByLabel('NQG contract');
    await contract.fill(NQG_SOURCE);
    const round = page.getByText(/^Round \d+\. \d+ accounts? ha(s|ve) a score\.$/).first();
    await waitForUi('the NQG contract is read', (timeout) => expect(round).toBeVisible({ timeout }));
    const wait = page.getByRole('group', { name: 'Wait before new scores count' });
    await snap(page, 'nqg/create/01', {
      markers: [
        { label: 'the NQG choice', locator: counted.getByRole('radio', { name: /^Neural Quorum Governance/ }) },
        { label: 'the NQG contract field and its current round', locator: contract },
        { label: 'the wait before new scores count', locator: wait }
      ],
      focus: contract
    });
    await page.goto('/drafts');
  });

  test('Voting rules: how votes are counted', async ({ page, wallet }) => {
    await page.goto(`/dao/${NQG_070}/admin/governance`);
    await signIn(page, wallet, 'alice');
    const card = page
      .locator('div')
      .filter({ has: page.getByRole('heading', { name: 'How votes are counted' }) })
      .last();
    const note = card.getByText(/^Voting power comes from NQG round \d+/);
    await waitForUi('the round note', (timeout) => expect(note).toBeVisible({ timeout }), { governingS: 60 });
    const action = card.getByRole('button', {
      name: /^(Bring in new scores|Continue copying scores|Finish bringing in scores)$/
    });
    await snap(page, 'nqg/rounds/01', {
      markers: [
        { label: 'which NQG round counts, and when it was copied in', locator: note },
        { label: 'the Bring in new scores button', locator: action }
      ],
      focus: card
    });
  });

  test('the membership card on the home page', async ({ page, wallet }) => {
    test.skip(EXTERNAL, 'the round note shows only with a wallet connected');
    await page.goto(`/dao/${NQG_070}`);
    await signIn(page, wallet, 'alice');
    const card = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Your membership' }) });
    const note = card.getByText(/^Voting power comes from NQG round \d+/);
    await waitForUi('the round note on the card', (timeout) => expect(note).toBeVisible({ timeout }), {
      governingS: 60
    });
    await snap(page, 'nqg/rounds/02', {
      markers: [
        { label: 'your votes, which are your NQG score', locator: card.getByText('Votes', { exact: true }) },
        { label: 'which NQG round counts', locator: note }
      ],
      focus: card
    });
  });

  test('a member profile', async ({ page, wallet, identities }) => {
    await page.goto(`/dao/${NQG_061}/members/${identities.alice.address}`);
    await signIn(page, wallet, 'testnet-dev');
    const note = page.getByText(/^Voting power comes from NQG round \d+/);
    await waitForUi('the round note on the profile', (timeout) => expect(note).toBeVisible({ timeout }), {
      governingS: 60
    });
    await snap(page, 'nqg/rounds/03', { markers: [{ label: 'which NQG round counts', locator: note }] });
  });

  test('Storage renewal lists members’ scores', async ({ page, wallet }) => {
    await page.goto(`/dao/${NQG_070}/admin/renewal`);
    await signIn(page, wallet, 'alice');
    const row = page.getByText('Voting power', { exact: true }).first();
    await waitForUi('the Voting power row', (timeout) => expect(row).toBeVisible({ timeout }), { governingS: 120 });
    await snap(page, 'nqg/rounds/04', { markers: [{ label: 'the Voting power row', locator: row }] });
  });

  test('the NQG actions in the composer', async ({ page, wallet }) => {
    await page.goto(`/dao/${NQG_070}/proposals/create`);
    await signIn(page, wallet, 'testnet-dev');
    await page.getByRole('button', { name: 'Add an action' }).click();
    const picker = page.getByRole('dialog', { name: 'Add an action' });
    await waitForVisible(picker, 'action picker');
    const copyAgain = picker.getByRole('button', { name: /^Copy the current NQG round again/ });
    await waitForVisible(copyAgain, 'the NQG actions');
    await snap(page, 'nqg/settings/01', {
      markers: [{ label: 'the NQG actions under Change a setting · Rules', locator: copyAgain }],
      focus: copyAgain
    });

    await openAction(page, /^Switch the NQG contract/);
    const source = page.getByRole('textbox', { name: 'NQG contract' });
    await source.fill(NQG_SOURCE);
    const same = page.getByText(/^This is the NQG contract the tribe uses now\./);
    await waitForUi('the contract is read', (timeout) => expect(same).toBeVisible({ timeout }));
    await snap(page, 'nqg/settings/02', { markers: [{ label: 'the NQG contract field', locator: source }] });
    await discard(page);

    await openAction(page, /^Change the wait before new NQG scores count/);
    const short = page.getByText(/^Shorter than /);
    const wait = page.getByRole('group', { name: 'Wait before new scores count' });
    await wait.getByRole('spinbutton', { name: 'Days' }).fill('1');
    await wait.getByRole('spinbutton', { name: 'Hours' }).fill('0');
    await wait.getByRole('spinbutton', { name: 'Minutes' }).fill('0');
    await waitForUi('the shorter-wait warning', (timeout) => expect(short).toBeVisible({ timeout }));
    await snap(page, 'nqg/settings/03', { markers: [{ label: 'the warning about a short wait', locator: short }] });
    await discard(page);

    // Restoring needs an earlier round that counted; neither tribe has one yet, so the row is off.
    await openAction(page, /^Drop a copied NQG round/);
    const copy = page.getByText(/^The copy of NQG round \d+ in progress/);
    await waitForVisible(copy, 'the copy in progress');
    await snap(page, 'nqg/settings/04', { markers: [{ label: 'the copy the proposal drops', locator: copy }] });
    await discard(page);
  });
});

async function openAction(page: Page, entry: RegExp) {
  const picker = page.getByRole('dialog', { name: 'Add an action' });
  if (!(await picker.isVisible())) await page.getByRole('button', { name: 'Add an action' }).click();
  await waitForVisible(picker, 'action picker');
  await picker.getByRole('button', { name: entry }).click();
}

async function discard(page: Page) {
  await page.getByRole('button', { name: 'Discard' }).first().click();
  await expect(page.getByRole('dialog', { name: 'Add an action' })).toBeHidden();
}

import type { Locator, Page } from '@playwright/test';

import { signedTransactions, youButton } from '../src/connect.ts';
import { expect, expectNoHorizontalScroll, requireVerifiedManager, test } from '../src/fixtures.ts';
import { loadIdentity, timelineKeyName } from '../src/identities.ts';
import { MIN_GOVERNANCE_STEP_S } from '../src/network.ts';
import {
  type Member,
  openMember,
  ProposalState,
  setAnnotator,
  settleSend,
  signInOn,
  statusColumn,
  submitProposal
} from '../src/proposals.ts';
import {
  type FeedItem,
  feedShowsUpgrade,
  MODULE_LABELS,
  type PlannedUpgrade,
  proposal,
  proposalGroups,
  readModule,
  readPlan,
  recentProposals,
  upgradesCount,
  w16Addresses,
  w16Target,
  type W16Plan
} from '../src/upgrades.ts';
import { waitForIndexed, waitForLedgerTime, waitForUi, waitForVisible } from '../src/waits.ts';

/**
 * W16 · Contract upgrades (§3.4). A member brings a tribe up to the dev Manager's latest approved
 * releases by proposal: the notice on the tribe home, Manage → Contract upgrades, one proposal for the
 * batch and one for the Treasury (it runs proposals, so it upgrades alone), vote, queue, execute; then
 * the chain runs the new code, the page says "Everything is up to date", and the feed has each upgrade.
 *
 * The tribe is chosen by environment (docs/qa/WALKTHROUGHS.md, "W16"): E2E_W16_SLUG, E2E_W16_ARTIFACT
 * and E2E_W16_SIGNER (a member who can pass proposals alone). What it expects comes from the chain, by
 * the app's own rule: a module is offered its latest release when the Manager approved its path there.
 * A module whose path isn't approved stays where it is; the page shows it, and the run notes it.
 *
 * Module upgrades are not gated by the Manager's upgradeDelayLedgers (that applies to the Manager's own
 * upgrade). A tribe's proposal is the notice for its modules: the waits are its own governance timings.
 */

const target = w16Target();
/** The home notice: "A contract upgrade is available" or "5 contract upgrades are available". */
const UPGRADE_NOTICE = /^(A contract upgrade is|\d+ contract upgrades are) available$/;
const tribe = (path = '') => `/dao/${target.slug}${path}`;

const updatesCard = (page: Page) => page.locator('section[aria-labelledby="updates-title"]');
/** A card's own rows: the items of its first list, not the lists inside release notes. */
const rowsOf = (card: Locator) => card.locator('ul').first().locator(':scope > li');
const contractsCard = (page: Page) => page.locator('section[aria-labelledby="modules-title"]');
const moduleRow = (page: Page, upgrade: PlannedUpgrade) =>
  rowsOf(contractsCard(page)).filter({ has: page.getByText(MODULE_LABELS[upgrade.module], { exact: true }) });

function annotatePlan(plan: W16Plan) {
  const describe = plan.upgrades.map((u) => `${u.module} ${u.from.version} → ${u.to.version}`).join(', ') || 'none';
  test.info().annotations.push({ type: 'w16-plan', description: describe });
  for (const u of plan.unapproved)
    test.info().annotations.push({
      type: 'w16-not-approved',
      description: `${u.module} ${u.from} → ${u.latest}: the Manager hasn't approved this path`
    });
}

/** Manage → Contract upgrades agrees with the plan read from the chain. */
async function expectUpgradesPage(page: Page, plan: W16Plan) {
  await waitForVisible(page.getByRole('heading', { name: 'Contract upgrades' }), 'Contract upgrades page');
  const card = updatesCard(page);
  if (!plan.upgrades.length) {
    await waitForVisible(card.getByRole('heading', { name: 'Everything is up to date' }), 'nothing to upgrade');
    return;
  }
  await waitForVisible(
    card.getByRole('heading', { name: `${upgradesCount(plan.upgrades.length)} available` }),
    'upgrades offered'
  );
  await expect(rowsOf(card)).toHaveCount(plan.upgrades.length);
  for (const upgrade of plan.upgrades) {
    const row = rowsOf(card).filter({ has: page.getByText(MODULE_LABELS[upgrade.module], { exact: true }) });
    await expect(row).toContainText(`${upgrade.from.version} → ${upgrade.to.version}`);
    await expect(moduleRow(page, upgrade)).toContainText('Upgrade available');
  }
  await expect(card).toContainText('Upgrades go to a vote like any other change.');
}

/** Confirm every high-risk dialog the add raises, until the draft holds `count` actions. */
async function confirmAdded(page: Page, count: number) {
  const confirm = page.getByRole('dialog', { name: 'Add this to your proposal?' });
  const added = page.getByText(`${count} ${count === 1 ? 'action' : 'actions'} waiting for a vote`, { exact: false });
  for (let i = 0; i < 10; i++) {
    await waitForUi('confirmation or added', (timeout) =>
      expect(confirm.or(added.first()).first()).toBeVisible({ timeout })
    );
    if (!(await confirm.isVisible())) break;
    await expect(confirm.getByText('Replaces this contract’s code.', { exact: false }).first()).toBeVisible();
    await confirm.getByRole('button', { name: 'Add to proposal' }).click();
    await expect(confirm).toHaveCount(0);
  }
  await waitForVisible(added.first(), `${count} upgrade actions in the draft`);
}

/** From Contract upgrades to a submitted proposal for one group. Returns the proposal id. */
// The same upgrade with the same text has the same id: a cancelled or defeated earlier run would block it (5001).
const RUN_TAG = Date.now().toString(36);

async function proposeGroup(member: Member, group: PlannedUpgrade[], button: Locator, index: number) {
  const { page, wallet, name } = member;
  await button.click();
  await confirmAdded(page, group.length);

  await page.goto(tribe('/proposals/create'));
  const heading = `In this proposal (${group.length} action${group.length === 1 ? '' : 's'})`;
  await waitForVisible(page.getByRole('heading', { name: heading }), 'the upgrades in the draft');
  // Several upgrades show as one grouped item, with each upgrade in its own nested list.
  const actions = page.getByRole('list', { name: 'Actions in this proposal' });
  if (group.length === 1) await expect(actions.locator(':scope > li')).toHaveCount(1);
  else await expect(actions.getByRole('listitem').getByRole('listitem')).toHaveCount(group.length);
  const title = page.getByRole('textbox', { name: 'Title (required)' });
  // The upgrades page names the proposal after what it changes ("Upgrade … to 0.8.0").
  if (!(await title.inputValue()).trim()) await title.fill(`E2E W16: upgrade ${group.map((u) => u.module).join(', ')}`);
  await expect(title).toHaveValue(/^(Upgrade |E2E W16)/);
  const why = page.getByRole('textbox', { name: 'Why' });
  if (!(await why.inputValue()).trim())
    await why.fill(`Walkthrough W16 (testnet), proposal ${index + 1}, run ${RUN_TAG}.`);
  await page.getByRole('button', { name: 'Next: review' }).filter({ visible: true }).first().click();
  const preview = page.getByRole('region', { name: 'Proposal preview' });
  await waitForVisible(preview, 'proposal review');
  for (const upgrade of group) await expect(preview).toContainText(upgrade.to.hash.slice(0, 8));
  return submitProposal(page, wallet, name, group.length);
}

/** Vote For with all of the member's votes, whatever they are (tokens or an NQG score). */
async function voteFor(member: Member, id: string) {
  const { page, wallet, name } = member;
  await page.goto(tribe(`/proposals/${id}`));
  const column = statusColumn(page);
  const voted = column.getByText('You voted For');
  const forChoice = column.getByRole('radio', { name: 'For' });
  // The button reads "Choose For, Against or Abstain" until a choice is made, then "Cast N votes For".
  const cast = column.getByRole('button', { name: /^Cast .+ For$/ });
  await waitForUi('vote form or recorded vote', (timeout) => expect(forChoice.or(voted)).toBeVisible({ timeout }), {
    governingS: 60
  });
  if (await voted.isVisible()) return;
  await forChoice.check({ force: true });
  await waitForUi('Cast … For enabled', (timeout) => expect(cast).toBeEnabled({ timeout }), { governingS: 60 });
  const before = signedTransactions(wallet, name);
  await cast.click();
  await settleSend(page, 'Vote cast', `${name} votes For`, column);
  expect(signedTransactions(wallet, name) - before).toBe(1);
  await waitForVisible(voted, 'vote recorded', { governingS: 180 });
}

async function queue(member: Member, governor: string, id: string) {
  const { page } = member;
  await waitForUi(
    'the vote passed on chain',
    (timeout) => expect.poll(() => proposal(governor, id).state, { timeout }).toBe(ProposalState.Succeeded),
    { governingS: 60 }
  );
  await page.goto(tribe(`/proposals/${id}`));
  const button = statusColumn(page).getByRole('button', { name: 'Queue for execution' });
  await waitForVisible(button, 'queue button', { governingS: 60 });
  await button.click();
  await settleSend(page, 'Proposal queued', 'queue', statusColumn(page));
  await waitForUi(
    'queued on chain',
    (timeout) => expect.poll(() => proposal(governor, id).state, { timeout }).toBe(ProposalState.Queued),
    { governingS: 60 }
  );
}

async function execute(member: Member, governor: string, id: string) {
  const { page } = member;
  await page.goto(tribe(`/proposals/${id}`));
  const button = statusColumn(page).getByRole('button', { name: 'Execute now' });
  await waitForVisible(button, 'execute button', { governingS: 60 });
  await button.click();
  await settleSend(page, 'Proposal executed', 'execute', statusColumn(page));
  await waitForUi(
    'executed on chain',
    (timeout) => expect.poll(() => proposal(governor, id).state, { timeout }).toBe(ProposalState.Executed),
    { governingS: 60 }
  );
}

test.describe('W16 upgrade screens', { tag: ['@matrix'] }, () => {
  test('tribe home and Manage show what the Manager offers this tribe', async ({ page }) => {
    const addresses = w16Addresses(target);
    const plan = readPlan(addresses);
    annotatePlan(plan);

    // The home notice is for members; a visitor sees the upgrades page read-only.
    await page.goto(tribe('/admin/upgrades'));
    await expectUpgradesPage(page, plan);
    if (plan.upgrades.length)
      await expect(updatesCard(page)).toContainText('Connect a member wallet to propose these upgrades.');
    await expectNoHorizontalScroll(page);

    await page.getByText('Advanced: check a specific release').click();
    await expectNoHorizontalScroll(page);
  });
});

test.describe('W16 upgrade by proposal', { tag: ['@chain'] }, () => {
  // Two proposals side by side: voting delay + voting period + queue delay, plus wallet and indexer time.
  test.describe.configure({ timeout: (3 * MIN_GOVERNANCE_STEP_S + 1500) * 1000 });

  test('a member brings the tribe up to its latest approved releases, by proposal', async ({ browser, theme }) => {
    requireVerifiedManager();
    setAnnotator((type, description) => test.info().annotations.push({ type, description }));
    const addresses = w16Addresses(target);
    const governor = addresses.governor;
    const plan = readPlan(addresses);
    annotatePlan(plan);

    const identity = { ...loadIdentity(timelineKeyName(target.signer)), name: target.signer };
    const member = await openMember(browser, identity, test.info(), theme);
    const { page } = member;

    // A run that stopped after submitting resumes its proposals instead of opening new ones.
    const live = [ProposalState.Pending, ProposalState.Active, ProposalState.Succeeded, ProposalState.Queued];
    let ids = recentProposals(governor)
      .filter((p) => (live as number[]).includes(p.state))
      .map((p) => p.id);
    if (ids.length) {
      test.info().annotations.push({ type: 'resumed', description: ids.join(', ') });
    } else {
      if (!plan.upgrades.length)
        throw new Error(
          `${target.slug} has nothing to upgrade${plan.unapproved.length ? ' (paths not approved)' : ''}: ` +
            'it is already on the latest approved releases. Run only the @matrix checks.'
        );
      await signInOn(page, member.wallet, member.name, tribe());
      await waitForVisible(page.getByText(UPGRADE_NOTICE), 'upgrade notice on the tribe home');
      await page.getByRole('link', { name: /^Review upgrades?$/ }).click();
      await expectUpgradesPage(page, plan);
      await expectNoHorizontalScroll(page);

      ids = [];
      for (const [index, group] of proposalGroups(plan).entries()) {
        await page.goto(tribe('/admin/upgrades'));
        await expectUpgradesPage(page, plan);
        const separate = group.length === 1 && group[0]!.module === 'treasury';
        const label = separate
          ? /the treasury upgrade to proposal$/i
          : new RegExp(`${upgradesCount(group.length)} to proposal$`);
        ids.push(await proposeGroup(member, group, updatesCard(page).getByRole('button', { name: label }), index));
      }
    }
    test.info().annotations.push({ type: 'proposals', description: ids.join(', ') });
    if (
      !(await youButton(page)
        .isVisible()
        .catch(() => false))
    )
      await signInOn(page, member.wallet, member.name, tribe());

    // Vote on each once voting opens, queue each once voting ends, execute each after the safety delay.
    const latest = (id: string) => proposal(governor, id);
    for (const id of ids) {
      const info = latest(id);
      if (info.state > ProposalState.Active) continue;
      await waitForLedgerTime(info.vote_start + 1, { governingS: MIN_GOVERNANCE_STEP_S, label: 'voting opens' });
      await voteFor(member, id);
    }
    for (const id of ids) {
      const info = latest(id);
      if (info.state >= ProposalState.Queued) continue;
      await waitForLedgerTime(info.vote_end + 1, { governingS: MIN_GOVERNANCE_STEP_S, label: 'voting ends' });
      await queue(member, governor, id);
    }
    for (const id of ids) {
      const info = latest(id);
      if (info.state === ProposalState.Executed) continue;
      await waitForLedgerTime(info.eta + 1, { governingS: MIN_GOVERNANCE_STEP_S, label: 'safety delay over' });
      await execute(member, governor, id);
    }

    // The chain runs the new code.
    for (const upgrade of plan.upgrades) {
      await waitForUi(
        `${upgrade.module} runs ${upgrade.to.version}`,
        (timeout) =>
          expect
            .poll(() => readModule(addresses.modules[upgrade.module]!).hash, { timeout, intervals: [5_000] })
            .toBe(upgrade.to.hash),
        { governingS: 120 }
      );
    }

    // The app agrees: what is left is only what the Manager hasn't approved (or a further hop).
    const after = readPlan(addresses);
    annotatePlan(after);
    await page.goto(tribe('/admin/upgrades'));
    await expectUpgradesPage(page, after);
    for (const upgrade of plan.upgrades) await expect(moduleRow(page, upgrade)).toContainText(upgrade.to.version);
    if (!after.upgrades.length) {
      await page.goto(tribe());
      await waitForVisible(youButton(page), 'still signed in');
      await expect(page.getByText(UPGRADE_NOTICE)).toHaveCount(0);
    }

    // The read model has each upgrade (activity feed).
    for (const upgrade of plan.upgrades) {
      const contract = addresses.modules[upgrade.module]!;
      await waitForIndexed<{ items: FeedItem[] }>(
        page.request,
        {
          label: `${upgrade.module} upgrade in the activity feed`,
          path: `/api/dao/${addresses.token}/activity-feed?visibility=all&limit=20&contractId=${contract}`,
          predicate: (body) => feedShowsUpgrade(body.items, upgrade)
        },
        { governingS: 60 }
      );
    }
    await member.context.close();
  });
});

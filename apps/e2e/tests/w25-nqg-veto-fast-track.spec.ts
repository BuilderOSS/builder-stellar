import type { Browser, Page } from '@playwright/test';

import { expect, expectNoHorizontalScroll, type Theme, test } from '../src/fixtures.ts';
import { type Identity, loadIdentity, shortId } from '../src/identities.ts';
import { type Member, openMember, signInOn } from '../src/proposals.ts';
import {
  type Actor,
  castVote,
  chainFastTrack,
  chainProposalFastTrack,
  chainVeto,
  drive,
  expectFastTrackAgrees,
  expectProposalAgrees,
  expectVetoed,
  fixtureTribe,
  type Goal,
  lifecycleHeading,
  openProposal,
  proposalHeader,
  ProposalState,
  requireFixture,
  settleSend,
  simulate,
  statusColumn,
  submitDraft,
  type TribeRef,
  urgentSwitch,
  voteWeight,
  waitForProposalState
} from '../src/veto-fast-track.ts';
import { pickAction, proposalOf, runState, runTag, saveRunState, writeAndReview } from '../src/w09/proposals.ts';
import { waitForLedgerTime, waitForUi, waitForVisible } from '../src/waits.ts';

/**
 * W25 · Veto and fast track on an NQG tribe (contracts 0.8.0), W22-style. Timeline w25, port 4375.
 *
 * EVERY STEP HERE NEEDS THE FIXTURE `nqg`: the existing tribe release-070-nqg
 * (deploys/dev-testnet-dao-70002.json), brought to 0.8.0 by W16 and then given the fast track (60%,
 * early decision) and testnet-dev as vetoer by one proposal (apps/e2e/W23-W25-RUNBOOK-DRAFT.md).
 *
 * Members are the NQG demo keys, not the e2e-* timeline keys: their votes are their NQG scores, so they
 * must be the addresses the NQG contract scores. Override with E2E_NQG_OWNER, E2E_NQG_MEMBERS
 * (comma-separated `stellar keys` names). Don't run this beside the nqg-demo or keeper scripts: they
 * sign with the same keys and would race their sequence numbers.
 *
 * @matrix (nothing signs): Voting rules shows the NQG card, "Vetoer active", and the Fast track "On"
 * badge, with no score in raw units; the owner's composer offers "Make this urgent" at 60%.
 *
 * @chain (serial): four proposals together. The owner's urgent proposal; two normal proposals from
 * the second member, one the vetoer (the owner) stops from its page and one a vote stops; and the
 * owner's veto by vote, which is urgent by rule. Every member votes For on the urgent ones and the
 * vote target. Whether the urgent ones pass depends on the scores: the spec reads the counted weights
 * and expects Passed early (then queued and executed) when For reaches the threshold, Defeated when
 * not. About 20 minutes.
 */

const SPEC = 'w25';
const TAG = runTag();
const OWNER = process.env.E2E_NQG_OWNER?.trim() || 'testnet-dev';
const MEMBERS = (process.env.E2E_NQG_MEMBERS?.trim() || 'alice,e2e-show-member-a,e2e-show-member-b')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean);
/** W22's check: NQG scores have 9 decimal places, so 10 or more digits is raw units, not a score. */
const RAW_UNITS = /\b\d{1,3}(,\d{3}){3,}\b|\b\d{10,}\b/;

const notes = () => runState(SPEC).notes as Record<string, unknown>;
const note = (key: string, value: unknown) =>
  saveRunState(SPEC, (state) => {
    state.notes[key] = value;
  });

const actorOf = (member: Member): Actor => ({
  name: member.name,
  address: member.address,
  page: member.page,
  wallet: member.wallet
});

async function signedIn(browser: Browser, identity: Identity, tribe: TribeRef, theme: Theme, path = '') {
  const member = await openMember(browser, identity, test.info(), theme);
  await signInOn(member.page, member.wallet, identity.name, tribe.path(path));
  return member;
}

/* ---------- @matrix ---------- */

test.describe('W25 NQG tribe with a vetoer and the fast track', { tag: '@matrix' }, () => {
  const tribe = fixtureTribe('nqg');
  test.skip(!tribe, 'Needs fixture "nqg" (release-070-nqg on 0.8.0): see the runbook draft.');

  test('Voting rules shows the vetoer and the fast track beside NQG, to a visitor', async ({ page }) => {
    await page.goto(tribe!.path('admin/governance'));
    await waitForVisible(page.getByText(/Neural Quorum Governance: each member/), 'NQG card');
    const main = page.getByRole('main');
    await expect(main.getByText('Token-weighted')).toHaveCount(0);
    await expect(main.getByText('Vetoer active', { exact: true })).toBeVisible();
    await expect(main.getByText(/It can veto until /)).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Fast track' })).toBeVisible();
    await expect(main.getByText(/^Urgent proposals need 60% of all votes For to pass\./).first()).toBeVisible();
    await expect(main.getByRole('button', { name: /Accept the vetoer role|Give up the vetoer role/ })).toHaveCount(0);
    await expect(main).not.toContainText(RAW_UNITS);
    await expectNoHorizontalScroll(page);
  });

  test("the owner's composer offers Make this urgent at 60%", async ({ browser, theme }) => {
    const owner = await signedIn(browser, loadIdentity(OWNER), tribe!, theme);
    try {
      owner.wallet.rejectNext('signTransaction', 20);
      await owner.page.goto(tribe!.path('proposals/create'));
      await waitForVisible(urgentSwitch(owner.page), 'Make this urgent');
      await expect(urgentSwitch(owner.page)).not.toBeChecked();
      await expect(
        owner.page.getByText(
          /^This proposal passes only if members holding 60% of all votes vote For, and For and Abstain together meet the quorum\./
        )
      ).toBeVisible();
      await expect(owner.page.getByRole('main')).not.toContainText(RAW_UNITS);
      await expectNoHorizontalScroll(owner.page);
      expect(owner.wallet.calls.filter((call) => call.method === 'signTransaction')).toHaveLength(0);
    } finally {
      await owner.context.close();
    }
  });
});

/* ---------- @chain ---------- */

type Draft = { key: string; title: string; urgent: boolean; locked?: boolean; add: (page: Page) => Promise<void> };

async function propose(member: Member, tribe: TribeRef, draft: Draft) {
  if (runState(SPEC).proposals[draft.key]) return proposalOf(SPEC, draft.key).id;
  const { page } = member;
  await page.goto(tribe.path('proposals/create'));
  await waitForVisible(urgentSwitch(page), 'composer with Make this urgent');
  await draft.add(page);
  if (draft.locked) {
    await expect(urgentSwitch(page)).toBeChecked();
    await expect(urgentSwitch(page)).toBeDisabled();
  } else if (draft.urgent) {
    await urgentSwitch(page).click({ force: true });
    await expect(urgentSwitch(page)).toBeChecked();
  }
  await writeAndReview(page, { title: `${draft.title} ${TAG}`, why: `Walkthrough W25: ${draft.title}.`, actions: 1 });
  const id = await submitDraft(page, member.wallet, member.name, 1, draft.urgent);
  saveRunState(SPEC, (state) => {
    state.proposals[draft.key] = { id, title: draft.title, actions: 1, before: {} };
  });
  const body = await expectProposalAgrees(page.request, tribe, id, `${draft.key} proposed`);
  expect(body.fastTrack?.urgent, `${draft.key} urgent`).toBe(draft.urgent);
  return id;
}

const delegationToggle = (page: Page) =>
  pickAction(page, /^Members-only delegation Now: (On|Off)$/, async (form) => {
    const box = form.getByRole('checkbox', { name: /^Members-only delegation/ });
    // The form starts at the opposite of the live value: a change that can run. Saving the live
    // value again is refused (BUG-080-16), so this leaves the switch as the form offers it.
    const live = (await form.getByText(/^Now: (On|Off)$/).textContent())?.endsWith('On');
    await expect(box).toBeChecked({ checked: !live });
  });

test.describe('W25 NQG veto and fast-track walk', { tag: '@chain' }, () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ actionTimeout: 30_000 });

  test('W25 four proposals: urgent, a vetoer target, a vote target, and a veto by vote (urgent by rule)', async ({
    browser,
    page,
    theme
  }) => {
    test.setTimeout(10 * 60_000);
    const tribe = requireFixture('nqg');
    expect(tribe.launched, 'E2E NQG Veto is launched (after epoch 1 counts)').toBe(true);
    const config = await expectFastTrackAgrees(page.request, tribe, 'before the walk');
    expect(config).toMatchObject({ thresholdBps: 6000, earlyDecision: true });
    expect(chainVeto(tribe).vetoer).toBe(loadIdentity(OWNER).address);

    const owner = await signedIn(browser, loadIdentity(OWNER), tribe, theme);
    const second = await signedIn(browser, loadIdentity(MEMBERS[0]!), tribe, theme);
    try {
      note('delegationBefore', simulate(tribe.token, ['members_only_delegation']));
      await propose(owner, tribe, { key: 'urgent', title: 'W25 urgent', urgent: true, add: delegationToggle });
      await propose(second, tribe, {
        key: 'vetoTarget',
        title: 'W25 for the vetoer to stop',
        urgent: false,
        add: delegationToggle
      });
      const voteTarget = await propose(second, tribe, {
        key: 'voteTarget',
        title: 'W25 for a vote to stop',
        urgent: false,
        add: delegationToggle
      });
      await propose(owner, tribe, {
        key: 'vetoByVote',
        title: 'W25 veto by vote',
        urgent: true,
        locked: true,
        add: (page) =>
          pickAction(
            page,
            /^Veto a proposal/,
            async (form) => {
              const select = form.locator('#veto-proposal');
              const option = select.locator(`option[value="${voteTarget}"]`);
              await waitForUi('the vote target is offered', (timeout) => expect(option).toHaveCount(1, { timeout }));
              await select.selectOption(voteTarget);
              await expect(
                form.getByText(
                  'It runs only if members holding 60% of all votes vote For, so this proposal is urgent.',
                  {
                    exact: false
                  }
                )
              ).toBeVisible();
            },
            { advanced: true }
          )
      });
      note('voteTarget', voteTarget);

      // The urgent badge, and no majority line: urgent proposals need the threshold.
      await openProposal(owner.page, tribe, proposalOf(SPEC, 'urgent').id);
      await expect(proposalHeader(owner.page).getByText('Urgent', { exact: true })).toBeVisible();
      await expect(
        statusColumn(owner.page).getByText(/^For: [\d.]+ of [\d.]+ votes? needed( to pass)? \(urgent\)(: reached)?$/)
      ).toBeVisible();
      await expect(statusColumn(owner.page)).not.toContainText(RAW_UNITS);
      const vetoTarget = proposalOf(SPEC, 'vetoTarget').id;
      await openProposal(owner.page, tribe, vetoTarget);
      // Only while it is open: a resumed walk finds it already vetoed.
      const { state } = await waitForProposalState(owner.page.request, tribe, vetoTarget, Object.values(ProposalState));
      if (state === ProposalState.Pending || state === ProposalState.Active)
        await expect(proposalHeader(owner.page).getByText('Can pass early', { exact: true })).toBeVisible();
      await expectNoHorizontalScroll(owner.page);
    } finally {
      await owner.context.close();
      await second.context.close();
    }
  });

  test('W25 the vetoer (the owner) stops a proposal from its page', async ({ browser, theme }) => {
    test.setTimeout(5 * 60_000);
    const tribe = requireFixture('nqg');
    const id = proposalOf(SPEC, 'vetoTarget').id;
    const owner = await signedIn(browser, loadIdentity(OWNER), tribe, theme);
    try {
      if (!(await expectProposalAgrees(owner.page.request, tribe, id, 'before the veto')).vetoedBy) {
        await openProposal(owner.page, tribe, id);
        const column = statusColumn(owner.page);
        await waitForVisible(
          column.getByText(/^You are this tribe’s vetoer and can stop this proposal before it runs, until /),
          'vetoer line'
        );
        await column.getByRole('button', { name: 'Veto proposal' }).click();
        const confirm = owner.page.getByRole('dialog', { name: 'Veto this proposal?' });
        await waitForVisible(confirm, 'veto confirmation');
        await confirm.getByRole('button', { name: 'Veto proposal' }).click();
        await settleSend(owner.page, 'Proposal vetoed', 'the owner vetoes', column);
      }
      await expectVetoed(owner.page.request, tribe, id, { vetoer: owner.address }, 'vetoed by the vetoer');
      await openProposal(owner.page, tribe, id);
      await waitForUi('Vetoed shown', (timeout) =>
        expect(lifecycleHeading(owner.page)).toHaveText('Vetoed', { timeout })
      );
      await expect(
        owner.page.getByText(`The tribe’s vetoer (${shortId(owner.address)}) stopped this proposal. Nothing ran.`)
      ).toBeVisible();
    } finally {
      await owner.context.close();
    }
  });

  test('W25 every member votes For; the urgent ones pass early only if For reaches 60% of the scores', async ({
    browser,
    page,
    theme
  }) => {
    test.setTimeout(25 * 60_000);
    const tribe = requireFixture('nqg');
    // The ones that must pass vote first: twelve votes in a row can outlast a five-minute window, and
    // the urgent one's outcome is only measured.
    const keys = ['voteTarget', 'vetoByVote', 'urgent'];
    const opened = await Promise.all(
      keys.map((key) =>
        waitForProposalState(page.request, tribe, proposalOf(SPEC, key).id, Object.values(ProposalState))
      )
    );
    await waitForLedgerTime(Math.max(...opened.map((body) => body.vote_start)) + 1, {
      governingS: 300,
      label: 'W25 voting opens'
    });

    const members: Member[] = [];
    try {
      for (const name of [OWNER, ...MEMBERS]) members.push(await signedIn(browser, loadIdentity(name), tribe, theme));
      for (const key of keys) {
        const id = proposalOf(SPEC, key).id;
        for (const member of members) {
          const voted = (notes()[`voted:${key}`] as string[] | undefined) ?? [];
          if (voted.includes(member.name)) continue;
          // An urgent proposal closes the moment For reaches the threshold: later votes aren't offered.
          const body = await waitForProposalState(page.request, tribe, id, Object.values(ProposalState));
          if (body.state !== ProposalState.Active) break;
          await castVote(actorOf(member), tribe, id, 'For');
          note(`voted:${key}`, [...voted, member.name]);
        }
        await expectProposalAgrees(page.request, tribe, id, `${key} after the votes`);
      }

      // What the scores decide: For against fast_votes, from the counted weights (scores, not raw units).
      const goals: Record<string, Goal> = {};
      for (const key of ['urgent', 'vetoByVote']) {
        const id = proposalOf(SPEC, key).id;
        const record = chainProposalFastTrack(tribe, id)!;
        expect(record.urgent).toBe(true);
        let forVotes = 0n;
        for (const member of members)
          forVotes += BigInt((await voteWeight(page.request, tribe, id, member.address)) ?? '0');
        const reached = forVotes >= BigInt(record.fastVotes);
        note(`reached:${key}`, reached);
        goals[key] = reached ? 'executed' : 'defeated';
        test
          .info()
          .annotations.push({ type: key, description: `For ${forVotes} of ${record.fastVotes}: ${goals[key]}` });
      }
      // The vote target passes (no threshold for a normal proposal); it is stopped if the veto runs.
      goals.voteTarget = goals.vetoByVote === 'executed' ? 'canceled' : 'succeeded';

      const owner = actorOf(members[0]!);
      await drive(
        SPEC,
        tribe,
        owner,
        keys.map((key) => ({ key, goal: goals[key]!, votes: [] })),
        (line) => console.info(`W25 ${line}`)
      );

      for (const key of keys) await expectProposalAgrees(page.request, tribe, proposalOf(SPEC, key).id, `${key} done`);
      const urgentId = proposalOf(SPEC, 'urgent').id;
      await openProposal(owner.page, tribe, urgentId);
      if (goals.urgent === 'executed') {
        expect(simulate(tribe.token, ['members_only_delegation'])).toBe(!notes().delegationBefore);
      } else {
        await expect(
          owner.page.getByText(
            'Urgent proposals pass only when For reaches the fast-track threshold, whatever the majority. This one didn’t, so nothing runs.'
          )
        ).toBeVisible();
      }
      if (goals.vetoByVote === 'executed') {
        await expectVetoed(page.request, tribe, proposalOf(SPEC, 'voteTarget').id, 'tribe', 'vetoed by vote');
        await openProposal(owner.page, tribe, proposalOf(SPEC, 'voteTarget').id);
        await expect(lifecycleHeading(owner.page)).toHaveText('Vetoed');
        await expect(owner.page.getByText('Members stopped this proposal by vote. Nothing ran.')).toBeVisible();
      }
      await expect(statusColumn(owner.page)).not.toContainText(RAW_UNITS);
    } finally {
      for (const member of members) await member.context.close();
    }
    // Nothing here changes the rules: the chain and the app still agree.
    expect(chainFastTrack(tribe).config).toMatchObject({ thresholdBps: 6000, earlyDecision: true });
    await expectFastTrackAgrees(page.request, tribe, 'after the walk');
  });
});

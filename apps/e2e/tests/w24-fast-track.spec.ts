import type { Page } from '@playwright/test';

import { getContractErrorMessage } from '../../web/src/lib/contract-errors.ts';
import { signInAs } from '../src/connect.ts';
import { expect, expectNoHorizontalScroll, requireVerifiedManager, test } from '../src/fixtures.ts';
import { openMember, signInOn } from '../src/proposals.ts';
import {
  addStarterArtwork,
  choose,
  createTribe,
  fillCreateForm,
  launchFromSetup,
  mintFounders,
  openSetup,
  reviewRow,
  runTag as slugTag,
  setCheckbox,
  signIn
} from '../src/tribe.ts';
import {
  type Actor,
  castVote,
  chainFastTrack,
  chainProposalFastTrack,
  chainVeto,
  createdAddresses,
  dateTimeInput,
  discardDraft,
  drive,
  expectFastTrackAgrees,
  expectProposalAgrees,
  fiveMinuteVoting,
  lifecycleHeading,
  openProposal,
  proposalHeader,
  ProposalState,
  requireFixture,
  reviewRowOnSetup,
  settleSend,
  simulate,
  statusColumn,
  submitDraft,
  tokensOf,
  tribeRef,
  urgentSwitch,
  voteWeight,
  waitForProposalState,
  wholeMinute
} from '../src/veto-fast-track.ts';
import { invoke } from '../src/w09/fixture.ts';
import { pickAction, proposalOf, runState, runTag, saveRunState, writeAndReview } from '../src/w09/proposals.ts';
import { waitForLedgerTime, waitForUi, waitForVisible } from '../src/waits.ts';

/**
 * W24 · Fast track (contracts 0.8.0; docs/designs/supermajority-fast-track.md). Timeline w24, port 4374.
 *
 * @matrix (every viewport and theme, nothing submitted):
 *   - the Create page's Fast track choice, Off and On, its fields, the "Below two thirds of all votes"
 *     warning under 66.67%, the capped-timings note, and the Review row. No fixture.
 *   - on "E2E Fast Track" (fixture `fastTrack`, launched with the fast track on at 75%): the composer's
 *     "Make this urgent" choice; naming a vetoer makes the draft urgent and locks the choice; a draft
 *     that both changes the fast track and names a vetoer is refused before signing.
 *   - error 7512's copy (VS-01). It is not reachable in the UI without signing: the app hides the vote
 *     form when the voter has no votes, so this checks the message the app maps it to.
 *
 * @chain (serial, one shared timeline, governance at the 300s minimum): a tribe made in the app with
 * the fast track on (75%, early decision), founder 7 of 9 votes, members 1 each. The checklist row and
 * Manage's Fast track card in setup, Apply now to 70%, launch. Then five proposals together: a normal
 * one that passes early, an urgent one that passes early, an urgent one only member A supports
 * (Defeated at its end, with VS-01: member B gives up their vote after it starts), an urgent-by-rule
 * proposal naming a vetoer, and a change to the fast track. About 30 minutes.
 *
 * Not built yet, so not covered: urgent notifications, keeper queueing, the feed and share cards for
 * the fast track, and the never-vote warning (TODOS.md).
 */

const SPEC = 'w24';
const TAG = runTag();
const FOUNDER = 'e2e-founder';
const MEMBER_A = 'e2e-member-a';
const MEMBER_B = 'e2e-member-b';
const DAY = 86_400;
/** Founder 7 of 9 votes clears 75% and 70% (ceil(9 × 0.75) = 7); a member's 1 never does. */
const SHARES = { founder: 7, a: 1, b: 1 };

const notes = () => runState(SPEC).notes as Record<string, unknown>;
const note = (key: string, value: unknown) =>
  saveRunState(SPEC, (state) => {
    state.notes[key] = value;
  });
const savedTribe = () => {
  const saved = notes().main as { token: string; governor: string; treasury: string; slug: string } | undefined;
  if (!saved) throw new Error('No tribe in this run: the test that creates it failed or did not run.');
  return tribeRef(saved, saved.slug);
};

const fastGroup = (page: Page) => page.getByRole('radiogroup', { name: 'Fast track', exact: true });

/* ---------- @matrix ---------- */

test.describe('W24 fast-track forms', { tag: '@matrix' }, () => {
  test('the Create page turns the fast track on, warns below two thirds, and Review says what it does', async ({
    page
  }) => {
    await fillCreateForm(page, { name: 'E2E W24 Form Fast', slug: `e2e-w24-form-${slugTag()}`, type: 'auction' });
    const group = fastGroup(page);
    await expect(group.getByRole('radio', { name: /^Off/ })).toBeChecked();
    await expect(group.getByText('Every proposal takes the full voting and queue times.')).toBeVisible();
    await expect(reviewRow(page, 'Fast track')).toHaveText(
      'Off: every proposal takes the full voting and queue times. A vote can turn it on later.'
    );
    await expect(page.locator('#fastTrack-threshold')).toHaveCount(0);

    await choose(page, 'Fast track', 'On');
    await expect(
      group.getByText('Urgent proposals can pass within hours when enough of all votes are For. A supermajority rule.')
    ).toBeVisible();
    const threshold = page.locator('#fastTrack-threshold');
    await expect(threshold).toHaveValue('75.00');
    await expect(page.getByText('Members who don’t vote count against the threshold')).toBeVisible();
    await expect(page.getByText('If more than 25% of votes are never cast', { exact: false })).toBeVisible();
    // Super fast's 5- and 10-minute timings cap the 1-hour and 6-hour defaults.
    await expect(page.getByText('Some values are capped by the normal timings')).toBeVisible();
    await expect(reviewRow(page, 'Fast track')).toHaveText(
      /^On\. Urgent proposals need 75% of all votes For to pass\. .+ Normal proposals keep the full timings\. You can review it from the launch checklist in Setup\.$/
    );
    await expect(page.getByText('Below two thirds of all votes')).toHaveCount(0);
    await expectNoHorizontalScroll(page);

    // Below two thirds (6,667 bps) the app warns; at 66.67% it doesn't.
    await threshold.fill('60');
    await expect(page.getByText('Below two thirds of all votes')).toBeVisible();
    await expect(
      page.getByText('A smaller group can pass proposals within hours. Most tribes choose 75% or more.')
    ).toBeVisible();
    await expect(reviewRow(page, 'Fast track')).toHaveText(
      /^On\. Urgent proposals need 60% of all votes For to pass\./
    );
    await threshold.fill('66.67');
    await expect(page.getByText('Below two thirds of all votes')).toHaveCount(0);
    await threshold.fill('66.66');
    await expect(page.getByText('Below two thirds of all votes')).toBeVisible();
    await expectNoHorizontalScroll(page);

    // Early decision, then Off again.
    await setCheckbox(page.locator('section#voting'), /^Let normal proposals pass early/, true);
    await expect(reviewRow(page, 'Fast track')).toHaveText(/Normal proposals that reach [\d.]+% pass early too\./);
    await choose(page, 'Fast track', 'Off');
    await expect(page.locator('#fastTrack-threshold')).toHaveCount(0);
    await expect(reviewRow(page, 'Fast track')).toHaveText(/^Off: /);
  });

  test('the composer makes a proposal urgent, forces it for a vetoer, and refuses a fast-track change beside one', async ({
    page,
    wallet,
    identities
  }) => {
    test.setTimeout(4 * 60_000);
    wallet.rejectNext('signTransaction', 20);
    const tribe = requireFixture('fastTrack');
    const memberB = identities[MEMBER_B]!.address;
    await page.goto(tribe.path());
    await signInAs(page, wallet, FOUNDER);
    await page.goto(tribe.path('proposals/create'));
    await waitForVisible(page.getByRole('textbox', { name: 'Title (required)' }), 'composer');

    // The fast track is on: the composer offers Make this urgent, off by default.
    const urgent = urgentSwitch(page);
    await waitForVisible(urgent, 'Make this urgent');
    await expect(urgent).not.toBeChecked();
    await expect(
      page.getByText(
        /^This proposal passes only if members holding 75% of all votes vote For, and For and Abstain together meet the quorum\./
      )
    ).toBeVisible();
    await expect(page.getByText('Also called a supermajority proposal.')).toBeVisible();
    await expectNoHorizontalScroll(page);

    // Naming a vetoer makes it urgent, and the choice locks (GOV-05).
    await pickAction(page, /^Name or remove the vetoer/, async (form) => {
      await form.locator('#vetoer-address').fill(memberB);
      await form.locator('#vetoer-until').fill(await dateTimeInput(page, wholeMinute(Date.now() / 1000 + 30 * DAY)));
      await expect(
        form.getByText('It runs only if members holding 75% of all votes vote For, so this proposal is urgent.')
      ).toBeVisible();
    });
    await expect(urgent).toBeChecked();
    await expect(urgent).toBeDisabled();
    await expect(
      // "cancels" on dev before the polish PR, "vetoes" after it.
      page.getByText(
        /^A proposal that (cancels|vetoes) another or names a vetoer is always urgent while the fast track is on: it runs only if it reaches the threshold\.$/
      )
    ).toBeVisible();

    // A fast-track change beside it is refused (GOV-01): kept only to show the review blocks it.
    await page.getByRole('button', { name: 'Add an action' }).click();
    const picker = page.getByRole('dialog', { name: 'Add an action' });
    await picker.getByRole('button', { name: /^Change the fast track/ }).click();
    const form = page.getByRole('dialog', { name: 'Set up the action' });
    await waitForVisible(form, 'Change the fast track form');
    await form.locator('#set-fast-track-threshold').fill('80');
    await form.getByRole('button', { name: 'Add to proposal' }).click();
    const clash = page.getByRole('dialog', { name: 'This needs its own proposal' });
    await waitForVisible(clash, 'the clash is named before it joins the draft');
    await expect(
      clash.getByText(
        'Nothing is added to your current proposal. You can start a separate proposal with only this action. Your current proposal stays saved as it is.'
      )
    ).toBeVisible();
    await expect(clash.getByRole('button', { name: 'Start a separate proposal' })).toBeVisible();
    await expect(
      clash.getByText(
        'One proposal can’t both change the fast track and veto a proposal or name a vetoer. Make them separate proposals.'
      )
    ).toBeVisible();
    // Never added beside the veto: clashing actions could never be submitted together.
    await expect(clash.getByRole('button', { name: /^(Keep both|Replace it|Add to proposal)$/ })).toHaveCount(0);
    await expectNoHorizontalScroll(page);
    await clash.getByRole('button', { name: 'Cancel' }).click();
    await expect(clash).toBeHidden();
    // The form stays open, as after any cancelled add; close it to see the draft unchanged.
    await form.getByRole('button', { name: 'Close' }).click();
    await expect(form).toBeHidden();
    await expect(page.getByRole('heading', { name: 'In this proposal (1 action)' })).toBeVisible();
    await discardDraft(page);
    expect(wallet.calls.filter((call) => call.method === 'signTransaction')).toHaveLength(0);
  });

  test('error 7512 has its own copy (VS-01)', () => {
    // Reached only by a vote the app wouldn't offer: it hides the form when the voter has no votes.
    expect(getContractErrorMessage('governor', 7512)).toBe(
      'You had no votes when this proposal was made, or no longer hold them, so you can’t vote on it. The Treasury cannot vote.'
    );
  });
});

/* ---------- @chain ---------- */

/** Fill the fast-track fields on the Create page's Governance step. */
async function fastTrackOn(page: Page, thresholdPercent: string, earlyDecision: boolean) {
  await choose(page, 'Fast track', 'On');
  await page.locator('#fastTrack-threshold').fill(thresholdPercent);
  await setCheckbox(page.locator('section#voting'), /^Let normal proposals pass early/, earlyDecision);
}

async function compose(
  page: Page,
  tribe: ReturnType<typeof tribeRef>,
  key: string,
  wallet: import('../src/wallet/signer.ts').E2ESigner,
  draft: { title: string; urgent: boolean; locked?: boolean; add: () => Promise<void> }
) {
  if (runState(SPEC).proposals[key]) return proposalOf(SPEC, key).id;
  await page.goto(tribe.path('proposals/create'));
  await waitForVisible(urgentSwitch(page), 'composer with Make this urgent');
  await expect(urgentSwitch(page)).not.toBeChecked();
  await draft.add();
  if (draft.locked) {
    await expect(urgentSwitch(page)).toBeChecked();
    await expect(urgentSwitch(page)).toBeDisabled();
  } else if (draft.urgent) {
    await urgentSwitch(page).click({ force: true });
    await expect(urgentSwitch(page)).toBeChecked();
  }
  await writeAndReview(page, { title: `${draft.title} ${TAG}`, why: `Walkthrough W24: ${draft.title}.`, actions: 1 });
  await expect(page.getByText('Urgent proposal', { exact: true })).toHaveCount(draft.urgent ? 1 : 0);
  const id = await submitDraft(page, wallet, FOUNDER, 1, draft.urgent);
  saveRunState(SPEC, (state) => {
    state.proposals[key] = { id, title: draft.title, actions: 1, before: {} };
  });
  const body = await expectProposalAgrees(page.request, tribe, id, `${key} proposed`);
  expect(body.fastTrack?.urgent, `${key} urgent`).toBe(draft.urgent);
  return id;
}

/** The voting column's fast-track line: against the threshold (GOV-08), beside the quorum line. */
const fastLine = (page: Page) => statusColumn(page).getByText(/^For: [\d.]+ of [\d.]+ votes? needed to pass/);

async function voteNoted(actor: Actor, tribe: ReturnType<typeof tribeRef>, key: string) {
  const voted = (notes()[`voted:${key}`] as string[] | undefined) ?? [];
  if (voted.includes(actor.name)) return;
  await castVote(actor, tribe, proposalOf(SPEC, key).id, 'For');
  note(`voted:${key}`, [...voted, actor.name]);
}

test.describe('W24 fast-track walk', { tag: '@chain' }, () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ actionTimeout: 30_000 });
  test.beforeAll(() => requireVerifiedManager());

  test('W24 a tribe created with the fast track on: checklist, Apply now in setup, launch', async ({
    page,
    wallet,
    identities
  }) => {
    test.setTimeout(15 * 60_000);
    test.skip(Boolean(notes().main), 'created earlier in this run');
    const tag = slugTag();
    const name = `E2E W24 Fast ${tag}`;
    const slug = `e2e-w24-fast-${tag}`;
    await signIn(page);
    await fillCreateForm(page, { name, slug, type: 'auction', pace: 'super-fast' });
    await fiveMinuteVoting(page);
    await fastTrackOn(page, '75', true);
    await expect(reviewRow(page, 'Fast track')).toHaveText(
      /^On\. Urgent proposals need 75% of all votes For to pass\. .*Normal proposals that reach 75% pass early too\. You can review it from the launch checklist in Setup\.$/
    );
    await createTribe(page, wallet);
    const tribe = tribeRef(await createdAddresses(page), slug);
    note('main', { ...tribe, name });
    test.info().annotations.push({ type: 'tribe', description: `${tribe.daoId} ${slug}` });

    // create_dao carried the fast track: as set, and as proposals use it (capped at 300s).
    const chain = chainFastTrack(tribe);
    expect(chain.config).toEqual({
      thresholdBps: 7500,
      votingDelay: 3600,
      votingPeriod: 21600,
      queueDelay: 3600,
      earlyDecision: true
    });
    expect(chain.effective).toMatchObject({ votingDelay: 300, votingPeriod: 300, queueDelay: 300 });
    await expectFastTrackAgrees(page.request, tribe, 'created');

    await addStarterArtwork(page, tribe.daoId);
    await mintFounders(page, tribe.daoId, [
      { address: wallet.address!, tokens: SHARES.founder },
      { address: identities[MEMBER_A]!.address, tokens: SHARES.a },
      { address: identities[MEMBER_B]!.address, tokens: SHARES.b }
    ]);

    // The checklist reviews it (never blocks launch).
    await openSetup(page, tribe.daoId);
    const row = reviewRowOnSetup(page, 'Fast track');
    await waitForVisible(row.getByText(/^On\. Urgent proposals need 75% of all votes For to pass\./), 'Fast track row');
    await expect(
      row.getByText('Founder tokens count in the total: if few members vote, the threshold may never be reached.')
    ).toBeVisible();
    await expect(row.getByRole('link', { name: 'Edit' })).toBeVisible();

    // Manage → Voting rules in setup: the card, then Apply now to 70%.
    await page.goto(tribe.path('admin/governance'));
    await waitForVisible(page.getByRole('heading', { name: 'Fast track' }), 'Fast track card');
    await expect(
      page.getByText('Capped by the normal timings, proposals use these values:', { exact: false })
    ).toBeVisible();
    const card = page.getByRole('region', { name: 'Change the fast track' });
    await expect(card.getByText('Setup: you apply this directly as the launch admin.')).toBeVisible();
    await card.locator('#set-fast-track-threshold').fill('70');
    await card.getByRole('button', { name: 'Apply now' }).click();
    await settleSend(page, 'Fast track set', 'apply the fast track');
    await expect.poll(() => chainFastTrack(tribe).config?.thresholdBps).toBe(7000);
    await expectFastTrackAgrees(page.request, tribe, 'applied in setup');
    await openSetup(page, tribe.daoId);
    await waitForVisible(
      reviewRowOnSetup(page, 'Fast track').getByText(/^On\. Urgent proposals need 70% of all votes For to pass\./),
      'Fast track row after Apply now',
      { governingS: 30 }
    );
    await launchFromSetup(page, tribe.daoId, name);
    await expectFastTrackAgrees(page.request, tribe, 'launched');
  });

  test('W24 five proposals: early, urgent, urgent without support, a vetoer (forced urgent), a fast-track change', async ({
    page,
    wallet,
    identities
  }) => {
    test.setTimeout(15 * 60_000);
    const tribe = savedTribe();
    const memberB = identities[MEMBER_B]!.address;
    // The composer reads launch from the index: wait until it has seen the launch the walk just made.
    await waitForUi('the index has the launch', (timeout) =>
      expect
        .poll(
          async () =>
            ((await (await page.request.get(`/api/dao/${tribe.daoId}`)).json()) as { status?: string }).status,
          { timeout }
        )
        .toBe('operational')
    );
    await page.goto(tribe.path());
    await signInAs(page, wallet, FOUNDER);
    const toggle = (setting: string) => () =>
      pickAction(page, new RegExp(`^${setting} Now: (On|Off)$`), async (form) => {
        // The form starts at the opposite of the live value; saving the live value is refused (BUG-080-16).
        const box = form.getByRole('checkbox', { name: new RegExp(`^${setting}`) });
        const live = (await form.getByText(/^Now: (On|Off)$/).textContent())?.endsWith('On');
        await expect(box).toBeChecked({ checked: !live });
      });

    note('delegationBefore', simulate(tribe.token, ['members_only_delegation']));
    const early = await compose(page, tribe, 'early', wallet, {
      title: 'W24 passes early',
      urgent: false,
      add: toggle('Members-only delegation')
    });
    const symbol = simulate(tribe.token, ['symbol']) as string;
    const renamed = `${notes().main ? (notes().main as { name: string }).name : 'E2E W24'} Two`;
    note('renamed', renamed);
    await compose(page, tribe, 'urgent', wallet, {
      title: 'W24 urgent',
      urgent: true,
      add: () =>
        pickAction(page, /^Rename the tribe/, async (form) => {
          await form.getByRole('textbox', { name: 'Name' }).fill(renamed);
          await form.getByRole('textbox', { name: 'Symbol' }).fill(symbol);
        })
    });
    await compose(page, tribe, 'defeated', wallet, {
      title: 'W24 urgent without support',
      urgent: true,
      add: toggle('DAO recovery')
    });
    await compose(page, tribe, 'nameVetoer', wallet, {
      title: 'W24 name a vetoer',
      urgent: true,
      locked: true,
      add: () =>
        pickAction(page, /^Name or remove the vetoer/, async (form) => {
          await form.locator('#vetoer-address').fill(memberB);
          await form
            .locator('#vetoer-until')
            .fill(await dateTimeInput(page, wholeMinute(Date.now() / 1000 + 60 * DAY)));
        })
    });
    await compose(page, tribe, 'change', wallet, {
      title: 'W24 change the fast track',
      urgent: false,
      add: () =>
        pickAction(page, /^Change the fast track/, async (form) => {
          await form.locator('#set-fast-track-threshold').fill('75');
          await setCheckbox(form, /^Let normal proposals pass early/, false);
        })
    });

    // Badges and the progress lines (GOV-08): a normal one can pass early; an urgent one has no majority line.
    await openProposal(page, tribe, early);
    await expect(proposalHeader(page).getByText('Can pass early', { exact: true })).toBeVisible();
    await expect(fastLine(page)).toHaveText(/needed to pass early$/);
    await expect(
      statusColumn(page)
        .getByText(/quorum/i)
        .first()
    ).toBeVisible();
    const urgent = proposalOf(SPEC, 'urgent').id;
    await openProposal(page, tribe, urgent);
    await expect(proposalHeader(page).getByText('Urgent', { exact: true })).toBeVisible();
    await expect(fastLine(page)).toHaveText(/needed to pass \(urgent\)$/);
    await expect(statusColumn(page).getByText(/More For than Against|Needs more For than Against votes/)).toHaveCount(
      0
    );
    const record = chainProposalFastTrack(tribe, urgent)!;
    expect(record).toMatchObject({ urgent: true, fastVotes: String(SHARES.founder), fastQueueDelay: 300 });
    await expectNoHorizontalScroll(page);
  });

  test('W24 VS-01: a member who gives up their vote after a proposal starts can no longer vote on it', async ({
    page,
    identities,
    browser,
    theme
  }) => {
    test.setTimeout(10 * 60_000);
    const tribe = savedTribe();
    const id = proposalOf(SPEC, 'defeated').id;
    const a = identities[MEMBER_A]!;
    const b = identities[MEMBER_B]!;
    const opened = await waitForProposalState(page.request, tribe, id, Object.values(ProposalState));
    await waitForLedgerTime(opened.vote_start + 1, { governingS: 300, label: 'defeated voting opens' });
    // Member B gives their membership to member A once voting is open (fixture upkeep, not the flow).
    if (!notes().vs01Moved) {
      const [token] = await tokensOf(page.request, tribe, b.address);
      expect(token, 'member B holds a token').toBeDefined();
      invoke(
        tribe.token,
        MEMBER_B,
        ['transfer', '--from', b.address, '--to', a.address, '--token_id', String(token)],
        'yes'
      );
      note('vs01Moved', true);
    }
    const memberB = await openMember(browser, b, test.info(), theme);
    try {
      await signInOn(memberB.page, memberB.wallet, MEMBER_B, tribe.path('proposals'));
      await openProposal(memberB.page, tribe, id);
      await waitForVisible(
        statusColumn(memberB.page).getByText(
          "You've given up the votes you held when this proposal was made, so you can't vote on it. Votes count only if you still hold them when you vote."
        ),
        'VS-01 copy for member B',
        { governingS: 30 }
      );
      await expect(statusColumn(memberB.page).getByRole('button', { name: /^Cast / })).toHaveCount(0);
    } finally {
      await memberB.context.close();
    }
    // Member A now holds 2, but the vote counts the lower of the snapshot (1) and now (2).
    const memberA = await openMember(browser, a, test.info(), theme);
    try {
      await signInOn(memberA.page, memberA.wallet, MEMBER_A, tribe.path('proposals'));
      await voteNoted(
        { name: MEMBER_A, address: a.address, page: memberA.page, wallet: memberA.wallet },
        tribe,
        'defeated'
      );
      await expect.poll(() => voteWeight(page.request, tribe, id, a.address), { timeout: 180_000 }).toBe('1');
    } finally {
      await memberA.context.close();
    }
  });

  test('W24 the founder passes four early, queues with the fast delay, and executes; the unsupported one is Defeated', async ({
    page,
    wallet,
    identities
  }) => {
    test.setTimeout(30 * 60_000);
    const tribe = savedTribe();
    await page.goto(tribe.path());
    await signInAs(page, wallet, FOUNDER);
    const founder: Actor = { name: FOUNDER, address: wallet.address!, page, wallet };

    // Each For from the founder (7 of 9) reaches the threshold: voting closes at once, "Passed early".
    for (const key of ['early', 'urgent', 'nameVetoer', 'change']) {
      const id = proposalOf(SPEC, key).id;
      const body = await waitForProposalState(page.request, tribe, id, Object.values(ProposalState));
      if (body.state === ProposalState.Pending) {
        await waitForLedgerTime(body.vote_start + 1, { governingS: 300, label: `${key} voting opens` });
      }
      await voteNoted(founder, tribe, key);
      const passed = await expectProposalAgrees(page.request, tribe, id, `${key} passed early`);
      if (passed.state === ProposalState.Succeeded) {
        // The index records the moment the threshold was reached a little after the state.
        await waitForUi(`${key} reached the threshold`, (timeout) =>
          expect
            .poll(
              async () =>
                (await waitForProposalState(page.request, tribe, id, [ProposalState.Succeeded])).fastTrack?.reachedAt ??
                null,
              {
                timeout
              }
            )
            .not.toBeNull()
        );
        await openProposal(page, tribe, id);
        await waitForUi(`${key}: Passed early`, (timeout) =>
          expect(lifecycleHeading(page)).toHaveText('Passed early', { timeout })
        );
        await expect(
          page.getByText('Voting closed early: it reached the fast-track threshold. Anyone can queue it now.')
        ).toBeVisible();
        await expect(fastLine(page)).toHaveText(new RegExp(`^For: ${SHARES.founder} of ${SHARES.founder} votes`));
      }
    }

    await drive(
      SPEC,
      tribe,
      founder,
      [
        { key: 'early', goal: 'executed', votes: [] },
        { key: 'urgent', goal: 'executed', votes: [] },
        { key: 'nameVetoer', goal: 'executed', votes: [] },
        { key: 'change', goal: 'executed', votes: [] },
        // Member A's single For (VS-01, above) is all it gets.
        { key: 'defeated', goal: 'defeated', votes: [] }
      ],
      (line) => console.info(`W24 ${line}`)
    );

    // The fast queue delay: capped at the normal 300s, fixed when each was made.
    for (const key of ['early', 'urgent', 'nameVetoer', 'change']) {
      const id = proposalOf(SPEC, key).id;
      const body = await expectProposalAgrees(page.request, tribe, id, `${key} executed`);
      expect(chainProposalFastTrack(tribe, id)?.fastQueueDelay).toBe(300);
      expect(body.eta - (body.fastTrack?.reachedAt ?? 0)).toBeGreaterThanOrEqual(300);
    }

    // The urgent one with only member A For is Defeated: urgent proposals need the threshold.
    const defeated = proposalOf(SPEC, 'defeated').id;
    await expectProposalAgrees(page.request, tribe, defeated, 'defeated');
    await openProposal(page, tribe, defeated);
    await expect(lifecycleHeading(page)).toHaveText("The vote didn't pass");
    await expect(
      page.getByText(
        'Urgent proposals pass only when For reaches the fast-track threshold, whatever the majority. This one didn’t, so nothing runs.'
      )
    ).toBeVisible();

    // Every effect, on chain and in the read model.
    expect(simulate(tribe.token, ['members_only_delegation'])).toBe(!notes().delegationBefore);
    expect(simulate(tribe.token, ['name'])).toBe(notes().renamed);
    expect(simulate(tribe.token, ['dao_recovery']) ?? false).toBeFalsy();
    expect(chainVeto(tribe).pending?.vetoer).toBe(identities[MEMBER_B]!.address);
    expect(chainFastTrack(tribe).config).toMatchObject({ thresholdBps: 7500, earlyDecision: false });
    await expectFastTrackAgrees(page.request, tribe, 'changed by proposal');
    await page.goto(tribe.path('admin/governance'));
    await waitForVisible(
      page.getByText(/^Urgent proposals need 75% of all votes For to pass\./),
      'Fast track card after the vote'
    );
    await expect(page.getByText(/Normal proposals that reach [\d.]+% pass early too\./)).toHaveCount(0);
  });
});

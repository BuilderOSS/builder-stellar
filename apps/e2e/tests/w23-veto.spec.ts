import type { Browser, Page } from '@playwright/test';

import { signInAs } from '../src/connect.ts';
import { expect, expectNoHorizontalScroll, requireVerifiedManager, test, type Theme } from '../src/fixtures.ts';
import { type Identity, shortId } from '../src/identities.ts';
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
  signIn
} from '../src/tribe.ts';
import {
  type Actor,
  castVote,
  chainVeto,
  createdAddresses,
  dateTimeInput,
  discardDraft,
  drive,
  expectFastTrackAgrees,
  expectProposalAgrees,
  expectVetoed,
  fiveMinuteVoting,
  fixtureTribe,
  inspectedAction,
  lifecycleHeading,
  openProposal,
  proposalHeader,
  ProposalState,
  requireFixture,
  reviewRowOnSetup,
  settleSend,
  statusColumn,
  submitDraft,
  type TribeRef,
  tribeRef,
  utcDate,
  waitForProposalState,
  wholeMinute
} from '../src/veto-fast-track.ts';
import { pickAction, proposalOf, runState, runTag, saveRunState, writeAndReview } from '../src/w09/proposals.ts';
import { waitForLedgerTime, waitForUi, waitForVisible } from '../src/waits.ts';

/**
 * W23 · Veto (contracts 0.8.0; docs/SECURITY_MODEL.md "Vetoer"). Timeline w23, port 4373.
 *
 * @matrix (every viewport and theme, nothing submitted):
 *   - the Governance step's "Who can stop a proposal before it runs?" choice and its Review row, up to
 *     signing, and an end date in the past refused before the wallet opens. No fixture.
 *   - the composer on "E2E Veto" (fixture `veto`): Veto a proposal, Name or remove the vetoer, and
 *     Change the fast track (Off) each ask "Add this to your proposal?" with a High-risk note; the
 *     standing set_fast_track(None) proposal's page shows its High risk note. Needs fixture `veto` and
 *     the standing proposal the @chain walk leaves on it.
 *   - the setup checklist's Veto and Fast track rows and Manage → Voting rules on "E2E Veto Setup"
 *     (fixture `vetoSetup`: member A named, never accepts), as the launch admin, as member A, and as a
 *     visitor.
 *
 * @chain (serial, one shared timeline, governance at the 300s minimum): a tribe made in the app with
 * member A named as vetoer at creation; the checklist names it, member A accepts in Manage, launch.
 * The founder proposes four things together; the vetoer vetoes one from its page and then gives up
 * the role; the members veto another by vote; a vote names member B. Two more tribes made in the app
 * check a vetoer whose end date passes ("It ended") and a nomination that lapses. A standing
 * set_fast_track(None) proposal is left on fixture `veto` for the @matrix review (skipped, with a note,
 * while that fixture isn't deployed). About 30 minutes.
 *
 * Every chain step is followed by a read-model check (src/veto-fast-track.ts). Proposal ids, tribe
 * addresses and votes cast live in apps/e2e/.state/w23-w23.json; E2E_RESUME=1 resumes a failed run.
 */

const SPEC = 'w23';
const TAG = runTag();
// The proposals the walk makes in one go; they are only useful together, while the targets are live.
const WALK_PROPOSALS = ['vetoerTarget', 'tribeTarget', 'vetoByVote', 'nameVetoer', 'standing'];
const FOUNDER = 'e2e-founder';
const MEMBER_A = 'e2e-member-a';
const MEMBER_B = 'e2e-member-b';
const DAY = 86_400;
/** A sunset a few minutes out: long enough to name and accept, short enough to wait out. */
const SUNSET_S = 9 * 60;

const notes = () => runState(SPEC).notes as Record<string, unknown>;
const note = (key: string, value: unknown) =>
  saveRunState(SPEC, (state) => {
    state.notes[key] = value;
  });
const savedTribe = (key: string) => {
  const saved = notes()[key] as { token: string; governor: string; treasury: string; slug: string } | undefined;
  if (!saved) throw new Error(`No "${key}" tribe in this run: the test that creates it failed or didn't run.`);
  return tribeRef(saved, saved.slug);
};

/* ---------- @matrix: forms and read-only states ---------- */

test.describe('W23 veto forms', { tag: '@matrix' }, () => {
  test('the Governance step offers No vetoer and Name a vetoer, and Review says what each means', async ({
    page,
    wallet,
    identities
  }) => {
    // Nothing here may submit a transaction: refuse any the page asks for.
    wallet.rejectNext('signTransaction', 20);
    const memberA = identities[MEMBER_A]!.address;
    await signIn(page);
    await fillCreateForm(page, { name: 'E2E W23 Form Veto', slug: `e2e-w23-form-${slugTag()}`, type: 'auction' });
    const group = page.getByRole('radiogroup', { name: 'Who can stop a proposal before it runs?' });
    await expect(group.getByRole('radio', { name: /^No vetoer/ })).toBeChecked();
    await expect(
      group.getByText(
        'No single address can stop a proposal on its own. Members can veto a proposal by vote. With the fast track on, that vote needs the fast-track threshold.'
      )
    ).toBeVisible();
    await expect(reviewRow(page, 'Veto')).toHaveText(
      'No vetoer. Members can veto a proposal by vote. With the fast track on, that vote needs the fast-track threshold. A vote can name a vetoer later.'
    );
    await expect(page.locator('#vetoer')).toHaveCount(0);
    await expectNoHorizontalScroll(page);

    await choose(page, 'Who can stop a proposal before it runs?', 'Name a vetoer');
    await expect(
      page.getByText('It accepts the role in Manage → Voting rules, with that wallet, before launch.', { exact: false })
    ).toBeVisible();
    await page.locator('#vetoer').fill(memberA);
    const until = wholeMinute(Math.floor(Date.now() / 1000) + 30 * DAY);
    await page.locator('#vetoerUntil').fill(await dateTimeInput(page, until));
    await expect(reviewRow(page, 'Veto')).toHaveText(
      new RegExp(
        `^${shortId(memberA)} can stop any proposal before it runs, until .+\\. You name it from the launch checklist in Setup\\. It then accepts the role in Manage → Voting rules, with its own wallet, before launch\\. Members can also veto by vote\\.$`
      )
    );
    await expect(reviewRow(page, 'Fast track')).toHaveText(
      'Off: every proposal takes the full voting and queue times. A vote can turn it on later.'
    );
    await expect(page.getByRole('button', { name: 'Create tribe' })).toBeEnabled();
    await expect(
      page.getByText('You sign once to create it in Setup. You launch it later, when it’s ready.')
    ).toBeVisible();
    await expectNoHorizontalScroll(page);

    // An end date that has passed is refused before the wallet opens.
    await page.locator('#vetoerUntil').fill(await dateTimeInput(page, Math.floor(Date.now() / 1000) - DAY));
    await page.getByRole('button', { name: 'Create tribe' }).click();
    await waitForVisible(page.getByText('Choose an end date in the future.'), 'past end date refused');
    expect(wallet.calls.filter((call) => call.method === 'signTransaction')).toHaveLength(0);

    // Back to No vetoer: the fields go and Review says so again.
    await choose(page, 'Who can stop a proposal before it runs?', 'No vetoer');
    await expect(page.locator('#vetoer')).toHaveCount(0);
    await expect(reviewRow(page, 'Veto')).toHaveText(/^No vetoer\./);
  });

  test('the composer flags a veto, naming a vetoer, and turning the fast track off as high risk', async ({
    page,
    wallet,
    identities
  }) => {
    test.setTimeout(4 * 60_000);
    wallet.rejectNext('signTransaction', 20);
    const tribe = requireFixture('veto');
    const memberB = identities[MEMBER_B]!.address;
    await page.goto(tribe.path());
    await signInAs(page, wallet, FOUNDER);

    // Each action in a draft of its own: a veto and a fast-track change can't share a proposal.
    const cases: {
      entry: RegExp;
      advanced?: boolean;
      fill: (form: import('@playwright/test').Locator) => Promise<void>;
      risk: string;
    }[] = [
      {
        entry: /^Veto a proposal/,
        advanced: true,
        fill: async (form) => {
          const select = form.locator('#veto-proposal');
          await waitForUi('a proposal to veto is offered', (timeout) =>
            expect(select.locator('option')).not.toHaveCount(1, { timeout })
          ).catch(() => {
            throw new Error('No proposal on E2E Veto can be vetoed: run the W23 @chain walk first (it leaves one).');
          });
          await select.selectOption({ index: 1 });
          await expect(
            form.getByText('When this proposal runs, the chosen one stops permanently, even if it passed.', {
              exact: false
            })
          ).toBeVisible();
          await expect(form.getByText('Propose this on its own')).toBeVisible();
        },
        risk: 'Stops another proposal permanently when this one runs, even if members passed it.'
      },
      {
        entry: /^Name or remove the vetoer/,
        fill: async (form) => {
          await form.locator('#vetoer-address').fill(memberB);
          await form.locator('#vetoer-until').fill(await dateTimeInput(page, Math.floor(Date.now() / 1000) + 30 * DAY));
        },
        risk: 'Gives one address the power to stop any proposal before it runs, until the end date. Check the address and the date.'
      },
      {
        entry: /^Change the fast track/,
        fill: async (form) => {
          await form.getByRole('radiogroup', { name: 'Fast track' }).getByText('Off', { exact: true }).click();
          await expect(form.getByText('Every proposal takes the full voting and queue times')).toBeVisible();
        },
        risk: 'Turns off the rule that vetoing a proposal or naming a vetoer by vote needs the fast-track threshold'
      }
    ];
    for (const { entry, advanced, fill, risk } of cases) {
      await page.goto(tribe.path('proposals/create'));
      await waitForVisible(page.getByRole('textbox', { name: 'Title (required)' }), 'composer');
      await page.getByRole('button', { name: 'Add an action' }).click();
      const picker = page.getByRole('dialog', { name: 'Add an action' });
      await waitForVisible(picker, 'action picker');
      if (advanced) await picker.getByRole('button', { name: 'Advanced' }).click();
      await picker.getByRole('button', { name: entry }).click();
      const form = page.getByRole('dialog', { name: 'Set up the action' });
      await waitForVisible(form, `${entry} form`);
      await fill(form);
      await form.getByRole('button', { name: 'Add to proposal' }).click();
      // High-risk actions ask once more before they join the draft (proposal-action-identity.ts).
      const confirm = page.getByRole('dialog', { name: 'Add this to your proposal?' });
      await waitForVisible(confirm, `${entry}: high-risk confirmation`);
      await expect(confirm.getByText('High-risk action')).toBeVisible();
      await expect(confirm.getByText(risk, { exact: false })).toBeVisible();
      await expectNoHorizontalScroll(page);
      await confirm.getByRole('button', { name: 'Add to proposal' }).click();
      const preview = await writeAndReview(page, {
        title: 'W23 review check (not submitted)',
        why: 'Checks the review at this viewport. It is discarded before signing.',
        actions: 1
      });
      await expect(preview.getByText('If it passes, this runs')).toBeVisible();
      await expectNoHorizontalScroll(page);
      await discardDraft(page);
    }
    expect(wallet.calls.filter((call) => call.method === 'signTransaction')).toHaveLength(0);
  });

  test('a proposal that turns the fast track off reads High risk on its page', async ({ page }) => {
    const tribe = requireFixture('veto');
    const standing = await standingProposal(page, tribe);
    await openProposal(page, tribe, standing);
    const card = inspectedAction(page, 'Turn the fast track off');
    await waitForVisible(card, 'the inspected set_fast_track(None) call');
    await expect(card.getByText('High risk', { exact: true })).toBeVisible();
    await expect(
      card.getByText(
        'proposals made after this runs no longer need the fast-track threshold to veto another proposal or name a vetoer; a simple majority will do.',
        { exact: false }
      )
    ).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test('the setup checklist and Voting rules show a vetoer waiting to accept', async ({
    page,
    wallet,
    identities,
    browser,
    theme
  }) => {
    test.setTimeout(3 * 60_000);
    const tribe = requireFixture('vetoSetup');
    expect(tribe.launched, 'E2E Veto Setup must stay in setup').toBe(false);
    const memberA = identities[MEMBER_A]!.address;
    const chain = chainVeto(tribe);
    const lapsed = Boolean(chain.pending?.until && chain.pending.until * 1000 <= Date.now());

    // The launch admin: the Veto row waits for member A (or says the nomination lapsed); the Fast track row is off.
    await signIn(page, tribe.path('setup'));
    await openSetup(page, tribe.daoId);
    const veto = reviewRowOnSetup(page, 'Veto');
    if (chain.pending && !lapsed) {
      expect(chain.pending.vetoer).toBe(memberA);
      await expect(veto.getByText(`Waiting for ${shortId(memberA)} to accept.`, { exact: false })).toBeVisible();
      await expect(veto.getByRole('button', { name: 'Accept the role' })).toHaveCount(0);
    } else {
      test
        .info()
        .annotations.push({ type: 'fixture', description: 'the nomination has lapsed: re-run admin_checklist' });
      await expect(veto.getByText(`The nomination of ${shortId(memberA)} lapsed`, { exact: false })).toBeVisible();
    }
    await expect(veto.getByRole('link', { name: 'Edit' })).toBeVisible();
    const fast = reviewRowOnSetup(page, 'Fast track');
    await expect(fast.getByText('Off: every proposal takes the full voting and queue times.')).toBeVisible();
    await expect(fast.getByRole('link', { name: 'Turn on' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Launch / })).toBeVisible();
    await expectNoHorizontalScroll(page);

    // Manage → Voting rules: the vetoer card, and the setting card that applies directly in setup.
    await page.goto(tribe.path('admin/governance'));
    await waitForVisible(page.getByRole('heading', { name: 'Vetoer' }), 'Vetoer card');
    await expect(page.getByText('No vetoer', { exact: true }).first()).toBeVisible();
    if (!lapsed) await expect(page.getByText('Named and waiting to accept', { exact: false })).toBeVisible();
    const change = page.getByRole('region', { name: 'Change the vetoer' });
    await expect(change.getByText('Setup: you apply this directly as the launch admin.')).toBeVisible();
    await expect(change.getByRole('button', { name: 'Apply now' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Accept the vetoer role' })).toHaveCount(0);
    await expectNoHorizontalScroll(page);

    // Member A, the named vetoer: Accept is offered (and not pressed: @matrix never submits).
    const member = await openMember(browser, identities[MEMBER_A]!, test.info(), theme);
    try {
      await signInOn(member.page, member.wallet, MEMBER_A, tribe.path('admin/governance'));
      await member.page.goto(tribe.path('admin/governance'));
      await waitForVisible(member.page.getByRole('heading', { name: 'Vetoer' }), 'Vetoer card for member A');
      await expect(member.page.getByRole('button', { name: 'Accept the vetoer role' })).toHaveCount(lapsed ? 0 : 1);
      await expectNoHorizontalScroll(member.page);
    } finally {
      await member.context.close();
    }

    // A visitor sees the card and nothing to press.
    const visitor = await browser.newContext({ colorScheme: theme });
    try {
      const visitorPage = await visitor.newPage();
      await visitorPage.goto(tribe.path('admin/governance'));
      await waitForVisible(visitorPage.getByRole('heading', { name: 'Vetoer' }), 'Vetoer card for a visitor');
      await expect(
        visitorPage.getByText(
          'Members can veto a proposal by vote. With the fast track on, that vote needs the fast-track threshold.',
          {
            exact: false
          }
        )
      ).toBeVisible();
      await expect(visitorPage.getByRole('button', { name: /vetoer role/ })).toHaveCount(0);
    } finally {
      await visitor.close();
    }
  });
});

/** The passed set_fast_track(None) proposal the @chain walk leaves on fixture `veto`. */
async function standingProposal(page: Page, tribe: TribeRef) {
  const response = await page.request.get(`${tribe.api('proposals')}?status=succeeded&limit=100`);
  expect(response.ok()).toBe(true);
  const { items } = (await response.json()) as { items: { proposalId: string; metadata: { title: string } }[] };
  const standing = items.find((item) => /^W23 standing /.test(item.metadata.title));
  expect(
    standing,
    'run the W23 @chain walk first: it leaves a passed "W23 standing" proposal on E2E Veto'
  ).toBeTruthy();
  return standing!.proposalId;
}

/* ---------- @chain: the walk ---------- */

/** Fill the Create form for a W23 tribe: 300s timings, and optionally a vetoer named at creation. */
async function fillW23Tribe(page: Page, name: string, slug: string, vetoer?: { address: string; until: number }) {
  await fillCreateForm(page, { name, slug, type: 'auction', pace: 'super-fast' });
  await fiveMinuteVoting(page);
  if (vetoer) {
    await choose(page, 'Who can stop a proposal before it runs?', 'Name a vetoer');
    await page.locator('#vetoer').fill(vetoer.address);
    await page.locator('#vetoerUntil').fill(await dateTimeInput(page, vetoer.until));
    await expect(reviewRow(page, 'Veto')).toHaveText(
      new RegExp(`^${shortId(vetoer.address)} can stop any proposal before it runs, until `)
    );
  }
  await expect(reviewRow(page, 'Voting')).toHaveText('Opens 5 minutes after a proposal, stays open 5 minutes.');
}

/** Name the vetoer chosen at creation from the checklist (same browser: the choice lives in its creation record). */
async function nameFromChecklist(page: Page, tribe: TribeRef, vetoer: string, until: number) {
  await openSetup(page, tribe.daoId);
  const row = reviewRowOnSetup(page, 'Veto');
  await waitForVisible(
    row.getByText(`You chose ${shortId(vetoer)} as vetoer, until ${await utcDate(page, until)}. Name it now;`, {
      exact: false
    }),
    'Veto row offers the vetoer chosen at creation'
  );
  await row.getByRole('button', { name: 'Name the vetoer' }).click();
  await settleSend(page, 'Vetoer named. It must accept the role', 'name the vetoer');
  await waitForUi(
    'Veto row waits for the vetoer',
    (timeout) =>
      expect(row.getByText(`Waiting for ${shortId(vetoer)} to accept.`, { exact: false })).toBeVisible({ timeout }),
    { governingS: 30 }
  );
  const chain = chainVeto(tribe);
  expect(chain.pending).toEqual({ vetoer, until });
  expect(chain.vetoer).toBeNull();
}

/** The named address accepts in Manage → Voting rules, in its own browser. */
async function acceptInManage(browser: Browser, identity: Identity, role: string, tribe: TribeRef, theme: Theme) {
  const member = await openMember(browser, identity, test.info(), theme);
  try {
    await signInOn(member.page, member.wallet, role, tribe.path('admin/governance'));
    await member.page.goto(tribe.path('admin/governance'));
    const accept = member.page.getByRole('button', { name: 'Accept the vetoer role' });
    await waitForVisible(accept, `${role} is offered the role`, { governingS: 30 });
    await accept.click();
    await settleSend(member.page, 'You are now the vetoer', `${role} accepts`);
    await waitForUi('Vetoer active', (timeout) =>
      expect(member.page.getByText('Vetoer active', { exact: true })).toBeVisible({ timeout })
    );
    await expect(member.page.getByRole('button', { name: 'Give up the vetoer role' })).toBeVisible();
  } finally {
    await member.context.close();
  }
  expect(chainVeto(tribe).vetoer).toBe(identity.address);
}

test.describe('W23 veto walk', { tag: '@chain' }, () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ actionTimeout: 30_000 });
  test.beforeAll(() => requireVerifiedManager());

  test('W23 a vetoer named at creation is named in setup, accepts, and holds the role at launch', async ({
    page,
    wallet,
    identities,
    browser,
    theme
  }) => {
    test.setTimeout(15 * 60_000);
    test.skip(Boolean(notes().main), 'created earlier in this run');
    const tag = slugTag();
    const name = `E2E W23 Veto ${tag}`;
    const slug = `e2e-w23-veto-${tag}`;
    const memberA = identities[MEMBER_A]!;
    const until = wholeMinute(Math.floor(Date.now() / 1000) + 60 * DAY);

    await signIn(page);
    await fillW23Tribe(page, name, slug, { address: memberA.address, until });
    await createTribe(page, wallet);
    const tribe = tribeRef(await createdAddresses(page), slug);
    note('main', { ...tribe, name });
    test.info().annotations.push({ type: 'tribe', description: `${tribe.daoId} ${slug}` });

    // The fast track was left off: the Governor and the read model agree.
    expect(await expectFastTrackAgrees(page.request, tribe, 'created')).toBeNull();

    await nameFromChecklist(page, tribe, memberA.address, until);
    await acceptInManage(browser, memberA, MEMBER_A, tribe, theme);
    await openSetup(page, tribe.daoId);
    const row = reviewRowOnSetup(page, 'Veto');
    await waitForVisible(
      row.getByText(
        `Vetoer: ${shortId(memberA.address)} can stop any proposal before it runs, until ${await utcDate(page, until)}.`
      ),
      'Veto row shows the active vetoer',
      { governingS: 30 }
    );
    await expect(row.getByRole('heading', { name: /^Veto ?: Done$/ })).toBeVisible();

    // Founders (3, 2, 2) and artwork, then launch: the vetoer keeps the role.
    await addStarterArtwork(page, tribe.daoId);
    await mintFounders(page, tribe.daoId, [
      { address: wallet.address!, tokens: 3 },
      { address: memberA.address, tokens: 2 },
      { address: identities[MEMBER_B]!.address, tokens: 2 }
    ]);
    await openSetup(page, tribe.daoId);
    await launchFromSetup(page, tribe.daoId, name);
    const chain = chainVeto(tribe);
    expect(chain).toEqual({ vetoer: memberA.address, until, pending: null });
  });

  test('W23 two tribes with end dates minutes away: one vetoer accepts, one nomination is left', async ({
    page,
    wallet,
    identities,
    browser,
    theme
  }) => {
    test.setTimeout(12 * 60_000);
    test.skip(Boolean(notes().lapsed), 'created earlier in this run');
    const memberB = identities[MEMBER_B]!;
    // One sunset for both, so the spec waits for it once, later, while the proposals run.
    const until = wholeMinute(Math.floor(Date.now() / 1000) + SUNSET_S);
    note('sunset', until);
    await signIn(page);
    for (const kind of ['ended', 'lapsed'] as const) {
      const tag = slugTag();
      const name = `E2E W23 ${kind === 'ended' ? 'Ended' : 'Lapsed'} ${tag}`;
      const slug = `e2e-w23-${kind}-${tag}`;
      await fillW23Tribe(page, name, slug, { address: memberB.address, until });
      await createTribe(page, wallet);
      const tribe = tribeRef(await createdAddresses(page), slug);
      test.info().annotations.push({ type: 'tribe', description: `${kind} ${tribe.daoId} ${slug}` });
      await nameFromChecklist(page, tribe, memberB.address, until);
      if (kind === 'ended') await acceptInManage(browser, memberB, MEMBER_B, tribe, theme);
      note(kind, tribe);
    }
  });

  test('W23 the founder proposes a target for the vetoer, a target for the members, a veto by vote, and a new vetoer', async ({
    page,
    wallet,
    identities
  }) => {
    test.setTimeout(15 * 60_000);
    const tribe = savedTribe('main');
    const memberB = identities[MEMBER_B]!.address;
    await page.goto(tribe.path());
    await signInAs(page, wallet, FOUNDER);

    // A resumed walk whose vetoer target has already closed cannot be vetoed: start the walk again.
    const saved = runState(SPEC).proposals.vetoerTarget;
    if (saved) {
      const { state } = await waitForProposalState(page.request, tribe, saved.id, Object.values(ProposalState));
      if (
        !([ProposalState.Pending, ProposalState.Active, ProposalState.Canceled] as (number | null)[]).includes(state)
      ) {
        saveRunState(SPEC, (run) => {
          for (const key of WALK_PROPOSALS) delete run.proposals[key];
        });
      }
    }

    const propose = async (key: string, title: string, compose: () => Promise<void>) => {
      if (runState(SPEC).proposals[key]) return proposalOf(SPEC, key).id;
      await page.goto(tribe.path('proposals/create'));
      await waitForVisible(page.getByRole('textbox', { name: 'Title (required)' }), 'composer');
      await compose();
      await writeAndReview(page, { title: `${title} ${TAG}`, why: `Walkthrough W23: ${title}.`, actions: 1 });
      const id = await submitDraft(page, wallet, FOUNDER, 1);
      saveRunState(SPEC, (state) => {
        state.proposals[key] = { id, title, actions: 1, before: {} };
      });
      await expectProposalAgrees(page.request, tribe, id, `${key} proposed`);
      return id;
    };
    const toggle = (setting: string) => () =>
      pickAction(page, new RegExp(`^${setting} Now: (On|Off)$`), async (form) => {
        const box = form.getByRole('checkbox', { name: new RegExp(`^${setting}`) });
        // The form starts at the opposite of the live value: a change that can run. Saving the live
        // value again is refused (BUG-080-16), so this leaves the switch as the form offers it.
        const live = (await form.getByText(/^Now: (On|Off)$/).textContent())?.endsWith('On');
        await expect(box).toBeChecked({ checked: !live });
      });

    await propose('vetoerTarget', 'W23 the vetoer stops this', toggle('Members-only delegation'));
    const tribeTarget = await propose('tribeTarget', 'W23 the members stop this', toggle('DAO recovery'));
    // Indexed before the veto names it (a resumed walk finds it already vetoed).
    await waitForProposalState(page.request, tribe, tribeTarget, Object.values(ProposalState));
    const veto = await propose('vetoByVote', 'W23 veto by vote', () =>
      pickAction(
        page,
        /^Veto a proposal/,
        async (form) => {
          const select = form.locator('#veto-proposal');
          await waitForUi('the target is offered', (timeout) =>
            expect(select.locator(`option[value="${tribeTarget}"]`)).toHaveCount(1, { timeout })
          );
          await select.selectOption(tribeTarget);
        },
        { advanced: true }
      )
    );
    const name = await propose('nameVetoer', 'W23 name a vetoer by vote', () =>
      pickAction(page, /^Name or remove the vetoer/, async (form) => {
        await form.locator('#vetoer-address').fill(memberB);
        await form
          .locator('#vetoer-until')
          .fill(await dateTimeInput(page, wholeMinute(Math.floor(Date.now() / 1000) + 60 * DAY)));
      })
    );

    // Their pages read High risk, with what runs (proposal-action-inspection.ts).
    await openProposal(page, tribe, veto);
    const vetoCard = inspectedAction(page, 'Veto a proposal');
    await expect(vetoCard.getByText('High risk', { exact: true })).toBeVisible();
    await expect(
      vetoCard.getByText(
        `stops proposal ${tribeTarget.slice(0, 8)}… permanently when this runs, even if members passed it.`,
        {
          exact: false
        }
      )
    ).toBeVisible();
    await expect(vetoCard.getByText('The members, by this vote (Treasury)')).toBeVisible();
    await openProposal(page, tribe, name);
    const nameCard = inspectedAction(page, 'Name a vetoer');
    await expect(nameCard.getByText('High risk', { exact: true })).toBeVisible();
    await expect(nameCard.getByText(memberB).first()).toBeVisible();

    // The standing set_fast_track(None) proposal the @matrix review reads, on fixture `veto`.
    const fixture = fixtureTribe('veto');
    if (!fixture) {
      test
        .info()
        .annotations.push({ type: 'fixture', description: 'E2E Veto not deployed: no standing proposal left' });
      return;
    }
    if (runState(SPEC).proposals.standing) return;
    await page.goto(fixture.path('proposals/create'));
    await waitForVisible(page.getByRole('textbox', { name: 'Title (required)' }), 'fixture composer');
    await pickAction(page, /^Change the fast track/, async (form) => {
      await form.getByRole('radiogroup', { name: 'Fast track' }).getByText('Off', { exact: true }).click();
    });
    await writeAndReview(page, {
      title: `W23 standing ${TAG}`,
      why: 'Walkthrough W23: passes and is left unqueued, so the review of a fast-track change and a veto has a proposal to read.',
      actions: 1
    });
    const standing = await submitDraft(page, wallet, FOUNDER, 1);
    saveRunState(SPEC, (state) => {
      state.proposals.standing = { id: standing, title: 'standing', actions: 1, before: {} };
    });
    await expectProposalAgrees(page.request, fixture, standing, 'standing proposed');
  });

  test('W23 the vetoer vetoes a live proposal from its page', async ({ identities, browser, theme }) => {
    test.setTimeout(8 * 60_000);
    const tribe = savedTribe('main');
    const id = proposalOf(SPEC, 'vetoerTarget').id;
    const memberA = identities[MEMBER_A]!;
    const vetoer = await openMember(browser, memberA, test.info(), theme);
    try {
      await signInOn(vetoer.page, vetoer.wallet, MEMBER_A, tribe.path('proposals'));
      const body = await waitForProposalState(vetoer.page.request, tribe, id, Object.values(ProposalState));
      if (body.state !== ProposalState.Canceled) {
        await openProposal(vetoer.page, tribe, id);
        const column = statusColumn(vetoer.page);
        await expect(
          column.getByText('You are this tribe’s vetoer and can stop this proposal before it runs', { exact: false })
        ).toBeVisible();
        await column.getByRole('button', { name: 'Veto proposal' }).click();
        const confirm = vetoer.page.getByRole('dialog', { name: 'Veto this proposal?' });
        await waitForVisible(confirm, 'veto confirmation');
        await expect(confirm.getByText('Everyone can see that you vetoed it.', { exact: false })).toBeVisible();
        await confirm.getByRole('button', { name: 'Veto proposal' }).click();
        await settleSend(vetoer.page, 'Proposal vetoed', 'the vetoer vetoes', column);
      }
      await expectVetoed(vetoer.page.request, tribe, id, { vetoer: memberA.address }, 'vetoed by the vetoer');
      await openProposal(vetoer.page, tribe, id);
      await waitForUi('Vetoed shown', (timeout) =>
        expect(lifecycleHeading(vetoer.page)).toHaveText('Vetoed', { timeout })
      );
      await expect(proposalHeader(vetoer.page).getByText('Vetoed', { exact: true })).toBeVisible();
      await expect(
        vetoer.page.getByText(`The tribe’s vetoer (${shortId(memberA.address)}) stopped this proposal. Nothing ran.`)
      ).toBeVisible();
      await expect(statusColumn(vetoer.page).getByRole('button', { name: /Veto proposal|Vote|Queue/ })).toHaveCount(0);
      await expectNoHorizontalScroll(vetoer.page);
    } finally {
      await vetoer.context.close();
    }
  });

  test('W23 the vetoer gives up the role in Manage', async ({ identities, browser, theme }) => {
    test.setTimeout(5 * 60_000);
    const tribe = savedTribe('main');
    const memberA = identities[MEMBER_A]!;
    const member = await openMember(browser, memberA, test.info(), theme);
    try {
      await signInOn(member.page, member.wallet, MEMBER_A, tribe.path('admin/governance'));
      await member.page.goto(tribe.path('admin/governance'));
      await waitForVisible(member.page.getByRole('heading', { name: 'Vetoer' }), 'Vetoer card');
      if (chainVeto(tribe).vetoer === memberA.address) {
        await member.page.getByRole('button', { name: 'Give up the vetoer role' }).click();
        const confirm = member.page.getByRole('dialog', { name: 'Give up the vetoer role?' });
        await waitForVisible(confirm, 'give up confirmation');
        await expect(confirm.getByText('Only a vote can name a vetoer again.', { exact: false })).toBeVisible();
        await confirm.getByRole('button', { name: 'Give up the role' }).click();
        await settleSend(member.page, 'You are no longer the vetoer', 'give up the role');
      }
      await waitForUi('No vetoer', (timeout) =>
        expect(member.page.getByText('No vetoer', { exact: true }).first()).toBeVisible({ timeout })
      );
      await expect(member.page.getByText('No single address can stop a proposal. A vote can name one.')).toBeVisible();
      await expect(member.page.getByRole('button', { name: 'Give up the vetoer role' })).toHaveCount(0);
    } finally {
      await member.context.close();
    }
    expect(chainVeto(tribe).vetoer).toBeNull();
  });

  test('W23 the members veto a proposal by vote, and a vote names a new vetoer', async ({
    page,
    wallet,
    identities
  }) => {
    test.setTimeout(30 * 60_000);
    const tribe = savedTribe('main');
    await page.goto(tribe.path());
    await signInAs(page, wallet, FOUNDER);
    const founder: Actor = { name: FOUNDER, address: wallet.address!, page, wallet };
    const For = [{ actor: founder, choice: 'For' as const }];

    // The standing proposal on fixture `veto` votes now: its vote closes before the walk below ends.
    const fixture = runState(SPEC).proposals.standing ? fixtureTribe('veto') : null;
    if (fixture) {
      const id = proposalOf(SPEC, 'standing').id;
      const body = await waitForProposalState(page.request, fixture, id, Object.values(ProposalState));
      if (body.state === ProposalState.Pending)
        await waitForLedgerTime(body.vote_start + 1, { governingS: 300, label: 'standing voting opens' });
      const voted = (runState(SPEC).notes['voted:standing'] as string[] | undefined) ?? [];
      if (!voted.includes(FOUNDER)) {
        await castVote(founder, fixture, id, 'For');
        saveRunState(SPEC, (state) => {
          state.notes['voted:standing'] = [...voted, FOUNDER];
        });
      }
    }

    await drive(
      SPEC,
      tribe,
      founder,
      [
        // Passed and left alone: the veto by vote stops it before anyone queues it.
        { key: 'tribeTarget', goal: 'canceled', votes: For },
        { key: 'vetoByVote', goal: 'executed', votes: For },
        { key: 'nameVetoer', goal: 'executed', votes: For }
      ],
      (line) => console.info(`W23 ${line}`)
    );

    // Vetoed by the tribe: on chain, in the read model and on the page.
    const target = proposalOf(SPEC, 'tribeTarget').id;
    await expectVetoed(page.request, tribe, target, 'tribe', 'vetoed by vote');
    await openProposal(page, tribe, target);
    await expect(lifecycleHeading(page)).toHaveText('Vetoed');
    await expect(page.getByText('Members stopped this proposal by vote. Nothing ran.')).toBeVisible();
    for (const key of ['vetoByVote', 'nameVetoer'])
      await expectProposalAgrees(page.request, tribe, proposalOf(SPEC, key).id, `${key} executed`);

    // The vote named member B: pending until it accepts (it doesn't here).
    const memberB = identities[MEMBER_B]!.address;
    const chain = chainVeto(tribe);
    expect(chain.vetoer).toBeNull();
    expect(chain.pending?.vetoer).toBe(memberB);
    await page.goto(tribe.path('admin/governance'));
    await waitForVisible(page.getByText('Named and waiting to accept', { exact: false }), 'pending vetoer');
    await expect(
      page.getByText('Requires DAO governance: change one rule at a time. Each change goes up for a vote.')
    ).toBeVisible();

    // The standing proposal on fixture `veto` passes and is left unqueued.
    if (fixture) {
      await drive(SPEC, fixture, founder, [{ key: 'standing', goal: 'succeeded', votes: For }]);
      await expectProposalAgrees(page.request, fixture, proposalOf(SPEC, 'standing').id, 'standing passed');
    }
  });

  test('W23 once the end date passes: It ended, and the nomination lapsed', async ({ page, wallet, identities }) => {
    test.setTimeout(15 * 60_000);
    const until = notes().sunset as number;
    const memberB = identities[MEMBER_B]!.address;
    await waitForLedgerTime(until + 1, {
      governingS: Math.max(60, until - Date.now() / 1000),
      label: 'vetoer end date'
    });
    await page.goto(savedTribe('ended').path());
    await signInAs(page, wallet, FOUNDER);

    const ended = savedTribe('ended');
    expect(chainVeto(ended)).toEqual({ vetoer: memberB, until, pending: null });
    await openSetup(page, ended.daoId);
    await waitForVisible(
      reviewRowOnSetup(page, 'Veto').getByText(
        `No vetoer: ${shortId(memberB)}’s power to veto ended ${await utcDate(page, until)}. Members can veto a proposal by vote. With the fast track on, that vote needs the fast-track threshold.`
      ),
      'checklist: the vetoer ended'
    );
    await page.goto(ended.path('admin/governance'));
    await waitForVisible(page.getByText(/It ended \d/), 'Vetoer card: It ended');
    await expect(
      page.getByText('The vetoer’s end date has passed, so it can no longer stop proposals.', { exact: false })
    ).toBeVisible();
    await expect(page.getByText('No vetoer', { exact: true }).first()).toBeVisible();
    await expectNoHorizontalScroll(page);

    const lapsed = savedTribe('lapsed');
    expect(chainVeto(lapsed)).toEqual({ vetoer: null, until: null, pending: { vetoer: memberB, until } });
    await openSetup(page, lapsed.daoId);
    await waitForVisible(
      reviewRowOnSetup(page, 'Veto').getByText(
        `The nomination of ${shortId(memberB)} lapsed: its end date passed before it accepted.`,
        { exact: false }
      ),
      'checklist: the nomination lapsed'
    );
    await page.goto(lapsed.path('admin/governance'));
    await waitForVisible(
      page.getByText('Named, but its end date passed before it accepted, so it can no longer accept.', {
        exact: false
      }),
      'Vetoer card: lapsed nomination'
    );
    // Neither tribe's fast track was touched.
    for (const tribe of [ended, lapsed]) expect(await expectFastTrackAgrees(page.request, tribe, 'sunset')).toBeNull();
  });
});

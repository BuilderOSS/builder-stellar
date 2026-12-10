import { expect, test } from '../src/fixtures.ts';
import { loadIdentity } from '../src/identities.ts';
import { type Member, openMember, signInOn } from '../src/proposals.ts';
import { setCheckbox } from '../src/tribe.ts';
import {
  type Actor,
  chainFastTrack,
  chainVeto,
  dateTimeInput,
  drive,
  expectProposalAgrees,
  requireFixture,
  settleSend,
  submitDraft,
  wholeMinute
} from '../src/veto-fast-track.ts';
import { pickAction, proposalOf, runState, runTag, saveRunState, writeAndReview } from '../src/w09/proposals.ts';
import { waitForUi, waitForVisible } from '../src/waits.ts';

/**
 * W25 setup · gives fixture `nqg` (release-070-nqg, already on Governor 0.8.0 through W16) what W25
 * reads: testnet-dev as vetoer and the fast track on at 60% with early decision. Run it once, before
 * W25; it does nothing when the tribe already has both. Timeline w25, about 20 minutes.
 *
 * Two normal proposals, made together while the fast track is off: one names the vetoer, one turns the
 * fast track on. The vetoer's runs first: once the fast track is on, naming a vetoer needs an urgent
 * proposal that reached the threshold (7529). Then testnet-dev accepts in Manage → Voting rules.
 *
 * Signs with the NQG demo keys (E2E_NQG_OWNER, E2E_NQG_MEMBERS), like W25: don't run it beside the
 * nqg-demo or keeper scripts.
 */

const SPEC = 'w25-setup';
const TAG = runTag();
const OWNER = process.env.E2E_NQG_OWNER?.trim() || 'testnet-dev';
const MEMBERS = (process.env.E2E_NQG_MEMBERS?.trim() || 'alice,e2e-show-member-a,e2e-show-member-b')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean);
const DAY = 86_400;

const actorOf = (member: Member): Actor => ({
  name: member.name,
  address: member.address,
  page: member.page,
  wallet: member.wallet
});

test.describe('W25 setup: the NQG tribe gets a vetoer and the fast track', { tag: '@chain' }, () => {
  test.describe.configure({ mode: 'serial' });

  test('W25 setup: name testnet-dev as vetoer, turn the fast track on, and accept', async ({ browser, theme }) => {
    test.setTimeout(40 * 60_000);
    const tribe = requireFixture('nqg');
    const owner = loadIdentity(OWNER);
    const fast = chainFastTrack(tribe).config;
    const veto = chainVeto(tribe);
    if (fast && fast.thresholdBps === 6000 && veto.vetoer === owner.address) {
      test.info().annotations.push({ type: 'setup', description: 'already done' });
      return;
    }

    const members: Member[] = [];
    try {
      for (const name of [OWNER, ...MEMBERS]) {
        const member = await openMember(browser, loadIdentity(name), test.info(), theme);
        await signInOn(member.page, member.wallet, name, tribe.path('proposals'));
        members.push(member);
      }
      const { page, wallet } = members[0]!;

      const propose = async (key: string, title: string, add: () => Promise<void>, urgent = false) => {
        if (runState(SPEC).proposals[key]) return proposalOf(SPEC, key).id;
        await page.goto(tribe.path('proposals/create'));
        await waitForVisible(page.getByRole('textbox', { name: 'Title (required)' }), 'composer');
        await add();
        await writeAndReview(page, {
          title: `${title} ${TAG}`,
          why: `Walkthrough W25 setup: ${title}.`,
          actions: 1
        });
        const id = await submitDraft(page, wallet, OWNER, 1, urgent);
        saveRunState(SPEC, (state) => {
          state.proposals[key] = { id, title, actions: 1, before: {} };
        });
        await expectProposalAgrees(page.request, tribe, id, `${key} proposed`);
        return id;
      };

      const everyoneFor = members.map((member) => ({ actor: actorOf(member), choice: 'For' as const }));
      const run = (key: string) =>
        drive(SPEC, tribe, actorOf(members[0]!), [{ key, goal: 'executed' as const, votes: everyoneFor }], (line) =>
          console.info(`W25 setup ${line}`)
        );

      // The vetoer first, and it accepts before the fast track turns on: a passed proposal that
      // turns the fast track on clears a nomination that hasn't been accepted.
      if (chainVeto(tribe).vetoer !== owner.address) {
        if (!chainVeto(tribe).pending) {
          // A nomination cleared earlier (by the fast track) needs a new proposal. With the fast
          // track on, the app makes it urgent: it needs 60% of all votes For.
          const key = runState(SPEC).proposals.vetoer && chainFastTrack(tribe).config ? 'vetoerAgain' : 'vetoer';
          await propose(
            key,
            'W25 setup: name the vetoer',
            () =>
              pickAction(page, /^Name or remove the vetoer/, async (form) => {
                await form.locator('#vetoer-address').fill(owner.address);
                await form
                  .locator('#vetoer-until')
                  .fill(await dateTimeInput(page, wholeMinute(Math.floor(Date.now() / 1000) + 300 * DAY)));
              }),
            Boolean(chainFastTrack(tribe).config)
          );
          await run(key);
        }
        // testnet-dev accepts the role in Manage → Voting rules.
        await page.goto(tribe.path('admin/governance'));
        const accept = page.getByRole('button', { name: 'Accept the vetoer role' });
        await waitForVisible(accept, `${OWNER} is offered the role`, { governingS: 60 });
        await accept.click();
        await settleSend(page, 'You are now the vetoer', `${OWNER} accepts`);
      }

      const now = chainFastTrack(tribe).config;
      if (!now || now.thresholdBps !== 6000 || !now.earlyDecision) {
        await propose('fastTrack', 'W25 setup: turn the fast track on', () =>
          pickAction(page, /^Change the fast track/, async (form) => {
            await form.getByRole('radiogroup', { name: 'Fast track' }).getByText('On', { exact: true }).click();
            await form.locator('#set-fast-track-threshold').fill('60');
            await setCheckbox(form, /^Let normal proposals pass early/, true);
          })
        );
        await run('fastTrack');
      }
      await waitForUi('the chain has the vetoer and the fast track', (timeout) =>
        expect
          .poll(
            () => {
              const now = chainFastTrack(tribe).config;
              return [chainVeto(tribe).vetoer, now?.thresholdBps, now?.earlyDecision];
            },
            { timeout }
          )
          .toEqual([owner.address, 6000, true])
      );
    } finally {
      for (const member of members) await member.context.close();
    }
  });
});

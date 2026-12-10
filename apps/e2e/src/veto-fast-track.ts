import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';

import { signedTransactions } from './connect.ts';
import { timelineKeyName } from './identities.ts';
import { REPO_ROOT } from './preflight.ts';
import { proposalOf, runState, saveRunState } from './w09/proposals.ts';
import { latestLedger, waitForIndexed, waitForLedgerTime, waitForUi, waitForVisible } from './waits.ts';
import type { E2ESigner } from './wallet/signer.ts';

/**
 * Shared steps for W23 (veto), W24 (fast track) and W25 (both on an NQG tribe), contracts 0.8.0
 * (docs/SECURITY_MODEL.md "Vetoer", docs/designs/supermajority-fast-track.md). Runbook draft:
 * apps/e2e/W23-W25-RUNBOOK-DRAFT.md.
 *
 * Every chain step is followed by a read-model check: the app's API (proposal, proposal list,
 * governance settings) must agree with the Governor, read with `stellar contract invoke --send=no`
 * from the timeline's operator key. The vetoer has no read-model column yet (the settings route
 * carries the fast track only), so the vetoer is checked on chain and in the UI.
 */

/* ---------- Tribes: fixtures from deploy artifacts, or tribes a walk creates in the app ---------- */

export type TribeAddresses = { token: string; governor: string; treasury: string };

export type TribeRef = TribeAddresses & {
  /** The tribe id is its token contract. */
  daoId: string;
  slug: string | null;
  /** A path inside the tribe, by id (slugs can change). */
  path: (section?: string) => string;
  api: (section?: string) => string;
};

export function tribeRef(addresses: TribeAddresses, slug: string | null = null): TribeRef {
  const id = addresses.token;
  return {
    ...addresses,
    daoId: id,
    slug,
    path: (section = '') => `/dao/${id}${section ? `/${section}` : ''}`,
    api: (section = '') => `/api/dao/${id}${section ? `/${section}` : ''}`
  };
}

/**
 * Fixture tribes the @matrix cases read (and the @chain cases top up), created once with
 * scripts/deploy-dao.mjs from these configs. Each spec says which steps need which fixture.
 */
export const FIXTURES = {
  /** "E2E Veto": launched, fast track off, no vetoer. W23's composer review and its standing proposal. */
  veto: { config: 'configs/e2e-walk-w23-dao.json', artifact: 'deploys/dev-testnet-dao-2301.json' },
  /** "E2E Veto Setup": in setup, never launched; member A named as vetoer and never accepts. */
  vetoSetup: { config: 'configs/e2e-walk-w23-2-dao.json', artifact: 'deploys/dev-testnet-dao-2302.json' },
  /** "E2E Fast Track": launched with the fast track on (75%), no vetoer. W24's composer cases. */
  fastTrack: { config: 'configs/e2e-walk-w24-dao.json', artifact: 'deploys/dev-testnet-dao-2401.json' },
  /**
   * "release-070-nqg": the NQG tribe from the 0.7.0 release, brought to 0.8.0 by W16 and then given the
   * fast track (60%, early decision) and testnet-dev as vetoer by one proposal. W25.
   */
  nqg: { config: 'configs/release-0.7.0-nqg-dao.json', artifact: 'deploys/dev-testnet-dao-70002.json' }
} as const;
export type FixtureName = keyof typeof FIXTURES;

type DaoArtifact = {
  network: string;
  status: string;
  addresses: TribeAddresses;
  config: { slug: string; nonce: number };
};

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(resolve(REPO_ROOT, path), 'utf8')) as T;
}

/** The fixture's tribe, or null when its artifact isn't there yet (not deployed on this checkout). */
export function fixtureTribe(name: FixtureName): (TribeRef & { launched: boolean }) | null {
  const { config: configPath, artifact: artifactPath } = FIXTURES[name];
  if (!existsSync(resolve(REPO_ROOT, artifactPath))) return null;
  const artifact = readJson<DaoArtifact>(artifactPath);
  const config = readJson<{ slug: string; nonce: number }>(configPath);
  if (artifact.network !== 'testnet') throw new Error(`${artifactPath} is for ${artifact.network}, not testnet`);
  if (artifact.config.nonce !== config.nonce || artifact.config.slug !== config.slug)
    throw new Error(`${artifactPath} was not deployed from ${configPath}`);
  return { ...tribeRef(artifact.addresses, artifact.config.slug), launched: artifact.status === 'operational' };
}

/** A fixture a test can't run without: a clear failure that names the runbook step. */
export function requireFixture(name: FixtureName) {
  const tribe = fixtureTribe(name);
  if (!tribe)
    throw new Error(
      `Fixture "${name}" isn't deployed: create it from ${FIXTURES[name].config} ` +
        `(apps/e2e/W23-W25-RUNBOOK-DRAFT.md, "Fixtures"), then commit ${FIXTURES[name].artifact}.`
    );
  return tribe;
}

/**
 * The tribe the app just created, from the creation record the Create page keeps in this browser
 * (the same place `createTribe` reads the token from). Call it right after `createTribe`.
 */
export async function createdAddresses(page: Page): Promise<TribeAddresses> {
  const addresses = await page.evaluate(() => {
    for (let i = 0; i < localStorage.length; i++) {
      const value = localStorage.getItem(localStorage.key(i)!) ?? '';
      if (!value.includes('"drafts"')) continue;
      type Draft = { id?: string; deployment?: { addresses?: Record<string, string> } };
      let state: { drafts?: Draft[]; activeDraftId?: string } | undefined;
      try {
        state = JSON.parse(value)?.state;
      } catch {
        continue;
      }
      const active = state?.drafts?.find((draft) => draft.id === state?.activeDraftId);
      if (active?.deployment?.addresses?.token) return active.deployment.addresses;
    }
    return null;
  });
  expect(addresses, 'the created tribe in the saved creation record').toBeTruthy();
  const { token, governor, treasury } = addresses!;
  for (const [label, value] of Object.entries({ token, governor, treasury }))
    expect(value, `created tribe's ${label}`).toMatch(/^C[A-Z2-7]{55}$/);
  return { token: token!, governor: governor!, treasury: treasury! };
}

/* ---------- The Governor, read directly (never the flow under test) ---------- */

/** `stellar contract invoke --send=no` from the operator's timeline key. Prints nothing secret. */
export function simulate(contract: string, args: string[]): unknown {
  for (let attempt = 1; ; attempt++) {
    try {
      const out = execFileSync(
        'stellar',
        [
          'contract',
          'invoke',
          '--id',
          contract,
          '--source-account',
          timelineKeyName('e2e-operator'),
          '--network',
          'testnet',
          '--send=no',
          '--',
          ...args
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      ).trim();
      return out ? (JSON.parse(out) as unknown) : null;
    } catch (error) {
      // Testnet RPC sometimes simulates against a ledger just before the last write landed.
      if (attempt >= 3) throw error;
    }
  }
}

export const ProposalState = {
  Pending: 0,
  Active: 1,
  Defeated: 2,
  Canceled: 3,
  Succeeded: 4,
  Queued: 5,
  Expired: 6,
  Executed: 7
} as const;
export const STATE_NAME = Object.fromEntries(Object.entries(ProposalState).map(([name, value]) => [value, name]));

/** The CLI prints a unit enum as its number or its name; both read as the number. */
function stateNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value in ProposalState) return ProposalState[value as keyof typeof ProposalState];
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  throw new Error(`Unexpected proposal state from the Governor: ${JSON.stringify(value)}`);
}

const num = (value: unknown) => (value === null || value === undefined ? null : Number(value));

export type ChainFastTrack = {
  thresholdBps: number;
  votingDelay: number;
  votingPeriod: number;
  queueDelay: number;
  earlyDecision: boolean;
};

function fastTrackFrom(value: unknown): ChainFastTrack | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  return {
    thresholdBps: Number(raw.threshold_bps),
    votingDelay: Number(raw.voting_delay),
    votingPeriod: Number(raw.voting_period),
    queueDelay: Number(raw.queue_delay),
    earlyDecision: Boolean(raw.early_decision)
  };
}

/** `vetoer`, `vetoer_until` and `pending_vetoer`. */
export function chainVeto(tribe: TribeAddresses) {
  const pending = simulate(tribe.governor, ['pending_vetoer']) as { vetoer: string; until?: unknown } | null;
  return {
    vetoer: (simulate(tribe.governor, ['vetoer']) as string | null) ?? null,
    until: num(simulate(tribe.governor, ['vetoer_until'])),
    pending: pending ? { vetoer: pending.vetoer, until: num(pending.until) } : null
  };
}

/** `fast_track` (as set) and `fast_track_effective` (timings capped at the normal ones). */
export function chainFastTrack(tribe: TribeAddresses) {
  return {
    config: fastTrackFrom(simulate(tribe.governor, ['fast_track'])),
    effective: fastTrackFrom(simulate(tribe.governor, ['fast_track_effective']))
  };
}

/** `proposal_fast_track`: the record a proposal was made with, or null. */
export function chainProposalFastTrack(tribe: TribeAddresses, proposalId: string) {
  const raw = simulate(tribe.governor, ['proposal_fast_track', '--proposal_id', proposalId]) as Record<
    string,
    unknown
  > | null;
  return raw
    ? { fastVotes: String(raw.fast_votes), urgent: Boolean(raw.urgent), fastQueueDelay: Number(raw.fast_queue_delay) }
    : null;
}

export function chainProposalState(tribe: TribeAddresses, proposalId: string) {
  return stateNumber(simulate(tribe.governor, ['proposal_state', '--proposal_id', proposalId]));
}

/* ---------- The app's API ---------- */

export type ProposalDetail = {
  proposalId: string;
  proposalNumber: number;
  state: number | null;
  stateSource: 'chain' | 'indexed';
  label: string;
  vote_start: number;
  vote_end: number;
  vote_snapshot: number;
  eta: number;
  for_votes: string;
  against_votes: string;
  abstain_votes: string;
  quorumVotes: string | null;
  vetoedBy?: string | null;
  vetoedByTribe?: boolean;
  fastTrack?: { fastVotes: string; urgent: boolean; reachedAt: number | null } | null;
  functions: string[];
};
type ProposalList = { items: { proposalId: string; proposalNumber: number; stateLabel: string }[] };
type SettingsBody = { settings: { fastTrack?: Partial<ChainFastTrack> | null } | null };

export function waitForProposalState(request: APIRequestContext, tribe: TribeRef, id: string, states: number[]) {
  return waitForIndexed<ProposalDetail>(
    request,
    {
      label: `proposal ${id.slice(0, 8)} ${states.map((state) => STATE_NAME[state]).join(' or ')}`,
      path: tribe.api(`proposals/${id}`),
      predicate: (body) => body.stateSource === 'chain' && body.state !== null && states.includes(body.state)
    },
    { governingS: 0 }
  );
}

const ALL_STATES = Object.values(ProposalState) as number[];

/**
 * Read-model check after a step: the proposal route and the proposal list agree with the Governor on
 * the state and the fast-track record (fast votes, urgent). Returns the route's body.
 */
export async function expectProposalAgrees(request: APIRequestContext, tribe: TribeRef, id: string, step: string) {
  let chain = '';
  const detail = await waitForIndexed<ProposalDetail>(
    request,
    {
      label: `${step}: proposal ${id.slice(0, 8)} matches the Governor`,
      path: tribe.api(`proposals/${id}`),
      predicate: (body) => {
        const state = chainProposalState(tribe, id);
        const fast = chainProposalFastTrack(tribe, id);
        chain = JSON.stringify({ state, fast });
        const fastAgrees = fast
          ? body.fastTrack?.fastVotes === fast.fastVotes && body.fastTrack?.urgent === fast.urgent
          : !body.fastTrack;
        return body.stateSource === 'chain' && body.state === state && fastAgrees;
      }
    },
    { governingS: 0 }
  ).catch((error: Error) => {
    throw new Error(`${error.message} Governor: ${chain}`);
  });
  await waitForIndexed<ProposalList>(
    request,
    {
      label: `${step}: the proposal list shows ${id.slice(0, 8)} as ${detail.label}`,
      path: `${tribe.api('proposals')}?limit=100`,
      predicate: (body) => body.items.some((item) => item.proposalId === id && item.stateLabel === detail.label)
    },
    { governingS: 0 }
  );
  return detail;
}

/** Read-model check: the indexed governance settings carry the Governor's fast track (null when off). */
export async function expectFastTrackAgrees(request: APIRequestContext, tribe: TribeRef, step: string) {
  const chain = chainFastTrack(tribe).config;
  await waitForIndexed<SettingsBody>(
    request,
    {
      label: `${step}: governance settings show the fast track ${chain ? `at ${chain.thresholdBps} bps` : 'off'}`,
      path: tribe.api('governance/settings'),
      predicate: (body) => {
        const indexed = body.settings?.fastTrack;
        if (indexed === undefined) return false; // before migration 0021: not known
        if (!chain) return indexed === null;
        return (
          indexed !== null &&
          indexed.thresholdBps === chain.thresholdBps &&
          indexed.votingDelay === chain.votingDelay &&
          indexed.votingPeriod === chain.votingPeriod &&
          indexed.queueDelay === chain.queueDelay &&
          indexed.earlyDecision === chain.earlyDecision
        );
      }
    },
    { governingS: 0 }
  );
  return chain;
}

/** Read-model check for a vetoed proposal: Canceled on chain, "Vetoed" by whom in the route and the list. */
export async function expectVetoed(
  request: APIRequestContext,
  tribe: TribeRef,
  id: string,
  by: { vetoer: string } | 'tribe',
  step: string
) {
  const detail = await waitForIndexed<ProposalDetail>(
    request,
    {
      label: `${step}: ${id.slice(0, 8)} vetoed ${by === 'tribe' ? 'by the tribe' : `by ${by.vetoer.slice(0, 4)}…`}`,
      path: tribe.api(`proposals/${id}`),
      predicate: (body) =>
        body.state === ProposalState.Canceled &&
        body.label === 'Vetoed' &&
        body.vetoedBy === (by === 'tribe' ? tribe.treasury : by.vetoer) &&
        body.vetoedByTribe === (by === 'tribe')
    },
    { governingS: 0 }
  );
  expect(chainProposalState(tribe, id), 'the Governor stores a veto as Canceled').toBe(ProposalState.Canceled);
  await expectProposalAgrees(request, tribe, id, step);
  return detail;
}

/** The indexed vote weight of `voter` on a proposal, as a string, or null before it is indexed. */
export async function voteWeight(request: APIRequestContext, tribe: TribeRef, id: string, voter: string) {
  const response = await request.get(tribe.api(`proposals/${id}/votes`), { failOnStatusCode: false });
  if (!response.ok()) return null;
  const body = (await response.json()) as { items: { voter: string; weight: string }[] };
  return body.items.find((item) => item.voter === voter)?.weight ?? null;
}

/** Token ids an owner holds, from the indexer. */
export async function tokensOf(request: APIRequestContext, tribe: TribeRef, owner: string) {
  const response = await request.get(`${tribe.api('tokens')}?owner=${owner}&limit=100`);
  if (!response.ok()) throw new Error(`tokens of ${owner}: HTTP ${response.status()}`);
  const body = (await response.json()) as { items: { tokenId: number | string; owner: string }[] };
  return body.items.filter((row) => row.owner === owner).map((row) => Number(row.tokenId));
}

/* ---------- Dates, as the app writes them ---------- */

/**
 * The app's `utcDate` ("9 January 2027 at 14:05 UTC", `formatUtcDateTime` in lib/dates.ts), formatted in
 * the page's own browser so the ICU data matches what the app renders.
 */
export function utcDate(page: Page, seconds: number) {
  return page.evaluate((value) => {
    const date = new Date(value * 1000);
    const day = new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC'
    }).format(date);
    const time = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: 'UTC'
    }).format(date);
    return `${day} at ${time} UTC`;
  }, seconds);
}

/** A unix time as a `datetime-local` value in the browser's own time zone (what the form parses). */
export function dateTimeInput(page: Page, unixS: number) {
  return page.evaluate((seconds) => {
    const date = new Date(seconds * 1000);
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }, unixS);
}

/** The whole minute a `datetime-local` value names (the form drops seconds). */
export const wholeMinute = (unixS: number) => Math.floor(unixS / 60) * 60;

/* ---------- The Create page ---------- */

/** Voting section → Advanced settings: every timing at the contract minimum, 5 minutes (Super fast votes for 10). */
export async function fiveMinuteVoting(page: Page) {
  const section = page.locator('section#voting');
  if (!(await page.locator('#votingPeriod-minutes').isVisible()))
    await section.getByRole('button', { name: 'Advanced settings' }).click();
  for (const field of ['votingDelay', 'votingPeriod', 'queueDelay']) {
    await page.locator(`#${field}-days`).fill('0');
    await page.locator(`#${field}-hours`).fill('0');
    await page.locator(`#${field}-minutes`).fill('5');
  }
}

/* ---------- Pages ---------- */

export const statusColumn = (page: Page) => page.getByRole('complementary', { name: 'Status and voting' });
export const lifecycleHeading = (page: Page) => statusColumn(page).locator('#proposal-lifecycle');
export const proposalHeader = (page: Page) => page.getByRole('main').locator('header').first();

export async function openProposal(page: Page, tribe: TribeRef, id: string) {
  await page.goto(tribe.path(`proposals/${id}`));
  await waitForVisible(page.getByRole('heading', { level: 1, name: /^Proposal \d+: / }), 'proposal page', {
    governingS: 30
  });
}

/** The Review (optional) rows of the setup page, by title ("Veto", "Fast track"). */
export function reviewRowOnSetup(page: Page, title: string) {
  return page
    .getByRole('region', { name: 'Review (optional)' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: new RegExp(`^${title} ?:`) }) });
}

/** One of the proposal page's action cards for an inspected call ("Veto a proposal", "Name a vetoer"). */
export function inspectedAction(page: Page, title: string | RegExp) {
  return page.getByRole('listitem').filter({ has: page.getByText(title, { exact: typeof title === 'string' }) });
}

/** After a send: its toast, or the "waiting for confirmation" recovery and Check again. */
export async function settleSend(page: Page, success: string, label: string, scope: Locator = page.locator('body')) {
  const toast = page.getByText(success, { exact: true });
  const unconfirmed = scope.getByText('Waiting for confirmation…', { exact: true });
  await waitForUi(
    `${label}: confirmed or waiting for confirmation`,
    (timeout) => expect(toast.or(unconfirmed).first()).toBeVisible({ timeout }),
    { governingS: 90 }
  );
  for (let attempt = 0; attempt < 6 && (await unconfirmed.isVisible()); attempt++) {
    await scope.getByRole('button', { name: 'Check again' }).click();
    await expect(unconfirmed.or(toast).first()).toBeVisible();
  }
}

/** Someone in a browser of their own, with their own signer (or the test's page and wallet). */
export type Actor = { name: string; address: string; page: Page; wallet: E2ESigner };

export type Choice = 'For' | 'Against' | 'Abstain';

/** Vote from the proposal page: choose, cast, see it land. Any vote count (NQG scores have decimals). */
export async function castVote(actor: Actor, tribe: TribeRef, id: string, choice: Choice) {
  const { page, wallet, name } = actor;
  await openProposal(page, tribe, id);
  const column = statusColumn(page);
  const cast = column.getByRole('button', { name: new RegExp(`^Cast [\\d.,]+ votes? ${choice}$`) });
  await column.getByRole('radio', { name: choice }).check({ force: true });
  await waitForUi(`${name}: Cast … ${choice} enabled`, (timeout) => expect(cast).toBeEnabled({ timeout }), {
    governingS: 60
  });
  const before = signedTransactions(wallet, name);
  await cast.click();
  await settleSend(page, 'Vote cast', `${name} votes ${choice} on ${id.slice(0, 8)}`, column);
  expect(signedTransactions(wallet, name) - before).toBe(1);
}

/** Queue or execute from the proposal page. */
export async function pressOnProposal(actor: Actor, tribe: TribeRef, id: string, button: string, success: string) {
  const { page, wallet, name } = actor;
  await openProposal(page, tribe, id);
  const press = statusColumn(page).getByRole('button', { name: button });
  await waitForUi(`${button} enabled`, (timeout) => expect(press).toBeEnabled({ timeout }), { governingS: 90 });
  const before = signedTransactions(wallet, name);
  await press.click();
  await settleSend(page, success, `${button} on ${id.slice(0, 8)}`, statusColumn(page));
  expect(signedTransactions(wallet, name) - before).toBe(1);
}

/* ---------- The composer ---------- */

/** The composer's "Make this urgent" switch (shown only while the fast track is on). */
export const urgentSwitch = (page: Page) => page.getByRole('checkbox', { name: /^Make this urgent/ });

/**
 * Submit the reviewed draft and return the new proposal's id. `urgent` is what the confirmation
 * should say: "It goes to an urgent vote" or "It goes to a vote".
 */
export async function submitDraft(page: Page, wallet: E2ESigner, identity: string, actions: number, urgent = false) {
  const before = signedTransactions(wallet, identity);
  await page.getByRole('button', { name: 'Submit proposal' }).filter({ visible: true }).first().click();
  const confirm = page.getByRole('alertdialog', { name: 'Submit this proposal?' });
  await waitForVisible(confirm, 'submit confirmation');
  await expect(
    confirm.getByText(
      `It goes to ${urgent ? 'an urgent vote' : 'a vote'} with ${actions === 1 ? 'one action' : `${actions} actions`}.`,
      { exact: false }
    )
  ).toBeVisible();
  await confirm.getByRole('button', { name: 'Submit proposal' }).click();
  const sent = page.getByRole('heading', { name: 'Your proposal was sent' });
  await waitForUi(
    'proposal confirmed or waiting for confirmation',
    (timeout) =>
      expect
        .poll(async () => /\/proposals\/[0-9a-f]{64}$/.test(page.url()) || (await sent.isVisible()), { timeout })
        .toBe(true),
    { governingS: 120 }
  );
  for (let attempt = 0; attempt < 6 && (await sent.isVisible()); attempt++) {
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect(sent.or(page.getByRole('heading', { name: 'Opening your proposal' }))).toBeVisible();
  }
  await page.waitForURL(/\/proposals\/[0-9a-f]{64}$/, { timeout: 150_000 });
  expect(signedTransactions(wallet, identity) - before).toBe(1);
  return /\/proposals\/([0-9a-f]{64})$/.exec(page.url())![1]!;
}

/** Throw away whatever draft the composer holds, so a compose-only case leaves nothing behind. */
export async function discardDraft(page: Page) {
  const back = page.getByRole('button', { name: 'Back' });
  if (await back.isVisible()) await back.click();
  const discard = page.getByRole('button', { name: 'Discard draft' });
  if (!(await discard.isVisible())) return;
  await discard.click();
  await page
    .getByRole('alertdialog', { name: 'Discard this draft?' })
    .getByRole('button', { name: /^Discard/ })
    .click();
}

/* ---------- One shared timeline for many proposals ---------- */

/**
 * What a proposal should end as. `executed`: voted, queued and executed. `succeeded`: voted, then
 * left passed (a veto target, or a standing proposal). `defeated`: the votes given, then its end.
 * `canceled`: voted and left passed until something vetoes it.
 */
export type Goal = 'executed' | 'succeeded' | 'defeated' | 'canceled';
export type Plan = { key: string; goal: Goal; votes: { actor: Actor; choice: Choice }[] };

/**
 * Take every planned proposal to its goal on one timeline, as W09's driveToExecuted does: on each pass
 * every proposal whose next step is due gets it (votes, queue, execute), then the driver waits for the
 * earliest ledger time any of them needs. `runner` queues and executes. A proposal that ends anywhere
 * other than its goal fails the drive. Votes cast are kept in the spec's run state, so a resumed run
 * (E2E_RESUME=1) doesn't vote twice.
 */
export async function drive(
  spec: string,
  tribe: TribeRef,
  runner: Actor,
  plans: Plan[],
  log: (line: string) => void = () => undefined
) {
  const left = new Map(plans.map((plan) => [plan.key, plan]));
  const voted = (key: string) => (runState(spec).notes[`voted:${key}`] as string[] | undefined) ?? [];
  while (left.size) {
    let acted = false;
    const due: number[] = [];
    const { closeTime: now } = await latestLedger();
    for (const [key, plan] of [...left]) {
      const id = proposalOf(spec, key).id;
      const body = await waitForProposalState(runner.page.request, tribe, id, ALL_STATES);
      const done = (state: number) => {
        const expected = {
          executed: ProposalState.Executed,
          succeeded: ProposalState.Succeeded,
          defeated: ProposalState.Defeated,
          canceled: ProposalState.Canceled
        }[plan.goal];
        if (state !== expected)
          throw new Error(`${key} (${id}) is ${STATE_NAME[state]}, but the plan was ${plan.goal}`);
        left.delete(key);
        log(`${key}: ${STATE_NAME[state]}`);
      };
      switch (body.state) {
        case ProposalState.Pending:
          due.push(body.vote_start + 1);
          break;
        case ProposalState.Active: {
          const missing = plan.votes.filter((vote) => !voted(key).includes(vote.actor.name));
          for (const vote of missing) {
            await castVote(vote.actor, tribe, id, vote.choice);
            saveRunState(spec, (state) => {
              state.notes[`voted:${key}`] = [...voted(key), vote.actor.name];
            });
            log(`${key}: ${vote.actor.name} voted ${vote.choice}`);
            acted = true;
          }
          if (!missing.length) due.push(body.vote_end + 1);
          break;
        }
        case ProposalState.Succeeded:
          if (plan.goal === 'executed') {
            await pressOnProposal(runner, tribe, id, 'Queue for execution', 'Proposal queued');
            log(`${key}: queued`);
            acted = true;
          } else if (plan.goal === 'succeeded') done(body.state);
          else if (plan.goal === 'canceled') due.push(now + 20);
          else done(body.state);
          break;
        case ProposalState.Queued:
          if (plan.goal === 'canceled') due.push(now + 20);
          else if (now >= body.eta) {
            await pressOnProposal(runner, tribe, id, 'Execute now', 'Proposal executed');
            await waitForProposalState(runner.page.request, tribe, id, [ProposalState.Executed]);
            acted = true;
          } else due.push(body.eta + 1);
          break;
        default:
          done(body.state!);
      }
    }
    if (!acted && left.size && due.length) {
      const target = Math.min(...due);
      await waitForLedgerTime(target, {
        governingS: Math.max(60, target - now),
        label: `next proposal step (${[...left.keys()].join(', ')})`
      });
    }
  }
}

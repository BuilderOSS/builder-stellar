import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { timelineKeyName } from './identities.ts';
import { E2E_MANAGER_ARTIFACT, REPO_ROOT } from './preflight.ts';

/**
 * W16 (contract upgrades): a member brings a tribe up to the dev Manager's latest approved releases by
 * proposal (docs/qa/WALKTHROUGHS.md, "W16"). The target is any tribe on the dev Manager, chosen by
 * environment; the default is the `e2e-w16` fixture. The expected upgrades come from the chain (the
 * Manager's latest pointers and approved paths), the same rule the app's Contract upgrades page uses.
 */
export const W16_MODULES = ['token', 'governor', 'treasury', 'auction', 'marketplace', 'metadata', 'claims'] as const;
export type W16Module = (typeof W16_MODULES)[number];

/** The Manager's implementation name for each module (`latest_pointer`). */
export const IMPLEMENTATION_NAMES: Record<W16Module, string> = {
  token: 'Token',
  governor: 'Governor',
  treasury: 'Treasury',
  auction: 'Auction',
  marketplace: 'Marketplace',
  metadata: 'Metadata',
  claims: 'ClaimMint'
};

/** How the app labels each module (apps/web/src/lib/module-updates.ts, MODULE_LABELS). */
export const MODULE_LABELS: Record<W16Module, string> = {
  token: 'Membership token',
  governor: 'Proposals and votes',
  treasury: 'Treasury',
  auction: 'Auction',
  marketplace: 'Market',
  metadata: 'Artwork and profile',
  claims: 'Claims'
};

/** The Treasury runs proposals, so it upgrades in a proposal of its own (SELF_UPGRADING in the app). */
export const SELF_UPGRADING: readonly W16Module[] = ['treasury'];

export type W16Target = {
  slug: string;
  artifact: string;
  /** A `stellar keys` name, or a walkthrough role (e2e-founder) that maps to the timeline's key. */
  signer: string;
};

export function w16Target(env: NodeJS.ProcessEnv = process.env): W16Target {
  return {
    slug: env.E2E_W16_SLUG?.trim() || 'e2e-w16',
    artifact: env.E2E_W16_ARTIFACT?.trim() || 'deploys/dev-testnet-dao-16.json',
    signer: env.E2E_W16_SIGNER?.trim() || 'e2e-founder'
  };
}

type DaoArtifact = { addresses: Record<string, string | null>; manager: string };

export type W16Addresses = {
  manager: string;
  token: string;
  governor: string;
  modules: Partial<Record<W16Module, string>>;
};

export function w16Addresses(target = w16Target()): W16Addresses {
  const dao = JSON.parse(readFileSync(resolve(REPO_ROOT, target.artifact), 'utf8')) as DaoArtifact;
  const manager = (JSON.parse(readFileSync(E2E_MANAGER_ARTIFACT, 'utf8')) as { manager: string }).manager;
  if (dao.manager !== manager) throw new Error(`${target.artifact} was made on ${dao.manager}, not ${manager}`);
  const modules: Partial<Record<W16Module, string>> = {};
  for (const module of W16_MODULES) {
    const address = dao.addresses[module];
    if (address) modules[module] = address;
  }
  if (!modules.token || !modules.governor) throw new Error(`${target.artifact} has no token or governor address`);
  return { manager, token: modules.token, governor: modules.governor, modules };
}

/** A read-only `stellar contract invoke --send no`, from the timeline's operator key. Returns parsed JSON. */
export function view(contract: string, fn: string, args: Record<string, string> = {}): unknown {
  const out = execFileSync(
    'stellar',
    [
      'contract',
      'invoke',
      '--id',
      contract,
      '--network',
      'testnet',
      '--source-account',
      timelineKeyName('e2e-operator'),
      '--send',
      'no',
      '--',
      fn,
      ...Object.entries(args).flatMap(([name, value]) => [`--${name}`, value])
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, STELLAR_NO_CACHE: 'true' } }
  ).trim();
  return out === '' ? null : JSON.parse(out);
}

export type ModuleState = { version: string; hash: string };

export function readModule(contract: string): ModuleState {
  return { version: view(contract, 'version') as string, hash: view(contract, 'wasm_hash') as string };
}

/** What the Manager offers one module: its latest release, and whether this module's path to it is approved. */
export type Offer = { latest: { hash: string; version: string; revoked: boolean } | null; approved: boolean };

export function readOffer(manager: string, module: W16Module, from: string): Offer {
  const pointer = view(manager, 'latest_pointer', { name: IMPLEMENTATION_NAMES[module] }) as {
    wasm_hash: string;
  } | null;
  if (!pointer) return { latest: null, approved: false };
  const record = view(manager, 'get_implementation', { wasm_hash: pointer.wasm_hash }) as {
    version: string;
    revoked: boolean;
  } | null;
  const latest = { hash: pointer.wasm_hash, version: record?.version ?? '?', revoked: Boolean(record?.revoked) };
  const approved =
    latest.hash !== from && view(manager, 'is_upgrade_approved', { from_hash: from, to_hash: latest.hash }) === true;
  return { latest, approved };
}

export type PlannedUpgrade = { module: W16Module; from: ModuleState; to: { hash: string; version: string } };

export type W16Plan = {
  /** Upgrades the app should offer, in the app's module order. */
  upgrades: PlannedUpgrade[];
  /** Newer releases this tribe can't take: the Manager hasn't approved its path (the app says so too). */
  unapproved: { module: W16Module; from: string; latest: string }[];
};

/** The upgrades on offer, by the app's rule (classifyModule): latest, not revoked, path approved. Pure. */
export function planUpgrades(states: Partial<Record<W16Module, { state: ModuleState; offer: Offer }>>): W16Plan {
  const plan: W16Plan = { upgrades: [], unapproved: [] };
  for (const module of W16_MODULES) {
    const entry = states[module];
    if (!entry?.offer.latest || entry.offer.latest.revoked || entry.offer.latest.hash === entry.state.hash) continue;
    if (entry.offer.approved)
      plan.upgrades.push({
        module,
        from: entry.state,
        to: { hash: entry.offer.latest.hash, version: entry.offer.latest.version }
      });
    else plan.unapproved.push({ module, from: entry.state.version, latest: entry.offer.latest.version });
  }
  return plan;
}

export function readPlan(addresses: W16Addresses): W16Plan {
  const states: Partial<Record<W16Module, { state: ModuleState; offer: Offer }>> = {};
  for (const [module, contract] of Object.entries(addresses.modules) as [W16Module, string][]) {
    const state = readModule(contract);
    states[module] = { state, offer: readOffer(addresses.manager, module, state.hash) };
  }
  return planUpgrades(states);
}

/** The proposals the app makes for a plan: one batch, then each self-upgrading module on its own. */
export function proposalGroups(plan: W16Plan): PlannedUpgrade[][] {
  const batch = plan.upgrades.filter((u) => !SELF_UPGRADING.includes(u.module));
  const separate = plan.upgrades.filter((u) => SELF_UPGRADING.includes(u.module)).map((u) => [u]);
  return [...(batch.length ? [batch] : []), ...separate];
}

/** "1 upgrade" / "3 upgrades", as the app counts them. */
export const upgradesCount = (n: number) => `${n} ${n === 1 ? 'upgrade' : 'upgrades'}`;

export type ProposalInfo = { id: string; vote_start: number; vote_end: number; eta: number; state: number };

/** The governor's newest proposals, newest last (at most `limit`). */
export function recentProposals(governor: string, limit = 3): ProposalInfo[] {
  const count = Number(view(governor, 'proposal_count'));
  if (!count) return [];
  const start = Math.max(0, count - limit);
  const ids = view(governor, 'proposal_ids', { start: String(start), limit: String(count - start) }) as string[];
  return ids.map((id) => proposal(governor, id));
}

export function proposal(governor: string, id: string): ProposalInfo {
  const info = view(governor, 'proposal', { proposal_id: id }) as Record<string, unknown>;
  return {
    id,
    vote_start: Number(info.vote_start),
    vote_end: Number(info.vote_end),
    eta: Number(info.eta),
    state: Number(info.state)
  };
}

/** Activity feed rows as `/api/dao/<id>/activity-feed` returns them (only the fields W16 reads). */
export type FeedItem = { event_name?: unknown; kind?: unknown; summary?: unknown };

/**
 * Whether a module's feed shows its upgrade to `to`. The feed's kind is `<contract role>.upgraded`
 * (the role is the indexer's name for the module), with "version X (from8 -> to8)" in the summary.
 */
export function feedShowsUpgrade(items: FeedItem[], upgrade: PlannedUpgrade) {
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return items.some(
    (item) =>
      text(item.kind).endsWith('.upgraded') &&
      text(item.summary).includes(
        `version ${upgrade.to.version} (${upgrade.from.hash.slice(0, 8)} -> ${upgrade.to.hash.slice(0, 8)})`
      )
  );
}

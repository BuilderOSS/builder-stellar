import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Asset, Horizon, Keypair, Operation, TransactionBuilder } from '@stellar/stellar-sdk';

import { E2E_IDENTITIES, E2E_WEB_AUTH_IDENTITY, type Identity, loadIdentity, timelineKeyName } from './identities.ts';
import { FRIENDBOT_URL, TESTNET_PASSPHRASE } from './network.ts';

export const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
export const HORIZON_TESTNET = 'https://horizon-testnet.stellar.org';

/** The dev deployment's Manager (dev.tribes.build, docs/DEV_DEPLOYMENT.md); E2E_MANAGER_ARTIFACT overrides it. */
export const E2E_MANAGER_ARTIFACT = resolve(
  REPO_ROOT,
  process.env.E2E_MANAGER_ARTIFACT?.trim() || 'deploys/dev-testnet-manager.json'
);

/** Identities the preflight funds: the four wallets and the app server's SEP-53/SEP-10 signing key. */
/** With E2E_TIMELINE set, the wallets are that timeline's own keys (created on first use). */
export const FUNDED_IDENTITIES = [...E2E_IDENTITIES.map((role) => timelineKeyName(role)), E2E_WEB_AUTH_IDENTITY];

/** Top up when an identity falls below this many XLM (a tribe deploy costs well under 100). */
export const MIN_BALANCE_XLM = 1_000;

type Log = (line: string) => void;

// ---------------------------------------------------------------- funding

export type FundingDeps = {
  balance: (address: string) => Promise<number | null>;
  friendbot: (address: string) => Promise<void>;
  /** Friendbot only creates accounts; a top-up funds a throwaway account and merges it in. */
  mergeInto: (target: string, source: Keypair) => Promise<void>;
};

export const liveFunding: FundingDeps = {
  balance: async (address) => {
    const response = await fetch(`${HORIZON_TESTNET}/accounts/${address}`);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Horizon ${response.status} reading ${address}`);
    const account = (await response.json()) as { balances: { asset_type: string; balance: string }[] };
    return Number(account.balances.find((entry) => entry.asset_type === 'native')?.balance ?? 0);
  },
  friendbot: async (address) => {
    const response = await fetch(`${FRIENDBOT_URL}/?addr=${encodeURIComponent(address)}`);
    if (!response.ok) throw new Error(`Friendbot ${response.status} funding ${address}`);
  },
  mergeInto: async (target, source) => {
    const horizon = new Horizon.Server(HORIZON_TESTNET);
    const account = await horizon.loadAccount(source.publicKey());
    const tx = new TransactionBuilder(account, { fee: '1000', networkPassphrase: TESTNET_PASSPHRASE })
      .addOperation(Operation.accountMerge({ destination: target }))
      .setTimeout(60)
      .build();
    tx.sign(source);
    await horizon.submitTransaction(tx);
  }
};

export type FundingResult = {
  name: string;
  address: string;
  action: 'created' | 'topped-up' | 'ok';
  balanceXlm: number | null;
};

/** Fund or top up each identity. Logs names and public addresses only. */
export async function fundIdentities(
  identities: Identity[],
  {
    deps = liveFunding,
    log = console.info,
    minXlm = MIN_BALANCE_XLM
  }: { deps?: FundingDeps; log?: Log; minXlm?: number } = {}
): Promise<FundingResult[]> {
  const results: FundingResult[] = [];
  for (const { name, address } of identities) {
    const before = await deps.balance(address);
    let action: FundingResult['action'] = 'ok';
    if (before === null) {
      await deps.friendbot(address);
      action = 'created';
    } else if (before < minXlm) {
      const donor = Keypair.random();
      await deps.friendbot(donor.publicKey());
      await deps.mergeInto(address, donor);
      action = 'topped-up';
    }
    const balanceXlm = action === 'ok' ? before : await deps.balance(address);
    log(`  ${name.padEnd(14)} ${address}  ${action}${balanceXlm === null ? '' : `, ${Math.floor(balanceXlm)} XLM`}`);
    results.push({ name, address, action, balanceXlm });
  }
  return results;
}

// ---------------------------------------------------------------- contract hashes

/** Manager artifact keys → `releases/hashes.json` contract names, and the current_implementations field. */
export const CONTRACTS = [
  { name: 'manager', field: null },
  { name: 'token', field: 'token' },
  { name: 'metadata', field: 'metadata' },
  { name: 'auction', field: 'auction' },
  { name: 'governor', field: 'governor' },
  { name: 'treasury', field: 'treasury' },
  { name: 'marketplace', field: 'marketplace' },
  { name: 'minter', field: 'claims' }
] as const;

export type HashMismatch = { contract: string; onChain: string | null; built: string };

/** Pure comparison: every on-chain hash must equal the local build's. */
export function compareHashes(onChain: Record<string, string | null>, built: Record<string, string>): HashMismatch[] {
  return CONTRACTS.filter(({ name }) => onChain[name] !== built[name]).map(({ name }) => ({
    contract: name,
    onChain: onChain[name] ?? null,
    built: built[name]
  }));
}

/**
 * The published release hashes (`releases/hashes.json`, the pinned-container build;
 * docs/REPRODUCIBLE_BUILDS.md). The dev Manager runs that build, not a local one: a native build on
 * another platform gives other bytes, so it can never match.
 */
export function builtHashes(root = REPO_ROOT): Record<string, string> {
  const path = join(root, 'releases/hashes.json');
  if (!existsSync(path)) throw new Error(`${path} is missing`);
  const published = JSON.parse(readFileSync(path, 'utf8')) as { contracts: Record<string, { sha256: string }> };
  const hashes: Record<string, string> = {};
  for (const { name } of CONTRACTS) {
    const hash = published.contracts[name]?.sha256;
    if (!hash) throw new Error(`${path} has no hash for ${name}`);
    hashes[name] = hash;
  }
  return hashes;
}

/**
 * Contract source files changed since `releases/hashes.json` was last committed: between a contract
 * merge and its release, the published hashes (and so the Manager check) describe older code.
 */
export function unreleasedContractChanges(root = REPO_ROOT): string[] {
  const git = (args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const published = git(['log', '-1', '--format=%H', '--', 'releases/hashes.json']);
  if (!published) return [];
  return git(['diff', '--name-only', published, 'HEAD', '--', 'contracts', 'Cargo.lock'])
    .split('\n')
    .filter((file) => file && !/^contracts\/e2e\//.test(file) && !/(^|\/)test[^/]*\.rs$|\.md$/.test(file));
}

function invokeView(managerId: string, method: string, source: string): unknown {
  const out = execFileSync(
    'stellar',
    [
      'contract',
      'invoke',
      '--id',
      managerId,
      '--source-account',
      source,
      '--network',
      'testnet',
      '--send',
      'no',
      '--',
      method
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim();
  return JSON.parse(out);
}

/** The Manager's own hash (`wasm_hash`) and the module hashes new tribes get (`current_implementations`). */
export function onChainHashes(managerId: string, source = 'e2e-operator'): Record<string, string | null> {
  const current = invokeView(managerId, 'current_implementations', source) as Record<string, string> | null;
  const hashes: Record<string, string | null> = { manager: invokeView(managerId, 'wasm_hash', source) as string };
  for (const { name, field } of CONTRACTS) if (field) hashes[name] = current?.[field] ?? null;
  return hashes;
}

export type ManagerCheck =
  | { status: 'verified'; manager: string }
  | { status: 'no-manager'; artifact: string }
  | { status: 'mismatch'; manager: string; mismatches: HashMismatch[] };

/**
 * Compare the dev Manager on testnet with this checkout's published release hashes (§13.1): a
 * walkthrough against older contracts tests the wrong code.
 */
export function checkManager(): ManagerCheck {
  if (!existsSync(E2E_MANAGER_ARTIFACT)) return { status: 'no-manager', artifact: E2E_MANAGER_ARTIFACT };
  const artifact = JSON.parse(readFileSync(E2E_MANAGER_ARTIFACT, 'utf8')) as { manager: string; network: string };
  if (artifact.network !== 'testnet')
    throw new Error(`${E2E_MANAGER_ARTIFACT} is for ${artifact.network}, not testnet`);
  const mismatches = compareHashes(onChainHashes(artifact.manager), builtHashes());
  return mismatches.length
    ? { status: 'mismatch', manager: artifact.manager, mismatches }
    : { status: 'verified', manager: artifact.manager };
}

export function describeMismatch(check: Extract<ManagerCheck, { status: 'mismatch' }>) {
  const rows = check.mismatches.map(
    (m) => `  ${m.contract.padEnd(12)} on chain ${m.onChain ?? '(unset)'}\n${''.padEnd(15)}built    ${m.built}`
  );
  return (
    `The dev Manager ${check.manager} does not run this checkout's contracts:\n${rows.join('\n')}\n` +
    'Upgrade it (docs/qa/WALKTHROUGHS.md, "When contracts change on `dev`") or redeploy, then run again.'
  );
}

// ---------------------------------------------------------------- run

export type PreflightResult = { funded: FundingResult[]; manager: ManagerCheck };

export async function preflight({
  requireManager = false,
  log = console.info
}: { requireManager?: boolean; log?: Log } = {}): Promise<PreflightResult> {
  log('Preflight: funding identities (public addresses only)');
  const identities = FUNDED_IDENTITIES.map((name) => loadIdentity(name, undefined, { create: true }));
  const funded = await fundIdentities(identities, { log });

  log('Preflight: dev Manager contracts');
  const manager = checkManager();
  if (manager.status === 'mismatch') throw new Error(describeMismatch(manager));
  if (manager.status === 'no-manager') {
    const message = `No dev Manager artifact at ${manager.artifact} (docs/qa/WALKTHROUGHS.md, "The dev Manager").`;
    if (requireManager) throw new Error(message);
    log(`  ${message} Chain flows will refuse to run; auth and read-only flows go ahead.`);
  } else {
    log(`  ${manager.manager}: every hash matches releases/hashes.json`);
    const unreleased = unreleasedContractChanges();
    if (unreleased.length)
      log(
        `  Warning: ${unreleased.length} contract file(s) changed since releases/hashes.json, so the Manager runs the last ` +
          `release, not this checkout (${unreleased.slice(0, 4).join(', ')}${unreleased.length > 4 ? ', …' : ''}). ` +
          'Flows that need the new code fail on chain until the release.'
      );
  }
  return { funded, manager };
}

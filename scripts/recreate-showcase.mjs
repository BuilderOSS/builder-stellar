/**
 * Recreate the showcase tribes after a testnet reset.
 *
 * Usage:
 *   node scripts/recreate-showcase.mjs [--dry-run] [--network-config <file>] [--only <site,...>] [--nonce <n>]
 *
 * For each showcase site (`sites/market`, `sites/auctions`, `sites/club`) this:
 *   1. writes its tribe config (`configs/testnet-builder-<name>-dao.json`) from the preset's `dao.json`
 *      with a fresh nonce,
 *   2. runs `scripts/deploy-dao.mjs` create_dao, admin_checklist, and launch_dao against the Manager
 *      that the network config names (`deploys/<label>-<network>-manager.json`),
 *   3. reads the new Token address from `deploys/<label>-<network>-dao-<nonce>.json`, and
 *   4. sets `daoId` in the site's `site.json`, and in any preset site template that named the old tribe.
 *
 * It never deploys the Manager: after a reset, redeploy it first (docs/MANAGER_DEPLOYMENT.md) and pass
 * its network config. It resumes: a tribe whose artifact already belongs to the current Manager keeps
 * its nonce and runs only the phases left. `--dry-run` prints the plan and checks the configs with
 * `deploy-dao.mjs --validate-only`; it makes no network call and writes nothing in the repository.
 *
 * The identity is deploy-dao.mjs's: DEPLOY_IDENTITY, default <network>-admin, which must be the
 * presets' deployer and launch admin.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { run } from './lib.mjs';

export const DEFAULT_NETWORK_CONFIG = 'configs/testnet-manager.json';
export const PHASES = ['create_dao', 'admin_checklist', 'launch_dao'];

/**
 * The showcase sites and the presets their tribes come from. A fourth showcase (the NQG site, from
 * `presets/nqg`) is one more entry here once its site exists; its tribe launches only after a copied
 * NQG round counts (docs/DAO_DEPLOYMENT.md), so launch_dao fails until then and a rerun resumes it.
 */
export const SHOWCASES = [
  { site: 'market', preset: 'market-public', config: 'configs/testnet-builder-market-dao.json' },
  { site: 'auctions', preset: 'auctions-public', config: 'configs/testnet-builder-auctions-dao.json' },
  { site: 'club', preset: 'invite-only', config: 'configs/testnet-builder-claims-dao.json' }
];

export function parseArgs(argv) {
  const options = { dryRun: false, networkConfig: DEFAULT_NETWORK_CONFIG, only: null, nonce: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) throw new Error(`${arg} needs a value`);
      i += 1;
      return next;
    };
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--network-config') options.networkConfig = value();
    else if (arg === '--only') options.only = value().split(',').map((site) => site.trim()).filter(Boolean);
    else if (arg === '--nonce') {
      const raw = value();
      if (!/^\d+$/.test(raw)) throw new Error('--nonce must be a non-negative integer');
      options.nonce = Number(raw);
    } else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

/** The showcases to recreate: all of them, or the sites `--only` names. */
export function selectShowcases(only, showcases = SHOWCASES) {
  if (!only) return showcases;
  const unknown = only.filter((site) => !showcases.some((showcase) => showcase.site === site));
  if (unknown.length > 0) {
    throw new Error(`Unknown showcase site: ${unknown.join(', ')}. Known: ${showcases.map((s) => s.site).join(', ')}`);
  }
  return showcases.filter((showcase) => only.includes(showcase.site));
}

export const managerArtifactPath = (network) => `deploys/${network.label}-${network.network}-manager.json`;
export const daoArtifactPath = (network, nonce) => `deploys/${network.label}-${network.network}-dao-${nonce}.json`;

/** Nonces of DAO artifacts already in `deploys/` for this Manager label and network. */
export function usedNonces(fileNames, network) {
  const re = new RegExp(`^${escapeRe(network.label)}-${escapeRe(network.network)}-dao-(\\d+)\\.json$`);
  return fileNames.map((name) => name.match(re)).filter(Boolean).map((match) => Number(match[1]));
}

function escapeRe(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The phases deploy-dao.mjs has left for an artifact status (see its writeArtifact calls). */
export function remainingPhases(status) {
  switch (status) {
    case undefined:
    case null:
      return [...PHASES];
    case 'created':
    case 'checklist_partial':
      return ['admin_checklist', 'launch_dao'];
    case 'checklist_complete':
      return ['launch_dao'];
    case 'operational':
      return [];
    default:
      throw new Error(`Unknown DAO artifact status: ${status}`);
  }
}

/**
 * Decide each showcase's nonce and phases. A showcase whose current config nonce has an artifact on
 * this Manager resumes it; every other one gets the next nonce not used by any artifact, preset, or
 * earlier showcase (from `nonceBase` when given).
 *
 * @param {object} input
 * @param {{site: string}[]} input.showcases
 * @param {Record<string, number | undefined>} input.configNonces  site -> nonce in its current config
 * @param {Record<number, {manager?: string, status?: string, addresses?: {token?: string}}>} input.artifacts
 * @param {string} input.managerAddress
 * @param {number[]} input.taken  nonces already used (artifacts and presets)
 * @param {number | null} [input.nonceBase]
 */
export function planRecreation({ showcases, configNonces, artifacts, managerAddress, taken, nonceBase = null }) {
  const used = new Set(taken);
  let next = nonceBase ?? (used.size > 0 ? Math.max(...used) + 1 : 0);
  return showcases.map((showcase) => {
    const current = configNonces[showcase.site];
    const artifact = current === undefined ? undefined : artifacts[current];
    if (artifact && artifact.manager === managerAddress) {
      return { ...showcase, nonce: current, resumed: true, phases: remainingPhases(artifact.status) };
    }
    while (used.has(next)) next += 1;
    const nonce = next;
    used.add(nonce);
    return { ...showcase, nonce, resumed: false, phases: [...PHASES] };
  });
}

function replaceOne(text, re, replacement, what) {
  const matches = text.match(new RegExp(re.source, 'gm'));
  if (!matches || matches.length !== 1) throw new Error(`Expected exactly one ${what}, found ${matches?.length ?? 0}`);
  return text.replace(re, replacement);
}

/** The showcase config: the preset's dao.json text with a new nonce and comment, formatting kept. */
export function showcaseConfigText(presetText, { nonce, comment }) {
  let text = replaceOne(presetText, /^(\s*"nonce":\s*)\d+/m, `$1${nonce}`, '"nonce"');
  if (comment !== undefined) {
    text = replaceOne(text, /^(\s*"\$comment":\s*)"(?:[^"\\]|\\.)*"/m, (_, lead) => `${lead}${JSON.stringify(comment)}`, '"$comment"');
  }
  JSON.parse(text);
  return text;
}

/** A site.json text with `daoId` set, formatting kept. */
export function withDaoId(siteText, daoId) {
  if (!/^C[A-Z2-7]{55}$/.test(daoId)) throw new Error(`Not a contract address: ${daoId}`);
  return replaceOne(siteText, /^(\s*"daoId":\s*)"[^"]*"/m, `$1"${daoId}"`, '"daoId"');
}

export function daoIdOf(siteText) {
  return JSON.parse(siteText).daoId;
}

/**
 * The site files to rewrite. Each showcase site gets its new tribe; a preset site template gets the new
 * tribe only when it named an old showcase tribe (the nqg template names Builder Auctions until its own
 * tribe exists).
 *
 * @param {{site: string, oldDaoId: string, newDaoId: string}[]} results
 * @param {{path: string, daoId: string}[]} presetSites
 * @returns {{path: string, from: string | undefined, to: string}[]}
 */
export function siteRewrites(results, presetSites) {
  const replacements = new Map(results.filter((r) => r.oldDaoId && r.oldDaoId !== r.newDaoId).map((r) => [r.oldDaoId, r.newDaoId]));
  return [
    ...results.map((r) => ({ path: `sites/${r.site}/site.json`, from: r.oldDaoId, to: r.newDaoId })),
    ...presetSites.filter((p) => replacements.has(p.daoId)).map((p) => ({ path: p.path, from: p.daoId, to: replacements.get(p.daoId) }))
  ].filter((rewrite) => rewrite.from !== rewrite.to);
}

export function nextSteps() {
  return [
    'Next:',
    '  1. Regenerate the site registry and the read model for the builder Manager:',
    '       MANAGER_DEPLOYMENT_FILE=deploys/builder-testnet-manager.json pnpm --dir apps/web codegen',
    '  2. Run the sites walkthroughs, W18 to W20 (docs/qa/WALKTHROUGHS.md):',
    '       pnpm --dir apps/e2e build:sites && pnpm --dir apps/e2e test:sites',
    '  3. Commit the configs, deploys/ artifacts, and site.json changes.'
  ];
}

// ---------------------------------------------------------------------------------------------------

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const readJsonIfExists = (path) => (existsSync(path) ? readJson(path) : undefined);

function presetSitePaths() {
  return readdirSync('presets', { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(`presets/${entry.name}/site/site.json`))
    .map((entry) => `presets/${entry.name}/site/site.json`);
}

function presetNonces() {
  return readdirSync('presets', { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(`presets/${entry.name}/dao.json`))
    .map((entry) => readJson(`presets/${entry.name}/dao.json`).nonce)
    .filter(Number.isSafeInteger);
}

function configComment(showcase, presetText) {
  const name = JSON.parse(presetText).token?.name ?? showcase.site;
  return `${name}: the ${showcase.site} showcase tribe, written from presets/${showcase.preset}/dao.json by scripts/recreate-showcase.mjs.`;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: node scripts/recreate-showcase.mjs [--dry-run] [--network-config <file>] [--only <site,...>] [--nonce <n>]');
    return;
  }
  if (!existsSync(options.networkConfig)) throw new Error(`Network config not found: ${options.networkConfig}`);
  const network = readJson(options.networkConfig);
  const managerPath = managerArtifactPath(network);
  if (!existsSync(managerPath)) {
    throw new Error(`Manager artifact not found: ${managerPath}. Deploy the Manager first (docs/MANAGER_DEPLOYMENT.md).`);
  }
  const managerAddress = readJson(managerPath).manager;
  const showcases = selectShowcases(options.only);

  const artifactNonces = usedNonces(existsSync('deploys') ? readdirSync('deploys') : [], network);
  const artifacts = Object.fromEntries(artifactNonces.map((nonce) => [nonce, readJson(daoArtifactPath(network, nonce))]));
  const configNonces = Object.fromEntries(showcases.map((s) => [s.site, readJsonIfExists(s.config)?.nonce]));
  const plan = planRecreation({
    showcases, configNonces, artifacts, managerAddress,
    taken: [...artifactNonces, ...presetNonces()], nonceBase: options.nonce
  });

  console.log(`Recreating the showcase tribes${options.dryRun ? ' (dry run)' : ''}`);
  console.log(`Manager: ${managerAddress} (${managerPath}, network config ${options.networkConfig})`);
  for (const step of plan) {
    const presetText = readFileSync(`presets/${step.preset}/dao.json`, 'utf8');
    const preset = JSON.parse(presetText);
    console.log(`\n${preset.token?.name ?? step.site} -> sites/${step.site}/site.json`);
    console.log(`  preset:   presets/${step.preset}/dao.json (slug ${preset.slug})`);
    console.log(`  config:   ${step.config} (nonce ${step.nonce}${step.resumed ? ', resumed' : ', fresh'})`);
    console.log(`  artifact: ${daoArtifactPath(network, step.nonce)}`);
    console.log(`  phases:   ${step.phases.length > 0 ? step.phases.join(', ') : 'none (already launched)'}`);
    const token = step.resumed ? artifacts[step.nonce]?.addresses?.token : undefined;
    const current = daoIdOf(readFileSync(`sites/${step.site}/site.json`, 'utf8'));
    console.log(`  daoId:    ${current} -> ${token === current ? 'unchanged' : (token ?? 'the new Token address')}`);
  }

  if (options.dryRun) {
    const dir = mkdtempSync(join(tmpdir(), 'recreate-showcase-'));
    try {
      for (const step of plan) {
        if (step.resumed) continue;
        const presetText = readFileSync(`presets/${step.preset}/dao.json`, 'utf8');
        const path = join(dir, `${step.site}-dao.json`);
        writeFileSync(path, showcaseConfigText(presetText, { nonce: step.nonce, comment: configComment(step, presetText) }));
        console.log(`\nChecking the ${step.site} config (no network):`);
        run('node', ['scripts/deploy-dao.mjs', '--validate-only', path]);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    console.log('\nDry run: no transactions sent and no files written.');
    return;
  }

  const results = [];
  for (const step of plan) {
    if (!step.resumed) {
      const presetText = readFileSync(`presets/${step.preset}/dao.json`, 'utf8');
      writeFileSync(step.config, showcaseConfigText(presetText, { nonce: step.nonce, comment: configComment(step, presetText) }));
      console.log(`\nWrote ${step.config} (nonce ${step.nonce})`);
    }
    for (const phase of step.phases) {
      console.log(`\n=== ${step.site}: ${phase} ===`);
      run('node', ['scripts/deploy-dao.mjs', phase, step.config, options.networkConfig]);
    }
    const artifact = readJson(daoArtifactPath(network, step.nonce));
    if (artifact.status !== 'operational' || !artifact.addresses?.token) {
      throw new Error(`${daoArtifactPath(network, step.nonce)} is ${artifact.status}, not operational`);
    }
    const sitePath = `sites/${step.site}/site.json`;
    const result = { site: step.site, oldDaoId: daoIdOf(readFileSync(sitePath, 'utf8')), newDaoId: artifact.addresses.token };
    results.push(result);
    // Rewrite as each tribe launches, so a later failure leaves the finished sites correct.
    const presetSites = presetSitePaths().map((path) => ({ path, daoId: daoIdOf(readFileSync(path, 'utf8')) }));
    for (const rewrite of siteRewrites([result], presetSites)) {
      writeFileSync(rewrite.path, withDaoId(readFileSync(rewrite.path, 'utf8'), rewrite.to));
      console.log(`${rewrite.path}: daoId ${rewrite.from} -> ${rewrite.to}`);
    }
  }

  console.log('\nShowcase tribes:');
  for (const result of results) console.log(`  ${result.site}: ${result.newDaoId}`);
  console.log(`\n${nextSteps().join('\n')}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

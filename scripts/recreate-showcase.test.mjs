import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  daoArtifactPath,
  managerArtifactPath,
  nextSteps,
  parseArgs,
  planRecreation,
  remainingPhases,
  selectShowcases,
  showcaseConfigText,
  SHOWCASES,
  siteRewrites,
  usedNonces,
  withDaoId
} from './recreate-showcase.mjs';

const NETWORK = { network: 'testnet', label: 'builder' };
const MANAGER = 'CMANAGERNEW';
const OLD = { market: `C${'M'.repeat(55)}`, auctions: `C${'A'.repeat(55)}`, club: `C${'B'.repeat(55)}` };
const NEW = { market: `C${'N'.repeat(55)}`, auctions: `C${'O'.repeat(55)}`, club: `C${'P'.repeat(55)}` };

test('options: dry run, network config, only, and nonce', () => {
  assert.deepEqual(parseArgs([]), { dryRun: false, networkConfig: 'configs/testnet-manager.json', only: null, nonce: null });
  assert.deepEqual(
    parseArgs(['--dry-run', '--network-config', 'configs/x.json', '--only', 'market, club', '--nonce', '10']),
    { dryRun: true, networkConfig: 'configs/x.json', only: ['market', 'club'], nonce: 10 }
  );
  assert.throws(() => parseArgs(['--nonce', '-1']), /non-negative integer/);
  assert.throws(() => parseArgs(['--nonce', '1.5']), /non-negative integer/);
  assert.throws(() => parseArgs(['--network-config']), /needs a value/);
  assert.throws(() => parseArgs(['--launch']), /Unknown option/);
});

test('the three showcase sites map to their presets and configs', () => {
  assert.deepEqual(SHOWCASES.map((s) => [s.site, s.preset]), [
    ['market', 'market-public'], ['auctions', 'auctions-public'], ['club', 'invite-only']
  ]);
  for (const showcase of SHOWCASES) {
    const site = JSON.parse(readFileSync(`sites/${showcase.site}/site.json`, 'utf8'));
    const preset = JSON.parse(readFileSync(`presets/${showcase.preset}/dao.json`, 'utf8'));
    const config = JSON.parse(readFileSync(showcase.config, 'utf8'));
    assert.equal(site.network, 'testnet');
    assert.equal(config.slug, preset.slug, `${showcase.config} is the ${showcase.preset} tribe`);
  }
  assert.deepEqual(selectShowcases(['club']).map((s) => s.site), ['club']);
  assert.throws(() => selectShowcases(['nqg']), /Unknown showcase site: nqg/);
});

test('artifact paths and used nonces follow deploy-dao.mjs', () => {
  assert.equal(managerArtifactPath(NETWORK), 'deploys/builder-testnet-manager.json');
  assert.equal(daoArtifactPath(NETWORK, 7), 'deploys/builder-testnet-dao-7.json');
  assert.deepEqual(
    usedNonces([
      'builder-testnet-dao-1.json', 'builder-testnet-dao-12.json', 'builder-testnet-dao-1-governor-upgrade.json',
      'builder-testnet-manager.json', 'dev-testnet-dao-301.json', 'builder-public-dao-9.json'
    ], NETWORK),
    [1, 12]
  );
});

test('remaining phases follow the artifact status', () => {
  assert.deepEqual(remainingPhases(undefined), ['create_dao', 'admin_checklist', 'launch_dao']);
  assert.deepEqual(remainingPhases('created'), ['admin_checklist', 'launch_dao']);
  assert.deepEqual(remainingPhases('checklist_partial'), ['admin_checklist', 'launch_dao']);
  assert.deepEqual(remainingPhases('checklist_complete'), ['launch_dao']);
  assert.deepEqual(remainingPhases('operational'), []);
  assert.throws(() => remainingPhases('odd'), /Unknown DAO artifact status/);
});

test('after a reset every showcase gets a fresh nonce above every used one', () => {
  const plan = planRecreation({
    showcases: SHOWCASES,
    configNonces: { market: 3, auctions: 1, club: 2 },
    artifacts: { 1: { manager: 'COLD', status: 'operational' }, 2: { manager: 'COLD', status: 'operational' }, 3: { manager: 'COLD', status: 'operational' } },
    managerAddress: MANAGER,
    taken: [1, 2, 3, 4]
  });
  assert.deepEqual(plan.map((s) => [s.site, s.nonce, s.resumed, s.phases.length]), [
    ['market', 5, false, 3], ['auctions', 6, false, 3], ['club', 7, false, 3]
  ]);
});

test('a tribe already on this Manager resumes with its nonce; --nonce sets where fresh ones start', () => {
  const plan = planRecreation({
    showcases: SHOWCASES,
    configNonces: { market: 5, auctions: 6, club: 2 },
    artifacts: { 2: { manager: 'COLD', status: 'operational' }, 5: { manager: MANAGER, status: 'operational' }, 6: { manager: MANAGER, status: 'checklist_partial' } },
    managerAddress: MANAGER,
    taken: [2, 5, 6, 20],
    nonceBase: 20
  });
  assert.deepEqual(plan.map((s) => [s.site, s.nonce, s.resumed, s.phases]), [
    ['market', 5, true, []],
    ['auctions', 6, true, ['admin_checklist', 'launch_dao']],
    ['club', 21, false, ['create_dao', 'admin_checklist', 'launch_dao']]
  ]);
});

test('the config is the preset with a new nonce and comment, formatting kept', () => {
  const preset = readFileSync('presets/market-public/dao.json', 'utf8');
  const text = showcaseConfigText(preset, { nonce: 42, comment: 'Builder Market: "showcase".' });
  const parsed = JSON.parse(text);
  const original = JSON.parse(preset);
  assert.equal(parsed.nonce, 42);
  assert.equal(parsed.$comment, 'Builder Market: "showcase".');
  assert.deepEqual({ ...parsed, nonce: 0, $comment: '' }, { ...original, nonce: 0, $comment: '' });
  assert.equal(text.split('\n').length, preset.split('\n').length);
  assert.throws(() => showcaseConfigText('{"a": 1}', { nonce: 1 }), /exactly one "nonce"/);
});

test('daoId is rewritten in place', () => {
  const site = readFileSync('sites/club/site.json', 'utf8');
  const text = withDaoId(site, NEW.club);
  assert.equal(JSON.parse(text).daoId, NEW.club);
  assert.equal(text.replace(NEW.club, JSON.parse(site).daoId), site);
  assert.throws(() => withDaoId(site, 'GNOTACONTRACT'), /Not a contract address/);
  assert.throws(() => withDaoId('{"id": "x"}', NEW.club), /exactly one "daoId"/);
});

test('sites always get their new tribe; preset templates only when they named an old one', () => {
  const results = ['market', 'auctions', 'club'].map((site) => ({ site, oldDaoId: OLD[site], newDaoId: NEW[site] }));
  const presets = [
    { path: 'presets/market-public/site/site.json', daoId: OLD.market },
    { path: 'presets/nqg/site/site.json', daoId: OLD.auctions },
    { path: 'presets/custom/site/site.json', daoId: `C${'Z'.repeat(55)}` }
  ];
  assert.deepEqual(siteRewrites(results, presets), [
    { path: 'sites/market/site.json', from: OLD.market, to: NEW.market },
    { path: 'sites/auctions/site.json', from: OLD.auctions, to: NEW.auctions },
    { path: 'sites/club/site.json', from: OLD.club, to: NEW.club },
    { path: 'presets/market-public/site/site.json', from: OLD.market, to: NEW.market },
    { path: 'presets/nqg/site/site.json', from: OLD.auctions, to: NEW.auctions }
  ]);
  // A resumed, already-rewritten site changes nothing.
  assert.deepEqual(siteRewrites([{ site: 'club', oldDaoId: NEW.club, newDaoId: NEW.club }], presets), []);
});

test('the closing steps name codegen and the sites walkthroughs', () => {
  const text = nextSteps().join('\n');
  assert.match(text, /pnpm --dir apps\/web codegen/);
  assert.match(text, /W18 to W20 \(docs\/qa\/WALKTHROUGHS\.md\)/);
});

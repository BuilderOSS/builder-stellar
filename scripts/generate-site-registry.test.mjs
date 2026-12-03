import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { checkSites, collectSites, registrySource } from './generate-site-registry.mjs';

function workspace(files) {
  const root = mkdtempSync(join(tmpdir(), 'site-registry-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return { root, publicDirectory: join(root, 'public') };
}

const SITE = JSON.stringify({ id: 'lantern', name: 'Lantern Club' });
const VALID_SITE = JSON.stringify({
  id: 'lantern',
  name: 'Lantern Club',
  network: 'testnet',
  daoId: `C${'A'.repeat(55)}`
});

test('collects site.json and theme.json, and copies assets with a content version', () => {
  const { root, publicDirectory } = workspace({
    'sites/lantern/site.json': SITE,
    'sites/lantern/theme.json': JSON.stringify({ defaultMode: 'light' }),
    'sites/lantern/assets/logo.svg': '<svg/>',
    'sites/lantern/assets/apple-icon.png': 'png',
    'sites/lantern/assets/.DS_Store': 'ignored',
    'sites/no-config/README.md': 'not a site'
  });
  try {
    const [site, ...rest] = collectSites(root, publicDirectory);
    assert.equal(rest.length, 0);
    assert.deepEqual(site.config, { id: 'lantern', name: 'Lantern Club' });
    assert.deepEqual(site.theme, {
      file: 'sites/lantern/theme.json',
      config: { defaultMode: 'light' }
    });
    assert.match(site.assets.logo, /^\/site-assets\/lantern\/logo\.svg\?v=[0-9a-f]{10}$/);
    assert.match(site.assets.appleIcon, /^\/site-assets\/lantern\/apple-icon\.png\?v=[0-9a-f]{10}$/);
    assert.equal(readFileSync(join(publicDirectory, 'site-assets/lantern/logo.svg'), 'utf8'), '<svg/>');
    assert.match(registrySource([site]), /export const SITE_SOURCES: ReadonlyArray<SiteSource> = \[/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a site without a theme or assets has neither', () => {
  const { root, publicDirectory } = workspace({
    'sites/lantern/site.json': SITE
  });
  try {
    const [site] = collectSites(root, publicDirectory);
    assert.equal(site.theme, undefined);
    assert.equal(site.assets, undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('removes copies of assets a site no longer has', () => {
  const { root, publicDirectory } = workspace({
    'sites/lantern/site.json': SITE,
    'public/site-assets/gone/logo.svg': '<svg/>'
  });
  try {
    collectSites(root, publicDirectory);
    assert.equal(existsSync(join(publicDirectory, 'site-assets/gone')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('refuses an unknown or duplicate asset, and invalid JSON, naming the file', () => {
  for (const [files, message] of [
    [{ 'sites/lantern/assets/banner.png': 'x' }, /sites\/lantern\/assets\/banner\.png: unknown asset/],
    [
      {
        'sites/lantern/assets/logo.svg': 'x',
        'sites/lantern/assets/logo.png': 'y'
      },
      /already has a logo/
    ],
    [{ 'sites/lantern/theme.json': '{' }, /sites\/lantern\/theme\.json is not valid JSON/]
  ]) {
    const { root, publicDirectory } = workspace({
      'sites/lantern/site.json': SITE,
      ...files
    });
    try {
      assert.throws(() => collectSites(root, publicDirectory), message);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('codegen checks theme.json and assets as the app does, naming the file', () => {
  const cases = [
    [
      { 'sites/lantern/theme.json': JSON.stringify({ light: { logo: '#FFFFFF' } }) },
      /sites\/lantern\/theme\.json: light/
    ],
    [
      { 'sites/lantern/theme.json': JSON.stringify({ dark: { canvas: 'red' } }) },
      /sites\/lantern\/theme\.json: dark\.canvas/
    ]
  ];
  for (const [files, message] of cases) {
    const { root, publicDirectory } = workspace({ 'sites/lantern/site.json': VALID_SITE, ...files });
    try {
      assert.throws(() => checkSites(collectSites(root, publicDirectory)), message);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
  const { root, publicDirectory } = workspace({
    'sites/lantern/site.json': VALID_SITE,
    'sites/lantern/theme.json': JSON.stringify({ defaultMode: 'light', light: { 'ink.muted': '#3F5A4F' } }),
    'sites/lantern/assets/icon.svg': '<svg/>'
  });
  try {
    const [site] = checkSites(collectSites(root, publicDirectory));
    assert.equal(site.theme.defaultMode, 'light');
    assert.match(site.assets.icon, /^\/site-assets\/lantern\/icon\.svg\?v=/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

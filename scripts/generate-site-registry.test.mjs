import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  checkSites,
  collectSites,
  MAX_ASSET_BYTES,
  originsOf,
  originsSource,
  registrySource,
  walletConnectOriginsText
} from './generate-site-registry.mjs';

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

test('never follows a link out of the site folder, and refuses oversized files', () => {
  const { root, publicDirectory } = workspace({ 'sites/lantern/site.json': SITE, 'secret.txt': 'not for the web' });
  try {
    mkdirSync(join(root, 'sites/lantern/assets'), { recursive: true });
    symlinkSync(join(root, 'secret.txt'), join(root, 'sites/lantern/assets/logo.png'));
    assert.throws(() => collectSites(root, publicDirectory), /logo\.png: must be a file, not a link/);
    assert.equal(existsSync(join(publicDirectory, 'site-assets/lantern/logo.png')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  const linked = workspace({ 'sites/lantern/site.json': SITE, 'elsewhere/logo.svg': '<svg/>' });
  try {
    symlinkSync(join(linked.root, 'elsewhere'), join(linked.root, 'sites/lantern/assets'));
    assert.throws(() => collectSites(linked.root, linked.publicDirectory), /assets must be a folder, not a link/);
  } finally {
    rmSync(linked.root, { recursive: true, force: true });
  }
  const big = workspace({
    'sites/lantern/site.json': SITE,
    'sites/lantern/assets/logo.png': Buffer.alloc(MAX_ASSET_BYTES + 1)
  });
  try {
    assert.throws(() => collectSites(big.root, big.publicDirectory), /larger than 1 MB/);
  } finally {
    rmSync(big.root, { recursive: true, force: true });
  }
});

test('writes no extra origins while every site is on a platform domain', () => {
  const site = JSON.parse(VALID_SITE);
  const sites = checkSites([
    { file: 'sites/lantern/site.json', config: { ...site, hosts: ['lantern.showcase.tribes.build'] } }
  ]);
  const origins = originsOf(sites);
  assert.deepEqual(origins, { domains: [], connect: [], images: [] });
  assert.match(originsSource(origins), /export const SITE_DOMAIN_ORIGINS = \[\];/);
  assert.match(originsSource(origins), /export const SITE_CONNECT_ORIGINS = \[\];/);
  assert.match(originsSource(origins), /export const SITE_IMAGE_ORIGINS = \[\];/);
  assert.match(walletConnectOriginsText(origins), /^No custom domains/);
});

test("derives a custom domain's origin and collects each site's extra origins", async () => {
  const site = JSON.parse(VALID_SITE);
  const sites = checkSites([
    {
      file: 'sites/lantern/site.json',
      config: {
        ...site,
        hosts: ['lantern.example.org', 'lantern.showcase.tribes.build'],
        connectOrigins: ['https://api.example.org'],
        imageOrigins: ['https://*.cdn.example.org']
      }
    }
  ]);
  const origins = originsOf(sites);
  assert.deepEqual(origins, {
    domains: ['https://lantern.example.org'],
    connect: ['https://api.example.org'],
    images: ['https://*.cdn.example.org']
  });
  assert.equal(walletConnectOriginsText(origins), 'https://lantern.example.org\n');

  // The generated module is plain JavaScript that next.config.mjs and the page policy import.
  const directory = mkdtempSync(join(tmpdir(), 'site-origins-'));
  try {
    const file = join(directory, 'site-origins.generated.mjs');
    writeFileSync(file, originsSource(origins));
    const generated = await import(file);
    assert.deepEqual(generated.SITE_DOMAIN_ORIGINS, origins.domains);
    assert.deepEqual(generated.SITE_CONNECT_ORIGINS, origins.connect);
    assert.deepEqual(generated.SITE_IMAGE_ORIGINS, origins.images);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('refuses an origin that is not a plain https origin, naming the file', () => {
  const site = JSON.parse(VALID_SITE);
  for (const origin of ['http://api.example.org', 'https://api.example.org/path', 'https://*.org']) {
    assert.throws(
      () => checkSites([{ file: 'sites/lantern/site.json', config: { ...site, connectOrigins: [origin] } }]),
      /sites\/lantern\/site\.json: connectOrigins\.0 Use an https origin/
    );
  }
});

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Node runs these TypeScript files directly (type stripping, Node 22.18+). They import nothing but
// zod and the design-tokens package, so no path aliases are needed. See docs/WHITE_LABEL_SITES.md.
import { parseSiteSources, SITE_ASSET_FILES, siteOrigins } from '../apps/web/src/lib/site-config/schema.ts';
import { parseSiteTheme } from '../apps/web/src/lib/site-config/theme.ts';
import { LEGACY_SITE_ORIGIN, PRODUCTION_SITE_ORIGIN } from '../apps/web/src/lib/site.ts';

// Checks every site in sites/<id>/ and collects it into apps/web/src/config/sites.generated.ts:
// - site.json (required) and theme.json (optional);
// - assets/ (optional): known image files, copied to apps/web/public/site-assets/<id>/ (not
//   committed) and recorded by URL, with a content hash so a changed logo isn't served stale.
// It also writes the origins sites add (custom domains, and each site's connectOrigins and
// imageOrigins) to apps/web/src/config/site-origins.generated.mjs, for the page policy
// (lib/content-security-policy.ts) and the image optimiser (next.config.mjs).
// A bad site stops codegen (and so the build) here, before it can reach a request.
//
// `--walletconnect-origins` only prints the origins to add to the WalletConnect project's
// allowlist (it lives in the WalletConnect dashboard) and writes nothing.

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Largest image a site may ship. Logos and icons are small; anything bigger is a mistake. */
export const MAX_ASSET_BYTES = 1024 * 1024;

function readJson(root, file) {
  try {
    return JSON.parse(readFileSync(resolve(root, file), 'utf8'));
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${error.message}`);
  }
}

/**
 * Reads every site under `<root>/sites` and copies its assets into `<publicDirectory>/site-assets`.
 * Returns the registry's sources, unchecked. Exported for the generator's test.
 */
export function collectSites(root, publicDirectory) {
  const sitesDirectory = resolve(root, 'sites');
  const assetsOutput = resolve(publicDirectory, 'site-assets');
  // Start clean, so a deleted site or asset is not served from an old copy.
  rmSync(assetsOutput, { recursive: true, force: true });

  const sources = [];
  if (!existsSync(sitesDirectory)) return sources;
  const entries = readdirSync(sitesDirectory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const folder = `sites/${entry.name}`;
    const file = `${folder}/site.json`;
    if (!existsSync(resolve(root, file))) continue;
    const source = { file, config: readJson(root, file) };

    const themeFile = `${folder}/theme.json`;
    if (existsSync(resolve(root, themeFile))) source.theme = { file: themeFile, config: readJson(root, themeFile) };

    const assetsDirectory = resolve(root, folder, 'assets');
    if (existsSync(assetsDirectory)) {
      // Copies are published on every host, so only real files inside the repository count: a
      // symlink could publish any file the build machine can read.
      if (!lstatSync(assetsDirectory).isDirectory()) throw new Error(`${folder}/assets must be a folder, not a link.`);
      const assets = {};
      const files = readdirSync(assetsDirectory).filter((name) => !name.startsWith('.'));
      for (const name of files.sort()) {
        const kind = Object.keys(SITE_ASSET_FILES).find((key) => SITE_ASSET_FILES[key].includes(name));
        if (!kind) {
          const allowed = Object.values(SITE_ASSET_FILES).flat().join(', ');
          throw new Error(`${folder}/assets/${name}: unknown asset. Use one of ${allowed}.`);
        }
        if (assets[kind]) throw new Error(`${folder}/assets/${name}: the site already has a ${kind} file.`);
        const stat = lstatSync(resolve(assetsDirectory, name));
        if (!stat.isFile()) throw new Error(`${folder}/assets/${name}: must be a file, not a link or folder.`);
        if (stat.size > MAX_ASSET_BYTES) throw new Error(`${folder}/assets/${name}: larger than 1 MB.`);
        const bytes = readFileSync(resolve(assetsDirectory, name));
        const version = createHash('sha256').update(bytes).digest('hex').slice(0, 10);
        const target = resolve(assetsOutput, entry.name);
        mkdirSync(target, { recursive: true });
        writeFileSync(resolve(target, name), bytes);
        assets[kind] = `/site-assets/${entry.name}/${name}?v=${version}`;
      }
      if (Object.keys(assets).length) source.assets = assets;
    }
    sources.push(source);
  }
  return sources;
}

// The same platform hosts as the app (lib/site-config/registry.ts).
const PLATFORM_ORIGINS = [PRODUCTION_SITE_ORIGIN, LEGACY_SITE_ORIGIN];

/** Checks sources as the app does: site.json, theme.json and asset URLs, against the platform's hosts. */
export function checkSites(sources) {
  return parseSiteSources(sources, PLATFORM_ORIGINS, parseSiteTheme);
}

/** The origins checked sites add beyond the platform's (siteOrigins() in lib/site-config/schema.ts). */
export function originsOf(sites) {
  return siteOrigins(sites, PLATFORM_ORIGINS);
}

export function originsSource(origins) {
  return `// Generated by scripts/generate-site-registry.mjs from sites/*/site.json. Do not edit.\n// The origins sites add beyond the platform's; see docs/WHITE_LABEL_SITES.md.\n\n/** Custom domains' own origins: img-src, and their /images and /api/render files for the image optimiser. */\nexport const SITE_DOMAIN_ORIGINS = ${JSON.stringify(origins.domains)};\n\n/** Extra connect-src origins for the page policy. */\nexport const SITE_CONNECT_ORIGINS = ${JSON.stringify(origins.connect)};\n\n/** Extra img-src origins for the page policy, and image optimiser hosts. */\nexport const SITE_IMAGE_ORIGINS = ${JSON.stringify(origins.images)};\n`;
}

/** The text --walletconnect-origins prints: one origin per line, or a note when there are none. */
export function walletConnectOriginsText(origins) {
  if (!origins.domains.length) {
    return 'No custom domains: every site is on a platform domain, so there is nothing to add.\n';
  }
  return `${origins.domains.join('\n')}\n`;
}

export function registrySource(sources) {
  return `// Generated by scripts/generate-site-registry.mjs from sites/*/. Do not edit.\n\nimport type { SiteSource } from '@/lib/site-config/schema';\n\nexport const SITE_SOURCES: ReadonlyArray<SiteSource> = ${JSON.stringify(sources, null, 2)};\n`;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url) &&
  process.argv.includes('--walletconnect-origins')
) {
  // Reads site.json files only: no assets are copied and nothing is written.
  const sources = [];
  const sitesDirectory = resolve(repositoryRoot, 'sites');
  for (const entry of readdirSync(sitesDirectory, { withFileTypes: true })) {
    const file = `sites/${entry.name}/site.json`;
    if (entry.isDirectory() && existsSync(resolve(repositoryRoot, file))) {
      sources.push({ file, config: readJson(repositoryRoot, file) });
    }
  }
  process.stdout.write(walletConnectOriginsText(originsOf(checkSites(sources))));
} else if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const sources = collectSites(repositoryRoot, resolve(repositoryRoot, 'apps/web/public'));
  const sites = checkSites(sources);

  // The same checks the app makes at runtime (lib/site-config/registry.ts), made at build.
  const network = process.env.NEXT_PUBLIC_NETWORK?.trim() || 'testnet';
  const otherNetwork = sites.filter((site) => site.network !== network).map((site) => `${site.id} (${site.network})`);
  if (otherNetwork.length) console.log(`Site registry: not served on ${network}: ${otherNetwork.join(', ')}`);
  const siteId = process.env.SITE_ID?.trim();
  if (siteId) {
    const site = sites.find((candidate) => candidate.id === siteId);
    if (!site) throw new Error(`SITE_ID "${siteId}" doesn't match any site in sites/.`);
    if (site.network !== network) {
      throw new Error(`SITE_ID "${siteId}" is a ${site.network} site; this deployment is on ${network}.`);
    }
  }

  writeFileSync(resolve(repositoryRoot, 'apps/web/src/config/sites.generated.ts'), registrySource(sources));
  writeFileSync(resolve(repositoryRoot, 'apps/web/src/config/site-origins.generated.mjs'), originsSource(originsOf(sites)));
  console.log(
    `Site registry: ${sites.length} site${sites.length === 1 ? '' : 's'} (${sites.map((site) => site.id).join(', ') || 'none'})`
  );
}

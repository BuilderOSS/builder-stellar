import { z } from 'zod';

// Type only: erased when Node runs this file, so it adds no import at runtime.
import type { SiteTheme } from './theme';

/**
 * A white-label site: one tribe on its own host, with only the sections it uses.
 * Each lives in `sites/<id>/site.json` at the repository root; `scripts/generate-site-registry.mjs`
 * checks them with parseSiteSources() below and collects them into `src/config/sites.generated.ts`
 * at codegen. See docs/WHITE_LABEL_SITES.md.
 *
 * This file imports nothing but zod at runtime: the generator runs it directly with Node, so it
 * can't use the app's path aliases or relative imports. The theme parser (theme.ts) is passed in.
 */

export type NetworkName = 'testnet' | 'public' | 'local';

/** Tribe sections a site can show. They match the keys of the tribe menu (lib/dao-nav.ts). */
export const SITE_SECTIONS = ['vote', 'auction', 'market', 'treasury', 'members', 'claims'] as const;
export type SiteSection = (typeof SITE_SECTIONS)[number];

const hostName = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/, {
    message: 'Use a bare host name such as tribe.example.org: no scheme, port or path.'
  });

/**
 * An https origin a site's pages need, such as https://api.example.org: no path, port or trailing
 * slash. One leading `*.` is allowed (https://*.example.org, its subdomains), as the page policy
 * writes them. The host needs at least two labels, so a whole top-level domain can't be allowed.
 */
const httpsOrigin = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^https:\/\/(\*\.)?(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/,
    { message: 'Use an https origin such as https://api.example.org: no path, port or other wildcard.' }
  );

const contractId = z.string().regex(/^C[A-Z2-7]{55}$/, { message: 'Use the tribe’s Token contract address (C…).' });

export const siteConfigSchema = z
  .object({
    /** Folder name under sites/, and the value of SITE_ID for a deployment that serves only this site. */
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, { message: 'Use lowercase letters, digits and hyphens.' }),
    /** Shown in the site's title and share cards. */
    name: z.string().trim().min(1).max(80),
    /** The network the tribe is on, named as NEXT_PUBLIC_NETWORK names it. Other deployments skip the site. */
    network: z.enum(['testnet', 'public', 'local']),
    /**
     * The tribe's Token contract address. Never its slug: a tribe can change its slug by vote, and
     * the site must keep working.
     */
    daoId: contractId,
    /**
     * Public host names that serve this site, such as tribe.example.org. At most 59 characters:
     * wallet sign-in (SEP-10) writes `<host> auth` into a field that holds 64 bytes.
     */
    hosts: z
      .array(hostName.refine((host) => host.length <= 59, { message: 'Use a host of at most 59 characters.' }))
      .default([]),
    /**
     * Local host names for development and the browser walkthroughs, such as acme.localhost. Only
     * names under .localhost are accepted, so they can never match a public request.
     */
    devHosts: z
      .array(hostName.refine((host) => host.endsWith('.localhost'), { message: 'Dev hosts must end in .localhost.' }))
      .default([]),
    sections: z
      .object({
        /** The sections this site shows. A section also needs its module on the tribe to appear. */
        enabled: z.array(z.enum(SITE_SECTIONS)).optional(),
        /** Menu labels to use instead of the defaults, such as { "vote": "Decisions" }. */
        labels: z.partialRecord(z.enum(SITE_SECTIONS), z.string().trim().min(1).max(24)).optional()
      })
      .default({}),
    /**
     * Who sees the tribe's pages. On a members-only site, visitors who don't hold a membership see a
     * landing page instead (claims and sign-in stay open). It is a landing page, not data protection:
     * the API and on-chain data stay public.
     */
    access: z.enum(['public', 'members-only']).default('public'),
    /**
     * Extra origins the site's pages call (fetch, WebSocket over https), added to the page policy's
     * connect-src. The site's own hosts need no entry.
     */
    connectOrigins: z.array(httpsOrigin).optional(),
    /**
     * Extra origins the tribe's images load from, added to the page policy's img-src and to the
     * image optimiser's remote patterns (next.config.mjs).
     */
    imageOrigins: z.array(httpsOrigin).optional()
  })
  .strict();

/**
 * Optional images in `sites/<id>/assets/`, by file name. Codegen copies them to
 * `public/site-assets/<id>/` and records their URLs here (see scripts/generate-site-registry.mjs).
 */
export const SITE_ASSET_FILES = {
  /** The site's logo, shown at the top of the tribe's menu. Square works best. */
  logo: ['logo.svg', 'logo.png', 'logo.webp'],
  /** The browser tab icon, also the manifest's icon. */
  icon: ['icon.svg', 'icon.png'],
  /** The home-screen icon on iOS: a 180 × 180 PNG. */
  appleIcon: ['apple-icon.png']
} as const;
export type SiteAssetKind = keyof typeof SITE_ASSET_FILES;
export type SiteAssets = Partial<Record<SiteAssetKind, string>>;

/** A site as the app uses it: site.json, plus its theme.json and assets when it has them. */
export type SiteConfig = z.infer<typeof siteConfigSchema> & { theme?: SiteTheme; assets?: SiteAssets };

/** What the browser needs to know about the site it is on. */
export type PublicSite = Pick<SiteConfig, 'id' | 'name' | 'daoId' | 'sections' | 'access'> & {
  /** The site's logo as an absolute URL, when it has one. */
  logo?: string;
};

/**
 * `origin` is the site's origin for this request: the logo is handed to the browser as an absolute
 * URL, the form image components and wallets accept.
 */
export function publicSite(site: SiteConfig, origin: URL): PublicSite {
  return {
    id: site.id,
    name: site.name,
    daoId: site.daoId,
    sections: site.sections,
    access: site.access,
    ...(site.assets?.logo ? { logo: new URL(site.assets.logo, origin).href } : {})
  };
}

/** One site as codegen collected it (scripts/generate-site-registry.mjs). */
export type SiteSource = {
  file: string;
  config: unknown;
  /** sites/<id>/theme.json, when the site has one. */
  theme?: { file: string; config: unknown };
  /** URLs of the files codegen copied from sites/<id>/assets/, by kind. */
  assets?: Record<string, string>;
};

/** Checks the asset URLs codegen recorded: known kinds, served from this site's own folder. */
export function parseSiteAssets(file: string, id: string, assets: Record<string, string>): SiteAssets {
  const parsed: SiteAssets = {};
  for (const [kind, url] of Object.entries(assets)) {
    if (!Object.hasOwn(SITE_ASSET_FILES, kind)) throw new Error(`${file}: unknown asset "${kind}".`);
    const names: readonly string[] = SITE_ASSET_FILES[kind as SiteAssetKind];
    const match = /^\/site-assets\/([a-z0-9-]+)\/([a-z-]+\.[a-z]+)(?:\?v=[0-9a-f]+)?$/.exec(url);
    if (!match || match[1] !== id || !names.includes(match[2])) {
      throw new Error(`${file}: asset "${kind}" must be one of ${names.join(', ')} in sites/${id}/assets/.`);
    }
    parsed[kind as SiteAssetKind] = url;
  }
  return parsed;
}

/**
 * The one part of a platform domain sites may use: `<name>.showcase.tribes.build`. Every other name
 * under a platform domain (dev.tribes.build, staging.tribes.build and so on) belongs to the platform.
 */
export const SHOWCASE_SUBDOMAIN = 'showcase';

/**
 * Parses every site and checks that ids and hosts are unique and that no site claims a platform
 * host: one of `platformOrigins`, or any name under it except `*.showcase.<platform domain>`.
 * Throws with the site's file on the first problem, so a bad site.json, theme.json or asset fails
 * codegen and the build, never a request. `parseTheme` is `parseSiteTheme` from theme.ts.
 */
export function parseSiteSources(
  sources: ReadonlyArray<SiteSource>,
  platformOrigins: readonly string[],
  parseTheme: (file: string, config: unknown) => SiteTheme
): SiteConfig[] {
  const sites: SiteConfig[] = [];
  const seenIds = new Map<string, string>();
  const seenHosts = new Map<string, string>();
  const platformHosts = platformOrigins.map((origin) => new URL(origin).hostname);
  const platformProblem = (host: string) => {
    for (const platform of platformHosts) {
      if (host === platform || host === `www.${platform}`) return `"${host}" is the platform's own host`;
      if (host.endsWith(`.${platform}`) && !host.endsWith(`.${SHOWCASE_SUBDOMAIN}.${platform}`)) {
        return `"${host}" is under the platform's domain; sites may use only *.${SHOWCASE_SUBDOMAIN}.${platform}`;
      }
    }
    return null;
  };

  for (const { file, config, theme, assets } of sources) {
    const parsed = siteConfigSchema.safeParse(config);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`);
      throw new Error(`${file}: ${issues.join('; ')}`);
    }
    const site: SiteConfig = parsed.data;
    const folder = file.split('/').at(-2);
    if (folder && folder !== site.id) throw new Error(`${file}: id "${site.id}" must match its folder "${folder}".`);
    if (seenIds.has(site.id)) throw new Error(`${file}: id "${site.id}" is also used by ${seenIds.get(site.id)}.`);
    seenIds.set(site.id, file);
    for (const host of [...site.hosts, ...site.devHosts]) {
      const problem = platformProblem(host);
      if (problem) throw new Error(`${file}: host ${problem}.`);
      if (seenHosts.has(host)) throw new Error(`${file}: host "${host}" is also used by ${seenHosts.get(host)}.`);
      seenHosts.set(host, file);
    }
    if (theme) site.theme = parseTheme(theme.file, theme.config);
    if (assets && Object.keys(assets).length) site.assets = parseSiteAssets(file, site.id, assets);
    sites.push(site);
  }
  return sites;
}

/** The origins sites add to the page policy, the image optimiser and the WalletConnect allowlist. */
export type SiteOrigins = {
  /**
   * Custom domains' own origins (https://tribe.example.org). The page policy loads images from
   * them, the image optimiser accepts their /images and /api/render files, and the WalletConnect
   * project must allow each one.
   */
  domains: string[];
  /** Extra connect-src origins: every site's `connectOrigins`. */
  connect: string[];
  /** Extra img-src origins and image optimiser hosts: every site's `imageOrigins`. */
  images: string[];
};

/**
 * Whether a host is on the platform's domains (tribes.build, its subdomains such as
 * *.showcase.tribes.build, and the old host). Those share the platform's origins.
 */
function onPlatformDomain(host: string, platformOrigins: readonly string[]): boolean {
  return platformOrigins.some((origin) => {
    const platform = new URL(origin).hostname;
    return host === platform || host.endsWith(`.${platform}`);
  });
}

/**
 * The origins sites need beyond the platform's, sorted and without repeats. A host on a platform
 * domain adds nothing of its own: only a custom domain (tribe.example.org) is a new origin.
 * `sites` are parsed sites (parseSiteSources()); every network's sites count, so the lists never
 * depend on the deployment's network.
 */
export function siteOrigins(sites: ReadonlyArray<SiteConfig>, platformOrigins: readonly string[]): SiteOrigins {
  const unique = (values: string[]) => [...new Set(values)].sort();
  return {
    domains: unique(
      sites.flatMap((site) =>
        site.hosts.filter((host) => !onPlatformDomain(host, platformOrigins)).map((host) => `https://${host}`)
      )
    ),
    connect: unique(sites.flatMap((site) => site.connectOrigins ?? [])),
    images: unique(sites.flatMap((site) => site.imageOrigins ?? []))
  };
}

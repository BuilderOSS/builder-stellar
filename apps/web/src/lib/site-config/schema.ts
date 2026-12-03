import { z } from 'zod';

/**
 * A white-label site: one tribe on its own host, with only the sections it uses.
 * Each lives in `sites/<id>/site.json` at the repository root; `scripts/generate-site-registry.mjs`
 * checks them with parseSiteSources() below and collects them into `src/config/sites.generated.ts`
 * at codegen. See docs/WHITE_LABEL_SITES.md.
 *
 * This file imports nothing but zod: the generator runs it directly with Node, so it can't use
 * the app's path aliases.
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
      .default({})
  })
  .strict();

export type SiteConfig = z.infer<typeof siteConfigSchema>;

/** What the browser needs to know about the site it is on. */
export type PublicSite = Pick<SiteConfig, 'id' | 'name' | 'daoId' | 'sections'>;

export function publicSite(site: SiteConfig): PublicSite {
  return { id: site.id, name: site.name, daoId: site.daoId, sections: site.sections };
}

/**
 * The one part of a platform domain sites may use: `<name>.showcase.tribes.build`. Every other name
 * under a platform domain (dev.tribes.build, staging.tribes.build and so on) belongs to the platform.
 */
export const SHOWCASE_SUBDOMAIN = 'showcase';

/**
 * Parses every site and checks that ids and hosts are unique and that no site claims a platform
 * host: one of `platformOrigins`, or any name under it except `*.showcase.<platform domain>`.
 * Throws with the site's file on the first problem, so a bad site.json fails codegen and the
 * build, never a request.
 */
export function parseSiteSources(
  sources: ReadonlyArray<{ file: string; config: unknown }>,
  platformOrigins: readonly string[]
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

  for (const { file, config } of sources) {
    const parsed = siteConfigSchema.safeParse(config);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`);
      throw new Error(`${file}: ${issues.join('; ')}`);
    }
    const site = parsed.data;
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
    sites.push(site);
  }
  return sites;
}

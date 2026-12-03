import { z } from 'zod';

/**
 * A white-label site: one tribe on its own host, with only the sections it uses.
 * Each lives in `sites/<id>/site.json` at the repository root; `scripts/generate-site-registry.mjs`
 * collects them into `src/config/sites.generated.ts` at codegen. See docs/WHITE_LABEL_SITES.md.
 */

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
    network: z.enum(['testnet', 'mainnet', 'local']),
    /**
     * The tribe's Token contract address. Never its slug: a tribe can change its slug by vote, and
     * the site must keep working.
     */
    daoId: contractId,
    /** Public host names that serve this site, such as tribe.example.org. */
    hosts: z.array(hostName).default([]),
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

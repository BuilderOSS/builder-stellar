import type { SiteConfig, SiteSection } from './schema';

/**
 * Members-only sites (`access: 'members-only'` in site.json): who sees the tribe's pages.
 *
 * This decides what the tribe shell draws, nothing more. It is a landing page, not data protection:
 * the API routes and the chain stay public, so anyone can still read the tribe's proposals, treasury,
 * and members there. See docs/WHITE_LABEL_SITES.md.
 */

/** What the shell shows: the page, a short wait while sign-in or membership loads, or the landing page. */
export type SiteAccess = 'open' | 'checking' | 'landing';

/** Tribe paths that stay open to everyone on a members-only site: joining has to be possible. */
const OPEN_SECTIONS = ['claims'];

/** The path inside the tribe: `/claims` for both `/claims` (site host) and `/dao/<id>/claims`. */
export function tribeSubpath(pathname: string): string {
  const match = /^\/dao\/[^/]+(\/.*)?$/.exec(pathname);
  const rest = match ? (match[1] ?? '/') : pathname;
  const trimmed = rest.replace(/\/+$/, '');
  return trimmed || '/';
}

export function isOpenTribePath(pathname: string): boolean {
  const path = tribeSubpath(pathname);
  return OPEN_SECTIONS.some((section) => path === `/${section}` || path.startsWith(`/${section}/`));
}

/** The first path segment of each section's pages, as the tribe menu links them (lib/dao-nav.ts). */
const SECTION_PATHS: Record<string, SiteSection> = {
  proposals: 'vote',
  auctions: 'auction',
  marketplace: 'market',
  treasury: 'treasury',
  members: 'members',
  claims: 'claims'
};

/**
 * The site section a tribe path belongs to, or null for pages every site keeps: Home, Setup, Manage,
 * token pages, and member profiles (`/members/<address>`, linked from activity and proposals).
 */
export function sectionForPath(pathname: string): SiteSection | null {
  const [first, second] = tribeSubpath(pathname).split('/').filter(Boolean);
  const section = first ? SECTION_PATHS[first] : undefined;
  if (!section) return null;
  if (section === 'members' && second) return null;
  return section;
}

/**
 * True when a site turns off the section this path belongs to (`sections.enabled` in site.json), so
 * the shell shows "Page not found" instead of the page. Unset `enabled` shows every section.
 */
export function siteHidesPath(enabled: readonly SiteSection[] | undefined, pathname: string): boolean {
  if (!enabled) return false;
  const section = sectionForPath(pathname);
  return Boolean(section && !enabled.includes(section));
}

export function siteAccess(input: {
  access: SiteConfig['access'] | undefined;
  pathname: string;
  /** True while the browser is still asking the server whether it has a session. */
  sessionLoading: boolean;
  /** The signed-in (SEP-10) address, or null when signed out. */
  address: string | null;
  membershipLoading: boolean;
  isMember: boolean;
  /** The launch admin while the tribe is in Setup: they set it up before anyone holds a membership. */
  canManage: boolean;
}): SiteAccess {
  if (input.access !== 'members-only') return 'open';
  if (isOpenTribePath(input.pathname)) return 'open';
  if (!input.address) return input.sessionLoading ? 'checking' : 'landing';
  if (input.isMember || input.canManage) return 'open';
  return input.membershipLoading ? 'checking' : 'landing';
}

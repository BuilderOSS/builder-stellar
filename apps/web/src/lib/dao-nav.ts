import type { DaoNetworkConfig } from './dao-config';
import { daoRoute } from './dao-routes';
import { SITE_SECTIONS, type SiteSection } from './site-config/schema';

export type DaoNavKey = 'home' | 'vote' | 'auction' | 'market' | 'treasury' | 'members' | 'claims' | 'setup' | 'manage';

export type DaoNavItem = {
  key: DaoNavKey;
  label: string;
  href: string;
  /** Match only the exact path (the DAO home). */
  exact?: boolean;
};

export type DaoNav = {
  /** Bottom tab bar on phones: Home, Vote, slot 3, Treasury (More is added by the shell). */
  tabs: DaoNavItem[];
  /** Everything not in `tabs`, shown in the More sheet on phones. */
  more: DaoNavItem[];
  /** Left rail from md: main destinations in order. */
  rail: DaoNavItem[];
  /** Rail items pinned to the bottom (Manage). */
  railFooter: DaoNavItem[];
  slot3: Extract<DaoNavKey, 'auction' | 'market' | 'members'>;
};

type NavCapabilities = Pick<
  DaoNetworkConfig,
  'auctionContractId' | 'auctionEnabled' | 'marketplaceContractId' | 'marketplaceEnabled' | 'claimsContractId'
> &
  Partial<Pick<DaoNetworkConfig, 'status'>>;

export function hasAuction(config: NavCapabilities) {
  // Every community has an auction contract; it runs auctions only if it launched with them or a
  // vote turned them on (null in setup, where launch decides). Turning them on lives in Manage.
  return Boolean(config.auctionContractId) && config.auctionEnabled !== false;
}

export function hasMarketplace(config: NavCapabilities) {
  return Boolean(config.marketplaceContractId) && config.marketplaceEnabled !== false;
}

/** "a", "a and b", "a, b, and c" (the Oxford comma, as the rest of the app's copy). */
function joinWords(words: string[]): string {
  if (words.length <= 2) return words.join(' and ');
  return `${words.slice(0, -1).join(', ')}, and ${words[words.length - 1]}`;
}

/**
 * What a visitor reads about a tribe still being set up: only the ways to join it that it has
 * (an auction, a market, claim lists), so a tribe without an auction never mentions bidding.
 */
export function pendingTribeDescription(config: NavCapabilities): string {
  const ways: string[] = [];
  if (hasAuction(config)) ways.push('bid in its auction');
  if (hasMarketplace(config)) ways.push('buy a membership on its market');
  if (config.claimsContractId) ways.push('claim a membership with an invitation');
  const when = 'Its founder is finishing setup.';
  return ways.length
    ? `${when} Once it launches you can ${joinWords(ways)} here, and members vote on what it does.`
    : `${when} Once it launches, its members vote on what it does here.`;
}

/**
 * Whether members can sell a token on this tribe's market: it has a marketplace that is on, the
 * tribe has launched, and memberships aren't locked (a locked token refuses member listings) unless
 * the market lists as the tribe's transfer agent behind a resale gate (private sales). Every Sell
 * entry point uses this, so they all hide together.
 */
export function canSellOnMarket(
  config: NavCapabilities & { tokenSettings?: { transfersLocked?: boolean; gatedResale?: boolean } | null }
): boolean {
  return (
    hasMarketplace(config) &&
    config.status === 'operational' &&
    (config.tokenSettings?.transfersLocked !== true || config.tokenSettings?.gatedResale === true)
  );
}

/**
 * Slot 3 of the community tab bar: Auction when the community runs (or can
 * resume) auctions, else Market when its marketplace is enabled, else Members.
 */
export function resolveSlot3(config: NavCapabilities): DaoNav['slot3'] {
  if (hasAuction(config)) return 'auction';
  if (hasMarketplace(config)) return 'market';
  return 'members';
}

/** What a white-label site changes in the menu (sites/<id>/site.json `sections`). */
export type SiteNavOptions = {
  /** Sections the site shows. A section also needs its module on the tribe. Unset: every section. */
  enabled?: readonly SiteSection[];
  labels?: Partial<Record<SiteSection, string>>;
};

export function resolveDaoNav(
  daoId: string,
  config: NavCapabilities,
  { canManage, site }: { canManage: boolean; site?: SiteNavOptions }
): DaoNav {
  const items: Record<DaoNavKey, DaoNavItem> = {
    home: { key: 'home', label: 'Home', href: daoRoute(daoId), exact: true },
    vote: { key: 'vote', label: 'Proposals', href: daoRoute(daoId, 'proposals') },
    auction: { key: 'auction', label: 'Auction', href: daoRoute(daoId, 'auctions') },
    market: { key: 'market', label: 'Market', href: daoRoute(daoId, 'marketplace') },
    treasury: { key: 'treasury', label: 'Treasury', href: daoRoute(daoId, 'treasury') },
    members: { key: 'members', label: 'Members', href: daoRoute(daoId, 'members') },
    claims: { key: 'claims', label: 'Claims', href: daoRoute(daoId, 'claims') },
    setup: { key: 'setup', label: 'Setup', href: daoRoute(daoId, 'setup') },
    manage: { key: 'manage', label: 'Manage', href: daoRoute(daoId, 'admin') }
  };

  for (const [key, label] of Object.entries(site?.labels ?? {}) as [SiteSection, string][]) {
    items[key] = { ...items[key], label };
  }
  // A site can hide sections; it can't show one the tribe doesn't have (the chain decides that).
  const siteShows = (key: DaoNavKey) =>
    !site?.enabled || !(SITE_SECTIONS as readonly string[]).includes(key) || site.enabled.includes(key as SiteSection);
  const onChain = (key: DaoNavKey) => {
    switch (key) {
      case 'auction':
        return hasAuction(config);
      case 'market':
        return hasMarketplace(config);
      case 'claims':
        return Boolean(config.claimsContractId);
      case 'manage':
        return canManage;
      case 'setup':
        // The launch checklist exists only until launch; everyone can see its progress.
        return config.status === 'pending';
      default:
        return true;
    }
  };
  const available = (key: DaoNavKey) => siteShows(key) && onChain(key);

  const slot3 = site?.enabled
    ? ((['auction', 'market', 'members'] as const).find(available) ?? 'members')
    : resolveSlot3(config);
  const tabs = (['home', 'vote', slot3, 'treasury'] as DaoNavKey[]).filter(available).map((key) => items[key]);
  const more = (['setup', 'auction', 'market', 'members', 'claims', 'manage'] as DaoNavKey[])
    .filter((key) => key !== slot3 && available(key))
    .map((key) => items[key]);
  const rail = (['home', 'vote', 'auction', 'market', 'treasury', 'members', 'claims'] as DaoNavKey[])
    .filter(available)
    .map((key) => items[key]);
  const railFooter = (['setup', 'manage'] as DaoNavKey[]).filter(available).map((key) => items[key]);

  return { tabs, more, rail, railFooter, slot3 };
}

/**
 * The single active item for a pathname: exact items match only themselves,
 * others match their path and anything below it; the longest match wins.
 */
export function activeNavKey<T extends { href: string; exact?: boolean }>(pathname: string, items: T[]): T | undefined {
  let best: T | undefined;
  for (const item of items) {
    const href = decodeURIComponent(item.href);
    const path = decodeURIComponent(pathname);
    const matches = item.exact ? path === href : path === href || path.startsWith(`${href}/`);
    if (matches && (!best || href.length > decodeURIComponent(best.href).length)) best = item;
  }
  return best;
}

/**
 * A visitor without a membership on a members-only site: only Home (the landing page) and claims.
 * With two items left, both are tabs on phones, so joining is never behind More.
 */
export function membersOnlyNav(nav: DaoNav): DaoNav {
  const keep = (item: DaoNavItem) => item.key === 'home' || item.key === 'claims';
  const open = [...nav.tabs, ...nav.more].filter(keep);
  return {
    ...nav,
    tabs: open,
    rail: nav.rail.filter(keep),
    railFooter: nav.railFooter.filter(keep),
    more: []
  };
}

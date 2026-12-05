'use client';

import type { LucideIcon } from 'lucide-react';
import {
  BookOpen,
  Gavel,
  House,
  Landmark,
  MoreHorizontal,
  Rocket,
  Settings,
  Store,
  Ticket,
  Users,
  Vote
} from 'lucide-react';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { css } from 'styled-system/css';

import { DaoContractList } from '@/components/dao-contract-list';
import { Disclosure, ListRow, Sheet } from '@/components/ui';
import { useDaoContext } from '@/contexts/dao-context';
import { useSite } from '@/contexts/site-context';
import { useChainMembership } from '@/hooks/use-chain-membership';
import { useCloseOnNavigate } from '@/hooks/use-close-on-navigate';
import { useDaoMembership } from '@/hooks/use-dao-membership';
import { useAuthSession } from '@/lib/auth/client';
import { activeNavKey, type DaoNavItem, type DaoNavKey, membersOnlyNav, resolveDaoNav } from '@/lib/dao-nav';
import { canonicalDaoUrl, daoRoute } from '@/lib/dao-routes';
import { docsHref } from '@/lib/site';
import { chainCheckNeeded, siteAccess, siteHidesPath } from '@/lib/site-config/access';
import { selectHasDraft, useProposalComposerStore } from '@/stores/proposal-composer-store';

import { DaoSwitcher, SiteMark } from './dao-switcher';
import {
  MembersOnlyChecking,
  MembersOnlyLanding,
  MembersOnlyUnavailable,
  SiteSectionNotFound
} from './members-only-landing';
import { GUIDES_NAV_ITEM, NavRail, type ShellNavItem, TabBar } from './nav';
import { ShellFrame } from './shell-frame';
import { ThemeMenu } from './theme-menu';
import { WalletButton } from './wallet-button';
import { YouSheet } from './you-sheet';

const ICONS: Record<DaoNavKey, LucideIcon> = {
  home: House,
  vote: Vote,
  auction: Gavel,
  market: Store,
  treasury: Landmark,
  members: Users,
  claims: Ticket,
  setup: Rocket,
  manage: Settings
};

const MORE_META: Partial<Record<DaoNavKey, string>> = {
  auction: 'Bid on new tokens',
  market: 'Buy and sell tokens',
  members: 'Who holds tokens and votes',
  claims: 'Claim tokens set aside for you',
  manage: 'Settings, roles and setup'
};

const moreList = css({ display: 'grid', listStyle: 'none', m: '0', p: '0' });
const moreIcon = css({
  display: 'grid',
  placeItems: 'center',
  width: '10',
  height: '10',
  borderRadius: 'control',
  bg: 'hover',
  color: 'ink.muted',
  '& svg': { width: '5', height: '5' }
});

function toShellItem(item: DaoNavItem, badge?: boolean): ShellNavItem {
  return { ...item, icon: ICONS[item.key], badge };
}

/** Tribe Builder inside a tribe: Home, Vote, slot 3, Treasury, More. */
export function DaoShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { daoId, routeId, daoConfig } = useDaoContext();
  const site = useSite();
  const membership = useDaoMembership(daoConfig);
  const authSession = useAuthSession();
  const hasDraft = useProposalComposerStore(selectHasDraft(membership.address || null, daoId));
  const [youOpen, setYouOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  useCloseOnNavigate(() => setMoreOpen(false));

  // Links always use the canonical id (claimed slug, else address). If the community was opened by
  // another id, swap the address bar in place: no navigation, refetch, scroll jump or extra history entry.
  useEffect(() => {
    const next = canonicalDaoUrl(window.location, routeId);
    if (next) window.history.replaceState(null, '', next);
  }, [pathname, routeId]);
  // Match tabs against the canonical path, so the active tab is right even before the swap lands.
  const canonicalPath = canonicalDaoUrl({ pathname }, routeId) ?? pathname;
  const fullNav = useMemo(
    () => resolveDaoNav(routeId, daoConfig, { canManage: membership.canManage, site: site?.sections }),
    [daoConfig, routeId, membership.canManage, site]
  );
  // Members-only sites: visitors without a membership see a landing page, with claims left open so an
  // invitation still works. This hides pages, not data (see lib/site-config/access.ts). When the index
  // doesn't count the wallet, the token balance is read on chain before the landing page shows.
  const accessInput = {
    access: site?.access,
    pathname: canonicalPath,
    sessionLoading: authSession.isLoading,
    address: membership.address || null,
    membershipLoading: membership.isLoading,
    isMember: membership.isMember,
    canManage: membership.canManage
  };
  // The menu follows who you are, not which page you're on: a visitor on the open claims page keeps
  // the visitor's menu, so it asks the question the tribe's home page would.
  const memberInput = { ...accessInput, pathname: '/' };
  const chainMembership = useChainMembership(daoConfig, accessInput.address, chainCheckNeeded(memberInput));
  const chain = {
    holdsToken: chainMembership.holdsToken,
    loading: chainMembership.isLoading,
    error: Boolean(chainMembership.error)
  };
  const access = siteAccess({ ...accessInput, chain });
  const memberAccess = siteAccess({ ...memberInput, chain });
  const retryMembership = () => {
    void membership.refresh();
    void chainMembership.refresh();
  };
  // The menu shrinks only for a confirmed visitor, never while sign-in or membership loads.
  const gated = memberAccess === 'landing';
  const nav = useMemo(() => (gated ? membersOnlyNav(fullNav) : fullNav), [fullNav, gated]);
  // A section the site turns off is not just out of the menu: its pages are "Page not found", even when
  // the activity feed or a card links there.
  const hidden = siteHidesPath(site?.sections.enabled, canonicalPath);
  const claimsItem = fullNav.rail.concat(fullNav.more).find((item) => item.key === 'claims') ?? null;
  const decorate = (item: DaoNavItem) => toShellItem(item, item.key === 'vote' && hasDraft);
  const tabs = nav.tabs.map(decorate);
  const rail = nav.rail.map(decorate);
  const railFooter = nav.railFooter.map(decorate);
  const allItems = [...rail, ...railFooter];
  const active = activeNavKey(canonicalPath, allItems)?.key;
  const moreActive = nav.more.some((item) => item.key === active);
  const name = daoConfig.tokenName || 'Tribe';

  return (
    <ShellFrame
      rail={
        <NavRail
          label={`${name} sections`}
          items={rail}
          brand={
            site ? { name: site.name, seed: daoConfig.tokenContractId, image: site.logo ?? daoConfig.image } : undefined
          }
          footerItems={site ? railFooter : [...railFooter, GUIDES_NAV_ITEM]}
          activeKey={active}
        />
      }
      topStart={
        site ? (
          <SiteMark name={name} image={site.logo ?? daoConfig.image} seed={daoConfig.tokenContractId} />
        ) : (
          <DaoSwitcher current={{ id: daoId, name, image: daoConfig.image, seed: daoConfig.tokenContractId }} />
        )
      }
      topEnd={
        <>
          <ThemeMenu />
          <WalletButton onOpenYou={() => setYouOpen(true)} />
        </>
      }
      tabBar={
        <TabBar
          label={`${name} sections`}
          items={tabs}
          activeKey={active}
          extra={{ label: 'More', icon: MoreHorizontal, onClick: () => setMoreOpen(true), active: moreActive }}
        />
      }
      overlays={
        <>
          <YouSheet open={youOpen} onOpenChange={setYouOpen} />
          <Sheet open={moreOpen} onOpenChange={setMoreOpen} title={name} description="More in this tribe">
            <ul className={moreList}>
              {nav.more.map((item) => {
                const Icon = ICONS[item.key];
                return (
                  <ListRow
                    key={item.key}
                    as="li"
                    href={item.href}
                    media={
                      <span className={moreIcon}>
                        <Icon aria-hidden="true" />
                      </span>
                    }
                    title={item.label}
                    meta={MORE_META[item.key]}
                  />
                );
              })}
              {site ? null : (
                <ListRow
                  as="li"
                  href={docsHref()}
                  external
                  media={
                    <span className={moreIcon}>
                      <BookOpen aria-hidden="true" />
                    </span>
                  }
                  title="Guides"
                  meta="How everything works, step by step"
                />
              )}
            </ul>
            <div className={css({ mt: '4' })}>
              <Disclosure title="Contracts">
                <DaoContractList config={daoConfig} compact />
              </Disclosure>
            </div>
          </Sheet>
        </>
      }
    >
      {hidden ? (
        <SiteSectionNotFound homeHref={daoRoute(routeId)} />
      ) : access === 'open' ? (
        children
      ) : access === 'checking' ? (
        <MembersOnlyChecking />
      ) : access === 'unavailable' ? (
        <MembersOnlyUnavailable onRetry={retryMembership} />
      ) : (
        <MembersOnlyLanding
          name={name}
          image={site?.logo ?? daoConfig.image}
          seed={daoConfig.tokenContractId}
          claims={claimsItem ? { href: claimsItem.href, label: claimsItem.label } : null}
        />
      )}
    </ShellFrame>
  );
}

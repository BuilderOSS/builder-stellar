import type { Route } from 'next';

import type { AttentionItem } from './attention';

export type PlatformSectionKey = 'overview' | AttentionItem['section'] | 'feedback';

export type PlatformSection = {
  key: PlatformSectionKey;
  label: string;
  href: Route;
  /** One line for the phone picker. */
  meta: string;
  /** Matches only its own path, not the pages under it. */
  exact?: boolean;
  /** Shown only to the platform admin. */
  adminOnly?: boolean;
};

/** The Platform pages, in nav order. */
export const PLATFORM_SECTIONS: readonly PlatformSection[] = [
  { key: 'overview', label: 'Overview', href: '/platform', exact: true, meta: 'What needs attention' },
  {
    key: 'storage',
    label: 'Shared storage',
    href: '/platform/storage' as Route,
    meta: 'The code and records every tribe uses'
  },
  { key: 'tribes', label: 'Tribes', href: '/platform/tribes' as Route, meta: 'Each tribe’s own storage' },
  { key: 'registry', label: 'Registry', href: '/platform/registry' as Route, meta: 'Every registered version' },
  {
    key: 'factory',
    label: 'Factory and admin',
    href: '/platform/factory' as Route,
    meta: 'New tribes, the upgrade notice and the admin'
  },
  {
    key: 'feedback',
    label: 'Flag it inbox',
    href: '/platform/feedback' as Route,
    meta: 'What testers flagged',
    adminOnly: true
  }
];

export function platformHref(section: PlatformSectionKey): Route {
  return PLATFORM_SECTIONS.find((item) => item.key === section)!.href;
}

/** How many attention items point at a section, and the worst tone among them. */
export function sectionAttention(items: readonly AttentionItem[], section: PlatformSectionKey) {
  const mine = items.filter((item) => item.section === section);
  if (!mine.length) return null;
  return {
    count: mine.reduce((sum, item) => sum + (item.count ?? 1), 0),
    tone: mine.some((item) => item.tone === 'danger') ? 'danger' : 'warning'
  } as const;
}

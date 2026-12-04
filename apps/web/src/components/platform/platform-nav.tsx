'use client';

import { ChevronDown } from 'lucide-react';
import NextLink from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { css, sva } from 'styled-system/css';

import { Badge, Button, ListRow, Sheet } from '@/components/ui';
import { useCloseOnNavigate } from '@/hooks/use-close-on-navigate';
import { activeNavKey } from '@/lib/dao-nav';
import { useFeedbackAccess } from '@/lib/feedback/client';
import { PLATFORM_SECTIONS, type PlatformSectionKey, sectionAttention } from '@/lib/platform/sections';

import { usePlatformData } from './platform-data';

// The same side list as a tribe's Manage pages, so operators move around the same way.
const nav = sva({
  slots: ['root', 'list', 'link'],
  base: {
    root: {
      display: { base: 'none', lg: 'grid' },
      alignContent: 'start',
      position: 'sticky',
      top: '20'
    },
    list: { display: 'grid', gap: '0.5', listStyle: 'none', m: '0', p: '0' },
    link: {
      display: 'flex',
      alignItems: 'center',
      gap: '2',
      minH: '10',
      px: '3',
      borderRadius: 'control',
      textStyle: 'body',
      color: 'ink.muted',
      textDecoration: 'none',
      transitionProperty: 'background-color, color',
      transitionDuration: 'fast',
      '@media (hover: hover) and (pointer: fine)': { _hover: { bg: 'hover', color: 'ink' } },
      '&[aria-current=page]': { bg: 'signal.wash', color: 'signal', fontWeight: '600' },
      _focusVisible: { outline: '2px solid', outlineColor: 'signal', outlineOffset: '-2px' }
    }
  }
});

const count = css({ ml: 'auto' });
const mobileTrigger = css({ display: { base: 'flex', lg: 'none' } });
const sheetList = css({ listStyle: 'none', m: '0', p: '0' });

/**
 * The Platform pages in one list: a sticky side list on wide screens, a picker in a sheet on
 * phones. A section with something to look at carries a count, coloured by the worst of it.
 */
export function PlatformNav() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useCloseOnNavigate(() => setOpen(false));
  const { address, attention } = usePlatformData();
  const feedback = useFeedbackAccess(address);
  const items = PLATFORM_SECTIONS.filter((item) => !item.adminOnly || feedback.admin);
  const active = activeNavKey(pathname, [...items]);
  const classes = nav();

  const badge = (key: PlatformSectionKey) => {
    const flagged = key === 'overview' ? null : sectionAttention(attention, key);
    return flagged ? (
      <Badge tone={flagged.tone} className={count}>
        {flagged.count}
        <span className="sr-only"> {flagged.count === 1 ? 'needs' : 'need'} attention</span>
      </Badge>
    ) : null;
  };

  return (
    <>
      <nav className={classes.root} aria-label="Platform sections">
        <ul className={classes.list}>
          {items.map((item) => (
            <li key={item.key}>
              <NextLink
                href={item.href}
                className={classes.link}
                aria-current={active?.key === item.key ? 'page' : undefined}
              >
                {item.label}
                {badge(item.key)}
              </NextLink>
            </li>
          ))}
        </ul>
      </nav>

      <div className={mobileTrigger}>
        <Button variant="secondary" block onClick={() => setOpen(true)} aria-haspopup="dialog">
          {active?.label ?? 'Overview'}
          <ChevronDown aria-hidden="true" />
        </Button>
      </div>
      <Sheet open={open} onOpenChange={setOpen} title="Platform">
        <ul className={sheetList}>
          {items.map((item) => (
            <ListRow
              key={item.key}
              as="li"
              href={item.href}
              title={item.label}
              meta={item.meta}
              trailing={badge(item.key)}
            />
          ))}
        </ul>
      </Sheet>
    </>
  );
}

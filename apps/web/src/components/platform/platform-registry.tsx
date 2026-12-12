'use client';

import type { ReactNode } from 'react';
import { css } from 'styled-system/css';

import { Address, Card, Chip, EmptyState, ListRow } from '@/components/ui';
import { groupImplementations, type PlatformState, type RegistryImplementation } from '@/lib/platform/registry';

import { inlineAddress, listCard, muted } from './styles';

const stack = css({ display: 'grid', gap: '4' });
const toolbar = css({ display: 'flex', justifyContent: 'flex-end' });
const groupHead = css({
  display: 'flex',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  flexWrap: 'wrap',
  gap: '1',
  px: '1',
  pt: '2.5',
  pb: '1'
});
const groupTitle = css({ textStyle: 'heading', fontSize: '1.0625rem', color: 'ink', m: '0' });
const chips = css({ display: 'flex', gap: '1.5', flexWrap: 'wrap', alignItems: 'center' });
const metaLine = css({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '1.5' });
const trailing = css({ display: 'flex', gap: '2', alignItems: 'center' });

// The Manager is the one module tribes don't run: it runs Tribe Builder itself.
const MANAGER = 'Manager';

function rowChips(row: RegistryImplementation) {
  return (
    <>
      {row.revoked ? <Chip tone="danger">Revoked</Chip> : null}
      {row.current ? <Chip tone="success">New tribes get this</Chip> : null}
      {row.running ? <Chip tone="success">Running</Chip> : null}
      {row.latest ? <Chip tone="live">Latest</Chip> : null}
    </>
  );
}

/** "New tribes get 0.4.0", "Tribe Builder runs 0.4.0": what the module is on now, in one line. */
function groupSummary(name: string, rows: RegistryImplementation[]) {
  const versions = `${rows.length} ${rows.length === 1 ? 'version' : 'versions'}`;
  if (name === MANAGER) {
    const running = rows.find((row) => row.running);
    return running ? `Tribe Builder runs ${running.version} · ${versions}` : versions;
  }
  const current = rows.find((row) => row.current);
  return current ? `New tribes get ${current.version} · ${versions}` : versions;
}

function usage(name: string, row: RegistryImplementation) {
  if (name === MANAGER) return null;
  return row.usedBy ? `run by ${row.usedBy} ${row.usedBy === 1 ? 'module' : 'modules'}` : 'not run by any tribe';
}

/**
 * The implementation registry: one card per module, newest version first, one line per version
 * with its code hash next to its copy button. `rowActions` adds the admin's menu to each row;
 * without it the list is read-only.
 */
export function PlatformRegistry({
  state,
  action,
  rowActions
}: {
  state: PlatformState;
  action?: ReactNode;
  rowActions?: (row: RegistryImplementation) => ReactNode;
}) {
  const grouped = groupImplementations(state.implementations);
  return (
    <div className={stack}>
      {action ? <div className={toolbar}>{action}</div> : null}
      {grouped.length ? (
        grouped.map((group) => (
          <section key={group.name} aria-labelledby={`registry-${group.name}`}>
            <Card className={listCard}>
              <div className={groupHead}>
                <h2 className={groupTitle} id={`registry-${group.name}`}>
                  {group.name}
                </h2>
                <p className={muted}>{groupSummary(group.name, group.rows)}</p>
              </div>
              {group.rows.map((row) => {
                const used = usage(group.name, row);
                return (
                  <ListRow
                    key={row.hash}
                    wrap
                    title={
                      <span className={chips}>
                        {row.version}
                        {rowChips(row)}
                      </span>
                    }
                    meta={
                      <span className={metaLine}>
                        <span>Code</span>
                        <span className={inlineAddress}>
                          <Address value={row.hash} compact explorerUrl="" copyLabel="Copy code hash" />
                        </span>
                        {used ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{used}</span>
                          </>
                        ) : null}
                      </span>
                    }
                    trailing={rowActions ? <span className={trailing}>{rowActions(row)}</span> : null}
                  />
                );
              })}
            </Card>
          </section>
        ))
      ) : (
        <EmptyState title="No registered versions found">
          The registry list comes from the index; check it is running.
        </EmptyState>
      )}
    </div>
  );
}

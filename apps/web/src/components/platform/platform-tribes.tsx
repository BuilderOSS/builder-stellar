'use client';

import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { css } from 'styled-system/css';

import {
  Button,
  Callout,
  Card,
  Chip,
  Crest,
  EmptyState,
  ListRow,
  ProgressBar,
  SearchInput,
  SegmentedControl,
  Skeleton
} from '@/components/ui';
import { CLASS_LABELS } from '@/lib/chain-reads/renewal';
import { daoAdminRoute, daoRouteId } from '@/lib/dao-routes';
import { formatDateTime } from '@/lib/dates';
import {
  needsRenewal,
  rowsInCheckOrder,
  sortTribeRows,
  type TribeRow,
  type usePlatformTribes
} from '@/lib/platform/tribes';
import type { TtlStatus } from '@/lib/ttl-expiry';

import { whenLedger } from './format';
import { listCard, muted, spinning } from './styles';

const stack = css({ display: 'grid', gap: '4' });
const controls = css({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '3' });
const search = css({ flex: '1 1 16rem', minW: '0' });
const progress = css({ display: 'grid', gap: '2' });
// Sized like a real row, so rows fill in without shifting the page.
const rowSkeleton = css({ height: '14', borderRadius: 'control' });

type Filter = 'attention' | 'all';

export const TRIBE_STATUS: Record<TtlStatus, { label: string; tone: 'success' | 'warning' | 'danger' }> = {
  healthy: { label: 'Healthy', tone: 'success' },
  soon: { label: 'Renew soon', tone: 'warning' },
  critical: { label: 'Expiring soon', tone: 'danger' },
  expired: { label: 'Expired', tone: 'danger' }
};

function Row({ row, onRetry }: { row: TribeRow; onRetry: () => void }) {
  const { tribe } = row;
  const media = <Crest name={tribe.name} seed={tribe.daoId} size="sm" />;
  const title = tribe.status === 'pending' ? `${tribe.name} · in setup` : tribe.name;
  if (row.state === 'loading') {
    // Only a retried row: during the first pass, unchecked rows aren't listed.
    return (
      <ListRow
        media={media}
        title={title}
        meta="Checking storage…"
        trailing={<Skeleton className={css({ width: '20', height: '6', borderRadius: 'full' })} />}
      />
    );
  }
  if (row.state === 'error') {
    return (
      <ListRow
        media={media}
        title={title}
        meta={`Couldn't read its storage: ${row.error}`}
        wrap
        trailing={
          <Button variant="ghost" size="sm" onClick={onRetry}>
            Retry
          </Button>
        }
      />
    );
  }
  const { health } = row;
  const meta = health.bootstrap
    ? 'Its contracts were archived. Restore them from its Renewal tab.'
    : health.earliestLiveUntil !== null && health.earliestClass
      ? // Archived items come first: they are why a tribe reads Expired while its next date is ahead.
        `${health.missing ? `${health.missing} archived. ` : ''}Next to expire: ${CLASS_LABELS[health.earliestClass].toLowerCase()}, about ${whenLedger(health.earliestLiveUntil, health.latestLedger)}`
      : 'Nothing to date';
  return (
    <ListRow
      media={media}
      title={title}
      meta={meta}
      href={daoAdminRoute(daoRouteId(tribe), '/renewal')}
      trailing={<Chip tone={TRIBE_STATUS[health.status].tone}>{TRIBE_STATUS[health.status].label}</Chip>}
    />
  );
}

/**
 * Every tribe's storage, each linking to its own Renewal tab. It opens on the tribes that need
 * renewal. During the first pass of checks, finished rows only ever join the end of the list, so
 * nothing on screen moves; once every check is in, the list sorts worst first.
 */
export function PlatformTribes({ tribes }: { tribes: ReturnType<typeof usePlatformTribes> }) {
  const [filter, setFilter] = useState<Filter>('attention');
  const [query, setQuery] = useState('');
  const busy = tribes.rows !== null && !tribes.settled;
  const ordered = tribes.rows ? (busy ? rowsInCheckOrder(tribes.rows) : sortTribeRows(tribes.rows)) : null;
  const flaggedCount = tribes.rows?.filter(needsRenewal).length ?? 0;
  const needle = query.trim().toLowerCase();
  const shown = ordered
    ?.filter((row) => filter === 'all' || row.state === 'loading' || needsRenewal(row))
    .filter((row) => !needle || row.tribe.name.toLowerCase().includes(needle));

  const empty = needle
    ? { title: `No tribe matches “${query.trim()}”`, body: 'Check the spelling, or search all tribes.' }
    : filter === 'attention'
      ? busy
        ? { title: 'Nothing to renew so far', body: 'Tribes that need renewal appear here as they are checked.' }
        : { title: 'No tribe needs renewal', body: 'Every tribe’s storage is healthy.' }
      : { title: 'No tribes yet', body: undefined };

  return (
    <div className={stack}>
      <div className={controls}>
        <div className={search}>
          <SearchInput
            label="Search tribes"
            placeholder="Search tribes"
            value={query}
            onValueChange={setQuery}
            autoComplete="off"
          />
        </div>
        <SegmentedControl
          label="Show"
          id="platform-tribes-filter"
          value={filter}
          onValueChange={(value) => setFilter(value as Filter)}
          options={[
            { value: 'attention', label: `Needs renewal (${flaggedCount})` },
            { value: 'all', label: `All (${tribes.total})` }
          ]}
        />
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void tribes.refresh()}>
          <RefreshCw aria-hidden="true" className={busy ? spinning : undefined} />
          {busy ? 'Checking…' : 'Check again'}
        </Button>
      </div>
      {!busy && tribes.checkedAt !== null ? (
        // The oldest result shown: the server reuses a check for a few minutes; Check again reads afresh.
        <p className={muted}>Checked {formatDateTime(new Date(tribes.checkedAt))}</p>
      ) : null}

      {busy ? (
        <div className={progress}>
          <p className={muted} aria-live="polite">
            Checking storage: {tribes.checked} of {tribes.total} tribes
          </p>
          <ProgressBar value={tribes.checked} max={tribes.total} label="Tribes checked" />
        </div>
      ) : null}

      {tribes.listError ? (
        <Callout variant="error" title="The tribe list didn't load" description={tribes.listError} />
      ) : null}

      {shown === undefined ? (
        <Card className={listCard}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className={rowSkeleton} />
          ))}
        </Card>
      ) : shown.length ? (
        <Card className={listCard}>
          {shown.map((row) => (
            <Row key={row.tribe.daoId} row={row} onRetry={() => tribes.retry(row.tribe)} />
          ))}
        </Card>
      ) : (
        <EmptyState
          title={empty.title}
          action={
            filter === 'attention' && !busy ? (
              <Button variant="secondary" size="sm" onClick={() => setFilter('all')}>
                Show all tribes
              </Button>
            ) : needle ? (
              <Button variant="secondary" size="sm" onClick={() => setQuery('')}>
                Clear search
              </Button>
            ) : undefined
          }
        >
          {empty.body}
        </EmptyState>
      )}
    </div>
  );
}

'use client';

import NextLink from 'next/link';
import type { ReactNode } from 'react';
import { css, cx } from 'styled-system/css';
import { card } from 'styled-system/recipes';

import { PageSection } from '@/components/page-section';
import { Card, Chip, Disclosure, ListRow, Section, Skeleton } from '@/components/ui';
import { groupImplementations } from '@/lib/platform/registry';
import { platformHref, type PlatformSectionKey } from '@/lib/platform/sections';
import { needsRenewal } from '@/lib/platform/tribes';

import { FeedbackCallout } from './feedback-callout';
import { ledgerSpan, whenLedger } from './format';
import { usePlatformData } from './platform-data';
import { RegistryError } from './platform-pages';
import { PLATFORM_STATUS } from './platform-storage';
import { listCard } from './styles';

type Tone = 'success' | 'warning' | 'danger' | 'neutral';

const tiles = css({
  display: 'grid',
  gap: '3',
  gridTemplateColumns: { base: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }
});
const tile = css({
  display: 'grid',
  alignContent: 'start',
  gap: '2',
  minW: '0',
  textDecoration: 'none',
  // The press feedback every pressable has (DESIGN.md Motion).
  transitionProperty: 'background-color, scale',
  transitionDuration: 'press',
  transitionTimingFunction: 'out',
  _active: { scale: '0.96' },
  '@media (prefers-reduced-motion: reduce)': { _active: { scale: '1' } },
  '@media (hover: hover) and (pointer: fine)': { _hover: { bg: 'raised' } },
  _focusVisible: { outline: '2px solid', outlineColor: 'signal', outlineOffset: '2px' }
});
const tileHead = css({ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '2' });
const tileLabel = css({ textStyle: 'label', color: 'ink', m: '0' });
const tileDetail = css({ textStyle: 'caption', color: 'ink.muted', m: '0' });
const errorList = css({ m: '0', pl: '5', display: 'grid', gap: '1', textStyle: 'mono', fontSize: '0.8125rem' });

/** One area of the platform: its name, one status and one line, linking to its page. */
function StatusTile({
  section,
  label,
  status,
  detail
}: {
  section: PlatformSectionKey;
  label: string;
  status: { tone: Tone; text: string } | null;
  detail: ReactNode;
}) {
  return (
    <NextLink href={platformHref(section)} className={cx(card(), tile)}>
      <span className={tileHead}>
        <span className={tileLabel}>{label}</span>
        {status ? <Chip tone={status.tone}>{status.text}</Chip> : null}
      </span>
      <span className={tileDetail}>{detail}</span>
    </NextLink>
  );
}

const loadingDetail = <Skeleton className={css({ height: '4', width: '32', borderRadius: 'full' })} />;
const STORAGE_RANK = { expired: 0, critical: 1, soon: 2, healthy: 3 } as const;

function StatusTiles() {
  const { state, storage, storageSummary, tribes, pendingManagerUpgrade } = usePlatformData();

  // Shared storage: the worst class, and the first thing to expire.
  let storageStatus: { tone: Tone; text: string } | null = null;
  let storageDetail: ReactNode = loadingDetail;
  if (storageSummary && storage.data) {
    const statuses = storageSummary.map((s) => (s.status === 'unknown' ? 'expired' : s.status));
    const worst = statuses.sort((a, b) => STORAGE_RANK[a] - STORAGE_RANK[b])[0] ?? 'healthy';
    storageStatus = { tone: PLATFORM_STATUS[worst].tone, text: PLATFORM_STATUS[worst].label };
    const first = Math.min(
      ...storageSummary.map((s) => s.earliestLiveUntil ?? Number.POSITIVE_INFINITY),
      Number.POSITIVE_INFINITY
    );
    storageDetail = Number.isFinite(first)
      ? `First expires about ${whenLedger(first, storage.data.inventory.latestLedger)}`
      : 'Nothing to renew';
  } else if (storage.error || state.error) {
    storageDetail = "Couldn't be read.";
  }

  // Tribes: how many need renewal, once every check is in.
  let tribesStatus: { tone: Tone; text: string } | null = null;
  let tribesDetail: ReactNode = loadingDetail;
  if (tribes.listError) {
    tribesDetail = "The tribe list didn't load.";
  } else if (tribes.rows) {
    const busy = !tribes.settled;
    const flagged = tribes.rows.filter(needsRenewal);
    const urgent = flagged.some(
      (r) => r.state === 'ready' && (r.health.status === 'critical' || r.health.status === 'expired')
    );
    tribesStatus = busy
      ? { tone: 'neutral', text: 'Checking' }
      : tribes.total === 0
        ? null
        : flagged.length
          ? { tone: urgent ? 'danger' : 'warning', text: `${flagged.length} to renew` }
          : { tone: 'success', text: 'All healthy' };
    tribesDetail = busy
      ? `Checked ${tribes.checked} of ${tribes.total}`
      : tribes.total === 0
        ? 'No tribes yet'
        : `${tribes.total} ${tribes.total === 1 ? 'tribe' : 'tribes'}`;
  }

  // Registry: what is registered.
  let registryDetail: ReactNode = loadingDetail;
  let registryStatus: { tone: Tone; text: string } | null = null;
  // Factory: open or paused, and the upgrade notice.
  let factoryStatus: { tone: Tone; text: string } | null = null;
  let factoryDetail: ReactNode = loadingDetail;
  if (state.data) {
    const modules = groupImplementations(state.data.implementations).length;
    const versions = state.data.implementations.length;
    const revoked = state.data.implementations.filter((row) => row.revoked).length;
    registryDetail = `${versions} ${versions === 1 ? 'version' : 'versions'} across ${modules} ${modules === 1 ? 'module' : 'modules'}`;
    registryStatus = revoked ? { tone: 'neutral', text: `${revoked} revoked` } : null;

    const paused = state.data.factoryPaused;
    factoryStatus =
      paused === null ? null : paused ? { tone: 'danger', text: 'Paused' } : { tone: 'success', text: 'Open' };
    if (pendingManagerUpgrade) {
      factoryStatus = { tone: 'warning', text: 'Upgrade pending' };
      factoryDetail = pendingManagerUpgrade;
    } else {
      factoryDetail = [
        state.data.managerVersion ? `Tribe Builder ${state.data.managerVersion}` : null,
        state.data.upgradeDelay !== null ? `upgrade notice ${ledgerSpan(state.data.upgradeDelay)}` : null
      ]
        .filter(Boolean)
        .join(' · ');
    }
  } else if (state.error) {
    registryDetail = "Couldn't be read.";
    factoryDetail = "Couldn't be read.";
  }

  return (
    <section className={tiles} aria-label="Platform status">
      <StatusTile section="storage" label="Shared storage" status={storageStatus} detail={storageDetail} />
      <StatusTile section="tribes" label="Tribes" status={tribesStatus} detail={tribesDetail} />
      <StatusTile section="registry" label="Registry" status={registryStatus} detail={registryDetail} />
      <StatusTile section="factory" label="Factory and admin" status={factoryStatus} detail={factoryDetail} />
    </section>
  );
}

/**
 * The Platform overview: one status per area, each linking to its page, then what needs attention
 * and the Flag it summary. Anyone can read it; actions live on each area's page.
 */
export function PlatformOverview() {
  const { address, admin, attention, allLoaded, state } = usePlatformData();

  return (
    <PageSection
      guide="guides/platform/operators"
      title="Platform"
      description={
        admin
          ? 'Tribe Builder’s shared contracts, registry and storage.'
          : 'Tribe Builder’s shared contracts, registry and storage. Read only: changes need the platform admin wallet.'
      }
      actions={allLoaded && attention.length === 0 ? <Chip tone="success">Nothing needs attention</Chip> : null}
    >
      <RegistryError />

      <StatusTiles />

      {attention.length ? (
        <Section id="attention" title="Needs attention">
          <Card className={listCard}>
            {attention.map((item) => (
              <ListRow
                key={item.id}
                title={item.title}
                meta={item.detail}
                href={platformHref(item.section)}
                trailing={<Chip tone={item.tone}>{item.tone === 'danger' ? 'Now' : 'Soon'}</Chip>}
              />
            ))}
          </Card>
        </Section>
      ) : null}

      <FeedbackCallout address={address} />

      {state.data?.errors.length ? (
        <Disclosure title={`Reads that failed (${state.data.errors.length})`}>
          <ul className={errorList}>
            {state.data.errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </PageSection>
  );
}

'use client';

import { Camera, MousePointerClick } from 'lucide-react';
import type { Route } from 'next';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { css } from 'styled-system/css';

import { PageSection } from '@/components/page-section';
import { Badge, Button, Callout, EmptyState, ListRow, Section, Skeleton } from '@/components/ui';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useInbox } from '@/lib/feedback/client';
import { FEEDBACK_KINDS, FEEDBACK_STATUSES, type FeedbackKind, type FeedbackStatus } from '@/lib/feedback/contract';
import { STATUS_TONE, when } from '@/lib/feedback/format';
import { firstLine, KIND_LABEL, shortAddress, STATUS_LABEL } from '@/lib/feedback/rules';

import { FeedbackReportSheet } from './feedback-report-sheet';
import { FeedbackTesters } from './feedback-testers';

const filters = css({ display: 'flex', flexDirection: 'column', gap: '2', overflowX: 'auto' });
const counts = css({ display: 'inline-flex', alignItems: 'center', gap: '1', color: 'ink.muted', textStyle: 'micro' });
const icon = css({ width: '3.5', height: '3.5' });

const ALL = 'all';

/**
 * The platform admin's Flag it inbox: every flag on this site, newest first, filtered by status
 * and kind, with each one opening in a sheet to triage. The tester list is below it.
 */
export function FeedbackInbox({ admin }: { admin: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const openId = params.get('open');
  // A deep link to one flag shows every status, so that flag is in the list too.
  const [status, setStatus] = useState<FeedbackStatus | typeof ALL>(openId ? ALL : 'new');
  const [kind, setKind] = useState<FeedbackKind | typeof ALL>(ALL);
  const inbox = useInbox(status === ALL ? null : status, kind === ALL ? null : kind);

  const open = (id: string | null) =>
    router.replace((id ? `${pathname}?open=${id}` : pathname) as Route, { scroll: false });

  const statusOptions = [
    { value: ALL, label: 'All' },
    ...FEEDBACK_STATUSES.map((s) => ({
      value: s,
      label: inbox.counts ? `${STATUS_LABEL[s]} (${inbox.counts[s]})` : STATUS_LABEL[s]
    }))
  ];
  const kindOptions = [
    { value: ALL, label: 'All kinds' },
    ...FEEDBACK_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))
  ];

  return (
    <PageSection
      title="Flag it inbox"
      description="What testers flagged on this site. Mark a flag seen when you pick it up, then fixed or closed with a note the tester sees."
    >
      <Section title="Flags">
        <div className={filters}>
          <SegmentedControl
            label="Status"
            size="sm"
            options={statusOptions}
            value={status}
            onValueChange={(v) => setStatus(v as FeedbackStatus | typeof ALL)}
          />
          <SegmentedControl
            label="Kind"
            size="sm"
            options={kindOptions}
            value={kind}
            onValueChange={(v) => setKind(v as FeedbackKind | typeof ALL)}
          />
        </div>
        {inbox.error ? (
          <Callout variant="error" title="The inbox did not load" description={inbox.error.message} />
        ) : !inbox.items ? (
          <Skeleton className={css({ height: '32', borderRadius: 'card' })} />
        ) : inbox.items.length === 0 ? (
          <EmptyState title={status === 'new' ? 'No new flags' : 'No flags here'}>
            Testers send flags from the Flag it tab on every page.
          </EmptyState>
        ) : (
          <ul>
            {inbox.items.map((f) => (
              <ListRow
                as="li"
                key={f.id}
                href={`${pathname}?open=${f.id}`}
                wrap
                title={firstLine(f.message, 90)}
                meta={`${KIND_LABEL[f.kind]}, ${f.path}, ${shortAddress(f.reporter)}, ${when(f.createdAt)}`}
                trailing={
                  <span className={css({ display: 'inline-flex', alignItems: 'center', gap: '2' })}>
                    {f.screenshotCount ? (
                      <span className={counts} aria-label={`${f.screenshotCount} screenshots`}>
                        <Camera aria-hidden="true" className={icon} />
                        {f.screenshotCount}
                      </span>
                    ) : null}
                    {f.markCount ? (
                      <span className={counts} aria-label={`${f.markCount} marks`}>
                        <MousePointerClick aria-hidden="true" className={icon} />
                        {f.markCount}
                      </span>
                    ) : null}
                    <Badge tone={STATUS_TONE[f.status]}>{STATUS_LABEL[f.status]}</Badge>
                  </span>
                }
              />
            ))}
          </ul>
        )}
        {inbox.hasMore ? (
          <Button variant="secondary" block loading={inbox.loadingMore} onClick={inbox.loadMore}>
            Show more
          </Button>
        ) : null}
      </Section>

      <FeedbackTesters admin={admin} />

      <FeedbackReportSheet id={openId} onClose={() => open(null)} onChanged={() => void inbox.refresh()} />
    </PageSection>
  );
}

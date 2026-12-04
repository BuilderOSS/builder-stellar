'use client';

import { Flag } from 'lucide-react';
import type { Route } from 'next';
import { css } from 'styled-system/css';

import { Chip, ListRow, Section } from '@/components/ui';
import { useFeedbackAccess, useInboxSummary } from '@/lib/feedback/client';
import { firstLine, KIND_LABEL, shortAddress } from '@/lib/feedback/rules';

const INBOX = '/platform/feedback';

/**
 * The Platform page's Flag it block, for the platform admin: how many flags are new and in hand,
 * and the newest three. Nothing when Flag it is off on this site or the server does not count the
 * signed-in account as the admin.
 */
export function FeedbackCallout({ address }: { address: string | null }) {
  const access = useFeedbackAccess(address);
  const summary = useInboxSummary(access.admin);
  if (!summary) return null;
  const { counts, newest } = summary;
  return (
    <Section id="flag-it" title="Flag it" description="What testers flagged on this site.">
      <div className={css({ display: 'grid' })}>
        <ListRow
          href={INBOX}
          media={<Flag aria-hidden="true" />}
          title="Open the inbox"
          meta={`${counts.new} flagged, ${counts.seen} seen`}
          trailing={counts.new ? <Chip tone="live">{counts.new} new</Chip> : null}
        />
        {newest.map((f) => (
          <ListRow
            key={f.id}
            href={`${INBOX}?open=${f.id}` as Route}
            title={firstLine(f.message, 80)}
            meta={`${KIND_LABEL[f.kind]}, ${f.path}, ${shortAddress(f.reporter)}`}
          />
        ))}
      </div>
    </Section>
  );
}

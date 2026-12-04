'use client';

import { Check, ClipboardCopy } from 'lucide-react';
import { useState } from 'react';
import { css } from 'styled-system/css';

import { Address, Badge, Button, Callout, Disclosure, Field, Sheet, Skeleton } from '@/components/ui';
import { FieldHelperText, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Textarea } from '@/components/ui/textarea';
import { feedbackApi, FeedbackRequestError, useInboxReport } from '@/lib/feedback/client';
import { FEEDBACK_NOTE_MAX, FEEDBACK_STATUSES, type FeedbackStatus, type InboxReport } from '@/lib/feedback/contract';
import { STATUS_TONE, when } from '@/lib/feedback/format';
import { feedbackMarkdown, KIND_LABEL, STATUS_LABEL } from '@/lib/feedback/rules';
import { toaster } from '@/lib/toaster';

const stack = css({ display: 'flex', flexDirection: 'column', gap: '5' });
const block = css({ display: 'flex', flexDirection: 'column', gap: '2' });
const heading = css({ textStyle: 'label', margin: '0' });
const caption = css({ textStyle: 'caption', color: 'ink.muted', margin: '0' });
const mono = css({ textStyle: 'mono', fontSize: '0.75rem', color: 'ink.muted', wordBreak: 'break-all', margin: '0' });
const message = css({ textStyle: 'body', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: '0' });
const shots = css({ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))', gap: '2' });
const shot = css({
  display: 'block',
  width: '100%',
  aspectRatio: '4 / 3',
  objectFit: 'cover',
  borderRadius: 'control',
  boxShadow: '0 0 0 1px token(colors.imageEdge)'
});
const facts = css({
  display: 'grid',
  gridTemplateColumns: 'max-content 1fr',
  columnGap: '3',
  rowGap: '1',
  margin: '0',
  textStyle: 'caption',
  '& dt': { color: 'ink.muted' },
  '& dd': { margin: '0', overflowWrap: 'anywhere' }
});

const STATUS_OPTIONS = FEEDBACK_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }));

/** The admin's triage: the status, a note the tester sees, and a fixed-in link only admins see. */
function Triage({ report, onSaved }: { report: InboxReport; onSaved: (report: InboxReport) => void }) {
  const [status, setStatus] = useState<FeedbackStatus>(report.status);
  const [note, setNote] = useState(report.resolutionNote ?? '');
  const [fixedIn, setFixedIn] = useState(report.fixedIn ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changed =
    status !== report.status || note !== (report.resolutionNote ?? '') || fixedIn !== (report.fixedIn ?? '');

  async function save(next: { status: FeedbackStatus; note?: string; fixedIn?: string }) {
    setBusy(true);
    setError('');
    try {
      const { report: saved } = await feedbackApi.update(report.id, next);
      onSaved(saved);
      toaster.create({ type: 'success', title: `Saved as ${STATUS_LABEL[saved.status]}`, duration: 3000 });
    } catch (e) {
      setError(e instanceof FeedbackRequestError ? e.message : 'That did not save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={block} aria-label="Triage">
      {report.status === 'new' ? (
        <Button variant="secondary" loading={busy} onClick={() => void save({ status: 'seen' })}>
          <Check aria-hidden="true" />
          Mark seen
        </Button>
      ) : null}
      <SegmentedControl
        label="Status"
        size="sm"
        fill
        options={STATUS_OPTIONS}
        value={status}
        onValueChange={(v) => setStatus(v as FeedbackStatus)}
      />
      <Field>
        <FieldLabel htmlFor="flag-note">Note for the tester</FieldLabel>
        <Textarea
          id="flag-note"
          rows={2}
          maxLength={FEEDBACK_NOTE_MAX}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <FieldHelperText>The tester sees this under Your flags.</FieldHelperText>
      </Field>
      <Field>
        <FieldLabel htmlFor="flag-fixed-in">Fixed in</FieldLabel>
        <Input
          id="flag-fixed-in"
          type="url"
          inputMode="url"
          placeholder="https://github.com/…/pull/…"
          value={fixedIn}
          onChange={(e) => setFixedIn(e.target.value)}
        />
        <FieldHelperText>The pull request or commit. Only admins see it.</FieldHelperText>
      </Field>
      {error ? <FieldHelperText tone="error">{error}</FieldHelperText> : null}
      <Button disabled={!changed} loading={busy} onClick={() => void save({ status, note, fixedIn })}>
        Save
      </Button>
      {report.resolvedAt ? (
        <p className={caption}>
          {STATUS_LABEL[report.status]} on {when(report.resolvedAt)}
          {report.resolvedBy ? ` by ${report.resolvedBy.slice(0, 4)}…${report.resolvedBy.slice(-4)}` : ''}.
        </p>
      ) : null}
    </section>
  );
}

function ReportBody({ report, onSaved }: { report: InboxReport; onSaved: (report: InboxReport) => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(feedbackMarkdown(report, window.location.origin));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toaster.create({ type: 'error', title: 'Copying is blocked in this browser.' });
    }
  };
  const c = report.context;
  return (
    <div className={stack}>
      <div className={css({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2' })}>
        <Badge tone={STATUS_TONE[report.status]}>{STATUS_LABEL[report.status]}</Badge>
        <span className={caption}>
          {KIND_LABEL[report.kind]}, {when(report.createdAt)}
        </span>
      </div>
      <p className={message}>{report.message}</p>
      <div className={block}>
        <p className={mono}>{report.path}</p>
        <Address value={report.reporter} label="Sent by" compact />
      </div>
      <Button variant="secondary" onClick={() => void copy()}>
        {copied ? <Check aria-hidden="true" /> : <ClipboardCopy aria-hidden="true" />}
        {copied ? 'Copied' : 'Copy for Claude'}
      </Button>

      {report.screenshots.length ? (
        <section className={block} aria-label="Screenshots">
          <h3 className={heading}>Screenshots</h3>
          <ul className={shots}>
            {report.screenshots.map((s) => (
              <li key={s.position}>
                <a href={s.url} target="_blank" rel="noreferrer" aria-label={`Open screenshot ${s.position + 1}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- a private route, never optimised or cached */}
                  <img src={s.url} alt={`Screenshot ${s.position + 1}`} className={shot} loading="lazy" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {report.marks.length ? (
        <section className={block} aria-label="Marks on the page">
          <h3 className={heading}>Marks on the page</h3>
          <ol className={css({ display: 'flex', flexDirection: 'column', gap: '3', pl: '5', listStyle: 'decimal' })}>
            {report.marks.map((m) => (
              <li key={m.id} className={block}>
                <p className={css({ textStyle: 'body', margin: '0' })}>{m.comment || 'No note'}</p>
                <p className={mono}>{m.element}</p>
                {m.reactComponents ? <p className={mono}>{m.reactComponents}</p> : null}
                {m.nearbyText ? <p className={caption}>Near: {m.nearbyText}</p> : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <Disclosure title="Sent with it">
        <dl className={facts}>
          <dt>Site</dt>
          <dd>{report.environment}</dd>
          <dt>Version</dt>
          <dd>{report.appVersion}</dd>
          <dt>Screen</dt>
          <dd>
            {c.viewport.width}×{c.viewport.height} at {c.devicePixelRatio}x, {c.colorScheme}
          </dd>
          {c.timeZone ? (
            <>
              <dt>Time zone</dt>
              <dd>{c.timeZone}</dd>
            </>
          ) : null}
          <dt>Browser</dt>
          <dd>{c.userAgent}</dd>
          <dt>Errors</dt>
          <dd>{c.errors.length ? c.errors.join('\n') : 'None'}</dd>
        </dl>
      </Disclosure>

      {/* Keyed by the saved state, so the form starts from what is stored after each save. */}
      <Triage key={`${report.status}:${report.resolutionNote}:${report.fixedIn}`} report={report} onSaved={onSaved} />
    </div>
  );
}

/** One report in full, in a sheet over the inbox. `id` comes from `?open=`, so a link opens it. */
export function FeedbackReportSheet({
  id,
  onClose,
  onChanged
}: {
  id: string | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const report = useInboxReport(id);
  return (
    <Sheet open={Boolean(id)} onOpenChange={(open) => (open ? undefined : onClose())} title="Flag">
      {report.error ? (
        <Callout
          variant="error"
          title="This flag did not load"
          description={report.error instanceof Error ? report.error.message : 'Try again in a moment.'}
        />
      ) : report.data ? (
        <ReportBody
          report={report.data.report}
          onSaved={(saved) => {
            void report.mutate({ report: saved }, { revalidate: false });
            onChanged();
          }}
        />
      ) : (
        <Skeleton className={css({ height: '64', borderRadius: 'card' })} />
      )}
    </Sheet>
  );
}

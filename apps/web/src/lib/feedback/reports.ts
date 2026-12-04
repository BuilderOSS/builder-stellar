import { audit, query, type Queryable, transaction } from '@/lib/appdata/db';

import {
  FEEDBACK_HOURLY_LIMIT,
  FEEDBACK_PAGE,
  FEEDBACK_SCREENSHOT_MAX_BYTES,
  type FeedbackContext,
  FeedbackContextSchema,
  type FeedbackCounts,
  type FeedbackKind,
  type FeedbackMark,
  FeedbackMarkSchema,
  type FeedbackStatus,
  type FeedbackSubmit,
  FeedbackSubmitSchema,
  type FeedbackUpdate,
  type InboxItem,
  type InboxPage,
  type InboxReport,
  isResolved,
  type MyFeedback,
  type MyFeedbackPage
} from './contract';
import { scrubPath, scrubText } from './rules';

/** A refusal the person can act on: its message is written for them and safe to show. */
export class FeedbackError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'FeedbackError';
  }
}

const DATA_URL = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/]+=*)$/;
const MIME_OF_FORMAT: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };

/** The bytes decide, not the label: anything sharp cannot read as a PNG, JPEG or WebP is refused. */
export async function decodeScreenshot(dataUrl: string) {
  const match = DATA_URL.exec(dataUrl);
  if (!match) throw new FeedbackError(422, 'BAD_SCREENSHOT', 'Send screenshots as PNG, JPEG or WebP images.');
  const data = Buffer.from(match[2]!, 'base64');
  if (data.length > FEEDBACK_SCREENSHOT_MAX_BYTES) {
    throw new FeedbackError(422, 'BAD_SCREENSHOT', 'That screenshot is too large. Keep each under 600 KB.');
  }
  try {
    const { default: sharp } = await import('sharp');
    const meta = await sharp(data).metadata();
    const mime = MIME_OF_FORMAT[meta.format ?? ''];
    if (mime && meta.width && meta.height) return { mime, width: meta.width, height: meta.height, data };
  } catch {
    // Falls through to the refusal below.
  }
  throw new FeedbackError(422, 'BAD_SCREENSHOT', 'That screenshot could not be read. Try a PNG or JPEG.');
}

/** Where this server runs, from its own configuration: the site's host, or `local`. */
export function serverEnvironment(): string {
  try {
    return new URL(process.env.APP_URL ?? '').host || 'local';
  } catch {
    return 'local';
  }
}

export function serverVersion(): string {
  return process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || 'unknown';
}

type ReportRow = {
  id: string;
  created_at: Date;
  reporter: string;
  kind: FeedbackKind;
  status: FeedbackStatus;
  status_changed_at: Date;
  message: string;
  path: string;
  environment: string;
  app_version: string;
  context: unknown;
  annotations: unknown;
  resolution_note: string | null;
  fixed_in: string | null;
  resolved_at: Date | null;
  resolved_by: string | null;
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);

const mine = (r: ReportRow): MyFeedback => ({
  id: r.id,
  createdAt: r.created_at.toISOString(),
  kind: r.kind,
  status: r.status,
  message: r.message,
  path: r.path,
  resolutionNote: r.resolution_note,
  statusChangedAt: r.status_changed_at.toISOString()
});

/** Stored JSON is parsed on every read, so a row written in an older shape still reads. */
const marksOf = (j: unknown): FeedbackMark[] =>
  (Array.isArray(j) ? j : []).flatMap((m) => {
    const parsed = FeedbackMarkSchema.safeParse(m);
    return parsed.success ? [parsed.data] : [];
  });

const contextOf = (j: unknown): FeedbackContext => {
  const parsed = FeedbackContextSchema.safeParse(j);
  return parsed.success
    ? parsed.data
    : { viewport: { width: 0, height: 0 }, devicePixelRatio: 1, userAgent: '', colorScheme: 'light', errors: [] };
};

export const screenshotPath = (id: string, position: number) => `/api/feedback/inbox/${id}/screenshots/${position}`;

const item = (r: ReportRow & { screenshot_count: number }): InboxItem => ({
  ...mine(r),
  reporter: r.reporter,
  environment: r.environment,
  fixedIn: r.fixed_in,
  screenshotCount: Number(r.screenshot_count),
  markCount: marksOf(r.annotations).length
});

const REPORT_COLUMNS = `r.id, r.created_at, r.reporter, r.kind, r.status, r.status_changed_at, r.message, r.path,
  r.environment, r.app_version, r.context, r.annotations, r.resolution_note, r.fixed_in, r.resolved_at, r.resolved_by`;
const SCREENSHOT_COUNT = `(SELECT count(*) FROM appdata.feedback_screenshots s WHERE s.report_id = r.id)::int AS screenshot_count`;

/** Rows after `cursor` in (created_at, id) descending order: $n is the cursor id. */
const afterCursor = (n: number) =>
  `(r.created_at, r.id) < (SELECT c.created_at, c.id FROM appdata.feedback_reports c WHERE c.id = $${n})`;

/**
 * Refuse a 31st report inside an hour. Counted from the reports themselves, so the limit holds
 * across server instances with no shared cache.
 */
async function assertWithinHourlyLimit(db: Queryable, reporter: string, now: Date) {
  const [row] = await query<{ sent: number; oldest: Date | null }>(
    `SELECT count(*)::int AS sent, min(created_at) AS oldest FROM appdata.feedback_reports
     WHERE reporter = $1 AND created_at > $2::timestamptz - interval '1 hour'`,
    [reporter, now.toISOString()],
    db
  );
  if (row && row.sent >= FEEDBACK_HOURLY_LIMIT) {
    const freesAt = (row.oldest?.getTime() ?? now.getTime()) + 3_600_000;
    throw new FeedbackError(
      429,
      'RATE_LIMITED',
      'That is a lot of flags in one hour. Wait a little, then send this one.',
      Math.max(1, Math.ceil((freesAt - now.getTime()) / 1000))
    );
  }
}

/** A tester sends a report. The caller has already checked that `reporter` may send one. */
export async function submitReport(reporter: string, raw: FeedbackSubmit, now = new Date()): Promise<MyFeedback> {
  const input = FeedbackSubmitSchema.parse(raw);
  // Decode before the transaction, so an unreadable image costs no connection.
  const shots = await Promise.all(input.screenshots.map(decodeScreenshot));
  return transaction(async (db) => {
    await assertWithinHourlyLimit(db, reporter, now);
    const [row] = await query<ReportRow>(
      `INSERT INTO appdata.feedback_reports AS r
         (created_at, status_changed_at, reporter, kind, message, path, environment, app_version, context, annotations)
       VALUES ($1, $1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING ${REPORT_COLUMNS}`,
      [
        now.toISOString(),
        reporter,
        input.kind,
        input.message,
        scrubPath(input.path),
        serverEnvironment(),
        serverVersion(),
        JSON.stringify({ ...input.context, errors: input.context.errors.map(scrubText) }),
        JSON.stringify(input.marks)
      ],
      db
    );
    // Same transaction: a report is never stored without its screenshots, nor they without it.
    for (const [position, shot] of shots.entries()) {
      await query(
        `INSERT INTO appdata.feedback_screenshots (report_id, position, mime, width, height, data)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [row!.id, position, shot.mime, shot.width, shot.height, shot.data],
        db
      );
    }
    return mine(row!);
  });
}

/**
 * The tester's own reports, newest first, a page at a time. `total` counts all of them;
 * `changedSince` counts those whose status changed after `since`, for the tab's dot.
 */
export async function listMine(
  reporter: string,
  { cursor, since }: { cursor?: string; since?: string } = {}
): Promise<MyFeedbackPage> {
  const values: unknown[] = [reporter, FEEDBACK_PAGE + 1];
  if (cursor) values.push(cursor);
  const [rows, [counts]] = await Promise.all([
    query<ReportRow>(
      `SELECT ${REPORT_COLUMNS} FROM appdata.feedback_reports r
       WHERE r.reporter = $1 ${cursor ? `AND ${afterCursor(3)}` : ''}
       ORDER BY r.created_at DESC, r.id DESC LIMIT $2`,
      values
    ),
    query<{ total: number; changed: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE $2::timestamptz IS NOT NULL AND status_changed_at > $2::timestamptz
                               AND status_changed_at > created_at)::int AS changed
       FROM appdata.feedback_reports WHERE reporter = $1`,
      [reporter, since ?? null]
    )
  ]);
  const page = rows.slice(0, FEEDBACK_PAGE);
  return {
    items: page.map(mine),
    total: counts?.total ?? 0,
    changedSince: counts?.changed ?? 0,
    nextCursor: rows.length > FEEDBACK_PAGE ? page[page.length - 1]!.id : null
  };
}

/** The inbox: newest first, a page at a time, with how many are at each status (for the kind filter). */
export async function listInbox({
  status,
  kind,
  cursor
}: { status?: FeedbackStatus; kind?: FeedbackKind; cursor?: string } = {}): Promise<InboxPage> {
  const where: string[] = [];
  const values: unknown[] = [FEEDBACK_PAGE + 1];
  if (status) where.push(`r.status = $${values.push(status)}`);
  if (kind) where.push(`r.kind = $${values.push(kind)}`);
  if (cursor) where.push(afterCursor(values.push(cursor)));
  const [rows, grouped] = await Promise.all([
    query<ReportRow & { screenshot_count: number }>(
      `SELECT ${REPORT_COLUMNS}, ${SCREENSHOT_COUNT} FROM appdata.feedback_reports r
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY r.created_at DESC, r.id DESC LIMIT $1`,
      values
    ),
    query<{ status: FeedbackStatus; n: number }>(
      `SELECT status, count(*)::int AS n FROM appdata.feedback_reports ${kind ? 'WHERE kind = $1' : ''} GROUP BY status`,
      kind ? [kind] : []
    )
  ]);
  const counts: FeedbackCounts = { new: 0, seen: 0, fixed: 0, closed: 0 };
  for (const g of grouped) counts[g.status] = g.n;
  const page = rows.slice(0, FEEDBACK_PAGE);
  return { items: page.map(item), counts, nextCursor: rows.length > FEEDBACK_PAGE ? page[page.length - 1]!.id : null };
}

export async function getReport(id: string, db?: Queryable): Promise<InboxReport> {
  const [row] = await query<ReportRow & { screenshot_count: number }>(
    `SELECT ${REPORT_COLUMNS}, ${SCREENSHOT_COUNT} FROM appdata.feedback_reports r WHERE r.id = $1`,
    [id],
    db
  );
  if (!row) throw new FeedbackError(404, 'NOT_FOUND', 'That report is gone.');
  const shots = await query<{ position: number; width: number; height: number }>(
    'SELECT position, width, height FROM appdata.feedback_screenshots WHERE report_id = $1 ORDER BY position',
    [id],
    db
  );
  return {
    ...item(row),
    appVersion: row.app_version,
    context: contextOf(row.context),
    marks: marksOf(row.annotations),
    resolvedAt: iso(row.resolved_at),
    resolvedBy: row.resolved_by,
    screenshots: shots.map((s) => ({ ...s, url: screenshotPath(id, s.position) }))
  };
}

/**
 * Move a report on. Fixed or closed records who and when (the first time); going back to Flagged
 * or Seen clears that. A status change is what the tester's tab dot counts. Audited.
 */
export async function updateReport(admin: string, id: string, input: FeedbackUpdate, now = new Date()) {
  return transaction(async (db) => {
    const [before] = await query<ReportRow>(
      `SELECT ${REPORT_COLUMNS} FROM appdata.feedback_reports r WHERE r.id = $1 FOR UPDATE`,
      [id],
      db
    );
    if (!before) throw new FeedbackError(404, 'NOT_FOUND', 'That report is gone.');
    const resolved = isResolved(input.status);
    const note = input.note === undefined ? before.resolution_note : input.note || null;
    const fixedIn = input.fixedIn === undefined ? before.fixed_in : input.fixedIn || null;
    const changed = input.status !== before.status;
    await query(
      `UPDATE appdata.feedback_reports SET status = $2, resolution_note = $3, fixed_in = $4,
         status_changed_at = CASE WHEN $5 THEN $6::timestamptz ELSE status_changed_at END,
         resolved_at = CASE WHEN $7 THEN COALESCE(resolved_at, $6::timestamptz) ELSE NULL END,
         resolved_by = CASE WHEN $7 THEN CASE WHEN $5 THEN $8 ELSE COALESCE(resolved_by, $8) END ELSE NULL END
       WHERE id = $1`,
      [id, input.status, note, fixedIn, changed, now.toISOString(), resolved, admin],
      db
    );
    const pick = (status: FeedbackStatus, n: string | null, f: string | null) => ({ status, note: n, fixedIn: f });
    await audit(db, {
      actor: admin,
      action: 'feedback.report.update',
      target: id,
      before: pick(before.status, before.resolution_note, before.fixed_in),
      after: pick(input.status, note, fixedIn)
    });
    return getReport(id, db);
  });
}

/** One screenshot's bytes, for the admin route. */
export async function readScreenshot(id: string, position: number) {
  const [shot] = await query<{ mime: string; data: Buffer }>(
    'SELECT mime, data FROM appdata.feedback_screenshots WHERE report_id = $1 AND position = $2',
    [id, position]
  );
  if (!shot) throw new FeedbackError(404, 'NOT_FOUND', 'No screenshot there.');
  return shot;
}

/** For the platform page and the You sheet badge: what is waiting, and the newest few. */
export async function inboxSummary(): Promise<{ counts: FeedbackCounts; newest: InboxItem[] }> {
  const page = await listInbox({ status: 'new' });
  return { counts: page.counts, newest: page.items.slice(0, 3) };
}

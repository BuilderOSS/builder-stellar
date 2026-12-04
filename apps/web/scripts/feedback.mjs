#!/usr/bin/env node
// Flag it from the command line, for an operator or an agent fixing what testers found.
//
//   pnpm feedback list [--status new|seen|fixed|closed] [--kind bug|idea|confusing|praise] [--limit 20]
//   pnpm feedback show <id>                       markdown, and the screenshots saved to a temp folder
//   pnpm feedback resolve <id> --status <status> [--note "…"] [--fixed-in https://…] [--confirm-host <host>]
//   pnpm feedback testers
//   pnpm feedback tester add <G…> [--label "…"] [--confirm-host <host>]
//   pnpm feedback tester remove <G…> [--confirm-host <host>]
//
// It connects with APP_WRITER_DATABASE_URL (from the environment, or apps/web/.env.local), as
// app_writer. Writes to a database that is not on this machine ask you to type the first label of
// its host name (the whole address for an IP), as the db scripts ask, or take it as --confirm-host. Changes
// are audited with no actor, like the db scripts' own. See docs/FLAG_IT.md.

import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const STATUSES = ['new', 'seen', 'fixed', 'closed'];
const KINDS = ['bug', 'idea', 'confusing', 'praise'];
const ACCOUNT = /^G[A-Z2-7]{55}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export class UsageError extends Error {}

/** `argv` without the node and script paths: positional words, and `--name value` options. */
export function parseArgs(argv) {
  const words = [];
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const name = arg.slice(2);
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`--${name} needs a value`);
      options[name] = value;
      i++;
    } else {
      words.push(arg);
    }
  }
  return { words, options };
}

/** What a write to `url` must be confirmed with: the host's first label, or null on this machine. */
export function confirmationFor(url) {
  const { hostname } = new URL(url);
  if (!hostname || ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname)) return null;
  return /^[0-9.]+$/.test(hostname) ? hostname : hostname.split('.')[0];
}

/** Check one option against its allowed values, or the account or id shape. */
export function check(kind, value) {
  const ok =
    kind === 'status'
      ? STATUSES.includes(value)
      : kind === 'kind'
        ? KINDS.includes(value)
        : kind === 'account'
          ? ACCOUNT.test(value ?? '')
          : kind === 'id'
            ? UUID.test(value ?? '')
            : false;
  if (!ok) throw new UsageError(`not a valid ${kind}: ${value ?? '(missing)'}`);
  return value;
}

async function confirmWrite(url, given) {
  const expected = confirmationFor(url);
  if (!expected) return;
  let typed = given;
  if (!typed) {
    if (!process.stdin.isTTY) throw new UsageError(`this writes to ${expected}: pass --confirm-host ${expected}`);
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    typed = (await rl.question(`This changes Flag it data on ${expected}. Type the host to continue: `)).trim();
    rl.close();
  }
  if (typed !== expected) throw new UsageError('the host did not match; nothing changed');
}

const REPORT = `r.id, r.created_at, r.reporter, r.kind, r.status, r.status_changed_at, r.message, r.path,
  r.environment, r.app_version, r.context, r.annotations, r.resolution_note, r.fixed_in, r.resolved_at, r.resolved_by`;

/** A row as the inbox reads it, for the shared markdown (src/lib/feedback/rules.ts). */
function toReport(row, shots) {
  const context = row.context ?? {};
  return {
    id: row.id,
    createdAt: row.created_at.toISOString(),
    kind: row.kind,
    status: row.status,
    message: row.message,
    path: row.path,
    resolutionNote: row.resolution_note,
    statusChangedAt: row.status_changed_at.toISOString(),
    reporter: row.reporter,
    environment: row.environment,
    fixedIn: row.fixed_in,
    screenshotCount: shots.length,
    markCount: Array.isArray(row.annotations) ? row.annotations.length : 0,
    appVersion: row.app_version,
    context: {
      viewport: context.viewport ?? { width: 0, height: 0 },
      devicePixelRatio: context.devicePixelRatio ?? 1,
      userAgent: context.userAgent ?? '',
      colorScheme: context.colorScheme ?? 'light',
      timeZone: context.timeZone,
      errors: Array.isArray(context.errors) ? context.errors : []
    },
    marks: Array.isArray(row.annotations) ? row.annotations : [],
    resolvedAt: row.resolved_at ? row.resolved_at.toISOString() : null,
    resolvedBy: row.resolved_by,
    screenshots: shots.map((s) => ({ position: s.position, width: s.width, height: s.height, url: s.file }))
  };
}

async function main(argv) {
  const { words, options } = parseArgs(argv);
  const [command, ...rest] = words;
  const url = process.env.APP_WRITER_DATABASE_URL?.trim();
  if (!command || command === 'help') {
    console.info('Commands: list, show <id>, resolve <id> --status <status>, testers, tester add|remove <G…>');
    return;
  }
  if (!url) throw new UsageError('APP_WRITER_DATABASE_URL is not set (apps/web/.env.local, or the environment)');

  const { default: pg } = await import('pg');
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    if (command === 'list') {
      const where = [];
      const values = [];
      if (options.status) where.push(`status = $${values.push(check('status', options.status))}`);
      if (options.kind) where.push(`kind = $${values.push(check('kind', options.kind))}`);
      const limit = Math.min(Math.max(Number(options.limit ?? 20) || 20, 1), 200);
      const { rows } = await db.query(
        `SELECT id, created_at, kind, status, path, left(split_part(message, E'\\n', 1), 80) AS line
         FROM appdata.feedback_reports ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY created_at DESC, id DESC LIMIT ${limit}`,
        values
      );
      for (const r of rows) {
        console.info(
          `${r.id}  ${r.status.padEnd(6)} ${r.kind.padEnd(9)} ${r.created_at.toISOString()}  ${r.path}  ${r.line}`
        );
      }
      if (!rows.length) console.info('No flags.');
      return;
    }

    if (command === 'show') {
      const id = check('id', rest[0]);
      const { rows } = await db.query(`SELECT ${REPORT} FROM appdata.feedback_reports r WHERE r.id = $1`, [id]);
      if (!rows[0]) throw new UsageError('no flag with that id');
      const { rows: shots } = await db.query(
        'SELECT position, mime, width, height, data FROM appdata.feedback_screenshots WHERE report_id = $1 ORDER BY position',
        [id]
      );
      const dir = join(tmpdir(), `flag-${id.slice(0, 8)}`);
      if (shots.length) mkdirSync(dir, { recursive: true });
      const saved = shots.map((s) => {
        const file = join(dir, `${s.position + 1}.${EXT[s.mime] ?? 'img'}`);
        writeFileSync(file, s.data);
        return { ...s, file };
      });
      const { feedbackMarkdown } = await import('../src/lib/feedback/rules.ts');
      process.stdout.write(feedbackMarkdown(toReport(rows[0], saved)));
      return;
    }

    if (command === 'resolve') {
      const id = check('id', rest[0]);
      const status = check('status', options.status);
      await confirmWrite(url, options['confirm-host']);
      const resolved = status === 'fixed' || status === 'closed';
      await db.query('BEGIN');
      const { rows } = await db.query(
        'SELECT status, resolution_note, fixed_in FROM appdata.feedback_reports WHERE id = $1 FOR UPDATE',
        [id]
      );
      if (!rows[0]) throw new UsageError('no flag with that id');
      const before = rows[0];
      const note = options.note === undefined ? before.resolution_note : options.note || null;
      const fixedIn = options['fixed-in'] === undefined ? before.fixed_in : options['fixed-in'] || null;
      if (fixedIn && !/^https:\/\//.test(fixedIn)) throw new UsageError('--fixed-in must be an https link');
      await db.query(
        `UPDATE appdata.feedback_reports SET status = $2, resolution_note = $3, fixed_in = $4,
           status_changed_at = CASE WHEN status <> $2 THEN now() ELSE status_changed_at END,
           resolved_at = CASE WHEN $5 THEN COALESCE(resolved_at, now()) ELSE NULL END,
           resolved_by = CASE WHEN $5 THEN resolved_by ELSE NULL END
         WHERE id = $1`,
        [id, status, note, fixedIn, resolved]
      );
      await db.query(
        `INSERT INTO appdata.audit (actor, action, target, before, after) VALUES (NULL, 'feedback.report.update', $1, $2, $3)`,
        [
          id,
          JSON.stringify({ status: before.status, note: before.resolution_note, fixedIn: before.fixed_in }),
          JSON.stringify({ status, note, fixedIn, by: 'pnpm feedback' })
        ]
      );
      await db.query('COMMIT');
      console.info(`${id} is now ${status}.`);
      return;
    }

    if (command === 'testers') {
      const { rows } = await db.query(
        'SELECT address, label, granted_by, created_at FROM appdata.feedback_testers ORDER BY created_at DESC'
      );
      for (const t of rows) console.info(`${t.address}  ${t.label ?? ''}  added ${t.created_at.toISOString()}`);
      if (!rows.length) console.info('No testers. The platform admin always sees the tab.');
      return;
    }

    if (command === 'tester') {
      const [action, raw] = rest;
      const address = check('account', raw);
      if (action !== 'add' && action !== 'remove') throw new UsageError('tester add|remove <G…>');
      await confirmWrite(url, options['confirm-host']);
      await db.query('BEGIN');
      if (action === 'add') {
        const label = options.label?.trim() || null;
        const { rowCount } = await db.query(
          'INSERT INTO appdata.feedback_testers (address, label) VALUES ($1, $2) ON CONFLICT (address) DO NOTHING',
          [address, label]
        );
        if (!rowCount) throw new UsageError('that account is already a tester');
        await db.query(
          `INSERT INTO appdata.audit (actor, action, target, after) VALUES (NULL, 'feedback.tester.add', $1, $2)`,
          [address, JSON.stringify({ label, by: 'pnpm feedback' })]
        );
      } else {
        const { rows } = await db.query('DELETE FROM appdata.feedback_testers WHERE address = $1 RETURNING label', [
          address
        ]);
        if (!rows[0]) throw new UsageError('that account is not a tester');
        await db.query(
          `INSERT INTO appdata.audit (actor, action, target, before, after) VALUES (NULL, 'feedback.tester.remove', $1, $2, $3)`,
          [address, JSON.stringify({ label: rows[0].label }), JSON.stringify({ by: 'pnpm feedback' })]
        );
      }
      await db.query('COMMIT');
      console.info(action === 'add' ? `${address} is now a tester.` : `${address} is no longer a tester.`);
      return;
    }

    throw new UsageError(`unknown command: ${command}`);
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await db.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof UsageError ? `feedback: ${error.message}` : error);
    process.exit(1);
  });
}

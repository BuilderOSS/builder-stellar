#!/usr/bin/env node
// Revoke sign-in sessions from the command line, for an operator.
//
//   pnpm sessions revoke-account <G…> [--confirm-host <host>]    every session the account signed in before now
//   pnpm sessions revoke-session <session id> [--confirm-host <host>]
//   pnpm sessions list                                           revocations still in force
//
// It writes to the shared store in the appdata database (appdata.session_revocations, migration
// 0002), so it works only where that migration and its grants have been applied; with the memory
// store there is no list every instance reads. It connects with APP_WRITER_DATABASE_URL (from the
// environment, or apps/web/.env.local), as app_writer. A write to a database that is not on this
// machine asks you to type the first label of its host name, or takes it as --confirm-host, as
// `pnpm feedback` does. Revocations are audited with no actor. See docs/audit/THREAT_MODEL.md §1.
//
// A revocation is kept until every session it can match has reached its absolute limit (3 days,
// AUTH_SESSION_MAX_AGE_SECONDS in src/lib/auth/server.ts), then deleted. Signing in again afterwards
// works; to keep an account out, there is nothing to do here: a session grants no on-chain authority.

import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

import { check, confirmationFor, parseArgs, UsageError } from './feedback.mjs';

/** How long a revocation is kept: the session's absolute limit, plus the clock skew sign-in allows. */
export const KEEP = "interval '3 days 1 minute'";
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The revocation a command asks for, or a UsageError. */
export function revocationFor(command, value) {
  if (command === 'revoke-account') return { kind: 'account', subject: check('account', value) };
  if (command === 'revoke-session') {
    if (!SESSION_ID.test(value ?? '')) throw new UsageError(`not a valid session id: ${value ?? '(missing)'}`);
    return { kind: 'session', subject: value.toLowerCase() };
  }
  throw new UsageError(`unknown command: ${command}`);
}

async function confirmWrite(url, given) {
  const expected = confirmationFor(url);
  if (!expected) return;
  let typed = given;
  if (!typed) {
    if (!process.stdin.isTTY) throw new UsageError(`this writes to ${expected}: pass --confirm-host ${expected}`);
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    typed = (await rl.question(`This revokes sessions on ${expected}. Type the host to continue: `)).trim();
    rl.close();
  }
  if (typed !== expected) throw new UsageError('the host did not match; nothing changed');
}

async function main(argv) {
  const { words, options } = parseArgs(argv);
  const [command, value] = words;
  if (!command || command === 'help') {
    console.info('Commands: revoke-account <G…>, revoke-session <session id>, list');
    return;
  }
  const url = process.env.APP_WRITER_DATABASE_URL?.trim();
  if (!url) throw new UsageError('APP_WRITER_DATABASE_URL is not set (apps/web/.env.local, or the environment)');
  const revocation = command === 'list' ? null : revocationFor(command, value);

  const { default: pg } = await import('pg');
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    const [{ ready }] = (await db.query("SELECT to_regclass('appdata.session_revocations') IS NOT NULL AS ready")).rows;
    if (!ready) throw new UsageError('appdata migration 0002 has not been applied to this database');

    if (!revocation) {
      const { rows } = await db.query(
        `SELECT kind, subject, revoked_at, expires_at FROM appdata.session_revocations
         WHERE expires_at > now() ORDER BY revoked_at DESC LIMIT 200`
      );
      for (const r of rows) {
        console.info(
          `${r.kind.padEnd(7)} ${r.subject}  revoked ${r.revoked_at.toISOString()}  until ${r.expires_at.toISOString()}`
        );
      }
      if (!rows.length) console.info('No revocations in force.');
      return;
    }

    await confirmWrite(url, options['confirm-host']);
    await db.query('BEGIN');
    await db.query(
      `INSERT INTO appdata.session_revocations AS r (kind, subject, revoked_at, expires_at)
       VALUES ($1, $2, now(), now() + ${KEEP})
       ON CONFLICT (kind, subject) DO UPDATE SET revoked_at = now(), expires_at = GREATEST(r.expires_at, EXCLUDED.expires_at)`,
      [revocation.kind, revocation.subject]
    );
    await db.query(`INSERT INTO appdata.audit (actor, action, target, after) VALUES (NULL, 'session.revoke', $1, $2)`, [
      revocation.subject,
      JSON.stringify({ kind: revocation.kind, by: 'pnpm sessions' })
    ]);
    await db.query('COMMIT');
    console.info(
      revocation.kind === 'account'
        ? `Every session ${revocation.subject} signed in before now is revoked.`
        : `Session ${revocation.subject} is revoked.`
    );
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await db.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof UsageError ? `sessions: ${error.message}` : error);
    process.exit(1);
  });
}

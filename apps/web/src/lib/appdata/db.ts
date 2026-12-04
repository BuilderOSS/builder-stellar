import { Pool, type PoolClient, type QueryResultRow } from 'pg';

/**
 * The web app's only write connection: `APP_WRITER_DATABASE_URL`, logged in as app_writer, which may
 * read and write the appdata schema and nothing else (db/appdata, db/grant-permissions.sh). The
 * read model stays on Prisma and app_server. Without the URL, features built on app data are off.
 */

export class AppdataUnavailableError extends Error {
  constructor() {
    super('APP_WRITER_DATABASE_URL is not set.');
    this.name = 'AppdataUnavailableError';
  }
}

export function appdataEnabled(): boolean {
  return Boolean(process.env.APP_WRITER_DATABASE_URL?.trim());
}

const globalForAppdata = globalThis as unknown as { appdataPool?: Pool };

function pool(): Pool {
  const connectionString = process.env.APP_WRITER_DATABASE_URL?.trim();
  if (!connectionString) throw new AppdataUnavailableError();
  // One small pool per server instance. On Neon use the pooled (-pooler) host, as for app_server.
  globalForAppdata.appdataPool ??= new Pool({
    connectionString,
    max: 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000
  });
  return globalForAppdata.appdataPool;
}

/** Something that runs a parameterised query: the pool, or one transaction's client. */
export type Queryable = { query: PoolClient['query'] };

export async function query<T extends QueryResultRow>(text: string, values: unknown[] = [], db?: Queryable) {
  const result = await (db ?? pool()).query<T>(text, values);
  return result.rows;
}

/** Run `work` in one transaction: every query in it commits together, or none does. */
export async function transaction<T>(work: (db: Queryable) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** One row in appdata.audit. `actor` is the admin's address, or null for the command line. */
export async function audit(
  db: Queryable,
  entry: { actor: string | null; action: string; target: string; before?: unknown; after?: unknown }
) {
  await query(
    'INSERT INTO appdata.audit (actor, action, target, before, after) VALUES ($1, $2, $3, $4, $5)',
    [
      entry.actor,
      entry.action,
      entry.target,
      entry.before === undefined ? null : JSON.stringify(entry.before),
      entry.after === undefined ? null : JSON.stringify(entry.after)
    ],
    db
  );
}

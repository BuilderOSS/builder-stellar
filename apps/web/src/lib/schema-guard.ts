/**
 * Reads that must keep working while the web release is ahead of a database migration.
 *
 * Prisma reports a missing table or view as P2021 and a missing column as P2022. A read that
 * touches only new schema (sale gates, migration 0017) falls back to the value it would have
 * before that migration, so a tribe's pages still load until the migration runs.
 */
export function isMissingSchema(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'P2021' || code === 'P2022';
}

/** `read()`, or `fallback()` when the schema it needs is not there yet. Other errors still throw. */
export async function beforeMigration<T>(read: () => Promise<T>, fallback: () => T | Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (isMissingSchema(error)) return fallback();
    throw error;
  }
}

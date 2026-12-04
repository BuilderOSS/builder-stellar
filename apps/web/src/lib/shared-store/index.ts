import { appdataEnabled, query } from '@/lib/appdata/db';

import { createMemoryStore } from './memory';
import { createPostgresStore, SHARED_STORE_TABLES } from './postgres';
import type { SharedStore } from './types';

export type { ChallengeClaim, CountResult, Revocation, SessionRef, SharedStore } from './types';

/**
 * Which store this instance uses.
 *
 * The shared (Postgres) store is used only once it is ready: APP_WRITER_DATABASE_URL is set, and
 * the appdata migration that creates its tables (0002) has been applied and granted to app_writer.
 * Until then the instance keeps its bookkeeping in memory, as it always has. A deployment that
 * already has APP_WRITER_DATABASE_URL for Flag it therefore changes nothing until an operator
 * applies the migration and the grants; each instance then switches within PROBE_RETRY_MS. Once an
 * instance has switched it stays switched; what happens when a later call fails is each caller's
 * choice (see docs/audit/THREAT_MODEL.md §5).
 */

/** How long an instance waits before checking again for the shared store's tables. */
export const PROBE_RETRY_MS = 5 * 60_000;
/** How long it waits after the check itself failed (the database could not be reached). */
export const PROBE_ERROR_RETRY_MS = 30_000;

const memory = createMemoryStore();
let shared: SharedStore | null = null;
let nextProbe = 0;
let probing: Promise<void> | null = null;
let announced: SharedStore['kind'] | null = null;

/** This instance's in-memory store: the default, and the fallback a caller may choose on a failure. */
export function memoryStore(): SharedStore {
  return memory;
}

async function probe() {
  try {
    const [row] = await query<{ ready: boolean | null }>(
      `SELECT bool_and(CASE WHEN to_regclass(t) IS NULL THEN false
                            ELSE has_table_privilege(to_regclass(t), 'SELECT, INSERT, UPDATE, DELETE') END) AS ready
       FROM unnest($1::text[]) AS t`,
      [SHARED_STORE_TABLES]
    );
    if (row?.ready) shared = createPostgresStore();
    else nextProbe = Date.now() + PROBE_RETRY_MS;
  } catch (error) {
    nextProbe = Date.now() + PROBE_ERROR_RETRY_MS;
    console.error(
      '[shared-store] could not check for the shared store:',
      error instanceof Error ? error.message : 'unknown error'
    );
  }
}

function announce(store: SharedStore) {
  if (announced === store.kind) return;
  announced = store.kind;
  console.info(
    store.kind === 'postgres'
      ? '[shared-store] rate limits, sign-in challenges, and revocations are shared through appdata'
      : '[shared-store] rate limits, sign-in challenges, and revocations are kept in this instance’s memory'
  );
}

/** The store to use for this request. */
export async function sharedStore(): Promise<SharedStore> {
  if (shared) return shared;
  if (!appdataEnabled()) return memory;
  if (Date.now() >= nextProbe) {
    probing ??= probe().finally(() => {
      probing = null;
    });
    await probing;
  }
  const store = shared ?? memory;
  announce(store);
  return store;
}

/** Test hook: forget the chosen store and start a fresh memory store's contents. */
export function resetSharedStoreForTests() {
  shared = null;
  nextProbe = 0;
  probing = null;
  announced = null;
  Object.assign(memory, createMemoryStore());
}

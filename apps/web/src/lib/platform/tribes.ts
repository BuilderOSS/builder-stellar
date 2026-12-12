'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { CLASS_LABELS } from '@/lib/chain-reads/renewal';
import type { PlatformTribe } from '@/lib/platform/indexed';

import type { TribeCheck, TribeHealth } from './tribe-health';

/** How many tribes are checked at once: each check is a handful of RPC reads. */
export const TRIBE_CHECK_CONCURRENCY = 3;

export { summarizeTribe, type TribeCheck, type TribeHealth } from './tribe-health';

export type TribeRow =
  | { tribe: PlatformTribe; state: 'loading' }
  | { tribe: PlatformTribe; state: 'error'; error: string; checked?: number }
  | {
      tribe: PlatformTribe;
      state: 'ready';
      health: TribeHealth;
      checked?: number;
      /** When the server read this tribe's storage (ms), which can be before this page opened. */
      checkedAt?: number;
    };

const ORDER: Record<string, number> = { expired: 0, critical: 1, error: 2, soon: 3, loading: 4, healthy: 5 };

/** Worst first; within a state, the one that expires soonest first. */
export function sortTribeRows(rows: TribeRow[]): TribeRow[] {
  const key = (row: TribeRow) => (row.state === 'ready' ? row.health.status : row.state);
  return [...rows].sort((a, b) => {
    const byState = ORDER[key(a)]! - ORDER[key(b)]!;
    if (byState) return byState;
    const left = a.state === 'ready' ? (a.health.earliestLiveUntil ?? -1) : Number.MAX_SAFE_INTEGER;
    const right = b.state === 'ready' ? (b.health.earliestLiveUntil ?? -1) : Number.MAX_SAFE_INTEGER;
    return left - right || a.tribe.name.localeCompare(b.tribe.name);
  });
}

/**
 * While checks are still running, the rows that have finished in the order they finished, so a new
 * result only ever adds a row at the end and nothing already on screen moves.
 */
export function rowsInCheckOrder(rows: TribeRow[]): TribeRow[] {
  const order = (row: TribeRow) => (row.state === 'loading' ? 0 : (row.checked ?? 0));
  return rows.filter((row) => row.state !== 'loading').sort((a, b) => order(a) - order(b));
}

/** Ready rows at "Renew soon" or worse, plus rows that could not be read. */
export function needsRenewal(row: TribeRow) {
  return row.state === 'error' || (row.state === 'ready' && row.health.status !== 'healthy');
}

export function earliestClassLabel(health: TribeHealth) {
  return health.earliestClass ? CLASS_LABELS[health.earliestClass] : null;
}

/** Run `work` over `items` with at most `limit` in flight. */
export async function eachLimited<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]!;
      await work(item);
    }
  });
  await Promise.all(runners);
}

type TribeList = { tribes: PlatformTribe[]; checks: Record<string, TribeCheck> };

async function fetchTribes(): Promise<TribeList> {
  const response = await fetch('/api/platform/tribes', { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = (await response.json()) as Partial<TribeList>;
  return { tribes: body.tribes ?? [], checks: body.checks ?? {} };
}

/** One tribe's check from the server: its cached result, or a new read with `fresh`. */
async function fetchTribeCheck(tribe: PlatformTribe, fresh: boolean): Promise<TribeCheck> {
  const params = new URLSearchParams({ daoId: tribe.daoId });
  if (fresh) params.set('fresh', '1');
  const response = await fetch(`/api/platform/tribes/health?${params}`, { cache: 'no-store' });
  const body = (await response.json().catch(() => ({}))) as { check?: TribeCheck; message?: string };
  if (!response.ok || !body.check) throw new Error(body.message || `HTTP ${response.status}`);
  return body.check;
}

/** The oldest check among the rows read so far (ms), so "Checked …" never overstates how recent they are. */
export function oldestCheckedAt(rows: TribeRow[] | null): number | null {
  let oldest: number | null = null;
  for (const row of rows ?? [])
    if (row.state === 'ready' && row.checkedAt !== undefined && (oldest === null || row.checkedAt < oldest))
      oldest = row.checkedAt;
  return oldest;
}

/**
 * Every tribe's storage health, checked a few at a time by the server. The server keeps each result
 * for a few minutes, so a reload fills in at once from what it holds and checks only the rest;
 * `refresh` ("Check again") reads every tribe afresh. Rows fill in as they finish; each one can
 * fail and be retried on its own.
 */
export function usePlatformTribes() {
  const [rows, setRows] = useState<TribeRow[] | null>(null);
  const [listError, setListError] = useState('');
  // True once a full pass of checks has finished; a single retry afterwards doesn't unset it.
  const [settled, setSettled] = useState(false);
  const generation = useRef(0);
  // Counts finished checks, so rows can be shown in the order their results arrived.
  const finished = useRef(0);

  const check = useCallback(async (tribe: PlatformTribe, run: number, fresh: boolean) => {
    const update = (row: TribeRow) => {
      if (run !== generation.current) return;
      setRows((current) => current?.map((r) => (r.tribe.daoId === tribe.daoId ? row : r)) ?? current);
    };
    update({ tribe, state: 'loading' });
    try {
      const { health, checkedAt } = await fetchTribeCheck(tribe, fresh);
      update({ tribe, state: 'ready', health, checkedAt, checked: ++finished.current });
    } catch (error) {
      update({
        tribe,
        state: 'error',
        error: error instanceof Error ? error.message : String(error),
        checked: ++finished.current
      });
    }
  }, []);

  // Results land in promise callbacks, never synchronously in the effect.
  const start = useCallback(
    (run: number, fresh: boolean) =>
      fetchTribes().then(
        async ({ tribes, checks }) => {
          if (run !== generation.current) return;
          setListError('');
          setSettled(false);
          const held = (tribe: PlatformTribe) => (fresh ? undefined : checks[tribe.daoId]);
          setRows(
            tribes.map((tribe): TribeRow => {
              const found = held(tribe);
              return found
                ? {
                    tribe,
                    state: 'ready',
                    health: found.health,
                    checkedAt: found.checkedAt,
                    checked: ++finished.current
                  }
                : { tribe, state: 'loading' };
            })
          );
          const unchecked = tribes.filter((tribe) => !held(tribe));
          await eachLimited(unchecked, TRIBE_CHECK_CONCURRENCY, (tribe) => check(tribe, run, fresh));
          if (run === generation.current) setSettled(true);
        },
        (error: unknown) => {
          if (run !== generation.current) return;
          setListError(error instanceof Error ? error.message : String(error));
          setRows((current) => current ?? []);
          setSettled(true);
        }
      ),
    [check]
  );

  useEffect(() => {
    void start(++generation.current, false);
  }, [start]);

  /** "Check again": every tribe read from chain now, past the server's cache. */
  const refresh = useCallback(() => start(++generation.current, true), [start]);

  const retry = useCallback((tribe: PlatformTribe) => void check(tribe, generation.current, true), [check]);
  const checked = rows?.filter((row) => row.state !== 'loading').length ?? 0;
  const checkedAt = settled ? oldestCheckedAt(rows) : null;
  return { rows, listError, refresh, retry, checked, settled, total: rows?.length ?? 0, checkedAt };
}

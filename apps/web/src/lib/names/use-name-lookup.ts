'use client';

import { useEffect, useState } from 'react';
import useSWR from 'swr';

import { isLookupName, type NameLookup } from './name-input';

const DEBOUNCE_MS = 400;

async function fetchLookup(url: string): Promise<NameLookup> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Name lookup failed: ${response.status}`);
  return (await response.json()) as NameLookup;
}

/**
 * Look up the name in `text` once typing pauses. `lookup` belongs to the current text only (never
 * a stale one); `pending` is true while a name waits for the pause or the answer.
 */
export function useNameLookup(text: string): { lookup?: NameLookup; pending: boolean } {
  const trimmed = text.trim();
  const [debounced, setDebounced] = useState(trimmed);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(trimmed), DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [trimmed]);

  const isName = isLookupName(trimmed);
  const key = isName && debounced === trimmed ? `/api/names?q=${encodeURIComponent(trimmed)}` : null;
  const { data, error, isLoading } = useSWR(key, fetchLookup, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
    dedupingInterval: 60_000
  });

  if (!isName) return { pending: false };
  if (!key || isLoading) return { pending: true };
  if (error || !data) return { lookup: { status: 'unavailable', name: trimmed }, pending: false };
  return { lookup: data, pending: false };
}

async function fetchOwnsName(url: string): Promise<boolean | null> {
  const response = await fetch(url);
  if (!response.ok) return null;
  const body = (await response.json()) as { ownsName?: boolean | null };
  return typeof body.ownsName === 'boolean' ? body.ownsName : null;
}

/**
 * Whether `address` owns a `.xlm` name: true or false once known, undefined while loading, null
 * when it could not be checked. Pass null to skip the check.
 */
export function useOwnsName(address: string | null): boolean | null | undefined {
  const { data } = useSWR(address ? `/api/names/owner?address=${encodeURIComponent(address)}` : null, fetchOwnsName, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
    dedupingInterval: 10 * 60_000
  });
  return data;
}

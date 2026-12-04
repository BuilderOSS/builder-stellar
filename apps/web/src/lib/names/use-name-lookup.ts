'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import useSWR from 'swr';

import { isLookupName, type NameLookup } from './name-input';
import type { AddressName, AddressNameResponse } from './owned-names';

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

const REMEMBERED_PREFIX = 'builder.address-name.v1.';

function readRemembered(raw: string | null): AddressName | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<AddressName>;
    return typeof value.name === 'string' && Number.isInteger(value.tokenId)
      ? { name: value.name, tokenId: value.tokenId! }
      : null;
  } catch {
    return null;
  }
}

function storedName(address: string): string | null {
  try {
    return window.localStorage.getItem(REMEMBERED_PREFIX + address);
  } catch {
    // Storage can be denied (private browsing): the name is then looked up on every visit.
    return null;
  }
}

function rememberName(address: string, name: AddressName | null) {
  try {
    if (name) window.localStorage.setItem(REMEMBERED_PREFIX + address, JSON.stringify(name));
    else window.localStorage.removeItem(REMEMBERED_PREFIX + address);
  } catch {
    // Not remembered; the next visit looks it up again.
  }
}

const subscribeToStorage = (onChange: () => void) => {
  window.addEventListener('storage', onChange);
  return () => window.removeEventListener('storage', onChange);
};

async function fetchAddressName(url: string): Promise<AddressName | null> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Name lookup failed: ${response.status}`);
  return ((await response.json()) as AddressNameResponse).name;
}

/**
 * The `.xlm` name to show for `address` (pass null to skip). `name` is null until one is known;
 * `known` is true once the server has answered, so "no name" can be told apart from "not yet".
 *
 * The name shown last time is kept in this browser: it shows at once on the next visit, and the
 * server is asked to check that one name (`token`) before it looks any further. The server never
 * trusts the hint; it only says which name to check.
 */
export function useAddressName(address: string | null): { name: string | null; known: boolean } {
  const raw = useSyncExternalStore(
    subscribeToStorage,
    () => (address ? storedName(address) : null),
    () => null
  );
  const remembered = useMemo(() => readRemembered(raw), [raw]);
  const key = address
    ? `/api/names/owner?address=${encodeURIComponent(address)}${remembered ? `&token=${remembered.tokenId}` : ''}`
    : null;
  const { data } = useSWR(key, fetchAddressName, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
    dedupingInterval: 10 * 60_000
  });

  useEffect(() => {
    if (address && data !== undefined) rememberName(address, data);
  }, [address, data]);

  if (!address) return { name: null, known: false };
  if (data !== undefined) return { name: data?.name ?? null, known: true };
  return { name: remembered?.name ?? null, known: false };
}

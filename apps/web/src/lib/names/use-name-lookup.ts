'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import useSWR, { mutate } from 'swr';

import { isLookupName, type NameLookup } from './name-input';
import type { AddressName, AddressNameResponse, ChosenNamesResponse } from './owned-names';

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
/** Fired in this tab when the remembered name changes; `storage` fires only in other tabs. */
const REMEMBERED_EVENT = 'builder:address-name';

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
    const key = REMEMBERED_PREFIX + address;
    const next = name ? JSON.stringify(name) : null;
    if (window.localStorage.getItem(key) === next) return;
    if (next) window.localStorage.setItem(key, next);
    else window.localStorage.removeItem(key);
    window.dispatchEvent(new Event(REMEMBERED_EVENT));
  } catch {
    // Not remembered; the next visit looks it up again.
  }
}

const subscribeToStorage = (onChange: () => void) => {
  window.addEventListener('storage', onChange);
  window.addEventListener(REMEMBERED_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(REMEMBERED_EVENT, onChange);
  };
};

const ownerUrl = (address: string) => `/api/names/owner?address=${encodeURIComponent(address)}`;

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
  const key = address ? `${ownerUrl(address)}${remembered ? `&token=${remembered.tokenId}` : ''}` : null;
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

const CHOSEN_URL = '/api/names/chosen';

async function fetchChosenNames(url: string): Promise<ChosenNamesResponse> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Names could not be read: ${response.status}`);
  return (await response.json()) as ChosenNamesResponse;
}

/**
 * The signed-in account's names and which one shows, for the You sheet's picker. Pass false to
 * skip. Undefined while loading, or when choosing is not set up on this site or the read fails.
 */
export function useChosenNames(enabled: boolean): ChosenNamesResponse | undefined {
  const { data } = useSWR(enabled ? CHOSEN_URL : null, fetchChosenNames, {
    revalidateOnFocus: false,
    shouldRetryOnError: false
  });
  return data;
}

/**
 * Show `tokenId`'s name for the signed-in `address` from now on. Saves the choice, remembers the
 * name in this browser, and refreshes every place that shows it. Throws with a message for people
 * when it is refused.
 */
export async function chooseName(address: string, tokenId: number): Promise<AddressName> {
  const response = await fetch(CHOSEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tokenId })
  });
  const body = (await response.json().catch(() => ({}))) as { name?: AddressName; message?: string };
  if (!response.ok || !body.name) throw new Error(body.message ?? 'Your choice could not be saved right now.');
  rememberName(address, body.name);
  await Promise.all([
    mutate((key) => typeof key === 'string' && key.startsWith(ownerUrl(address)), body.name, { revalidate: false }),
    mutate(CHOSEN_URL)
  ]);
  return body.name;
}

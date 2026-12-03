'use client';

import useSWR from 'swr';
import useSWRInfinite from 'swr/infinite';

import type {
  FeedbackAccess,
  FeedbackSubmit,
  FeedbackUpdate,
  InboxPage,
  InboxReport,
  MyFeedback,
  MyFeedbackPage,
  Tester
} from './contract';

/** An API refusal, with the message the route wrote for people. */
export class FeedbackRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'FeedbackRequestError';
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: init?.body ? { 'Content-Type': 'application/json', ...init.headers } : init?.headers
  });
  const body = (await response.json().catch(() => null)) as { message?: string } | null;
  if (!response.ok) {
    throw new FeedbackRequestError(response.status, body?.message ?? 'Flag it is unavailable right now.');
  }
  return body as T;
}

const NO_ACCESS: FeedbackAccess = { enabled: false, tester: false, admin: false };

/**
 * Whether the signed-in account sees the Flag it tab and reads the inbox. Asked only once signed
 * in (`address`), and again when the account changes. A failure reads as no access.
 */
export function useFeedbackAccess(address: string | null | undefined) {
  const { data } = useSWR(address ? ['feedback-access', address] : null, () =>
    request<FeedbackAccess>('/api/feedback/me').catch(() => NO_ACCESS)
  );
  return data ?? NO_ACCESS;
}

/** The tester's own flags, 50 a page; `since` is when they last opened the card. */
export function useMyFlags(since: string, enabled: boolean) {
  const pages = useSWRInfinite<MyFeedbackPage>(
    (index, previous: MyFeedbackPage | null) => {
      if (!enabled) return null;
      if (index > 0 && !previous?.nextCursor) return null;
      const params = new URLSearchParams({ since });
      if (index > 0 && previous?.nextCursor) params.set('cursor', previous.nextCursor);
      return `/api/feedback/mine?${params}`;
    },
    (url: string) => request<MyFeedbackPage>(url),
    { revalidateFirstPage: true, dedupingInterval: 30_000 }
  );
  const first = pages.data?.[0];
  const last = pages.data?.[pages.data.length - 1];
  return {
    items: pages.data?.flatMap((p) => p.items),
    total: first?.total ?? 0,
    changedSince: first?.changedSince ?? 0,
    hasMore: Boolean(last?.nextCursor),
    loadingMore: pages.isValidating && pages.size > (pages.data?.length ?? 0),
    loadMore: () => void pages.setSize(pages.size + 1),
    refresh: () => void pages.mutate()
  };
}

export type MyFlags = ReturnType<typeof useMyFlags>;

export const feedbackApi = {
  submit: (body: FeedbackSubmit) =>
    request<{ report: MyFeedback }>('/api/feedback', { method: 'POST', body: JSON.stringify(body) }),
  inbox: (query: URLSearchParams) => request<InboxPage>(`/api/feedback/inbox?${query}`),
  report: (id: string) => request<{ report: InboxReport }>(`/api/feedback/inbox/${id}`),
  update: (id: string, body: FeedbackUpdate) =>
    request<{ report: InboxReport }>(`/api/feedback/inbox/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  testers: () => request<{ testers: Tester[] }>('/api/feedback/testers'),
  addTester: (address: string, label: string) =>
    request<{ tester: Tester }>('/api/feedback/testers', { method: 'POST', body: JSON.stringify({ address, label }) }),
  removeTester: (address: string) =>
    request<{ address: string }>(`/api/feedback/testers/${address}`, { method: 'DELETE' })
};

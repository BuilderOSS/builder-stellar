import { beforeEach, describe, expect, it, vi } from 'vitest';

const G = `G${'A'.repeat(55)}`;
const ADMIN = `G${'B'.repeat(55)}`;

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  session: vi.fn(),
  getSession: vi.fn(),
  crossSite: vi.fn(),
  access: vi.fn(),
  submit: vi.fn(),
  listMine: vi.fn(),
  listInbox: vi.fn(),
  getReport: vi.fn(),
  update: vi.fn(),
  screenshot: vi.fn(),
  addTester: vi.fn(),
  notify: vi.fn(),
  after: vi.fn()
}));

vi.mock('@/lib/appdata/db', () => ({ appdataEnabled: mocks.enabled }));
vi.mock('@/lib/auth/server', async () => {
  class AuthError extends Error {
    constructor(
      public code: string,
      message: string
    ) {
      super(message);
    }
  }
  return {
    AuthError,
    requireAuthenticatedSession: mocks.session,
    getAuthSession: mocks.getSession,
    rejectCrossSiteRequest: mocks.crossSite,
    getAuthOrigin: () => 'https://dev.tribes.build'
  };
});
vi.mock('@/lib/feedback/access', () => ({ accessFor: mocks.access }));
vi.mock('@/lib/feedback/notify', () => ({ notifyNewFlag: mocks.notify }));
vi.mock('@/lib/feedback/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/feedback/reports')>();
  return {
    ...actual,
    submitReport: mocks.submit,
    listMine: mocks.listMine,
    listInbox: mocks.listInbox,
    getReport: mocks.getReport,
    updateReport: mocks.update,
    readScreenshot: mocks.screenshot
  };
});
vi.mock('@/lib/feedback/testers', () => ({ addTester: mocks.addTester, listTesters: vi.fn(), removeTester: vi.fn() }));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: mocks.after
}));

import { FeedbackError } from '@/lib/feedback/reports';

import { GET as inboxReport, PATCH as triage } from './inbox/[id]/route';
import { GET as screenshot } from './inbox/[id]/screenshots/[position]/route';
import { GET as inbox } from './inbox/route';
import { GET as me } from './me/route';
import { GET as mine } from './mine/route';
import { POST as send } from './route';
import { POST as addTester } from './testers/route';

const ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const post = (body: unknown, path = '/api/feedback') =>
  new Request(`https://dev.tribes.build${path}`, { method: 'POST', body: JSON.stringify(body) });
const get = (path: string) => new Request(`https://dev.tribes.build${path}`);
const params = <T>(value: T) => ({ params: Promise.resolve(value) });

const signedInAs = (address: string, access: { tester: boolean; admin: boolean }) => {
  mocks.session.mockResolvedValue({ address, network: 'testnet' });
  mocks.access.mockResolvedValue(access);
};

describe('Flag it API', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.enabled.mockReturnValue(true);
    mocks.crossSite.mockReturnValue(null);
  });

  it('answers 503 everywhere when the store is not set up, and /me says it is off', async () => {
    mocks.enabled.mockReturnValue(false);
    expect((await send(post({}))).status).toBe(503);
    expect((await inbox(get('/api/feedback/inbox'))).status).toBe(503);
    const access = await me();
    expect(await access.json()).toEqual({ enabled: false, tester: false, admin: false });
  });

  it('tells a visitor and a signed-in account what they see, uncached', async () => {
    mocks.getSession.mockResolvedValue({});
    expect(await (await me()).json()).toEqual({ enabled: true, tester: false, admin: false });
    mocks.getSession.mockResolvedValue({ address: G });
    mocks.access.mockResolvedValue({ tester: true, admin: false });
    const response = await me();
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ enabled: true, tester: true, admin: false });
  });

  it('refuses a signed-out caller, a non-tester and a cross-site write', async () => {
    const { AuthError } = await import('@/lib/auth/server');
    mocks.session.mockRejectedValue(new AuthError('UNAUTHENTICATED', 'x'));
    expect((await send(post({}))).status).toBe(401);

    signedInAs(G, { tester: false, admin: false });
    expect((await send(post({}))).status).toBe(403);
    expect((await mine(get('/api/feedback/mine'))).status).toBe(403);

    mocks.crossSite.mockReturnValue(new Response(null, { status: 403 }));
    signedInAs(G, { tester: true, admin: false });
    expect((await send(post({}))).status).toBe(403);
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it('stores a tester’s flag, then sends the webhook after the response', async () => {
    signedInAs(G, { tester: true, admin: false });
    mocks.submit.mockResolvedValue({ id: ID, kind: 'bug', path: '/', message: 'Broken' });
    const response = await send(post({ kind: 'bug', message: 'Broken' }));
    expect(response.status).toBe(201);
    expect(mocks.submit).toHaveBeenCalledWith(G, { kind: 'bug', message: 'Broken' });
    expect(mocks.notify).not.toHaveBeenCalled();
    await mocks.after.mock.calls[0]?.[0]();
    expect(mocks.notify).toHaveBeenCalledWith(
      expect.objectContaining({ id: ID, reporter: G }),
      'https://dev.tribes.build'
    );
  });

  it('passes on the hourly limit with Retry-After, and hides other errors', async () => {
    signedInAs(G, { tester: true, admin: false });
    mocks.submit.mockRejectedValue(new FeedbackError(429, 'RATE_LIMITED', 'Wait', 120));
    const limited = await send(post({}));
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBe('120');

    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.submit.mockRejectedValue(new Error('password authentication failed for user app_writer'));
    const down = await send(post({}));
    expect(down.status).toBe(503);
    expect(JSON.stringify(await down.json())).not.toContain('password');
  });

  it('refuses a body too large to read', async () => {
    signedInAs(G, { tester: true, admin: false });
    const big = new Request('https://dev.tribes.build/api/feedback', {
      method: 'POST',
      headers: { 'content-length': String(4 * 1024 * 1024) },
      body: 'x'
    });
    expect((await send(big)).status).toBe(413);
  });

  it('keeps the inbox, a report, its screenshots and testers to the platform admin', async () => {
    signedInAs(G, { tester: true, admin: false });
    expect((await inbox(get('/api/feedback/inbox'))).status).toBe(403);
    expect((await inboxReport(get(`/api/feedback/inbox/${ID}`), params({ id: ID }))).status).toBe(403);
    expect((await screenshot(get('/x'), params({ id: ID, position: '0' }))).status).toBe(403);
    expect((await addTester(post({ address: G }, '/api/feedback/testers'))).status).toBe(403);
    expect(mocks.listInbox).not.toHaveBeenCalled();
    expect(mocks.screenshot).not.toHaveBeenCalled();
  });

  it('serves the admin a screenshot privately, as an image only', async () => {
    signedInAs(ADMIN, { tester: true, admin: true });
    mocks.screenshot.mockResolvedValue({ mime: 'image/webp', data: Buffer.from([1, 2, 3]) });
    const response = await screenshot(get('/x'), params({ id: ID, position: '1' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('image/webp');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(mocks.screenshot).toHaveBeenCalledWith(ID, 1);
    expect((await screenshot(get('/x'), params({ id: ID, position: '3' }))).status).toBe(404);
    expect((await screenshot(get('/x'), params({ id: 'nope', position: '0' }))).status).toBe(404);
  });

  it('lets the admin triage with a valid body only', async () => {
    signedInAs(ADMIN, { tester: true, admin: true });
    mocks.update.mockResolvedValue({ id: ID, status: 'seen' });
    const patch = (body: unknown) =>
      triage(new Request('https://x', { method: 'PATCH', body: JSON.stringify(body) }), params({ id: ID }));
    expect((await patch({ status: 'seen' })).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith(ADMIN, ID, { status: 'seen' });
    expect((await patch({ status: 'done' })).status).toBe(422);
    expect((await patch({ status: 'fixed', fixedIn: 'http://insecure' })).status).toBe(422);
  });

  it('pages the tester’s own flags with a valid cursor only', async () => {
    signedInAs(G, { tester: true, admin: false });
    mocks.listMine.mockResolvedValue({ items: [], total: 0, changedSince: 0, nextCursor: null });
    expect((await mine(get(`/api/feedback/mine?cursor=${ID}`))).status).toBe(200);
    expect(mocks.listMine).toHaveBeenCalledWith(G, { cursor: ID });
    expect((await mine(get('/api/feedback/mine?cursor=1;drop'))).status).toBe(422);
  });
});

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { initBotId } = vi.hoisted(() => ({ initBotId: vi.fn() }));
vi.mock('botid/client/core', () => ({ initBotId }));

import { CHALLENGE_TIMEOUT_MS, initBotProtection } from './client';
import { BOT_PROTECTED_ROUTES } from './routes';

const UPLOAD = '/api/uploads/pinata-url';
const network = vi.fn();
const removeScript = vi.fn();
/** How the stand-in for BotID's script behaves; resolves once the challenge is ready. */
let challenge: () => Promise<void>;

beforeEach(() => {
  network.mockReset().mockImplementation(async () => new Response('{}'));
  removeScript.mockReset();
  challenge = async () => {};
  vi.stubGlobal('location', new URL('https://tribes.build/create'));
  vi.stubGlobal('document', { querySelector: () => ({ remove: removeScript }) });
  vi.stubGlobal('window', { fetch: network });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  // As botid does: wait for the challenge, add a header, call the fetch that was there before.
  initBotId.mockImplementation(() => {
    const previous = window.fetch;
    window.fetch = async (input, init) => {
      const url = new URL(String(input), location.href);
      if (!BOT_PROTECTED_ROUTES.some((route) => route.path === url.pathname)) return previous(input, init);
      await challenge();
      return previous(input, { ...init, headers: { ...init?.headers, 'x-is-human': '1' } });
    };
  });
  initBotProtection();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const sentHeaders = () => network.mock.calls[0]?.[1]?.headers;

describe('initBotProtection', () => {
  it("sends a protected request once, with BotID's header and no trace of the tracking", async () => {
    await window.fetch(UPLOAD, { method: 'POST', body: 'x' });
    expect(network).toHaveBeenCalledTimes(1);
    expect(sentHeaders()).toEqual({ 'x-is-human': '1' });
    expect(Object.getOwnPropertySymbols(network.mock.calls[0]![1])).toEqual([]);
  });

  it('leaves other requests alone', async () => {
    await window.fetch('/api/dashboard');
    expect(network).toHaveBeenCalledWith('/api/dashboard', undefined);
  });

  it('sends the request without BotID when its script fails, and lets the next one retry', async () => {
    challenge = () => Promise.reject(new Error('blocked'));
    const response = await window.fetch(UPLOAD, { method: 'POST' });
    expect(response.ok).toBe(true);
    expect(network).toHaveBeenCalledTimes(1);
    expect(sentHeaders()).toBeUndefined();
    expect(removeScript).toHaveBeenCalled();
  });

  it('sends the request without BotID when its script hangs, and never sends it twice', async () => {
    vi.useFakeTimers();
    let ready = () => {};
    challenge = () => new Promise<void>((resolve) => (ready = resolve));
    const pending = window.fetch(UPLOAD, { method: 'POST' });
    await vi.advanceTimersByTimeAsync(CHALLENGE_TIMEOUT_MS);
    await pending;
    ready();
    await vi.advanceTimersByTimeAsync(0);
    expect(network).toHaveBeenCalledTimes(1);
  });

  it('stops waiting when the caller cancels, and does not send the request', async () => {
    challenge = () => new Promise<void>(() => {});
    const controller = new AbortController();
    const pending = window.fetch(UPLOAD, { method: 'POST', signal: controller.signal });
    controller.abort(new Error('cancelled'));
    await expect(pending).rejects.toThrow('cancelled');
    expect(network).not.toHaveBeenCalled();
  });

  it('passes on a network failure after the request went out, without a second try', async () => {
    network.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(window.fetch(UPLOAD, { method: 'POST' })).rejects.toThrow('Failed to fetch');
    expect(network).toHaveBeenCalledTimes(1);
  });
});

describe('BOT_PROTECTED_ROUTES', () => {
  it('lists exactly the routes that run the check', () => {
    const root = path.resolve(import.meta.dirname, '../../app');
    const checked = readdirSync(path.join(root, 'api'), { recursive: true })
      .map((file) => path.join('api', String(file)))
      .filter((file) => file.endsWith('route.ts'))
      .filter((file) => readFileSync(path.join(root, file), 'utf8').includes('requireUploadAccount('))
      .map((file) => `/${path.dirname(file)}`);
    expect(checked.sort()).toEqual(BOT_PROTECTED_ROUTES.map((route) => route.path).sort());
  });
});

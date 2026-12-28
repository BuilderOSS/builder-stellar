import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { checkBotId } = vi.hoisted(() => ({ checkBotId: vi.fn() }));
vi.mock('botid/server', () => ({ checkBotId }));

/** The `x-is-human` header of the request; null when it is missing. */
let proof: string | null;
vi.mock('next/headers', () => ({ headers: async () => new Headers(proof === null ? {} : { 'x-is-human': proof }) }));

import { BOT_CHECK_TIMEOUT_MS, isBlockedBot } from './server';

beforeEach(() => {
  proof = '{"b":0}';
  vi.stubEnv('VERCEL', '1');
  vi.stubEnv('BOTID_ENFORCE', '');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  checkBotId.mockReset();
});

describe('isBlockedBot', () => {
  it('lets people through and refuses bots', async () => {
    checkBotId.mockResolvedValue({ isBot: false });
    expect(await isBlockedBot('complete')).toBe(false);
    checkBotId.mockResolvedValue({ isBot: true });
    expect(await isBlockedBot('complete')).toBe(true);
  });

  it.each([null, '', 'junk', '"text"', '[]', 'null'])(
    'refuses the header value %j without asking BotID',
    async (value) => {
      proof = value;
      checkBotId.mockRejectedValue(new Error('bad request'));
      expect(await isBlockedBot('complete')).toBe(true);
      expect(checkBotId).not.toHaveBeenCalled();
    }
  );

  it('only logs bots when BOTID_ENFORCE is false', async () => {
    vi.stubEnv('BOTID_ENFORCE', 'false');
    checkBotId.mockResolvedValue({ isBot: true });
    expect(await isBlockedBot('complete')).toBe(false);
    expect(console.warn).toHaveBeenCalledWith('[bot-check] bot detected', { route: 'complete', blocked: false });
  });

  it('lets the request through, and logs, when BotID errors or gives no verdict', async () => {
    checkBotId.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ isBot: undefined });
    expect(await isBlockedBot('complete')).toBe(false);
    expect(await isBlockedBot('complete')).toBe(false);
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it('lets the request through when BotID hangs', async () => {
    vi.useFakeTimers();
    checkBotId.mockReturnValue(new Promise(() => {}));
    const pending = isBlockedBot('complete');
    await vi.advanceTimersByTimeAsync(BOT_CHECK_TIMEOUT_MS);
    expect(await pending).toBe(false);
  });

  it('does nothing off Vercel', async () => {
    vi.stubEnv('VERCEL', '');
    expect(await isBlockedBot('complete')).toBe(false);
    expect(checkBotId).not.toHaveBeenCalled();
  });
});

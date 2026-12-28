import { checkBotId } from 'botid/server';
import { headers } from 'next/headers';

export const BOT_CHECK_TIMEOUT_MS = 3_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('BotID check timed out')), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

/**
 * Whether the request carries what BotID's browser script sends: a JSON object in `x-is-human`.
 * Checked here because the caller controls this header, and a value that made BotID answer with an
 * error would otherwise count as a BotID failure and be let through.
 */
async function hasBotIdHeader(): Promise<boolean> {
  try {
    const value: unknown = JSON.parse((await headers()).get('x-is-human') ?? '');
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

/**
 * Whether Vercel BotID (the free basic check) says this request is a bot's and it should be refused.
 *
 * Only on Vercel, which supplies the check. A request without BotID's header is a bot's. If BotID
 * fails, times out or gives no verdict, the request goes through and the failure is logged: the
 * limits and the account checks still apply.
 * BOTID_ENFORCE=false logs detections without refusing them.
 */
export async function isBlockedBot(route: string): Promise<boolean> {
  if (process.env.VERCEL !== '1') return false;
  try {
    if (await hasBotIdHeader()) {
      const { isBot } = await withTimeout(
        checkBotId({ advancedOptions: { checkLevel: 'basic' } }),
        BOT_CHECK_TIMEOUT_MS
      );
      // botid ignores the HTTP status of its own call, so an API error arrives without a verdict.
      if (typeof isBot !== 'boolean') throw new Error('BotID gave no verdict');
      if (!isBot) return false;
    }
  } catch (error) {
    console.error('[bot-check] failed, request allowed:', error instanceof Error ? error.message : 'unknown error');
    return false;
  }
  const enforce = process.env.BOTID_ENFORCE?.trim().toLowerCase() !== 'false';
  console.warn('[bot-check] bot detected', { route, blocked: enforce });
  return enforce;
}

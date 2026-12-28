import { checkBotId } from 'botid/server';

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
 * Whether Vercel BotID (the free basic check) says this request is a bot's and it should be refused.
 *
 * Only on Vercel, which supplies the check. If BotID fails, times out or gives no verdict, the
 * request goes through and the failure is logged: the limits and the account checks still apply.
 * BOTID_ENFORCE=false logs detections without refusing them.
 */
export async function isBlockedBot(route: string): Promise<boolean> {
  if (process.env.VERCEL !== '1') return false;
  try {
    const { isBot } = await withTimeout(checkBotId({ advancedOptions: { checkLevel: 'basic' } }), BOT_CHECK_TIMEOUT_MS);
    // botid ignores the HTTP status of its own call, so an API error arrives without a verdict.
    if (typeof isBot !== 'boolean') throw new Error('BotID gave no verdict');
    if (!isBot) return false;
  } catch (error) {
    console.error('[bot-check] failed, request allowed:', error instanceof Error ? error.message : 'unknown error');
    return false;
  }
  const enforce = process.env.BOTID_ENFORCE?.trim().toLowerCase() !== 'false';
  console.warn('[bot-check] bot detected', { route, blocked: enforce });
  return enforce;
}

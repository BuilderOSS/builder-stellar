import { initBotId } from 'botid/client/core';

import { BOT_PROTECTED_ROUTES } from './routes';

export const CHALLENGE_TIMEOUT_MS = 10_000;

const ON_SEND = Symbol('onSend');

type TrackedInit = RequestInit & { [ON_SEND]?: () => void };

function isProtected(input: RequestInfo | URL, init?: RequestInit) {
  const request = input instanceof Request ? input : undefined;
  const url = new URL(request?.url ?? String(input), location.href);
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
  return (
    url.origin === location.origin &&
    BOT_PROTECTED_ROUTES.some((route) => route.path === url.pathname && route.method === method)
  );
}

/**
 * Start BotID in the browser, and limit how long a request can wait for it.
 *
 * BotID replaces `window.fetch` with a version that loads a challenge script before it sends a
 * protected request. If that script is blocked or fails, the request is never sent, and later ones
 * wait forever. Here such a request is sent without BotID's headers instead, so the server decides:
 * it refuses it with a message that says what to do, or lets it through when BOTID_ENFORCE=false.
 *
 * `ON_SEND` travels through BotID on the request options, which tells us when BotID is done and the
 * request really goes out. The time limit covers only that wait.
 */
export function initBotProtection() {
  const nativeFetch = window.fetch;

  window.fetch = async (input: RequestInfo | URL, init?: TrackedInit) => {
    const { [ON_SEND]: onSend, ...rest } = init ?? {};
    if (!onSend) return nativeFetch.call(window, input, init);
    onSend();
    return nativeFetch.call(window, input, rest);
  };

  initBotId({ protect: BOT_PROTECTED_ROUTES });

  const botIdFetch = window.fetch;

  window.fetch = (input: RequestInfo | URL, init?: TrackedInit) => {
    // BotID can call `window.fetch` again for a request that is already tracked.
    if (init?.[ON_SEND] || !isProtected(input, init)) return botIdFetch.call(window, input, init);

    return new Promise<Response>((resolve, reject) => {
      // As in `fetch`, an explicit `signal: null` overrides the one on a Request.
      const signal = init?.signal === undefined && input instanceof Request ? input.signal : init?.signal;
      let state: 'waiting' | 'sent' | 'abandoned' = 'waiting';

      const stopWaiting = (next: 'sent' | 'abandoned') => {
        state = next;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      };

      const onAbort = () => {
        stopWaiting('abandoned');
        reject(signal?.reason);
      };

      const sendWithoutBotId = () => {
        stopWaiting('abandoned');
        console.error('BotID did not load; sending the request without it');
        // BotID never reloads a script tag that is already there, so remove the failed one to give
        // the next request a chance.
        document.querySelector('script[src*="/a-4-a/c.js"]')?.remove();
        nativeFetch.call(window, input, init).then(resolve, reject);
      };

      const timer = setTimeout(sendWithoutBotId, CHALLENGE_TIMEOUT_MS);

      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort);

      const onSend = () => {
        // This request already went out without BotID, or was cancelled: never send it twice.
        if (state === 'abandoned') throw new Error('Request abandoned');
        stopWaiting('sent');
      };

      const tracked: TrackedInit = { ...init, [ON_SEND]: onSend };
      botIdFetch.call(window, input, tracked).then(resolve, (error) => {
        if (state === 'waiting') sendWithoutBotId();
        else if (state === 'sent') reject(error);
      });
    });
  };
}

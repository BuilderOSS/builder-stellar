/**
 * The API routes that run a Vercel BotID check (docs/BOT_PROTECTION.md).
 *
 * The browser adds BotID's headers only to requests listed here, and the server treats a request
 * without them as a bot. So this list and the routes that call `requireUploadAccount`
 * (lib/upload-access.ts), which runs the check, must match; client.test.ts checks that.
 *
 * Sign-in is left out on purpose: a BotID script that is blocked or down must never stop anyone
 * signing in. It keeps its rate limit, its origin check and the wallet signature.
 */
export const BOT_PROTECTED_ROUTES = [
  { path: '/api/pinata/generate-jwt', method: 'POST' },
  { path: '/api/pinata/pin-cid', method: 'POST' },
  { path: '/api/uploads/complete', method: 'POST' },
  { path: '/api/uploads/pinata-url', method: 'POST' }
];

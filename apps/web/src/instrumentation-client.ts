/**
 * Runs in the browser before the app's own code (Next's instrumentation-client hook).
 *
 * Zod compiles object schemas into a faster parser with `new Function`, after probing whether it
 * may. The page Content-Security-Policy has no 'unsafe-eval', so the probe and the compile each
 * raised a violation report on every page. Jitless mode skips both; parsing gives the same results.
 */
import { z } from 'zod';

import { initBotProtection } from '@/lib/bot-protection/client';

z.config({ jitless: true });

// Vercel BotID on the upload routes (docs/BOT_PROTECTION.md). Builds made off Vercel leave it out.
if (process.env.NEXT_PUBLIC_BOT_PROTECTION === '1') initBotProtection();

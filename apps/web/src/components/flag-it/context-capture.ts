// What a report carries without the tester typing it: the screen, the browser, and the last few
// uncaught errors on the page. The server adds the site and the deployed commit itself.

import type { FeedbackContext } from '@/lib/feedback/contract';
import { scrubText } from '@/lib/feedback/rules';

const MAX_ERRORS = 5;
const errors: string[] = [];
let installed = false;

function remember(message: unknown) {
  const text = typeof message === 'string' ? message : String(message ?? '');
  if (!text.trim()) return;
  errors.push(scrubText(text).slice(0, 500));
  if (errors.length > MAX_ERRORS) errors.shift();
}

/** Start keeping the last uncaught errors. Safe to call more than once. */
export function installErrorBuffer() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (e) => remember(e.message));
  window.addEventListener('unhandledrejection', (e) => {
    const reason = e.reason as { message?: unknown } | undefined;
    remember(reason?.message ?? e.reason);
  });
}

/** The page's colour scheme: the app's own theme attribute, else the system's. */
function colorScheme(): 'light' | 'dark' {
  const theme = document.documentElement.getAttribute('data-theme');
  if (theme === 'light' || theme === 'dark') return theme;
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function captureContext(): FeedbackContext {
  let timeZone: string | undefined;
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    timeZone = undefined;
  }
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    devicePixelRatio: window.devicePixelRatio || 1,
    userAgent: navigator.userAgent.slice(0, 500),
    colorScheme: colorScheme(),
    timeZone,
    errors: [...errors]
  };
}

import type { FeedbackKind } from './contract';
import { firstLine, KIND_LABEL, shortAddress } from './rules';

/**
 * Tells the team a flag arrived. Optional: with no FLAG_WEBHOOK_URL nothing is sent. The format
 * (FLAG_WEBHOOK_FORMAT) picks how the body is shaped; a new destination, such as Telegram, is one
 * more entry in NOTIFIERS. Only the first line of the message goes out, never a screenshot.
 */

export type NewFlag = {
  id: string;
  kind: FeedbackKind;
  reporter: string;
  path: string;
  message: string;
  environment: string;
};

/** The parts every format is built from. */
export type FlagSummary = {
  title: string;
  text: string;
  link: string;
  flag: { id: string; kind: FeedbackKind; reporter: string; path: string; environment: string };
};

export type Notifier = (summary: FlagSummary) => { body: unknown };

export const NOTIFIERS = {
  /** Any endpoint that takes JSON: the summary as it is. */
  json: (summary) => ({ body: { event: 'flag.created', ...summary } }),
  /** A Discord channel webhook: one embed, no mentions. */
  discord: (summary) => ({
    body: {
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: summary.title,
          description: summary.text,
          url: summary.link,
          fields: [
            { name: 'Page', value: summary.flag.path, inline: true },
            { name: 'From', value: shortAddress(summary.flag.reporter), inline: true },
            { name: 'Site', value: summary.flag.environment, inline: true }
          ]
        }
      ]
    }
  })
} satisfies Record<string, Notifier>;

export type NotifierFormat = keyof typeof NOTIFIERS;

export function summarise(flag: NewFlag, origin: string): FlagSummary {
  return {
    title: `New flag: ${KIND_LABEL[flag.kind]}`,
    text: firstLine(flag.message, 120),
    link: `${origin}/platform/feedback?open=${flag.id}`,
    flag: {
      id: flag.id,
      kind: flag.kind,
      reporter: flag.reporter,
      path: flag.path,
      environment: flag.environment
    }
  };
}

const TIMEOUT_MS = 3000;

/**
 * Send the webhook for a new flag. Never throws and never holds up the tester: the route calls it
 * after the report is stored and does not wait for it to finish. Failures are logged.
 */
export async function notifyNewFlag(flag: NewFlag, origin: string, fetcher: typeof fetch = fetch): Promise<void> {
  const url = process.env.FLAG_WEBHOOK_URL?.trim();
  if (!url) return;
  const format = (process.env.FLAG_WEBHOOK_FORMAT?.trim() || 'json') as NotifierFormat;
  const notifier: Notifier | undefined = NOTIFIERS[format];
  if (!notifier) {
    console.error(`[feedback] FLAG_WEBHOOK_FORMAT "${format}" is not one of ${Object.keys(NOTIFIERS).join(', ')}`);
    return;
  }
  try {
    const response = await fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(notifier(summarise(flag, origin)).body),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (!response.ok) console.error(`[feedback] webhook answered ${response.status}`);
  } catch (error) {
    console.error('[feedback] webhook failed:', error instanceof Error ? error.message : error);
  }
}

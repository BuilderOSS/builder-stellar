import type { FeedbackKind, FeedbackStatus, InboxReport } from './contract';

/** The pathname a report keeps: no query string or hash, always rooted. */
export function scrubPath(path: string): string {
  const bare = (path.split(/[?#]/)[0] ?? '').trim() || '/';
  return (bare.startsWith('/') ? bare : `/${bare}`).slice(0, 500);
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
/** A Stellar secret seed (S…, 56 characters). A wallet error should never carry one, but just in case. */
const SECRET_SEED = /\bS[A-Z2-7]{55}\b/g;

/** Text that may hold an email or a secret, such as an error message, with both masked. */
export function scrubText(text: string): string {
  return text.replace(EMAIL, '[email]').replace(SECRET_SEED, '[secret]');
}

export const KIND_LABEL: Record<FeedbackKind, string> = {
  bug: 'Bug',
  idea: 'Idea',
  confusing: 'Confusing',
  praise: 'Praise'
};

export const STATUS_LABEL: Record<FeedbackStatus, string> = {
  new: 'Flagged',
  seen: 'Seen',
  fixed: 'Fixed',
  closed: 'Closed'
};

/** G…XXXX: enough to tell testers apart in a list or a webhook. */
export function shortAddress(address: string): string {
  return address.length > 10 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
}

/** A message's first line, cut to `max` characters. */
export function firstLine(message: string, max: number): string {
  const line = (message.split('\n')[0] ?? '').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * One report as a self-contained markdown block, for an agent fixing the app: the inbox's "Copy for
 * Claude" and `pnpm feedback show` print the same thing. `origin` turns screenshot paths into links.
 */
export function feedbackMarkdown(f: InboxReport, origin = ''): string {
  const lines = [
    `# Flag ${f.id}`,
    '',
    `- Kind: ${KIND_LABEL[f.kind]}`,
    `- Status: ${STATUS_LABEL[f.status]}`,
    `- Page: ${f.path}`,
    `- Environment: ${f.environment}, version ${f.appVersion}`,
    `- Sent: ${f.createdAt} by ${f.reporter}`,
    `- Screen: ${f.context.viewport.width}x${f.context.viewport.height} at ${f.context.devicePixelRatio}x, ${f.context.colorScheme}`,
    `- Browser: ${f.context.userAgent}`,
    '',
    '## What happened',
    '',
    f.message
  ];
  if (f.context.errors.length) {
    lines.push('', '## Recent errors in the page', '', ...f.context.errors.map((e) => `- ${e}`));
  }
  if (f.marks.length) {
    lines.push('', '## Marks on the page', '');
    f.marks.forEach((m, i) => {
      lines.push(`${i + 1}. ${m.comment || '(no note)'}`, `   - Element: ${m.element}`, `   - Path: ${m.elementPath}`);
      if (m.reactComponents) lines.push(`   - Components: ${m.reactComponents}`);
      if (m.nearbyText) lines.push(`   - Nearby text: ${m.nearbyText}`);
      if (m.selectedText) lines.push(`   - Selected text: ${m.selectedText}`);
    });
  }
  if (f.screenshots.length) {
    lines.push('', '## Screenshots', '', ...f.screenshots.map((s) => `- ${origin}${s.url}`));
  }
  if (f.resolutionNote || f.fixedIn) {
    lines.push('', '## Resolution', '');
    if (f.resolutionNote) lines.push(f.resolutionNote);
    if (f.fixedIn) lines.push(`Fixed in ${f.fixedIn}`);
  }
  return `${lines.join('\n')}\n`;
}

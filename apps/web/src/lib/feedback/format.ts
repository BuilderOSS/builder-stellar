import type { FeedbackStatus } from './contract';

/** Badge tones for each status, shared by the inbox and the tester's own list. */
export const STATUS_TONE: Record<FeedbackStatus, 'outline' | 'live' | 'success' | 'neutral'> = {
  new: 'outline',
  seen: 'live',
  fixed: 'success',
  closed: 'neutral'
};

/** A date and time in the viewer's own zone. */
export function when(iso: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  } catch {
    return iso;
  }
}

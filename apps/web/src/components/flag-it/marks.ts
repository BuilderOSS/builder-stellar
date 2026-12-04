// The elements a tester marks on the page, each with its own note. One list, kept in the Flag it
// card and sent with the report.

import { FEEDBACK_MARK_NOTE_MAX, type FeedbackMark } from '@/lib/feedback/contract';

export type FlagMark = {
  id: string;
  /** The pin's number on the page, from 1. */
  n: number;
  /** What the tester says is wrong with it. */
  comment: string;
  element: string;
  elementPath: string;
  nearbyText?: string;
  cssClasses?: string;
  reactComponents?: string;
  selectedText?: string;
  boundingBox: { x: number; y: number; width: number; height: number };
  /** Where the pin goes: page coordinates, or the viewport's for a fixed or sticky element. */
  x: number;
  y: number;
  fixed: boolean;
};

const cut = (s: string | undefined, max: number) => (s ? s.slice(0, max) : undefined);

/** A mark as the report keeps it, within the contract's lengths. Pin coordinates stay here. */
export function toFeedbackMark(m: FlagMark): FeedbackMark {
  return {
    id: m.id.slice(0, 100),
    comment: m.comment.slice(0, FEEDBACK_MARK_NOTE_MAX),
    element: m.element.slice(0, 300),
    elementPath: m.elementPath.slice(0, 1000),
    selectedText: cut(m.selectedText, 1000),
    nearbyText: cut(m.nearbyText, 1000),
    cssClasses: cut(m.cssClasses, 1000),
    reactComponents: cut(m.reactComponents, 1000),
    boundingBox: m.boundingBox
  };
}

/** Marks numbered from 1 again after one is removed. */
export const renumber = (marks: FlagMark[]): FlagMark[] => marks.map((m, i) => ({ ...m, n: i + 1 }));

/** Whether a draft holds anything yet: words, a mark, or a screenshot. */
export const hasContent = (message: string, marks: number, shots: number) =>
  message.trim().length > 0 || marks > 0 || shots > 0;

/**
 * The page a flag is for. An empty draft belongs to no page yet, so it follows the page you are
 * on; once its first words, mark or screenshot arrive it stays with that page, wherever you go.
 * (Opening the card on a 404, closing it, and flagging another page sent the 404's path.)
 */
export function flagPage(draftPage: string, empty: boolean, pathname: string): string {
  return empty || !draftPage ? pathname : draftPage;
}

/** A flag needs words: what happened, or a note on at least one mark. */
export const canSend = (message: string, marks: FlagMark[]) =>
  message.trim().length > 0 || marks.some((m) => m.comment.trim().length > 0);

/** The words a report sends: what the tester wrote, or else their notes on the marks. */
export function messageOf(message: string, marks: FlagMark[]): string {
  if (message.trim()) return message;
  return marks
    .filter((m) => m.comment.trim())
    .map((m) => `${m.n}. ${m.comment.trim()}`)
    .join('\n');
}

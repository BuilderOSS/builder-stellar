import { z } from 'zod';

/**
 * Flag it: what a tester sends from the tab on every page, and what the tester and the platform
 * admin read back. Shared by the browser and the server, so it imports nothing server-side.
 */

export const FEEDBACK_KINDS = ['bug', 'idea', 'confusing', 'praise'] as const;
export const FeedbackKindSchema = z.enum(FEEDBACK_KINDS);
export type FeedbackKind = z.infer<typeof FeedbackKindSchema>;

/** `new` reads as Flagged; `fixed` and `closed` are both resolved. */
export const FEEDBACK_STATUSES = ['new', 'seen', 'fixed', 'closed'] as const;
export const FeedbackStatusSchema = z.enum(FEEDBACK_STATUSES);
export type FeedbackStatus = z.infer<typeof FeedbackStatusSchema>;

export const isResolved = (status: FeedbackStatus) => status === 'fixed' || status === 'closed';

export const FEEDBACK_MESSAGE_MAX = 4000;
export const FEEDBACK_NOTE_MAX = 1000;
export const FEEDBACK_MARK_NOTE_MAX = 2000;
export const FEEDBACK_MAX_MARKS = 30;
/** At most three screenshots, each at most 600 KB once decoded (the table's check says the same). */
export const FEEDBACK_MAX_SCREENSHOTS = 3;
export const FEEDBACK_SCREENSHOT_MAX_BYTES = 600 * 1024;
/** The data URL a screenshot of the largest size comes to: four characters for every three bytes. */
const SCREENSHOT_MAX_DATA_URL_CHARS = Math.ceil(FEEDBACK_SCREENSHOT_MAX_BYTES / 3) * 4 + 32;
/** Reports one tester may send in an hour. */
export const FEEDBACK_HOURLY_LIMIT = 30;
export const FEEDBACK_PAGE = 50;

const text = (max: number) => z.string().max(max);
const Account = z.string().regex(/^G[A-Z2-7]{55}$/, 'Enter a Stellar account address (G…, 56 characters).');

/** One mark a tester pinned to an element, trimmed to what helps find the code. Unknown keys are dropped. */
export const FeedbackMarkSchema = z.object({
  id: text(100),
  comment: text(FEEDBACK_MARK_NOTE_MAX),
  element: text(300),
  elementPath: text(1000),
  selectedText: text(1000).optional(),
  nearbyText: text(1000).optional(),
  cssClasses: text(1000).optional(),
  reactComponents: text(1000).optional(),
  boundingBox: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional()
});
export type FeedbackMark = z.infer<typeof FeedbackMarkSchema>;

/** What the tab picks up on its own, so a tester only types what happened. */
export const FeedbackContextSchema = z.object({
  viewport: z.object({ width: z.number().int().nonnegative(), height: z.number().int().nonnegative() }),
  devicePixelRatio: z.number().positive().max(10),
  userAgent: text(500),
  colorScheme: z.enum(['light', 'dark']),
  timeZone: text(80).optional(),
  /** The last uncaught errors before sending, with emails masked. */
  errors: z.array(text(500)).max(5).default([])
});
export type FeedbackContext = z.infer<typeof FeedbackContextSchema>;

/** POST /api/feedback. The server sets the environment and the app version itself. */
export const FeedbackSubmitSchema = z.object({
  kind: FeedbackKindSchema,
  message: z.string().trim().min(1, 'Say what happened.').max(FEEDBACK_MESSAGE_MAX, 'Keep it under 4000 characters.'),
  path: text(500),
  context: FeedbackContextSchema,
  marks: z.array(FeedbackMarkSchema).max(FEEDBACK_MAX_MARKS).default([]),
  screenshots: z.array(z.string().min(1).max(SCREENSHOT_MAX_DATA_URL_CHARS)).max(FEEDBACK_MAX_SCREENSHOTS).default([])
});
export type FeedbackSubmit = z.input<typeof FeedbackSubmitSchema>;

/** A report as its tester sees it. No fixed-in link: that is for the admin. */
export type MyFeedback = {
  id: string;
  createdAt: string;
  kind: FeedbackKind;
  status: FeedbackStatus;
  message: string;
  path: string;
  resolutionNote: string | null;
  statusChangedAt: string;
};

export type MyFeedbackPage = {
  items: MyFeedback[];
  /** Every report the tester has sent, not just this page. */
  total: number;
  /** Reports whose status changed after `since` (when the tester last opened the card). */
  changedSince: number;
  nextCursor: string | null;
};

/** A row in the inbox. */
export type InboxItem = MyFeedback & {
  reporter: string;
  environment: string;
  fixedIn: string | null;
  screenshotCount: number;
  markCount: number;
};

export type FeedbackCounts = Record<FeedbackStatus, number>;

export type InboxPage = { items: InboxItem[]; counts: FeedbackCounts; nextCursor: string | null };

/** One report in full, for the admin. Screenshots are fetched by url. */
export type InboxReport = InboxItem & {
  appVersion: string;
  context: FeedbackContext;
  marks: FeedbackMark[];
  resolvedAt: string | null;
  resolvedBy: string | null;
  screenshots: Array<{ position: number; width: number; height: number; url: string }>;
};

export const InboxQuerySchema = z.object({
  status: FeedbackStatusSchema.optional(),
  kind: FeedbackKindSchema.optional(),
  /** The last id of the previous page. */
  cursor: z.uuid().optional()
});

export const MineQuerySchema = z.object({
  cursor: z.uuid().optional(),
  since: z.iso.datetime({ offset: true }).optional()
});

/** PATCH /api/feedback/inbox/:id. An empty note or link clears it; a missing one leaves it. */
export const FeedbackUpdateSchema = z.object({
  status: FeedbackStatusSchema,
  note: z.string().trim().max(FEEDBACK_NOTE_MAX).nullable().optional(),
  fixedIn: z
    .union([
      z.literal(''),
      z.url({ protocol: /^https$/, message: 'Paste the https link to the pull request or commit.' })
    ])
    .nullable()
    .optional()
});
export type FeedbackUpdate = z.infer<typeof FeedbackUpdateSchema>;

/** What GET /api/feedback/me answers: whether the tab shows, and whether the inbox opens. */
export type FeedbackAccess = { enabled: boolean; tester: boolean; admin: boolean };

export type Tester = { address: string; label: string | null; grantedBy: string | null; createdAt: string };

export const TesterAddSchema = z.object({
  address: z.string().trim().pipe(Account),
  label: z
    .string()
    .trim()
    .max(60)
    .optional()
    .transform((v) => v || null)
});

export const AccountSchema = Account;

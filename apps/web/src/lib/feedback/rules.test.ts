import { describe, expect, it, vi } from 'vitest';

import { FeedbackSubmitSchema, FeedbackUpdateSchema, type InboxReport, TesterAddSchema } from './contract';
import { NOTIFIERS, notifyNewFlag, summarise } from './notify';
import { feedbackMarkdown, firstLine, scrubPath, scrubText, shortAddress } from './rules';

const G = `G${'A'.repeat(55)}`;
const context = {
  viewport: { width: 1280, height: 800 },
  devicePixelRatio: 2,
  userAgent: 'UA',
  colorScheme: 'dark' as const
};

describe('Flag it rules', () => {
  it('keeps only the pathname', () => {
    expect(scrubPath('/dao/x/vote?tab=1#top')).toBe('/dao/x/vote');
    expect(scrubPath('dao')).toBe('/dao');
    expect(scrubPath('?only=query')).toBe('/');
  });

  it('masks emails and secret seeds in error text', () => {
    const seed = `S${'B'.repeat(55)}`;
    expect(scrubText(`mail me@x.io, key ${seed}`)).toBe('mail [email], key [secret]');
    expect(scrubText(G)).toBe(G);
  });

  it('shortens addresses and first lines', () => {
    expect(shortAddress(G)).toBe('GAAA…AAAA');
    expect(firstLine('One line\nTwo', 20)).toBe('One line');
    expect(firstLine('x'.repeat(30), 10)).toBe(`${'x'.repeat(9)}…`);
  });

  it('accepts a flag within the limits and refuses one past them', () => {
    const ok = FeedbackSubmitSchema.parse({ kind: 'bug', message: '  Broken  ', path: '/', context });
    expect(ok).toMatchObject({ message: 'Broken', marks: [], screenshots: [], context: { errors: [] } });
    expect(FeedbackSubmitSchema.safeParse({ kind: 'bug', message: '   ', path: '/', context }).success).toBe(false);
    expect(
      FeedbackSubmitSchema.safeParse({
        kind: 'bug',
        message: 'x',
        path: '/',
        context,
        screenshots: ['a', 'b', 'c', 'd']
      }).success
    ).toBe(false);
    expect(FeedbackSubmitSchema.safeParse({ kind: 'rant', message: 'x', path: '/', context }).success).toBe(false);
  });

  it('takes only an https fixed-in link, or empty to clear it', () => {
    expect(FeedbackUpdateSchema.safeParse({ status: 'fixed', fixedIn: 'https://github.com/a/b/pull/1' }).success).toBe(
      true
    );
    expect(FeedbackUpdateSchema.safeParse({ status: 'fixed', fixedIn: '' }).success).toBe(true);
    expect(FeedbackUpdateSchema.safeParse({ status: 'fixed', fixedIn: 'javascript:alert(1)' }).success).toBe(false);
    expect(FeedbackUpdateSchema.safeParse({ status: 'done' }).success).toBe(false);
  });

  it('takes a tester as a Stellar account address', () => {
    expect(TesterAddSchema.parse({ address: ` ${G} `, label: '' })).toEqual({ address: G, label: null });
    expect(TesterAddSchema.safeParse({ address: 'not-an-account' }).success).toBe(false);
  });

  it('writes a self-contained markdown report', () => {
    const report: InboxReport = {
      id: 'abc',
      createdAt: '2026-12-03T10:00:00.000Z',
      kind: 'bug',
      status: 'fixed',
      message: 'Vote button does nothing',
      path: '/dao/x',
      resolutionNote: 'Thanks',
      statusChangedAt: '2026-12-03T11:00:00.000Z',
      reporter: G,
      environment: 'dev.tribes.build',
      fixedIn: 'https://github.com/a/b/pull/1',
      screenshotCount: 1,
      markCount: 1,
      appVersion: 'abc123',
      context: { ...context, errors: ['TypeError: x'] },
      marks: [{ id: '1', comment: 'Here', element: 'button', elementPath: 'main > button', reactComponents: '<Vote>' }],
      resolvedAt: null,
      resolvedBy: null,
      screenshots: [{ position: 0, width: 1, height: 1, url: '/api/feedback/inbox/abc/screenshots/0' }]
    };
    const md = feedbackMarkdown(report, 'https://dev.tribes.build');
    expect(md).toContain('- Status: Fixed');
    expect(md).toContain('- TypeError: x');
    expect(md).toContain('   - Components: <Vote>');
    expect(md).toContain('- https://dev.tribes.build/api/feedback/inbox/abc/screenshots/0');
    expect(md).toContain('Fixed in https://github.com/a/b/pull/1');
  });
});

describe('Flag it webhook', () => {
  const flag = {
    id: 'f1',
    kind: 'confusing' as const,
    reporter: G,
    path: '/dao/x',
    message: 'What does this mean?\nMore detail',
    environment: 'dev.tribes.build'
  };

  it('summarises a flag with only its first line and a link to the inbox', () => {
    const summary = summarise(flag, 'https://dev.tribes.build');
    expect(summary).toMatchObject({
      title: 'New flag: Confusing',
      text: 'What does this mean?',
      link: 'https://dev.tribes.build/platform/feedback?open=f1'
    });
    const discord = NOTIFIERS.discord(summary).body as { allowed_mentions: unknown; embeds: Array<{ url: string }> };
    expect(discord.allowed_mentions).toEqual({ parse: [] });
    expect(discord.embeds[0]?.url).toBe(summary.link);
    expect(JSON.stringify(discord)).not.toContain('More detail');
  });

  it('sends nothing without a URL, and never throws', async () => {
    const fetcher = vi.fn();
    vi.stubEnv('FLAG_WEBHOOK_URL', '');
    await notifyNewFlag(flag, 'https://x', fetcher);
    expect(fetcher).not.toHaveBeenCalled();

    vi.stubEnv('FLAG_WEBHOOK_URL', 'https://hooks.example/abc');
    vi.stubEnv('FLAG_WEBHOOK_FORMAT', 'discord');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fetcher.mockRejectedValueOnce(new Error('down'));
    await expect(notifyNewFlag(flag, 'https://x', fetcher)).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledWith('https://hooks.example/abc', expect.objectContaining({ method: 'POST' }));

    vi.stubEnv('FLAG_WEBHOOK_FORMAT', 'carrier-pigeon');
    fetcher.mockClear();
    await notifyNewFlag(flag, 'https://x', fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});

import { Keypair } from '@stellar/stellar-sdk';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Flag it against a real database, connected as app_writer, so these also prove its grants are
 * enough. db/test-migrations.sh runs them with TEST_APPDATA_DATABASE_URL set to its scratch
 * database (pnpm db:test); without it they are skipped.
 */
const url = process.env.TEST_APPDATA_DATABASE_URL;

describe.skipIf(!url)('Flag it store (app_writer)', () => {
  let reports: typeof import('./reports');
  let testers: typeof import('./testers');
  let db: typeof import('@/lib/appdata/db');
  let png: string;
  const admin = Keypair.random().publicKey();
  const context = {
    viewport: { width: 390, height: 844 },
    devicePixelRatio: 3,
    userAgent: 'test',
    colorScheme: 'light' as const,
    errors: ['Failed for someone@example.com']
  };

  beforeAll(async () => {
    process.env.APP_WRITER_DATABASE_URL = url;
    process.env.APP_URL = 'https://dev.tribes.build';
    process.env.VERCEL_GIT_COMMIT_SHA = 'abcdef1234567890';
    [reports, testers, db] = await Promise.all([import('./reports'), import('./testers'), import('@/lib/appdata/db')]);
    const image = await sharp({ create: { width: 4, height: 3, channels: 3, background: '#ffffff' } })
      .png()
      .toBuffer();
    png = `data:image/png;base64,${image.toString('base64')}`;
  });

  afterAll(async () => {
    const pool = (globalThis as unknown as { appdataPool?: { end(): Promise<void> } }).appdataPool;
    await pool?.end();
  });

  it('runs as app_writer, which cannot delete a report', async () => {
    const [who] = await db.query<{ role: string }>('SELECT current_user AS role');
    expect(who?.role).toBe('app_writer');
    await expect(db.query('DELETE FROM appdata.feedback_reports')).rejects.toThrow(/permission denied/);
  });

  it('stores a flag with its screenshot, scrubbed, on the server’s environment', async () => {
    const reporter = Keypair.random().publicKey();
    const sent = await reports.submitReport(reporter, {
      kind: 'bug',
      message: 'The button does nothing',
      path: '/dao/abc?tab=vote#x',
      context,
      marks: [{ id: 'm1', comment: 'This one', element: 'button', elementPath: 'main > button' }],
      screenshots: [png]
    });
    expect(sent.path).toBe('/dao/abc');
    const full = await reports.getReport(sent.id);
    expect(full).toMatchObject({
      environment: 'dev.tribes.build',
      appVersion: 'abcdef123456',
      screenshotCount: 1,
      markCount: 1,
      context: { errors: ['Failed for [email]'] }
    });
    expect(full.screenshots).toEqual([{ position: 0, width: 4, height: 3, url: reports.screenshotPath(sent.id, 0) }]);
    const shot = await reports.readScreenshot(sent.id, 0);
    expect(shot.mime).toBe('image/png');
  });

  it('refuses a file that is not an image, whatever it is labelled', async () => {
    const reporter = Keypair.random().publicKey();
    const fake = `data:image/png;base64,${Buffer.from('<svg onload=alert(1)>').toString('base64')}`;
    await expect(
      reports.submitReport(reporter, { kind: 'bug', message: 'x', path: '/', context, screenshots: [fake] })
    ).rejects.toMatchObject({ status: 422, code: 'BAD_SCREENSHOT' });
    expect((await reports.listMine(reporter)).total).toBe(0);
  });

  it('shows the tester status changes since they last looked, and never the fixed-in link', async () => {
    const reporter = Keypair.random().publicKey();
    const sent = await reports.submitReport(reporter, { kind: 'idea', message: 'Idea', path: '/', context });
    const since = new Date().toISOString();
    expect((await reports.listMine(reporter, { since })).changedSince).toBe(0);

    await reports.updateReport(admin, sent.id, { status: 'seen' }, new Date(Date.now() + 1000));
    expect((await reports.listMine(reporter, { since })).changedSince).toBe(1);

    const fixed = await reports.updateReport(
      admin,
      sent.id,
      { status: 'fixed', note: 'Thanks', fixedIn: 'https://github.com/x/y/pull/1' },
      new Date(Date.now() + 2000)
    );
    expect(fixed).toMatchObject({ status: 'fixed', resolvedBy: admin, fixedIn: 'https://github.com/x/y/pull/1' });
    const mine = await reports.listMine(reporter, { since });
    expect(mine.items[0]).toMatchObject({ status: 'fixed', resolutionNote: 'Thanks' });
    expect(JSON.stringify(mine)).not.toContain('github.com');

    const reopened = await reports.updateReport(admin, sent.id, { status: 'new' });
    expect(reopened).toMatchObject({ resolvedAt: null, resolvedBy: null, resolutionNote: 'Thanks' });

    const trail = await db.query<{ action: string }>('SELECT action FROM appdata.audit WHERE target = $1', [sent.id]);
    expect(trail.map((r) => r.action)).toEqual(Array(3).fill('feedback.report.update'));
  });

  it('pages a tester’s flags newest first', async () => {
    const reporter = Keypair.random().publicKey();
    // An hour apart, so the hourly limit never counts more than one of them.
    const hour = 3_600_000;
    const base = Date.now() - 53 * hour;
    for (let i = 0; i < 52; i++) {
      await reports.submitReport(
        reporter,
        { kind: 'bug', message: `#${i}`, path: '/', context },
        new Date(base + i * hour)
      );
    }
    const first = await reports.listMine(reporter);
    expect(first.items).toHaveLength(50);
    expect(first.items[0]?.message).toBe('#51');
    expect(first.total).toBe(52);
    const second = await reports.listMine(reporter, { cursor: first.nextCursor! });
    expect(second.items.map((r) => r.message)).toEqual(['#1', '#0']);
    expect(second.nextCursor).toBeNull();
  }, 30_000);

  it('allows 30 flags an hour, then asks the tester to wait', async () => {
    const reporter = Keypair.random().publicKey();
    const now = new Date();
    for (let i = 0; i < 30; i++) {
      await reports.submitReport(reporter, { kind: 'bug', message: `${i}`, path: '/', context }, now);
    }
    await expect(
      reports.submitReport(reporter, { kind: 'bug', message: 'one more', path: '/', context }, now)
    ).rejects.toMatchObject({ status: 429, retryAfterSeconds: 3600 });
  }, 30_000);

  it('adds and removes testers once each, with the trail', async () => {
    const someone = Keypair.random().publicKey();
    await testers.addTester(admin, someone, 'QA');
    await expect(testers.addTester(admin, someone, null)).rejects.toMatchObject({ status: 409 });
    expect((await testers.listTesters()).find((t) => t.address === someone)).toMatchObject({
      label: 'QA',
      grantedBy: admin
    });
    await testers.removeTester(admin, someone);
    await expect(testers.removeTester(admin, someone)).rejects.toMatchObject({ status: 404 });
    const trail = await db.query<{ action: string }>('SELECT action FROM appdata.audit WHERE target = $1 ORDER BY id', [
      someone
    ]);
    expect(trail.map((r) => r.action)).toEqual(['feedback.tester.add', 'feedback.tester.remove']);
  });
});

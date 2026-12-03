import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  session: vi.fn(),
  isAdmin: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  })
}));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('@/lib/appdata/db', () => ({ appdataEnabled: mocks.enabled }));
vi.mock('@/lib/auth/server', () => ({ getAuthSession: mocks.session }));
vi.mock('@/lib/feedback/access', () => ({ isPlatformAdmin: mocks.isAdmin }));
vi.mock('@/components/platform/feedback-inbox', () => ({ FeedbackInbox: () => null }));

import FeedbackInboxPage from './page';

const ADMIN = `G${'B'.repeat(55)}`;

describe('/platform/feedback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('React', React);
    mocks.enabled.mockReturnValue(true);
  });

  it('is a 404 when Flag it is off, signed out, or not the platform admin', async () => {
    mocks.enabled.mockReturnValue(false);
    await expect(FeedbackInboxPage()).rejects.toThrow('NEXT_NOT_FOUND');

    mocks.enabled.mockReturnValue(true);
    mocks.session.mockResolvedValue({});
    await expect(FeedbackInboxPage()).rejects.toThrow('NEXT_NOT_FOUND');

    mocks.session.mockResolvedValue({ address: `G${'A'.repeat(55)}` });
    mocks.isAdmin.mockResolvedValue(false);
    await expect(FeedbackInboxPage()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('renders the inbox for the platform admin', async () => {
    mocks.session.mockResolvedValue({ address: ADMIN });
    mocks.isAdmin.mockResolvedValue(true);
    const page = await FeedbackInboxPage();
    expect(mocks.notFound).not.toHaveBeenCalled();
    expect(page).toBeTruthy();
    expect(mocks.isAdmin).toHaveBeenCalledWith(ADMIN);
  });
});

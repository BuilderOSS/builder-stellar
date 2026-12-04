import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ site: vi.fn() }));
vi.mock('@/lib/site-config/server', () => ({ currentSite: mocks.site }));
vi.mock('@/components/shell/brand-mark', () => ({ BrandMark: () => null }));

import { LegalPage } from '@/components/legal/legal-page';

import DaoNotFound from './dao/[daoId]/not-found';
import RootNotFound from './not-found';

const SITE = { id: 'lantern', name: 'Lantern Club' };

describe('pages that lead out of a white-label site', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('React', React);
  });

  it('send a site visitor back to the tribe, never to Discover', async () => {
    mocks.site.mockResolvedValue(SITE);
    for (const page of [DaoNotFound, RootNotFound]) {
      const html = renderToStaticMarkup(await page());
      expect(html).toContain('Back to Lantern Club');
      expect(html).toContain('href="/"');
      expect(html).not.toContain('/discover');
    }
  });

  it('keep Find a tribe on tribes.build', async () => {
    mocks.site.mockResolvedValue(null);
    for (const page of [DaoNotFound, RootNotFound]) {
      const html = renderToStaticMarkup(await page());
      expect(html).toContain('href="/discover"');
      expect(html).not.toContain('Back to');
    }
  });

  it('give legal pages a way back on a site only', async () => {
    mocks.site.mockResolvedValue(SITE);
    const onSite = renderToStaticMarkup(await LegalPage({ title: 'Terms', summary: [], children: null }));
    expect(onSite).toContain('Back to Lantern Club');
    mocks.site.mockResolvedValue(null);
    const onPlatform = renderToStaticMarkup(await LegalPage({ title: 'Terms', summary: [], children: null }));
    expect(onPlatform).not.toContain('Back to');
  });
});

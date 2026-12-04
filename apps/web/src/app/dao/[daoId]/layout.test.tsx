import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const DAO = `C${'A'.repeat(55)}`;
const OTHER_DAO = `C${'B'.repeat(55)}`;

const mocks = vi.hoisted(() => ({
  site: vi.fn(),
  path: vi.fn(),
  resolve: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NOT_FOUND');
  }),
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  })
}));

vi.mock('next/navigation', () => ({ notFound: mocks.notFound, permanentRedirect: mocks.redirect }));
vi.mock('@/lib/site-config/server', () => ({ currentSite: mocks.site, requestedSitePath: mocks.path }));
vi.mock('@/lib/dao-db', () => ({ resolveDaoId: mocks.resolve, isDaoNotFound: () => false }));
vi.mock('@/lib/dao-config', () => ({
  getDaoNetworkConfigById: async () => ({
    tokenContractId: DAO,
    slug: 'lantern',
    tokenName: 'Lantern Club',
    profile: { description: '' }
  })
}));
vi.mock('@/components/shell/dao-shell', () => ({ DaoShell: () => null }));
vi.mock('@/contexts/dao-context', () => ({ DaoProvider: () => null }));
vi.mock('@/components/proposal/propose-action-dialog', () => ({ ProposeActionDialog: () => null }));

import DaoLayout, { generateMetadata } from './layout';

const render = (routeId: string) => DaoLayout({ children: null, params: Promise.resolve({ daoId: routeId }) });

describe('DaoLayout on a white-label site', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('React', React);
    mocks.site.mockResolvedValue({ id: 'lantern', daoId: DAO });
  });

  it('renders the site’s own tribe at a clean path', async () => {
    mocks.resolve.mockResolvedValue(DAO);
    mocks.path.mockResolvedValue('/proposals');
    await expect(render(DAO)).resolves.toBeTruthy();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it('sends a /dao/ link for its own tribe to the clean path, keeping the query', async () => {
    mocks.resolve.mockResolvedValue(DAO);
    mocks.path.mockResolvedValue('/dao/lantern/proposals/3?tab=votes');
    await expect(render('lantern')).rejects.toThrow('REDIRECT /proposals/3?tab=votes');
  });

  it('is a 404 for any other tribe', async () => {
    mocks.resolve.mockResolvedValue(OTHER_DAO);
    mocks.path.mockResolvedValue(`/dao/${OTHER_DAO}`);
    await expect(render(OTHER_DAO)).rejects.toThrow('NOT_FOUND');
  });

  it('changes nothing on tribes.build', async () => {
    mocks.site.mockResolvedValue(null);
    mocks.resolve.mockResolvedValue(OTHER_DAO);
    await expect(render(OTHER_DAO)).resolves.toBeTruthy();
    expect(mocks.notFound).not.toHaveBeenCalled();
  });
});

describe('tribe page title on a white-label site', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolve.mockResolvedValue(DAO);
  });
  const metadata = () => generateMetadata({ params: Promise.resolve({ daoId: 'lantern' }) });

  it('is just the name when the site is named after its tribe, not "Name · Name"', async () => {
    mocks.site.mockResolvedValue({ id: 'lantern', name: 'Lantern Club', daoId: DAO });
    expect((await metadata()).title).toEqual({ absolute: 'Lantern Club' });
    mocks.site.mockResolvedValue({ id: 'lantern', name: ' lantern  club ', daoId: DAO });
    expect((await metadata()).title).toEqual({ absolute: 'Lantern Club' });
  });

  it('keeps the site template when the names differ, and on tribes.build', async () => {
    mocks.site.mockResolvedValue({ id: 'lantern', name: 'Lantern Showcase', daoId: DAO });
    expect((await metadata()).title).toBe('Lantern Club');
    mocks.site.mockResolvedValue(null);
    expect((await metadata()).title).toBe('Lantern Club');
  });
});

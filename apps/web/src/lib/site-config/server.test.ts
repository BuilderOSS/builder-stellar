import { describe, expect, it, vi } from 'vitest';

const requestHeaders = vi.hoisted(() => ({ value: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => requestHeaders.value }));
vi.mock('@/config/sites.generated', () => ({
  SITE_SOURCES: [
    {
      file: 'sites/lantern/site.json',
      config: {
        id: 'lantern',
        name: 'Lantern Club',
        network: 'testnet',
        daoId: `C${'A'.repeat(55)}`,
        devHosts: ['lantern.localhost']
      }
    }
  ]
}));

import { currentSite } from './server';

describe('currentSite', () => {
  it('comes from the host', async () => {
    requestHeaders.value = new Headers({ host: 'lantern.localhost:4242' });
    expect((await currentSite())?.id).toBe('lantern');
  });

  it('ignores a site header the visitor sent, even where middleware did not run', async () => {
    requestHeaders.value = new Headers({ host: 'tribes.build', 'x-site-id': 'lantern' });
    expect(await currentSite()).toBeNull();
  });
});

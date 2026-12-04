import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/config/sites.generated', () => ({
  SITE_SOURCES: [
    {
      file: 'sites/lantern/site.json',
      config: {
        id: 'lantern',
        name: 'Lantern Club',
        network: 'testnet',
        daoId: `C${'A'.repeat(55)}`,
        hosts: ['lantern.example.org']
      }
    }
  ]
}));

import { marketplaceSameOrigin } from './http';

const prepare = (url: string, origin: string) => new Request(url, { method: 'POST', headers: { origin } });

describe('marketplace preparation origin on a white-label site', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('accepts only the origin of the host the request was sent to', () => {
    vi.stubEnv('APP_URL', 'https://tribes.build');
    const site = 'https://lantern.example.org/api/dao/x/marketplace/prepare';
    const platform = 'https://tribes.build/api/dao/x/marketplace/prepare';
    expect(() => marketplaceSameOrigin(prepare(site, 'https://lantern.example.org'))).not.toThrow();
    expect(() => marketplaceSameOrigin(prepare(site, 'https://tribes.build'))).toThrow(/Cross-origin/);
    expect(() => marketplaceSameOrigin(prepare(platform, 'https://lantern.example.org'))).toThrow(/Cross-origin/);
    expect(() => marketplaceSameOrigin(prepare(platform, 'https://tribes.build'))).not.toThrow();
  });
});

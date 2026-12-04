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
        hosts: ['lantern.example.org'],
        devHosts: ['lantern.localhost']
      }
    }
  ]
}));

import { getAuthOrigin, getSep10Domains, getSiteAuthOrigin, sessionMatchesHost, startSessionAccount } from './server';

const at = (url: string) => new Request(url);

describe('auth origin on white-label sites', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is APP_URL on the platform, and for any host not listed in a site', () => {
    vi.stubEnv('APP_URL', 'https://tribes.build');
    expect(getAuthOrigin(at('https://tribes.build/api/auth/challenge'))).toBe('https://tribes.build');
    expect(getAuthOrigin(at('https://evil.example/api/auth/challenge'))).toBe('https://tribes.build');
    expect(getSiteAuthOrigin(at('https://evil.example/api/auth/challenge'))).toBeNull();
  });

  it("is the site's own origin on a listed site host, with APP_URL's scheme", () => {
    vi.stubEnv('APP_URL', 'https://tribes.build');
    expect(getAuthOrigin(at('http://lantern.example.org/api/marketplace/prepare'))).toBe('https://lantern.example.org');
  });

  it('drops a default port the way a browser does', () => {
    vi.stubEnv('APP_URL', 'https://tribes.build');
    const request = new Request('https://lantern.example.org/api/auth/challenge', {
      headers: { host: 'lantern.example.org:443' }
    });
    expect(getAuthOrigin(request)).toBe('https://lantern.example.org');
  });

  it('uses the host name the registry matched, without a trailing dot', () => {
    vi.stubEnv('APP_URL', 'https://tribes.build');
    const request = new Request('https://lantern.example.org/api/auth/challenge', {
      headers: { host: 'Lantern.Example.org.' }
    });
    expect(getAuthOrigin(request)).toBe('https://lantern.example.org');
  });

  it('keeps the port of a dev site host', () => {
    vi.stubEnv('APP_URL', 'http://localhost:4242');
    expect(getAuthOrigin(at('http://lantern.localhost:4242/api/auth/challenge'))).toBe('http://lantern.localhost:4242');
  });

  it('is APP_URL on a deployment that serves one site (SITE_ID)', () => {
    vi.stubEnv('APP_URL', 'https://lantern.example.org');
    vi.stubEnv('SITE_ID', 'lantern');
    expect(getSiteAuthOrigin(at('https://lantern.example.org/api/auth/challenge'))).toBeNull();
    expect(getAuthOrigin(at('https://lantern.example.org/api/auth/challenge'))).toBe('https://lantern.example.org');
  });

  it('signs in on the site domain, whatever SEP-10 domains the platform configures', () => {
    vi.stubEnv('APP_URL', 'https://tribes.build');
    vi.stubEnv('STELLAR_HOME_DOMAIN', 'tribes.build');
    vi.stubEnv('STELLAR_WEB_AUTH_DOMAIN', 'tribes.build');
    expect(getSep10Domains(at('https://lantern.example.org/api/auth/sep10/challenge'))).toEqual({
      homeDomain: 'lantern.example.org',
      webAuthDomain: 'lantern.example.org'
    });
    expect(getSep10Domains(at('https://tribes.build/api/auth/sep10/challenge'))).toEqual({
      homeDomain: 'tribes.build',
      webAuthDomain: 'tribes.build'
    });
  });
});

describe('sessions on white-label sites', () => {
  const session = (authHost?: string) => ({ address: 'GABC', network: 'testnet', authHost });

  it('count only on the host that signed them in', () => {
    expect(sessionMatchesHost(session('lantern.example.org'), 'lantern.example.org')).toBe(true);
    expect(sessionMatchesHost(session('lantern.example.org'), 'Lantern.Example.org.:443')).toBe(true);
    // A cookie captured on a site never signs anyone in on the platform, or the reverse.
    expect(sessionMatchesHost(session('lantern.example.org'), 'tribes.build')).toBe(false);
    expect(sessionMatchesHost(session('tribes.build'), 'lantern.example.org')).toBe(false);
  });

  it('from before sign-in recorded a host count on the platform only', () => {
    expect(sessionMatchesHost(session(), 'tribes.build')).toBe(true);
    expect(sessionMatchesHost(session(), 'lantern.example.org')).toBe(false);
  });

  it('record the host they signed in on', () => {
    const value: Parameters<typeof startSessionAccount>[0] = {};
    startSessionAccount(
      value,
      { address: 'GABC', network: 'testnet', authMethod: 'sep10' },
      new Request('https://lantern.example.org/api/auth/sep10/verify', { headers: { host: 'Lantern.Example.org' } })
    );
    expect(value.authHost).toBe('lantern.example.org');
  });
});

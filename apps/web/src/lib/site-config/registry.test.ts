import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { SITE_CONNECT_ORIGINS, SITE_DOMAIN_ORIGINS, SITE_IMAGE_ORIGINS } from '@/config/site-origins.generated.mjs';
import { LEGACY_SITE_ORIGIN, PRODUCTION_SITE_ORIGIN } from '@/lib/site';

import { hostNameOf, parseSites, registeredSites, siteForHost } from './registry';
import { siteOrigins } from './schema';

const DAO = `C${'A'.repeat(55)}`;
const OTHER_DAO = `C${'B'.repeat(55)}`;

function source(id: string, config: Record<string, unknown> = {}) {
  return {
    file: `sites/${id}/site.json`,
    config: { id, name: 'Lantern Club', network: 'testnet', daoId: DAO, ...config }
  };
}

describe('parseSites', () => {
  it('accepts a minimal site and fills defaults', () => {
    const [site] = parseSites([source('lantern')]);
    expect(site).toMatchObject({ id: 'lantern', hosts: [], devHosts: [], sections: {}, access: 'public' });
  });

  it('accepts a members-only site', () => {
    const [site] = parseSites([source('lantern', { access: 'members-only' })]);
    expect(site.access).toBe('members-only');
  });

  it('lowercases hosts', () => {
    const [site] = parseSites([source('lantern', { hosts: ['Lantern.Example.org'] })]);
    expect(site.hosts).toEqual(['lantern.example.org']);
  });

  it.each([
    ['a host with a scheme', { hosts: ['https://lantern.example.org'] }, /bare host name/],
    ['a host with a port', { hosts: ['lantern.example.org:443'] }, /bare host name/],
    ['a dev host outside .localhost', { devHosts: ['lantern.example.org'] }, /end in \.localhost/],
    ['a slug instead of the Token address', { daoId: 'lantern-club' }, /Token contract address/],
    ['an unknown section', { sections: { enabled: ['shop'] } }, /sections\.enabled/],
    ['an unknown access level', { access: 'private' }, /access/],
    ['an unknown field', { theme: {} }, /theme|Unrecognized/i],
    ['a network the app has no name for', { network: 'mainnet' }, /network/]
  ])('refuses %s, naming the file', (_label, config, message) => {
    expect(() => parseSites([source('lantern', config)])).toThrow(/sites\/lantern\/site\.json/);
    expect(() => parseSites([source('lantern', config)])).toThrow(message);
  });

  it("refuses the platform's own hosts", () => {
    for (const host of ['tribes.build', 'www.tribes.build', 'builder-stellar-web.vercel.app']) {
      expect(() => parseSites([source('lantern', { hosts: [host] })])).toThrow(/platform's own host/);
    }
  });

  it('allows only showcase names under the platform domain', () => {
    expect(parseSites([source('lantern', { hosts: ['market.showcase.tribes.build'] })])[0].hosts).toEqual([
      'market.showcase.tribes.build'
    ]);
    for (const host of ['dev.tribes.build', 'staging.tribes.build', 'showcase.tribes.build', 'a.b.tribes.build']) {
      expect(() => parseSites([source('lantern', { hosts: [host] })])).toThrow(/showcase\.tribes\.build/);
    }
    // Not the platform's domain, just a name that ends the same way.
    expect(() => parseSites([source('lantern', { hosts: ['nottribes.build'] })])).not.toThrow();
  });

  it('accepts its own host on a deployment that serves only this site', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://lantern.example.org');
    try {
      expect(parseSites([source('lantern', { hosts: ['lantern.example.org'] })])[0].hosts).toEqual([
        'lantern.example.org'
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('refuses a host too long for wallet sign-in', () => {
    const host = `${'a'.repeat(52)}.example`;
    expect(host.length).toBe(60);
    expect(() => parseSites([source('lantern', { hosts: [host] })])).toThrow(/at most 59 characters/);
  });

  it('requires the id to match its folder', () => {
    expect(() => parseSites([{ ...source('lantern'), file: 'sites/other/site.json' }])).toThrow(/match its folder/);
  });

  it('refuses a host two sites claim', () => {
    expect(() =>
      parseSites([
        source('lantern', { hosts: ['lantern.example.org'] }),
        source('harbour', { daoId: OTHER_DAO, hosts: ['lantern.example.org'] })
      ])
    ).toThrow(/also used by sites\/lantern/);
  });
});

describe('parseSites with a theme and assets', () => {
  it('attaches a valid theme.json', () => {
    const [site] = parseSites([
      { ...source('lantern'), theme: { file: 'sites/lantern/theme.json', config: { defaultMode: 'light' } } }
    ]);
    expect(site.theme).toEqual({ defaultMode: 'light' });
  });

  it('refuses a bad theme.json, naming that file', () => {
    const bad = { ...source('lantern'), theme: { file: 'sites/lantern/theme.json', config: { light: { logo: 'x' } } } };
    expect(() => parseSites([bad])).toThrow(/sites\/lantern\/theme\.json: light /);
    expect(() => parseSites([bad])).toThrow(/logo/);
  });

  it('attaches assets served from the site’s own folder', () => {
    const assets = {
      logo: '/site-assets/lantern/logo.svg?v=0a1b2c3d4e',
      appleIcon: '/site-assets/lantern/apple-icon.png'
    };
    const [site] = parseSites([{ ...source('lantern'), assets }]);
    expect(site.assets).toEqual(assets);
  });

  it.each([
    ['an unknown kind', { banner: '/site-assets/lantern/logo.svg' }, /unknown asset "banner"/],
    ['another site’s folder', { logo: '/site-assets/harbour/logo.svg' }, /asset "logo"/],
    ['a file of the wrong kind', { logo: '/site-assets/lantern/icon.svg' }, /asset "logo"/],
    ['a URL elsewhere', { icon: 'https://evil.example/icon.svg' }, /asset "icon"/]
  ])('refuses %s', (_label, assets, message) => {
    expect(() => parseSites([{ ...source('lantern'), assets }])).toThrow(message);
  });
});

describe('every site in sites/', () => {
  it('is valid', () => {
    expect(() => registeredSites()).not.toThrow();
  });

  // A site copied from a preset keeps the template's daoId (a real tribe) until it is changed, and would
  // then show that tribe under its own name.
  it('gives every site its own tribe', () => {
    const daoIds = registeredSites().map((site) => site.daoId);
    expect(new Set(daoIds).size, daoIds.join(', ')).toBe(daoIds.length);
  });

  it('matches the origins codegen generated', () => {
    const origins = siteOrigins(registeredSites(), [PRODUCTION_SITE_ORIGIN, LEGACY_SITE_ORIGIN]);
    expect(origins.domains).toEqual(SITE_DOMAIN_ORIGINS);
    expect(origins.connect).toEqual(SITE_CONNECT_ORIGINS);
    expect(origins.images).toEqual(SITE_IMAGE_ORIGINS);
  });
});

describe('site origins', () => {
  const PLATFORM = [PRODUCTION_SITE_ORIGIN, LEGACY_SITE_ORIGIN];

  it('accepts https origins, lowercased, with one leading wildcard', () => {
    const [site] = parseSites([
      source('lantern', {
        connectOrigins: ['https://API.example.org'],
        imageOrigins: ['https://*.cdn.example.org']
      })
    ]);
    expect(site.connectOrigins).toEqual(['https://api.example.org']);
    expect(site.imageOrigins).toEqual(['https://*.cdn.example.org']);
  });

  it.each([
    'http://api.example.org',
    'wss://api.example.org',
    'https://api.example.org/',
    'https://api.example.org/path',
    'https://api.example.org:8443',
    'https://*',
    'https://*.org',
    'https://**.example.org',
    'https://api.*.example.org',
    'https:',
    'api.example.org'
  ])('refuses %s, naming the file', (origin) => {
    for (const field of ['connectOrigins', 'imageOrigins']) {
      expect(() => parseSites([source('lantern', { [field]: [origin] })])).toThrow(
        new RegExp(`sites/lantern/site\\.json: ${field}\\.0 Use an https origin`)
      );
    }
  });

  it('adds nothing for sites on platform domains', () => {
    const sites = parseSites([source('lantern', { hosts: ['lantern.showcase.tribes.build'] })]);
    expect(siteOrigins(sites, PLATFORM)).toEqual({ domains: [], connect: [], images: [] });
  });

  it("derives a custom domain's origin from its host, and collects each site's extra origins once", () => {
    const sites = parseSites([
      source('lantern', {
        hosts: ['lantern.example.org', 'lantern.showcase.tribes.build'],
        devHosts: ['lantern.localhost'],
        connectOrigins: ['https://api.example.org'],
        imageOrigins: ['https://images.example.org']
      }),
      {
        ...source('harbour', {
          daoId: OTHER_DAO,
          network: 'public',
          hosts: ['harbour.example.net'],
          imageOrigins: ['https://images.example.org']
        })
      }
    ]);
    expect(siteOrigins(sites, PLATFORM)).toEqual({
      domains: ['https://harbour.example.net', 'https://lantern.example.org'],
      connect: ['https://api.example.org'],
      images: ['https://images.example.org']
    });
  });
});

describe('every preset in presets/', () => {
  const presets = resolve(__dirname, '../../../../../presets');
  const names = readdirSync(presets, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  it('includes the four presets', () => {
    expect(names.sort()).toEqual(['auctions-public', 'invite-only', 'market-public', 'nqg']);
  });

  it.each(names)('%s has a valid site template', (name) => {
    const config = JSON.parse(readFileSync(resolve(presets, name, 'site/site.json'), 'utf8'));
    // A template lives in site/, not sites/<id>/, so check it against a folder named for its id.
    expect(() => parseSites([{ file: `sites/${config.id}/site.json`, config }])).not.toThrow();
  });

  it('makes the invite-only preset members-only', () => {
    const config = JSON.parse(readFileSync(resolve(presets, 'invite-only/site/site.json'), 'utf8'));
    expect(config.access).toBe('members-only');
  });
});

describe('siteForHost', () => {
  const sites = parseSites([
    source('lantern', { hosts: ['lantern.example.org'], devHosts: ['lantern.localhost'] }),
    source('harbour', { daoId: OTHER_DAO, hosts: ['harbour.example.org'] })
  ]);

  it('finds the site for a public or dev host, ignoring case, port and a trailing dot', () => {
    expect(siteForHost('LANTERN.example.org', sites, undefined)?.id).toBe('lantern');
    expect(siteForHost('lantern.localhost:4242', sites, undefined)?.id).toBe('lantern');
    expect(siteForHost('harbour.example.org.', sites, undefined)?.id).toBe('harbour');
  });

  it('is the platform for every other host', () => {
    expect(siteForHost('tribes.build', sites, undefined)).toBeNull();
    expect(siteForHost('dev.tribes.build', sites, undefined)).toBeNull();
    expect(siteForHost('example.org', sites, undefined)).toBeNull();
    expect(siteForHost('', sites, undefined)).toBeNull();
  });

  it('serves one site on every host when SITE_ID is set', () => {
    expect(siteForHost('tribes.build', sites, 'harbour')?.id).toBe('harbour');
    expect(siteForHost('lantern.example.org', sites, 'harbour')?.id).toBe('harbour');
  });

  it('fails loudly for an unknown SITE_ID', () => {
    expect(() => siteForHost('tribes.build', sites, 'missing')).toThrow(/SITE_ID "missing"/);
  });

  it('serves only the sites on its own network', () => {
    expect(siteForHost('lantern.example.org', sites, undefined, 'public')).toBeNull();
    expect(siteForHost('lantern.example.org', sites, undefined, 'testnet')?.id).toBe('lantern');
    expect(() => siteForHost('tribes.build', sites, 'lantern', 'public')).toThrow(
      /testnet site; this deployment is on public/
    );
  });
});

describe('hostNameOf', () => {
  it('strips port and trailing dot, and ignores IPv6 literals', () => {
    expect(hostNameOf('Tribes.Build:443')).toBe('tribes.build');
    expect(hostNameOf('tribes.build.')).toBe('tribes.build');
    expect(hostNameOf('[::1]:4242')).toBe('');
    expect(hostNameOf(null)).toBe('');
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const requestHeaders = vi.hoisted(() => ({ value: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => requestHeaders.value }));

import { registeredSites } from '@/lib/site-config/registry';

import { shareCardSite } from './site';

const example = registeredSites().find((site) => site.id === 'example');

describe('shareCardSite', () => {
  beforeEach(() => {
    requestHeaders.value = new Headers();
  });

  it('is null on tribes.build, for any tribe', async () => {
    requestHeaders.value = new Headers({ host: 'tribes.build' });
    expect(await shareCardSite(`C${'B'.repeat(55)}`)).toBeNull();
  });

  it("names the site and its host for the site's own tribe", async () => {
    requestHeaders.value = new Headers({ host: 'example.localhost:4242' });
    expect(await shareCardSite(example!.daoId)).toEqual({ name: example!.name, host: 'example.localhost:4242' });
  });

  it("refuses another tribe's image on a site host, so the site's name can't dress it", async () => {
    requestHeaders.value = new Headers({ host: 'example.localhost:4242' });
    expect(await shareCardSite(`C${'B'.repeat(55)}`)).toBe('other-tribe');
    expect(await shareCardSite('builder-market')).toBe('other-tribe');
  });
});

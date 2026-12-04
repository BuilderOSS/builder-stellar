import React from 'react';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { cardHeading, forSite, shareCard, shareCardOr } from './share-card';
import { TRIBE_FALLBACK_SUBTITLE } from './site';

// The existing Vitest config uses classic JSX, while Next uses the automatic runtime.
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());

const PNG = [0x89, 0x50, 0x4e, 0x47];
const MAX_BYTES = 300_000;

async function bytes(response: Response) {
  return new Uint8Array(await response.arrayBuffer());
}

describe('share cards', () => {
  it('draws a card as a PNG small enough for WhatsApp', async () => {
    const response = await shareCard({
      title: 'Fund the winter tool library',
      subtitle: 'Lantern Club · Proposal 12',
      chips: [{ label: 'Voting', tone: 'live' }],
      tally: { for: 12, against: 3, abstain: 1 },
      badge: { name: 'Lantern Club', seed: 'C1' }
    });
    const body = await bytes(response);
    expect(response.headers.get('Content-Type')).toBe('image/png');
    expect([...body.slice(0, 4)]).toEqual(PNG);
    expect(body.byteLength).toBeLessThan(MAX_BYTES);
  });

  it('falls back to the brand card when the data fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = await shareCardOr(() => Promise.reject(new Error('Tribe not found')), { section: 'Proposal' });
    expect(response.headers.get('X-Share-Card')).toBe('fallback');
    expect(response.headers.get('Cache-Control')).toContain('s-maxage=60');
    expect([...(await bytes(response)).slice(0, 4)]).toEqual(PNG);
  });

  it('caches a card for its own refresh window', async () => {
    const response = await shareCardOr(async () => ({ title: 'Voting now', maxAge: 300 }), { maxAge: 3600 });
    expect(response.headers.get('X-Share-Card')).toBeNull();
    expect(response.headers.get('Cache-Control')).toContain('s-maxage=300');
  });

  it('falls back when the data takes too long', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = await shareCardOr(() => new Promise(() => {}), { timeoutMs: 20 });
    expect(response.headers.get('X-Share-Card')).toBe('fallback');
  });

  it('draws a site card and a site fallback', async () => {
    const site = { name: 'Lantern Club', host: 'lantern.example.org' };
    const response = await shareCard({ title: 'Lantern Club', site });
    expect([...(await bytes(response)).slice(0, 4)]).toEqual(PNG);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fallback = await shareCardOr(() => Promise.reject(new Error('down')), { site });
    expect(fallback.headers.get('X-Share-Card')).toBe('fallback');
  });
});

describe('share cards on a white-label site', () => {
  const site = { name: 'Lantern Club', host: 'lantern.example.org' };

  it("heads the card with the site's name and host instead of Tribe Builder's", () => {
    expect(cardHeading(site)).toEqual({ name: 'Lantern Club', host: 'lantern.example.org', mark: false });
    expect(cardHeading(null)).toEqual({ name: 'Tribe Builder', host: 'tribes.build', mark: true });
  });

  it('never names the platform in the copy', () => {
    expect(forSite({ title: 'Lantern', subtitle: TRIBE_FALLBACK_SUBTITLE }, site)).toEqual({
      title: 'Lantern',
      subtitle: 'A tribe on Stellar.',
      site
    });
    expect(forSite({ title: 'Lantern', subtitle: 'Our own words.' }, site).subtitle).toBe('Our own words.');
    expect(forSite({ title: 'Lantern', subtitle: TRIBE_FALLBACK_SUBTITLE }, null).subtitle).toBe(
      TRIBE_FALLBACK_SUBTITLE
    );
  });
});

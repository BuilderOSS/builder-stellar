import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Components compile with the classic JSX runtime under vitest.
vi.stubGlobal('React', React);

import type { TribeRow, usePlatformTribes } from '@/lib/platform/tribes';

import { PlatformTribes } from './platform-tribes';

const tribe = (name: string) => ({
  daoId: name,
  name,
  slug: null,
  status: 'operational' as const,
  contracts: { token: '', metadata: '', governor: '', treasury: '', auction: '', marketplace: '', claims: '' }
});
const ready = (name: string, status: 'healthy' | 'soon' | 'expired', checked: number): TribeRow => ({
  tribe: tribe(name),
  state: 'ready',
  checked,
  health: {
    status,
    earliestClass: 'contracts',
    earliestLiveUntil: 100,
    latestLedger: 0,
    missing: 0,
    bootstrap: false
  }
});

function hook(rows: TribeRow[], settled: boolean): ReturnType<typeof usePlatformTribes> {
  return {
    rows,
    listError: '',
    refresh: async () => undefined,
    retry: () => undefined,
    checked: rows.filter((row) => row.state !== 'loading').length,
    settled,
    total: rows.length
  };
}

const order = (html: string, names: string[]) => names.map((name) => html.indexOf(`>${name}<`));

describe('platform tribes list', () => {
  it('opens on the tribes that need renewal, with counts on the filter', () => {
    const html = renderToStaticMarkup(
      <PlatformTribes
        tribes={hook([ready('Calm', 'healthy', 1), ready('Late', 'soon', 2), ready('Gone', 'expired', 3)], true)}
      />
    );
    expect(html).toContain('Needs renewal (2)');
    expect(html).toContain('All (3)');
    expect(html).not.toContain('>Calm<');
    // Settled: worst first.
    const [gone, late] = order(html, ['Gone', 'Late']);
    expect(gone).toBeGreaterThan(-1);
    expect(gone).toBeLessThan(late!);
  });

  it('during the first pass, shows progress and lists results in the order they arrived', () => {
    const html = renderToStaticMarkup(
      <PlatformTribes
        tribes={hook(
          [ready('Late', 'soon', 1), { tribe: tribe('Waiting'), state: 'loading' }, ready('Gone', 'expired', 2)],
          false
        )}
      />
    );
    expect(html).toContain('Checking storage: 2 of 3 tribes');
    expect(html).not.toContain('>Waiting<');
    // Arrival order, not worst first, so earlier rows never move.
    const [late, gone] = order(html, ['Late', 'Gone']);
    expect(late).toBeGreaterThan(-1);
    expect(late).toBeLessThan(gone!);
  });

  it('says so when no tribe needs renewal, and offers the full list', () => {
    const html = renderToStaticMarkup(<PlatformTribes tribes={hook([ready('Calm', 'healthy', 1)], true)} />);
    expect(html).toContain('No tribe needs renewal');
    expect(html).toContain('Show all tribes');
  });
});

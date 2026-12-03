import { runInNewContext } from 'node:vm';

import {
  PLATFORM_THEME_STORE,
  readThemeCookie,
  SITE_THEME_STORE,
  themeCookie
} from '@builder-stellar/design-tokens/theme';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { documentThemeSettings, isWarmInkPreference, themeBootScriptFor, themeSettings } from './warm-ink-theme';

const platformBootScript = themeBootScriptFor(themeSettings(null));

describe('Warm Ink first paint', () => {
  function boot(stored: string | null, dark: boolean, denied = false, cookie?: string) {
    const dataset: Record<string, string> = {};
    const documentElement = { dataset };
    runInNewContext(platformBootScript, {
      document:
        cookie === undefined
          ? { documentElement }
          : {
              documentElement,
              get cookie() {
                if (denied) throw new Error('Cookies denied');
                return cookie;
              }
            },
      localStorage: {
        getItem: () => {
          if (denied) throw new Error('Storage denied');
          return stored;
        }
      },
      matchMedia: () => ({ matches: dark })
    });
    return dataset;
  }

  it('honors explicit preferences before hydration', () => {
    expect(boot('light', true)).toEqual({ themePreference: 'light', theme: 'light' });
    expect(boot('dark', false)).toEqual({ themePreference: 'dark', theme: 'dark' });
  });
  it('resolves system preferences and defaults first visits to dark', () => {
    expect(boot('system', true)).toEqual({ themePreference: 'system', theme: 'dark' });
    expect(boot('system', false)).toEqual({ themePreference: 'system', theme: 'light' });
    expect(boot(null, false)).toEqual({ themePreference: 'dark', theme: 'dark' });
  });
  it('ignores invalid stored values and survives denied storage', () => {
    expect(boot('invalid', false).theme).toBe('dark');
    expect(boot(null, false, true).theme).toBe('dark');
    expect(boot(null, false, true, 'tribes-theme=light').theme).toBe('dark');
  });
  it('prefers the shared cookie, so a choice made on the docs site carries over', () => {
    expect(boot('dark', false, false, 'a=1; tribes-theme=light').theme).toBe('light');
    expect(boot('light', true, false, 'tribes-theme=system').theme).toBe('dark');
    expect(boot('light', true, false, 'tribes-theme=sepia').theme).toBe('light');
    expect(boot('light', true, false, 'other-tribes-theme=dark').theme).toBe('light');
  });
  it('only accepts documented preference values', () => {
    expect(['light', 'dark', 'system'].every(isWarmInkPreference)).toBe(true);
    expect([null, undefined, 'auto', {}, 1].some(isWarmInkPreference)).toBe(false);
  });
});

describe('Shared theme cookie', () => {
  it('is scoped to .tribes.build on the app and the docs, and host-only elsewhere', () => {
    expect(themeCookie('light', 'tribes.build', true)).toContain('domain=.tribes.build');
    expect(themeCookie('light', 'docs.tribes.build', true)).toContain('domain=.tribes.build');
    expect(themeCookie('light', 'localhost', false)).not.toContain('domain=');
    expect(themeCookie('light', 'eviltribes.build', true)).not.toContain('domain=');
    expect(themeCookie('dark', 'tribes.build', true)).toBe(
      'tribes-theme=dark; path=/; max-age=31536000; samesite=lax; domain=.tribes.build; secure'
    );
  });
  it('reads only valid values', () => {
    expect(readThemeCookie('x=1; tribes-theme=system')).toBe('system');
    expect(readThemeCookie('tribes-theme=auto')).toBeNull();
    expect(readThemeCookie(undefined)).toBeNull();
  });
});

describe('White-label site theme', () => {
  const site = themeSettings({ theme: { defaultMode: 'light' } });

  function boot(script: string, cookie: string, stored: string | null = null) {
    const dataset: Record<string, string> = {};
    runInNewContext(script, {
      document: { documentElement: { dataset }, cookie },
      localStorage: { getItem: () => stored },
      matchMedia: () => ({ matches: true })
    });
    return dataset;
  }

  it("starts from the site's default mode, else dark", () => {
    expect(site).toMatchObject({ scope: 'site', defaultPreference: 'light' });
    expect(themeSettings({}).defaultPreference).toBe('dark');
    expect(themeSettings(null)).toMatchObject({ scope: 'platform', defaultPreference: 'dark' });
    expect(boot(themeBootScriptFor(site), '').theme).toBe('light');
  });

  it("ignores the platform's shared cookie, so a tribes.build subdomain keeps its own choice", () => {
    expect(boot(themeBootScriptFor(site), 'tribes-theme=dark').theme).toBe('light');
    expect(boot(themeBootScriptFor(site), 'tribes-theme=dark; tribes-site-theme=dark').theme).toBe('dark');
    expect(boot(themeBootScriptFor(themeSettings(null)), 'tribes-site-theme=light').theme).toBe('dark');
  });

  it('keeps its cookie on its own host, even under tribes.build', () => {
    expect(themeCookie('dark', 'showcase.tribes.build', true, SITE_THEME_STORE)).toBe(
      'tribes-site-theme=dark; path=/; max-age=31536000; samesite=lax; secure'
    );
    expect(themeCookie('dark', 'lantern.example.org', true, SITE_THEME_STORE)).not.toContain('domain=');
    expect(readThemeCookie('tribes-theme=dark; tribes-site-theme=light', SITE_THEME_STORE.cookie)).toBe('light');
  });
});

describe('documentThemeSettings', () => {
  afterEach(() => vi.unstubAllGlobals());
  const onPage = (dataset: Record<string, string>) => vi.stubGlobal('document', { documentElement: { dataset } });

  it("reads the site's scope and default mode from <html>, so the site keeps its own cookie", () => {
    onPage({ themeScope: 'site', themeDefault: 'light' });
    expect(documentThemeSettings()).toEqual({ scope: 'site', defaultPreference: 'light', store: SITE_THEME_STORE });
  });

  it('falls back to dark for an unknown default, and to the platform without a site scope', () => {
    onPage({ themeScope: 'site', themeDefault: 'sepia' });
    expect(documentThemeSettings()).toMatchObject({ scope: 'site', defaultPreference: 'dark' });
    onPage({});
    expect(documentThemeSettings()).toEqual({
      scope: 'platform',
      defaultPreference: 'dark',
      store: PLATFORM_THEME_STORE
    });
  });
});

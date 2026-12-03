// The theme runtime is shared with the docs site (packages/design-tokens/src/theme.ts):
// a `tribes-theme` cookie on .tribes.build first, then this app's localStorage key.
// A white-label site keeps its own choice instead: a host-only `tribes-site-theme` cookie,
// starting from the site's `defaultMode` (docs/WHITE_LABEL_SITES.md).
import {
  isThemePreference,
  PLATFORM_THEME_STORE,
  SITE_THEME_STORE,
  THEME_STORAGE_KEY,
  themeBootScript,
  type ThemePreference,
  type ThemeStore
} from '@builder-stellar/design-tokens/theme';

export const WARM_INK_THEME_KEY = THEME_STORAGE_KEY;
export type WarmInkPreference = ThemePreference;
export const isWarmInkPreference = isThemePreference;

/** Dark is the hero theme: first visits (and denied storage) start dark. */
export const WARM_INK_DEFAULT_PREFERENCE: WarmInkPreference = 'dark';

export const warmInkBootScript = themeBootScript(WARM_INK_DEFAULT_PREFERENCE);

/** How this page keeps the visitor's appearance: where it is stored, and where it starts. */
export type ThemeSettings = { scope: 'platform' | 'site'; defaultPreference: WarmInkPreference; store: ThemeStore };

/** tribes.build, or a white-label site (with its theme's `defaultMode`, if any). */
export function themeSettings(site: { theme?: { defaultMode?: WarmInkPreference } } | null): ThemeSettings {
  if (!site) return { scope: 'platform', defaultPreference: WARM_INK_DEFAULT_PREFERENCE, store: PLATFORM_THEME_STORE };
  return {
    scope: 'site',
    defaultPreference: site.theme?.defaultMode ?? WARM_INK_DEFAULT_PREFERENCE,
    store: SITE_THEME_STORE
  };
}

export function themeBootScriptFor(settings: ThemeSettings): string {
  return themeBootScript(settings.defaultPreference, settings.store);
}

/**
 * The settings the root layout rendered onto <html> (data-theme-scope, data-theme-default), read in
 * the browser. Before hydration, or without them, the platform's.
 */
export function documentThemeSettings(): ThemeSettings {
  if (typeof document === 'undefined') return themeSettings(null);
  const { themeScope, themeDefault } = document.documentElement.dataset;
  if (themeScope !== 'site') return themeSettings(null);
  return themeSettings({ theme: { defaultMode: isThemePreference(themeDefault) ? themeDefault : undefined } });
}

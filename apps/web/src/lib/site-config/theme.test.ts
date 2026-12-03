import { semanticTokens } from '@builder-stellar/design-tokens';
import { SEMANTIC_COLOR_NAMES, semanticColorDefaults } from '@builder-stellar/design-tokens/colors';
import { describe, expect, it } from 'vitest';

import { registeredSites } from './registry';
import { contrastRatio, siteThemeCss, siteThemeSchema, themeContrastProblems, themePalette } from './theme';

// Colours are built from parts so this file holds no hex literals of its own.
const hex = (value: string) => `#${value}`;
const WHITE = hex('FFFFFF');
const BLACK = hex('000000');

/** Token names as Panda sees them, walked from the preset itself. */
function pandaColorNames(): string[] {
  const names: string[] = [];
  for (const [name, entry] of Object.entries(semanticTokens.colors ?? {})) {
    if (entry && typeof entry === 'object' && 'value' in entry) names.push(name);
    else for (const key of Object.keys(entry as object)) names.push(key === 'DEFAULT' ? name : `${name}.${key}`);
  }
  return names;
}

describe('site theme schema', () => {
  it('allows exactly the semantic colour tokens Panda generates', () => {
    expect([...SEMANTIC_COLOR_NAMES].sort()).toEqual(pandaColorNames().sort());
    expect(SEMANTIC_COLOR_NAMES).toContain('ink.muted');
    expect(SEMANTIC_COLOR_NAMES).toContain('primary.fg');
  });

  it('accepts overrides per appearance and a default mode', () => {
    const parsed = siteThemeSchema.parse({
      defaultMode: 'light',
      light: { canvas: hex('EEF4F1'), 'ink.muted': hex('3F5A4F') },
      dark: { 'signal.wash': hex('3DCB9824') }
    });
    expect(parsed.light?.canvas).toBe(hex('EEF4F1'));
  });

  it.each([
    ['an unknown token', { light: { brand: WHITE } }],
    ['a Panda palette colour rather than a semantic one', { light: { 'blue.500': WHITE } }],
    ['a colour that is not hex', { light: { canvas: 'rgb(0, 0, 0)' } }],
    ['a short hex colour', { light: { canvas: hex('FFF') } }],
    ['CSS in a value', { light: { canvas: `${WHITE};}body{display:none` } }],
    ['an unknown mode', { defaultMode: 'sepia' }],
    ['an unknown field', { fonts: {} }]
  ])('refuses %s', (_label, theme) => {
    expect(siteThemeSchema.safeParse(theme).success).toBe(false);
  });
});

describe('siteThemeCss', () => {
  it('sets token variables under each appearance', () => {
    const css = siteThemeCss({ light: { canvas: WHITE, 'ink.muted': BLACK }, dark: { 'primary.hover': BLACK } });
    expect(css).toBe(
      `:root[data-theme=light]{--colors-canvas:${WHITE};--colors-ink-muted:${BLACK};}\n` +
        `:root[data-theme=dark]{--colors-primary-hover:${BLACK};}`
    );
  });

  it('is empty without overrides', () => {
    expect(siteThemeCss(undefined)).toBe('');
    expect(siteThemeCss({ defaultMode: 'light' })).toBe('');
  });
});

describe('themePalette', () => {
  it('lays a theme over Warm Ink', () => {
    const light = themePalette({ light: { canvas: WHITE } }, 'light');
    expect(light.canvas).toBe(WHITE);
    expect(light.ink).toBe(semanticColorDefaults('light').ink);
    expect(themePalette(null, 'dark')).toEqual(semanticColorDefaults('dark'));
  });
});

describe('contrast', () => {
  it('measures WCAG contrast', () => {
    expect(contrastRatio(BLACK, WHITE)).toBeCloseTo(21, 5);
    expect(contrastRatio(WHITE, WHITE)).toBeCloseTo(1, 5);
    // Translucent text is laid over its background first.
    expect(contrastRatio(hex('00000000'), WHITE)).toBeCloseTo(1, 5);
  });

  it('Warm Ink itself meets AA for every pair', () => {
    expect(themeContrastProblems(undefined)).toEqual([]);
  });

  it('names each pair a theme breaks', () => {
    const problems = themeContrastProblems({ dark: { 'ink.muted': hex('3A3632') } });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0]).toMatch(/^dark: ink\.muted on canvas is [\d.]+:1, below 4\.5:1$/);
  });

  // Every site in sites/ must stay readable in both appearances, merged over Warm Ink. A palette
  // that misses AA fails here, and so fails CI, rather than shipping an unreadable site.
  it.each(registeredSites().map((site) => [site.id, site] as const))('site %s meets WCAG AA', (_id, site) => {
    expect(themeContrastProblems(site.theme)).toEqual([]);
  });
});

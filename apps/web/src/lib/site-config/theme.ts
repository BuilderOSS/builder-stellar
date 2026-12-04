import {
  type ColorMode,
  colorVariable,
  isTranslucentColor,
  SEMANTIC_COLOR_NAMES,
  semanticColorDefaults
} from '@builder-stellar/design-tokens/colors';
import { THEME_PREFERENCES } from '@builder-stellar/design-tokens/theme';
import { z } from 'zod';

// This file imports nothing but zod and the design-tokens package at runtime: the site registry
// generator runs it directly with Node (scripts/generate-site-registry.mjs).

/**
 * A white-label site's colours: `sites/<id>/theme.json`. Keys are the Panda semantic colour tokens
 * (`canvas`, `ink.muted`, `primary.fg` …), taken from the design-tokens package, so a theme can only
 * override a colour the app already uses. Anything not listed keeps its Warm Ink value. Hex values
 * live here and nowhere else: components use tokens. See docs/WHITE_LABEL_SITES.md.
 */

const solidColour = z.string().regex(/^#[0-9a-fA-F]{6}$/, { message: 'Use a solid hex colour such as #1F6F5C.' });
const translucentColour = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, { message: 'Use a hex colour such as #1F6F5C or #1F6F5C1A.' });

/**
 * Overrides for one appearance. Only washes, edges and overlays may be translucent (#RRGGBBAA):
 * surfaces and text must be solid, or the contrast check below couldn't know what shows through.
 */
const palette = z
  .object(
    Object.fromEntries(
      SEMANTIC_COLOR_NAMES.map((name) => [
        name,
        (isTranslucentColor(name) ? translucentColour : solidColour).optional()
      ])
    )
  )
  .strict();

export const siteThemeSchema = z
  .object({
    /** The appearance a first visit gets. Visitors can still choose; their choice is kept per host. */
    defaultMode: z.enum(THEME_PREFERENCES).optional(),
    /** Colour overrides for the light appearance. */
    light: palette.optional(),
    /** Colour overrides for the dark appearance. */
    dark: palette.optional()
  })
  .strict();

export type SiteTheme = z.infer<typeof siteThemeSchema>;

/** Parses a site's theme.json, naming the file on the first problem. Passed to parseSiteSources(). */
export function parseSiteTheme(file: string, config: unknown): SiteTheme {
  const parsed = siteThemeSchema.safeParse(config);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`);
    throw new Error(`${file}: ${issues.join('; ')}`);
  }
  return parsed.data;
}

/** Warm Ink's colours with a theme's overrides on top, for one appearance. */
export function themePalette(theme: SiteTheme | null | undefined, mode: ColorMode): Record<string, string> {
  const overrides = Object.entries(theme?.[mode] ?? {}).filter((entry): entry is [string, string] => Boolean(entry[1]));
  return { ...semanticColorDefaults(mode), ...Object.fromEntries(overrides) };
}

/**
 * The stylesheet a site's theme adds to every page. It sets the token variables under the same
 * `[data-theme]` selector Panda uses (on <html> from the boot script, or on any element that sets
 * its own), and, being outside Panda's cascade layers, wins over Panda's values in both appearances. Keys and values are validated by the schema, so nothing here can escape the rule.
 */
export function siteThemeCss(theme: SiteTheme | null | undefined): string {
  if (!theme) return '';
  const rules: string[] = [];
  for (const mode of ['light', 'dark'] as const) {
    const entries = Object.entries(theme[mode] ?? {}).filter((entry): entry is [string, string] => Boolean(entry[1]));
    if (!entries.length) continue;
    const declarations = entries.map(([name, value]) => `${colorVariable(name)}:${value};`).join('');
    rules.push(`[data-theme=${mode}]{${declarations}}`);
  }
  return rules.join('\n');
}

// WCAG 2.x relative luminance and contrast. Translucent colours are laid over the background first.

function channels(hex: string): [number, number, number, number] {
  const value = hex.slice(1);
  const parts = [0, 2, 4].map((at) => Number.parseInt(value.slice(at, at + 2), 16));
  const alpha = value.length === 8 ? Number.parseInt(value.slice(6, 8), 16) / 255 : 1;
  return [parts[0], parts[1], parts[2], alpha];
}

function over(foreground: string, background: string): [number, number, number] {
  const [r, g, b, a] = channels(foreground);
  const [br, bg, bb] = channels(background);
  return [r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a)];
}

function luminance([r, g, b]: [number, number, number]): number {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG contrast ratio of a hex foreground on an opaque hex background (1 to 21). */
export function contrastRatio(foreground: string, background: string): number {
  const bg = channels(background);
  const fg = luminance(over(foreground, background));
  const back = luminance([bg[0], bg[1], bg[2]]);
  const [light, dark] = fg > back ? [fg, back] : [back, fg];
  return (light + 0.05) / (dark + 0.05);
}

/**
 * The text and background pairs DESIGN.md relies on, with the ratio each must reach (WCAG AA, 4.5:1,
 * for text; 3:1 for a filled button against the page). Body
 * and secondary text sit on canvas, surface and raised; links and active states use signal on the
 * page and its cards; filled buttons put primary.fg on primary.
 */
export const CONTRAST_PAIRS: ReadonlyArray<{ text: string; on: string; min: number }> = [
  ...['canvas', 'surface', 'raised'].flatMap((on) => [
    { text: 'ink', on, min: 4.5 },
    { text: 'ink.muted', on, min: 4.5 }
  ]),
  { text: 'signal', on: 'canvas', min: 4.5 },
  { text: 'signal', on: 'surface', min: 4.5 },
  { text: 'ink', on: 'hover', min: 4.5 },
  { text: 'primary.fg', on: 'primary', min: 4.5 },
  { text: 'primary.fg', on: 'primary.hover', min: 4.5 },
  // House rule: a filled button stands out from the page canvas (3:1, after WCAG 1.4.11).
  { text: 'primary', on: 'canvas', min: 3 }
];

/** Every pair in a theme (merged over Warm Ink) that misses its ratio, in either appearance. */
export function themeContrastProblems(theme: SiteTheme | null | undefined): string[] {
  const problems: string[] = [];
  for (const mode of ['light', 'dark'] as const) {
    const colours = themePalette(theme, mode);
    for (const { text, on, min } of CONTRAST_PAIRS) {
      const ratio = contrastRatio(colours[text], colours[on]);
      if (ratio < min) {
        problems.push(`${mode}: ${text} on ${on} is ${ratio.toFixed(2)}:1, below ${min}:1`);
      }
    }
  }
  return problems;
}

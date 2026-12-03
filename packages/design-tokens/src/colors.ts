// Warm Ink · Dusk colours. DESIGN.md is the specification; these values must match it.
// `base` is the light theme, `_dark` the hero theme (see conditions.ts). Plain data with no
// imports, so the web app can read token names and defaults at runtime without Panda: white-label
// site themes (sites/<id>/theme.json) may override exactly these names.

type ColorValue = string | { base: string; _dark: string };
type ColorToken = { value: ColorValue };
type ColorGroup = { DEFAULT?: ColorToken } & Record<string, ColorToken>;

export const semanticColors = {
  canvas: { value: { base: '#F3EFE8', _dark: '#141311' } },
  surface: { value: { base: '#FBF8F3', _dark: '#1C1A18' } },
  raised: { value: { base: '#FFFFFF', _dark: '#252220' } },
  hover: { value: { base: '#F1ECE4', _dark: '#2D2A27' } },
  rule: {
    DEFAULT: { value: { base: '#DDD6CB', _dark: '#393530' } },
    strong: { value: { base: '#C9C0B2', _dark: '#48433D' } }
  },
  ink: {
    DEFAULT: { value: { base: '#221E19', _dark: '#F3EDE5' } },
    muted: { value: { base: '#5E564C', _dark: '#B3ABA1' } },
    faint: { value: { base: '#8E8578', _dark: '#847C72' } }
  },
  signal: {
    DEFAULT: { value: { base: '#0068D6', _dark: '#0085FF' } },
    wash: { value: { base: 'rgba(0, 104, 214, 0.10)', _dark: 'rgba(0, 133, 255, 0.14)' } },
    edge: { value: { base: 'rgba(0, 104, 214, 0.36)', _dark: 'rgba(0, 133, 255, 0.42)' } }
  },
  primary: {
    DEFAULT: { value: { base: '#0068D6', _dark: '#0070E0' } },
    hover: { value: { base: '#0059B8', _dark: '#0062C4' } },
    fg: { value: '#FFFFFF' }
  },
  brass: {
    DEFAULT: { value: { base: '#9A6A22', _dark: '#D9A35A' } },
    wash: { value: { base: 'rgba(154, 106, 34, 0.12)', _dark: 'rgba(217, 163, 90, 0.14)' } },
    edge: { value: { base: 'rgba(154, 106, 34, 0.34)', _dark: 'rgba(217, 163, 90, 0.36)' } }
  },
  success: {
    DEFAULT: { value: { base: '#2E7A57', _dark: '#4FBA8B' } },
    wash: { value: { base: 'rgba(46, 122, 87, 0.10)', _dark: 'rgba(79, 186, 139, 0.12)' } },
    edge: { value: { base: 'rgba(46, 122, 87, 0.34)', _dark: 'rgba(79, 186, 139, 0.36)' } }
  },
  warning: {
    DEFAULT: { value: { base: '#8F5A12', _dark: '#E2A94F' } },
    wash: { value: { base: 'rgba(143, 90, 18, 0.10)', _dark: 'rgba(226, 169, 79, 0.12)' } },
    edge: { value: { base: 'rgba(143, 90, 18, 0.34)', _dark: 'rgba(226, 169, 79, 0.36)' } }
  },
  danger: {
    DEFAULT: { value: { base: '#B23A48', _dark: '#EF7B87' } },
    wash: { value: { base: 'rgba(178, 58, 72, 0.10)', _dark: 'rgba(239, 123, 135, 0.12)' } },
    edge: { value: { base: 'rgba(178, 58, 72, 0.34)', _dark: 'rgba(239, 123, 135, 0.36)' } }
  },
  scrim: { value: { base: 'rgba(34, 30, 25, 0.42)', _dark: 'rgba(5, 4, 3, 0.66)' } },
  skeleton: { value: { base: 'rgba(34, 30, 25, 0.07)', _dark: 'rgba(243, 237, 229, 0.07)' } },
  imageEdge: { value: { base: 'rgba(0, 0, 0, 0.10)', _dark: 'rgba(255, 255, 255, 0.10)' } }
} satisfies Record<string, ColorToken | ColorGroup>;

export type ColorMode = 'light' | 'dark';

function isToken(entry: ColorToken | ColorGroup): entry is ColorToken {
  return 'value' in entry;
}

function flatten(): Array<{ name: string; value: ColorValue }> {
  const out: Array<{ name: string; value: ColorValue }> = [];
  for (const [name, entry] of Object.entries(semanticColors as Record<string, ColorToken | ColorGroup>)) {
    if (isToken(entry)) {
      out.push({ name, value: entry.value });
      continue;
    }
    for (const [key, token] of Object.entries(entry)) {
      out.push({ name: key === 'DEFAULT' ? name : `${name}.${key}`, value: (token as ColorToken).value });
    }
  }
  return out;
}

const FLAT = flatten();

/** Every semantic colour token name, as Panda names it (`ink`, `ink.muted`, `primary.fg`). */
export const SEMANTIC_COLOR_NAMES: readonly [string, ...string[]] = FLAT.map((token) => token.name) as [
  string,
  ...string[]
];

/** The default value of every semantic colour in one mode. */
export function semanticColorDefaults(mode: ColorMode): Record<string, string> {
  return Object.fromEntries(
    FLAT.map(({ name, value }) => [
      name,
      typeof value === 'string' ? value : mode === 'dark' ? value._dark : value.base
    ])
  );
}

/**
 * The CSS variable Panda generates for a semantic colour: dots become dashes and camelCase becomes
 * kebab-case (`ink.muted` → `--colors-ink-muted`, `imageEdge` → `--colors-image-edge`).
 */
export function colorVariable(name: string): string {
  const kebab = name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
  return `--colors-${kebab.replaceAll('.', '-')}`;
}

/**
 * Tokens meant to be see-through (washes, edges, overlays). Only these may take a colour with an
 * alpha channel in a site theme; every other token is a solid surface or text colour.
 */
export function isTranslucentColor(name: string): boolean {
  return /\.(wash|edge)$/.test(name) || ['scrim', 'skeleton', 'imageEdge'].includes(name);
}

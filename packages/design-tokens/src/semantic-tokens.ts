// Warm Ink · Dusk. DESIGN.md is the specification; these values must match it.
// `base` is the light theme, `_dark` the hero theme (see conditions.ts).
import { defineSemanticTokens } from '@pandacss/dev';

import { semanticColors } from './colors';

export const semanticTokens = defineSemanticTokens({
  colors: semanticColors,
  shadows: {
    float: {
      value: {
        base: '0 1px 2px rgba(40, 30, 20, 0.06), 0 8px 24px rgba(40, 30, 20, 0.08)',
        _dark: '0 1px 2px rgba(0, 0, 0, 0.40), 0 12px 32px rgba(0, 0, 0, 0.35)'
      }
    },
    raised: {
      value: {
        base: '0 1px 2px rgba(40, 30, 20, 0.05)',
        _dark: '0 1px 2px rgba(0, 0, 0, 0.30)'
      }
    }
  }
});

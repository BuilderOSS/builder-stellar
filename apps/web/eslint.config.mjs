import tseslint from '@typescript-eslint/eslint-plugin';
import tsparser from '@typescript-eslint/parser';
import nextVitals from 'eslint-config-next/core-web-vitals';
import prettierConfig from 'eslint-config-prettier';
import importPlugin from 'eslint-plugin-import';
import prettierPlugin from 'eslint-plugin-prettier';
import react from 'eslint-plugin-react';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import unusedImports from 'eslint-plugin-unused-imports';

// DESIGN.md type scale: 12 / 13 / 15 / 17 / 20 / 24 / 32 / 40 / 48. A raw fontSize must be one of these
// steps in rem; prefer a textStyle (micro, caption, label, mono, body, subheading, heading, title, display).
// `inherit` and an `em` size follow the text around them (inline code in a heading), so they stay on the scale.
const OFF_SCALE_FONT_SIZE =
  '/^(?!(?:(?:0\\.75|0\\.8125|0\\.9375|1\\.0625|1\\.25|1\\.5|2|2\\.5|3)rem|inherit|0?\\.\\d+em)$)/';
const offScaleFontSize = [
  {
    selector: `Property[key.name='fontSize'] Literal[value=${OFF_SCALE_FONT_SIZE}]`,
    message: 'Font sizes come from the DESIGN.md type scale: use a textStyle or a scale step in rem.'
  },
  {
    selector: `JSXAttribute[name.name='fontSize'] Literal[value=${OFF_SCALE_FONT_SIZE}]`,
    message: 'Font sizes come from the DESIGN.md type scale: use a textStyle or a scale step in rem.'
  }
];

const config = [
  ...nextVitals,
  prettierConfig,
  {
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: {
          jsx: true
        }
      }
    },
    plugins: {
      '@typescript-eslint': tseslint,
      import: importPlugin,
      'simple-import-sort': simpleImportSort,
      'unused-imports': unusedImports,
      react: react,
      prettier: prettierPlugin
    },
    rules: {
      // Prettier integration
      'prettier/prettier': 'error',

      // TypeScript rules
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_'
        }
      ],

      // Import management
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
      'unused-imports/no-unused-imports': 'error',
      'import/no-duplicates': 'error',

      // Code quality
      'no-console': [
        'warn',
        {
          allow: ['error', 'warn', 'info']
        }
      ],

      // React rules
      'react/jsx-key': 'error',
      'react/display-name': 'off',
      'react/no-unescaped-entities': 'off'
    }
  },
  {
    // Design system guardrails (see DESIGN.md): style with Panda tokens and the
    // components in src/components/ui, never ad-hoc values.
    files: ['src/app/**/*.tsx', 'src/components/**/*.tsx', 'src/lib/**/*.tsx'],
    ignores: ['src/components/ui/**', 'src/app/api/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='style'] > JSXExpressionContainer > ObjectExpression",
          message: 'Use Panda css()/recipes or a ui component instead of inline style objects (DESIGN.md).'
        },
        {
          selector: 'Literal[value=/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/]',
          message: 'Use a colour token (colors.*) instead of a hex literal (DESIGN.md).'
        },
        ...offScaleFontSize
      ],
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['*.module.css'], message: 'CSS modules are retired; use Panda (DESIGN.md).' }] }
      ]
    }
  },
  {
    // The type-scale guard for files the block above doesn't cover: ui primitives and .ts style modules.
    // OG renderers (satori) need pixel sizes and are left out.
    files: ['src/components/ui/**/*.tsx', 'src/**/*.ts'],
    ignores: ['src/lib/og/**', 'src/app/api/**'],
    rules: { 'no-restricted-syntax': ['error', ...offScaleFontSize] }
  },
  {
    // Server-only code (the keeper's signing key, cron auth) never reaches a client bundle. `server-only`
    // fails the build if a client module imports it; this catches it earlier, in the editor and in CI.
    files: [
      'src/components/**/*.{ts,tsx}',
      'src/hooks/**/*.{ts,tsx}',
      'src/contexts/**/*.{ts,tsx}',
      'src/stores/**/*.{ts,tsx}',
      'src/app/**/*.tsx',
      'src/lib/**/*.tsx'
    ],
    ignores: ['src/app/api/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['*.module.css'], message: 'CSS modules are retired; use Panda (DESIGN.md).' },
            {
              group: ['@/lib/server/*', '**/lib/server/*'],
              message: 'src/lib/server is server-only (it holds signing keys); import it from API routes only.'
            }
          ]
        }
      ]
    }
  },
  {
    ignores: ['styled-system/**', 'src/generated/**', '.next-e2e/**', '.next-capture/**', '.next-sites/**']
  }
];

export default config;

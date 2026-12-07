import { fileURLToPath, URL } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Panda's generated output (tsconfig resolves it through baseUrl; Vitest needs the alias).
      'styled-system': fileURLToPath(new URL('./styled-system', import.meta.url)),
      // Next resolves `server-only` to an empty module on the server; tests run as the server.
      'server-only': fileURLToPath(new URL('./node_modules/server-only/empty.js', import.meta.url))
    }
  },
  // tsconfig keeps `jsx: preserve` for Next; Vite 8 compiles test JSX with oxc, so set the runtime here.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    environment: 'node'
  }
});

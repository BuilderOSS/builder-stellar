import { defineConfig } from 'prisma/config';

// Prisma 7 reads the database URL here, not from schema.prisma. The app connects through the pg
// driver adapter in src/lib/prisma.ts; the CLI only runs `prisma generate`, which needs a URL but
// never connects (scripts/generate-prisma.mjs supplies a placeholder when APP_DATABASE_URL is unset).
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: process.env.APP_DATABASE_URL ?? ''
  }
});

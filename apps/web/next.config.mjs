import { securityHeaderRules } from './security-headers.mjs';
// Written by codegen from sites/*/site.json (scripts/generate-site-registry.mjs).
import { SITE_DOMAIN_ORIGINS, SITE_IMAGE_ORIGINS } from './src/config/site-origins.generated.mjs';

// The public site (see src/lib/site.ts). NEXT_PUBLIC_SITE_URL overrides it per deployment.
const SITE_URL = new URL(process.env.NEXT_PUBLIC_SITE_URL?.trim() || 'https://tribes.build');

// The app's old production host. Testnet tribes deployed before the rename point their on-chain
// image and renderer settings at it, so it keeps serving /api, /images and the other public files
// (docs/DAO_DEPLOYMENT.md). Its pages move permanently to the site. Preview *.vercel.app hosts are
// not matched.
const LEGACY_HOST = 'builder-stellar-web.vercel.app';
const LEGACY_KEPT_PATHS = ['api/', 'images/', 'assets/', 'samples/', '_next/'];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The walkthrough suite (apps/e2e) builds into its own directory so it never overwrites `.next`.
  distDir: process.env.NEXT_DIST_DIR?.trim() || '.next',
  // Always defined, so `process.env.NEXT_PUBLIC_E2E_WALLET === '1'` in src/lib/wallet-kit.ts folds to a
  // constant and the bundler drops the test-only wallet. Next inlines a NEXT_PUBLIC_ variable only when
  // it is set; left unset, the guard stayed a runtime check and the module shipped (BUG-002).
  env: {
    NEXT_PUBLIC_E2E_WALLET: process.env.NEXT_PUBLIC_E2E_WALLET === '1' ? '1' : '0',
    // BotID's browser half, only in builds made on Vercel: elsewhere its script doesn't exist, and
    // every upload would wait for it (docs/BOT_PROTECTION.md).
    NEXT_PUBLIC_BOT_PROTECTION: process.env.VERCEL === '1' ? '1' : '0'
  },
  typedRoutes: true,
  // Shared workspace sources: the Warm Ink fonts run through the Next font loader
  // (packages/design-tokens), and the glossary is plain TypeScript (packages/glossary).
  transpilePackages: ['@builder-stellar/design-tokens', '@builder-stellar/glossary'],
  // Share cards read their OFL fonts from disk (src/lib/og/fonts.ts); tracing can't see that path.
  outputFileTracingIncludes: {
    '/opengraph-image': ['./src/assets/fonts/**'],
    '/**/opengraph-image': ['./src/assets/fonts/**']
  },
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: SITE_URL.hostname, pathname: '/images/**' },
      { protocol: 'https', hostname: SITE_URL.hostname, pathname: '/api/render/**' },
      { protocol: 'https', hostname: LEGACY_HOST, pathname: '/images/**' },
      { protocol: 'https', hostname: LEGACY_HOST, pathname: '/api/render/**' },
      // Sites' custom domains serve the same files as the site; image hosts a site lists serve any
      // path (docs/WHITE_LABEL_SITES.md).
      ...SITE_DOMAIN_ORIGINS.flatMap((origin) =>
        ['/images/**', '/api/render/**'].map((pathname) => ({
          protocol: 'https',
          hostname: new URL(origin).hostname,
          pathname
        }))
      ),
      ...SITE_IMAGE_ORIGINS.map((origin) => ({ protocol: 'https', hostname: new URL(origin).hostname }))
    ]
  },
  // Baseline security headers on every response (security-headers.mjs); pages also get a
  // per-request Content-Security-Policy from src/proxy.ts.
  async headers() {
    return securityHeaderRules();
  },
  async redirects() {
    return [
      // /admin -> /platform is in src/proxy.ts: it must not apply on a tribe's own site, where
      // /admin is the tribe's Manage page, and redirects here run before the proxy for every host.
      {
        source: `/:path((?!${LEGACY_KEPT_PATHS.map((path) => path.replace('/', '\\/')).join('|')}).*)`,
        has: [{ type: 'host', value: LEGACY_HOST }],
        destination: `${SITE_URL.origin}/:path`,
        permanent: true
      }
    ];
  }
};

export default nextConfig;

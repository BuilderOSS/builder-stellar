/**
 * The Content-Security-Policy for pages, built per request by src/middleware.ts.
 *
 * Scripts run only with the request's nonce ('strict-dynamic' lets those scripts load the app's
 * chunks), so injected markup can't run script. The other directives list what the app and the
 * wallets in lib/wallet-kit.ts load, plus the origins white-label sites add: custom domains and
 * each site's connectOrigins and imageOrigins, generated from sites/<id>/site.json at codegen. The
 * policy is enforced unless CSP_MODE=report-only (docs/SECURITY_MODEL.md, "Response headers").
 */
import { type NetworkName, NETWORKS } from '@/config/networks';
import { SITE_CONNECT_ORIGINS, SITE_DOMAIN_ORIGINS, SITE_IMAGE_ORIGINS } from '@/config/site-origins.generated.mjs';
import { IPFS_GATEWAYS } from '@/lib/ipfs-uri';
import { LEGACY_SITE_ORIGIN, PRODUCTION_SITE_ORIGIN, siteUrl } from '@/lib/site';

export { cspMode } from '../../security-headers.mjs';

/** Where browsers send violation reports (rate limited; logged on the server). */
export const CSP_REPORT_PATH = '/api/csp-report';

/** 128 random bits, base64: a fresh nonce for one response. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

const HORIZON: Partial<Record<NetworkName, string>> = {
  testnet: 'https://horizon-testnet.stellar.org',
  public: 'https://horizon.stellar.org'
};

// Hosts the wallets in lib/wallet-kit.ts use: the kit's default modules (browser extensions,
// Albedo) and WalletConnect. Albedo signs in a popup, which the page policy does not govern; its
// frame serves only implicit sessions, which the kit does not request. Adding a wallet module
// means adding the hosts it loads (Trezor Connect frames suite.trezor.io; HOT frames hot-labs.org
// and polls h4n.app).
const WALLET_KIT_IMAGES = ['https://stellar.creit.tech', 'https://scopuly.com', 'https://uni.onekey-asset.com'];
const WALLET_FRAMES = ['https://albedo.link'];
const WALLETCONNECT = {
  connect: [
    'https://*.walletconnect.com',
    'https://*.walletconnect.org',
    'wss://*.walletconnect.com',
    'wss://*.walletconnect.org',
    'https://*.web3modal.com',
    'https://*.web3modal.org',
    'https://*.reown.com'
  ],
  images: [
    'https://*.walletconnect.com',
    'https://*.walletconnect.org',
    'https://*.web3modal.com',
    'https://*.web3modal.org',
    'https://*.reown.com'
  ],
  fonts: ['https://fonts.reown.com'],
  frames: [
    'https://verify.walletconnect.com',
    'https://verify.walletconnect.org',
    'https://secure.walletconnect.com',
    'https://secure.walletconnect.org'
  ]
};
// The browser uploads straight to Pinata with a signed URL or a short-lived key.
const PINATA_UPLOADS = ['https://uploads.pinata.cloud', 'https://api.pinata.cloud'];

/** Each gateway and its subdomains: path gateways redirect to `<cid>.ipfs.<gateway>`. */
function gatewaySources() {
  return IPFS_GATEWAYS.flatMap((gateway) => {
    const host = new URL(gateway).host;
    return [`https://${host}`, `https://*.${host}`];
  });
}

function origin(url: string | undefined) {
  if (!url) return [];
  try {
    return [new URL(url).origin];
  } catch {
    return [];
  }
}

export type CspOptions = {
  nonce: string;
  network: NetworkName;
  /** Development server: React refresh needs eval, and HMR and dev tools connect locally. */
  dev: boolean;
  walletConnect: boolean;
  /** Ask the browser to load every subresource over HTTPS (enforced policies on HTTPS pages only). */
  upgradeInsecureRequests: boolean;
  /** The origins sites add. Defaults to the ones codegen generated from sites/. */
  siteOrigins?: { domains: readonly string[]; connect: readonly string[]; images: readonly string[] };
};

const GENERATED_SITE_ORIGINS = {
  domains: SITE_DOMAIN_ORIGINS,
  connect: SITE_CONNECT_ORIGINS,
  images: SITE_IMAGE_ORIGINS
};

/** The page policy for one response. */
export function buildContentSecurityPolicy({
  nonce,
  network,
  dev,
  walletConnect,
  upgradeInsecureRequests,
  siteOrigins = GENERATED_SITE_ORIGINS
}: CspOptions): string {
  const config = NETWORKS[network] ?? NETWORKS.testnet;
  const gateways = gatewaySources();
  const wc = walletConnect ? WALLETCONNECT : { connect: [], images: [], fonts: [], frames: [] };
  const directives: [string, string[]][] = [
    ['default-src', ["'self'"]],
    ['script-src', ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])]],
    // The wallet kit and its modal inject style elements at runtime.
    ['style-src', ["'self'", "'unsafe-inline'"]],
    // Member-written Markdown loads images only from IPFS (components/ui/markdown.tsx). Tribe
    // images and artwork may also sit on this site, on the production site (which redirects to its
    // www host), on the old host (next.config.mjs images), or on a site's custom domain or the
    // image hosts it lists.
    [
      'img-src',
      [
        "'self'",
        'data:',
        'blob:',
        siteUrl().origin,
        `https://*.${siteUrl().host}`,
        PRODUCTION_SITE_ORIGIN,
        `https://*.${new URL(PRODUCTION_SITE_ORIGIN).host}`,
        LEGACY_SITE_ORIGIN,
        ...siteOrigins.domains,
        ...siteOrigins.images,
        ...gateways,
        ...WALLET_KIT_IMAGES,
        ...wc.images
      ]
    ],
    ['font-src', ["'self'", 'data:', ...wc.fonts]],
    [
      'connect-src',
      [
        "'self'",
        ...origin(config.rpcUrl),
        ...origin(HORIZON[config.name]),
        ...gateways,
        ...PINATA_UPLOADS,
        ...siteOrigins.connect,
        ...wc.connect,
        // The HMR socket in development.
        ...(dev ? ['ws:', 'http://localhost:*', 'ws://localhost:*'] : [])
      ]
    ],
    ['frame-src', [...WALLET_FRAMES, ...wc.frames]],
    ['worker-src', ["'self'", 'blob:']],
    ['manifest-src', ["'self'"]],
    ['object-src', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
    ['frame-ancestors', ["'none'"]],
    ['report-uri', [CSP_REPORT_PATH]]
  ];
  const policy = directives.map(([name, sources]) => `${name} ${[...new Set(sources)].join(' ')}`);
  if (upgradeInsecureRequests) policy.push('upgrade-insecure-requests');
  return policy.join('; ');
}

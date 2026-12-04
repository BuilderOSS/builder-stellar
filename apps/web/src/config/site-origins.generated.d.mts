// Types for site-origins.generated.mjs, which scripts/generate-site-registry.mjs writes at codegen
// from sites/*/site.json (not committed). This declaration is written by hand.

/** Custom domains' own origins: img-src, and their /images and /api/render files for the image optimiser. */
export declare const SITE_DOMAIN_ORIGINS: readonly string[];
/** Extra connect-src origins for the page policy: every site's `connectOrigins`. */
export declare const SITE_CONNECT_ORIGINS: readonly string[];
/** Extra img-src origins and image optimiser hosts: every site's `imageOrigins`. */
export declare const SITE_IMAGE_ORIGINS: readonly string[];

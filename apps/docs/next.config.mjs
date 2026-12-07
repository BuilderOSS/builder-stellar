import createMDX from '@next/mdx';

// docs.tribes.build: a fully static export (out/), indexed by Pagefind after the build.
// The app's own ui primitives are reused from apps/web (package export ./ui/*), never
// copied; they import `styled-system/*`, which resolves to this app's generated system.

const withMDX = createMDX({
  options: {
    remarkPlugins: ['remark-gfm'],
    rehypePlugins: ['rehype-slug']
  }
});

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  pageExtensions: ['ts', 'tsx', 'md', 'mdx'],
  transpilePackages: ['@builder-stellar/design-tokens', '@builder-stellar/glossary', '@builder-stellar/web'],
  // Next 16 builds with Turbopack, which ignores a webpack() hook. Paths are relative to this app.
  turbopack: {
    resolveAlias: { 'styled-system': './styled-system', 'styled-system/*': './styled-system/*' }
  }
};

export default withMDX(nextConfig);

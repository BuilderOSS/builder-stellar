import '../../styled-system/styles.css';
import './globals.css';

import { fontVariables } from '@builder-stellar/design-tokens/fonts';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';

import { AppToaster } from '@/components/app-toaster';
import { FlagItMount } from '@/components/flag-it/flag-it-mount';
import { GlobalShell } from '@/components/shell/app-shell';
import { WalletSessionProvider } from '@/components/shell/wallet-session';
import { WarmInkThemeRuntime } from '@/components/warm-ink-theme';
import { SiteProvider } from '@/contexts/site-context';
import { siteUrl } from '@/lib/site';
import { rootMetadata, rootViewport, siteOrigin } from '@/lib/site-config/metadata';
import { publicSite } from '@/lib/site-config/schema';
import { currentSite } from '@/lib/site-config/server';
import { siteThemeCss } from '@/lib/site-config/theme';
import { themeBootScriptFor, themeSettings } from '@/lib/warm-ink-theme';

// On a white-label site the title, share details, icons and colours are the site's
// (docs/WHITE_LABEL_SITES.md); on tribes.build they are the platform's.
export async function generateMetadata(): Promise<Metadata> {
  const site = await currentSite();
  return rootMetadata(site, site ? siteOrigin(site, (await headers()).get('host')) : siteUrl());
}

export async function generateViewport(): Promise<Viewport> {
  return rootViewport(await currentSite());
}

export default async function RootLayout({
  children
}: Readonly<{
  children: ReactNode;
}>) {
  // The Content-Security-Policy nonce (src/middleware.ts). Reading it renders every page per request.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  // The white-label site this host serves, if any (docs/WHITE_LABEL_SITES.md).
  const site = await currentSite();
  const origin = site ? siteOrigin(site, (await headers()).get('host')) : null;
  const theme = themeSettings(site);
  const themeCss = siteThemeCss(site?.theme);
  return (
    <html
      lang="en"
      className={fontVariables}
      data-theme={theme.defaultPreference === 'light' ? 'light' : 'dark'}
      data-theme-scope={theme.scope}
      data-theme-default={theme.defaultPreference}
      suppressHydrationWarning
    >
      <head>
        <meta name="color-scheme" content="dark light" />
        {/* Browsers hide a nonce attribute once the page loads, so the client sees nonce="". */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: themeBootScriptFor(theme) }}
        />
        {/* A site's colours (sites/<id>/theme.json): token variables only, validated by the schema. */}
        {themeCss ? (
          <style nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: themeCss }} />
        ) : null}
      </head>
      <body>
        <SiteProvider site={site && origin ? publicSite(site, origin) : null}>
          <WalletSessionProvider>
            <GlobalShell>{children}</GlobalShell>
            {/* Testers' Flag it tab: outside the shells, so tribe pages have it too. */}
            <FlagItMount />
          </WalletSessionProvider>
        </SiteProvider>
        <WarmInkThemeRuntime />
        <AppToaster />
      </body>
    </html>
  );
}

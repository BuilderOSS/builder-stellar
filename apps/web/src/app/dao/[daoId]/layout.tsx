import type { Route } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import type { ReactNode } from 'react';

import { ProposeActionDialog } from '@/components/proposal/propose-action-dialog';
import { DaoShell } from '@/components/shell/dao-shell';
import { DaoProvider } from '@/contexts/dao-context';
import { getDaoNetworkConfigById } from '@/lib/dao-config';
import { isDaoNotFound, resolveDaoId } from '@/lib/dao-db';
import { plainSummary } from '@/lib/dao-profile';
import { SITE_TRIBE_FALLBACK_SUBTITLE, TRIBE_FALLBACK_SUBTITLE } from '@/lib/og/site';
import { siteNameFor } from '@/lib/site-config/metadata';
import { cleanPathFor } from '@/lib/site-config/routing';
import { currentSite, requestedSitePath } from '@/lib/site-config/server';

interface DaoLayoutProps {
  children: ReactNode;
  params: Promise<{ daoId: string }>;
}

const normalName = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
const sameName = (a: string, b: string) => normalName(a) === normalName(b);

export async function generateMetadata({ params }: { params: Promise<{ daoId: string }> }) {
  const { daoId: routeId } = await params;

  try {
    const [daoConfig, site] = await Promise.all([resolveDaoId(routeId).then(getDaoNetworkConfigById), currentSite()]);
    const title = daoConfig.tokenName || 'Tribe';
    // First line of the verified profile description, as plain text.
    const description =
      plainSummary(daoConfig.profile.description) || (site ? SITE_TRIBE_FALLBACK_SUBTITLE : TRIBE_FALLBACK_SUBTITLE);
    return {
      // On a site named after its tribe (token name), a tribe page without its own title is just
      // that name, not "Name · Name". Case and runs of spaces don't matter.
      title: site && sameName(site.name, title) ? { absolute: title } : title,
      description,
      // Share previews show the tribe, not the site name; the image comes from opengraph-image.tsx.
      // siteName is the white-label site's own name on its host.
      openGraph: { title, description, siteName: siteNameFor(site), type: 'website' }
    };
  } catch {
    return {
      title: 'Tribe not found',
      description: "We couldn't find that tribe."
    };
  }
}

export default async function DaoLayout({ children, params }: DaoLayoutProps) {
  // The route segment is a token contract id or a slug; everything below uses the canonical id.
  // An id or slug no tribe has is a 404 (BUG-W02-1); a read model that is down stays an error.
  let daoId: string;
  let daoConfig: Awaited<ReturnType<typeof getDaoNetworkConfigById>>;
  try {
    daoId = await resolveDaoId((await params).daoId);
    daoConfig = await getDaoNetworkConfigById(daoId);
  } catch (error) {
    if (isDaoNotFound(error)) notFound();
    throw error;
  }

  // On a white-label site only its own tribe exists, at clean paths (docs/WHITE_LABEL_SITES.md).
  // Middleware rewrites clean paths here; a visitor who typed or followed a /dao/ link instead is
  // sent to the clean path, and any other tribe is a 404.
  const site = await currentSite();
  if (site) {
    if (daoId !== site.daoId) notFound();
    const clean = cleanPathFor((await requestedSitePath()) ?? '');
    if (clean) permanentRedirect(clean as Route);
  }

  return (
    <DaoProvider daoId={daoId} daoConfig={daoConfig}>
      <DaoShell>{children}</DaoShell>
      {/* One review for changes added from any page of the tribe. */}
      <ProposeActionDialog />
    </DaoProvider>
  );
}

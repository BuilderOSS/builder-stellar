import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { proposalCard } from '@/lib/og/cards';
import { siteNameFor } from '@/lib/site-config/metadata';
import { currentSite } from '@/lib/site-config/server';

/** A shared proposal link previews with its title; the page itself renders on the client. */
export async function generateMetadata({
  params
}: {
  params: Promise<{ daoId: string; proposalId: string }>;
}): Promise<Metadata> {
  const { daoId, proposalId } = await params;
  try {
    const [card, site] = await Promise.all([proposalCard(daoId, proposalId), currentSite()]);
    const status = card.chips?.[0]?.label;
    const description = status ? `${card.subtitle}. ${status}.` : card.subtitle;
    return {
      title: card.title,
      description,
      openGraph: { title: card.title, description, siteName: siteNameFor(site), type: 'article' }
    };
  } catch {
    return {};
  }
}

export default function ProposalLayout({ children }: { children: ReactNode }) {
  return children;
}

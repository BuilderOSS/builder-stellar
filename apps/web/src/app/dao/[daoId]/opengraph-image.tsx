import { tribeCard } from '@/lib/og/cards';
import { SHARE_CARD_CONTENT_TYPE, SHARE_CARD_SIZE, shareCardOr } from '@/lib/og/share-card';
import { shareCardSite } from '@/lib/og/site';

export const alt = 'A tribe: its art, name and member count.';
export const size = SHARE_CARD_SIZE;
export const contentType = SHARE_CARD_CONTENT_TYPE;

export default async function Image({ params }: { params: Promise<{ daoId: string }> }) {
  const { daoId } = await params;
  const site = await shareCardSite(daoId);
  if (site === 'other-tribe') return new Response(null, { status: 404 });
  return shareCardOr(() => tribeCard(daoId), { maxAge: 3600, site });
}

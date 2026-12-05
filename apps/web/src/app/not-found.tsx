import { NotFoundView } from '@/components/not-found-view';
import { BrandMark } from '@/components/shell/brand-mark';
import { SiteCrest } from '@/components/shell/site-crest';
import { ButtonLink } from '@/components/ui';
import { currentSite } from '@/lib/site-config/server';

export default async function NotFound() {
  // On a tribe's own site the only way on is back to the tribe: Discover is not part of it.
  const site = await currentSite();
  if (site) {
    return (
      <NotFoundView standalone mark={<SiteCrest />} actions={<ButtonLink href="/">Back to {site.name}</ButtonLink>}>
        This page doesn&apos;t exist, or the link is out of date.
      </NotFoundView>
    );
  }
  return (
    <NotFoundView
      standalone
      mark={<BrandMark size={56} />}
      actions={
        <>
          <ButtonLink href="/">Go home</ButtonLink>
          <ButtonLink href="/discover" variant="secondary">
            Find a tribe
          </ButtonLink>
        </>
      }
    >
      This page doesn&apos;t exist, or the link is out of date. Your tribes are not affected.
    </NotFoundView>
  );
}

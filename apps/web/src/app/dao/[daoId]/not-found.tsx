import { NotFoundView } from '@/components/not-found-view';
import { ButtonLink } from '@/components/ui';
import { currentSite } from '@/lib/site-config/server';

/** A tribe page that called notFound(), such as a proposal or token that doesn't exist. */
export default async function NotFound() {
  // On a tribe's own site there is nowhere else to go: Discover is not part of it.
  const site = await currentSite();
  return (
    <NotFoundView
      actions={
        site ? (
          <ButtonLink href="/">Back to {site.name}</ButtonLink>
        ) : (
          <>
            <ButtonLink href="/">Go home</ButtonLink>
            <ButtonLink href="/discover" variant="secondary">
              Find a tribe
            </ButtonLink>
          </>
        )
      }
    >
      The page or tribe you opened doesn&apos;t exist on this network, or the link is out of date.
    </NotFoundView>
  );
}

import { ButtonLink, EmptyState } from '@/components/ui';
import { currentSite } from '@/lib/site-config/server';

export default async function NotFound() {
  // On a tribe's own site there is nowhere else to go: Discover is not part of it.
  const site = await currentSite();
  return (
    <EmptyState
      title="Page not found"
      action={
        site ? (
          <ButtonLink href="/" variant="secondary">
            Back to {site.name}
          </ButtonLink>
        ) : (
          <ButtonLink href="/discover" variant="secondary">
            Find a tribe
          </ButtonLink>
        )
      }
    >
      The page or tribe you opened doesn&apos;t exist on this network, or the link is out of date.
    </EmptyState>
  );
}

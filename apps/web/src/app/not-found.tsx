import { css } from 'styled-system/css';

import { BrandMark } from '@/components/shell/brand-mark';
import { ButtonLink } from '@/components/ui';
import { currentSite } from '@/lib/site-config/server';

const wrap = css({ display: 'grid', justifyItems: 'start', gap: '4', py: { base: '8', md: '16' }, maxW: '52ch' });
const title = css({ textStyle: 'title', fontSize: { base: '1.75rem', md: '2.25rem' }, m: '0' });
const body = css({ textStyle: 'body', color: 'ink.muted', m: '0' });
const actions = css({ display: 'flex', flexWrap: 'wrap', gap: '2' });

export default async function NotFound() {
  // On a tribe's own site the only way on is back to the tribe: Discover is not part of it.
  const site = await currentSite();
  if (site) {
    return (
      <section className={wrap}>
        <h1 className={title}>Page not found</h1>
        <p className={body}>This page doesn&apos;t exist, or the link is out of date.</p>
        <ButtonLink href="/">Back to {site.name}</ButtonLink>
      </section>
    );
  }
  return (
    <section className={wrap}>
      <BrandMark size={48} />
      <h1 className={title}>Page not found</h1>
      <p className={body}>This page doesn&apos;t exist, or the link is out of date. Your tribes are not affected.</p>
      <div className={actions}>
        <ButtonLink href="/">Go home</ButtonLink>
        <ButtonLink href="/discover" variant="secondary">
          Find a tribe
        </ButtonLink>
      </div>
    </section>
  );
}

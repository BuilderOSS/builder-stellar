import type { ReactNode } from 'react';
import { css, cva } from 'styled-system/css';

const root = cva({
  base: {
    display: 'grid',
    justifyItems: 'center',
    alignContent: 'center',
    gap: '4',
    textAlign: 'center',
    mx: 'auto',
    px: '4',
    maxW: '30rem'
  },
  variants: {
    // On its own (the app's root page, with no header or menu) it fills the screen; inside a
    // tribe's shell it sits in the page area.
    standalone: {
      true: { minH: '100dvh', py: '12' },
      false: { minH: { base: '50dvh', md: '60dvh' }, py: { base: '10', md: '16' } }
    }
  }
});
const code = css({ textStyle: 'label', color: 'ink.muted', letterSpacing: '0.08em', m: '0' });
const title = css({ textStyle: 'title', fontSize: { base: '1.75rem', md: '2.25rem' }, m: '0' });
const body = css({ textStyle: 'body', color: 'ink.muted', m: '0', maxW: '40ch' });
const actions = css({ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '2', pt: '2' });

/**
 * "Page not found", for the app's root and for a tribe. A mark (the platform's, or the tribe's
 * crest), the 404, one plain sentence, and the ways back.
 */
export function NotFoundView({
  mark,
  children,
  actions: links,
  standalone = false
}: {
  mark?: ReactNode;
  children: ReactNode;
  actions: ReactNode;
  standalone?: boolean;
}) {
  return (
    <section className={root({ standalone })} aria-labelledby="not-found-title">
      {mark}
      <p className={code}>404</p>
      <h1 id="not-found-title" className={title}>
        Page not found
      </h1>
      <p className={body}>{children}</p>
      <div className={actions}>{links}</div>
    </section>
  );
}

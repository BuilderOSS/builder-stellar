'use client';

import { useEffect, useState } from 'react';

import { Button, ButtonLink, Callout, ErrorState } from '@/components/ui';
import { useSite } from '@/contexts/site-context';
import { canAutoReload, isChunkLoadError, reloadForChunkError } from '@/lib/chunk-reload';
import { SITE_NAME } from '@/lib/site';

/**
 * Error boundary body. A stale tab after a deploy reloads itself once;
 * anything else shows the cause with retry and a way home.
 */
export function RouteError({
  error,
  reset,
  title,
  homeLabel
}: {
  error: Error & { digest?: string };
  reset: () => void;
  title: string;
  homeLabel: string;
}) {
  const site = useSite();
  const stale = isChunkLoadError(error);
  // Decided once per boundary mount, so a failed reload falls back to the button.
  const [reloading] = useState(() => stale && canAutoReload());

  useEffect(() => {
    if (reloading) reloadForChunkError();
  }, [reloading]);

  if (stale) {
    return (
      // Not a failure: a newer version is live. Info, not error styling.
      <Callout
        title={`${site?.name ?? SITE_NAME} was updated`}
        description={reloading ? 'Loading the latest version…' : 'Reload to continue with the latest version.'}
      >
        <div>
          <Button loading={reloading} onClick={() => reloadForChunkError()}>
            Reload
          </Button>
        </div>
      </Callout>
    );
  }

  return (
    <ErrorState
      title={title}
      cause={routeErrorCause(error)}
      actions={
        <>
          <Button variant="secondary" onClick={reset}>
            Try again
          </Button>
          <ButtonLink href="/" variant="ghost">
            {homeLabel}
          </ButtonLink>
        </>
      }
    />
  );
}

/**
 * What the error screen says went wrong. A failure while the server built the page reaches the browser
 * with only a digest and a generic message (in production, "Minified React error #441 …" or "An error
 * occurred in the Server Components render …"), which means nothing to a member: say so plainly and
 * keep the reference for support. Other errors keep their own message.
 */
export function routeErrorCause(error: Error & { digest?: string }): string | undefined {
  const generic = /Minified React error|Server Components render/i.test(error.message ?? '');
  if (error.digest || generic)
    return `The server couldn't load this page just now. Try again in a moment.${error.digest ? ` (ref ${error.digest})` : ''}`;
  return error.message || undefined;
}

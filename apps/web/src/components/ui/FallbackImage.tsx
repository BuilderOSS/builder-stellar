'use client';

import { useCallback, useMemo, useState } from 'react';
import { css, cx } from 'styled-system/css';

import { getFetchableUrls } from '@/lib/ipfs-client';
import { isDedicatedPinataGateway } from '@/lib/ipfs-uri';

type FallbackImageProps = Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError'> & {
  src?: string | null;
  errorFallbackSrc: string;
};

const image = css({
  transitionProperty: 'opacity',
  transitionDuration: 'fast',
  '&[aria-busy=true]': { opacity: '0', bg: 'skeleton' }
});

/** A file from a site's own folder (sites/<id>/assets), served at /site-assets/ on the site's host. */
function isSiteAsset(src: string | null | undefined): boolean {
  if (!src) return false;
  try {
    return new URL(src, 'http://local').pathname.startsWith('/site-assets/');
  } catch {
    return false;
  }
}

/** Image that walks IPFS gateway fallbacks before using `errorFallbackSrc`. */
export function FallbackImage({ src, errorFallbackSrc, ...props }: FallbackImageProps) {
  return <FallbackImageContent key={src ?? 'fallback'} src={src} errorFallbackSrc={errorFallbackSrc} {...props} />;
}

function FallbackImageContent({ src, errorFallbackSrc, className, ...props }: FallbackImageProps) {
  const urls = useMemo(() => getFetchableUrls(src) ?? [], [src]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [hasExhaustedSources, setHasExhaustedSources] = useState(urls.length === 0);
  // A site's own logo is a small file on the same host: show it straight away rather than hide it
  // until the page's scripts load, which can take seconds on a slow connection.
  const [isLoading, setIsLoading] = useState(urls.length > 0 && !isSiteAsset(src));

  const imageSrc = hasExhaustedSources ? errorFallbackSrc : urls[currentIndex] || errorFallbackSrc;
  const fail = useCallback(() => {
    if (currentIndex < urls.length - 1) {
      setIsLoading(true);
      setCurrentIndex((index) => index + 1);
    } else {
      setIsLoading(false);
      setHasExhaustedSources(true);
    }
  }, [currentIndex, urls.length]);

  // A server-rendered image can finish (or fail) before React attaches onLoad/onError, and
  // then neither fires: read the element's own state when it mounts and on each new source.
  const settle = useCallback(
    (element: HTMLImageElement | null) => {
      if (!element?.complete) return;
      if (element.naturalWidth > 0) setIsLoading(false);
      else if (!hasExhaustedSources) fail();
    },
    // The source is part of the identity, so a fallback source is checked again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [imageSrc, hasExhaustedSources, fail]
  );

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...props}
      // A dedicated Pinata gateway answers only requests that name an allowed site, and an image
      // names its site only in CORS mode. Every public gateway here allows any site.
      crossOrigin={isDedicatedPinataGateway(imageSrc) ? 'anonymous' : props.crossOrigin}
      alt={props.alt ?? ''}
      aria-busy={isLoading}
      className={cx(image, className)}
      ref={settle}
      src={imageSrc}
      onLoad={() => setIsLoading(false)}
      onError={fail}
    />
  );
}

'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';

import { useWalletSession } from '@/components/shell/wallet-session';
import { useFeedbackAccess } from '@/lib/feedback/client';

// The tools load only once /api/feedback/me says this account is a tester (or the platform
// admin), so nobody else downloads them, Agentation's element finder or the screenshot library.
const FlagTools = dynamic(() => import('./flag-tools'), { ssr: false });

/** True once the page has loaded and the browser is idle, so the tab never competes with the page. */
function usePageSettled() {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    let idle = 0;
    const done = () => {
      idle = window.requestIdleCallback
        ? window.requestIdleCallback(() => setSettled(true), { timeout: 3000 })
        : window.setTimeout(() => setSettled(true), 1000);
    };
    if (document.readyState === 'complete') done();
    else window.addEventListener('load', done, { once: true });
    return () => {
      window.removeEventListener('load', done);
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    };
  }, []);
  return settled;
}

/**
 * The Flag it tab for testers, on every page, tribe pages included. Mounted once in the root
 * layout. A visitor, or an account that is not a tester, gets nothing: not even the request
 * until they sign in.
 */
export function FlagItMount() {
  const settled = usePageSettled();
  const { isAuthenticated, address } = useWalletSession();
  const access = useFeedbackAccess(settled && isAuthenticated ? address : null);
  if (!settled || !isAuthenticated || !access.tester) return null;
  return <FlagTools />;
}

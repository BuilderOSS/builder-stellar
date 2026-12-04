'use client';

import { Download } from 'lucide-react';
import { useState } from 'react';
import { css } from 'styled-system/css';

import { Button } from '@/components/ui';
import { useDaoContext } from '@/contexts/dao-context';
import { daoRoute } from '@/lib/dao-routes';
import { downloadText } from '@/lib/download-text';
import { fetchClaimListInvites } from '@/lib/minter/hooks';
import { inviteLinksCsv } from '@/lib/minter/invite';

/** `invitation-links-<first 8 of the root>.csv`, the name used right after a list is built. */
export function inviteLinksFileName(root: string) {
  return `invitation-links-${root.toLowerCase().slice(0, 8)}.csv`;
}

/**
 * Download invitation links for a published list: an open one, or one in a proposal. The links are
 * rebuilt from the list on IPFS, so they can be downloaded again at any time.
 */
export function DownloadInviteLinks({ root, treeUri }: { root: string; treeUri: string }) {
  const { daoConfig: config, routeId } = useDaoContext();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function download() {
    setBusy(true);
    setMessage('');
    try {
      const invites = await fetchClaimListInvites(config.tokenContractId, { root, treeUri });
      downloadText(
        inviteLinksFileName(root),
        'text/csv',
        inviteLinksCsv(window.location.origin, daoRoute(routeId, 'claims'), invites.claims)
      );
    } catch (error) {
      setMessage(
        `The invitation links could not be made. ${error instanceof Error ? error.message : 'Try again.'}`.trim()
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={css({ display: 'grid', gap: '2', justifyItems: 'start' })}>
      <Button variant="secondary" size="sm" loading={busy} onClick={() => void download()}>
        <Download aria-hidden="true" />
        Download invitation links
      </Button>
      <p role="status" aria-live="polite" className={css({ m: '0', textStyle: 'body', color: 'ink.muted' })}>
        {message}
      </p>
    </div>
  );
}

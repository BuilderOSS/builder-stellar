'use client';

import { Wallet } from 'lucide-react';
import { css } from 'styled-system/css';

import { Avatar, Button, shortenId } from '@/components/ui';
import { useAddressName } from '@/lib/names/use-name-lookup';

import { useWalletSession } from './wallet-session';

// A 44px avatar on phones; from md a pill with your .xlm name or the short address, paired with the
// community switcher.
const trigger = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '2',
  minW: 'touch',
  minH: 'touch',
  p: '1',
  bg: 'surface',
  boxShadow: 'inset 0 0 0 1px token(colors.rule)',
  position: 'relative',
  border: '0',
  borderRadius: 'full',
  color: 'ink.muted',
  cursor: 'pointer',
  transitionProperty: 'background-color, color, scale',
  transitionDuration: 'fast, fast, press',
  transitionTimingFunction: 'ease, ease, token(easings.out)',
  _active: { scale: '0.96' },
  _focusVisible: { outline: '2px solid', outlineColor: 'signal', outlineOffset: '2px' },
  md: { pl: '1', pr: '3', bg: 'surface', boxShadow: 'inset 0 0 0 1px token(colors.rule)' },
  '@media (hover: hover) and (pointer: fine)': { _hover: { color: 'ink', md: { bg: 'hover' } } },
  _motionReduce: { _active: { scale: '1' } }
});
const connectTrigger = css({
  width: 'calc(token(sizes.32) + token(spacing.2))',
  minH: 'touch',
  flexShrink: '0',
  border: '0',
  borderRadius: 'full',
  bg: 'signal.wash',
  color: 'signal',
  boxShadow: 'inset 0 0 0 1px token(colors.signal.edge)',
  '@media (hover: hover) and (pointer: fine)': {
    _hover: { bg: 'signal.wash', color: 'signal', boxShadow: 'inset 0 0 0 1px token(colors.signal)' }
  }
});
const avatarSlot = css({ position: 'relative', display: 'inline-grid', placeItems: 'center', flexShrink: '0' });
// The address is always 4…4, so the pill keeps its width. A name replaces it once found (and at once
// on later visits, when this browser remembers it), cut short past 8rem so the bar never crowds.
const shortAddress = css({
  display: { base: 'none', md: 'inline' },
  textStyle: 'mono',
  fontSize: '0.8125rem',
  fontVariantNumeric: 'tabular-nums'
});
const nameLabel = css({
  display: { base: 'none', md: 'inline' },
  maxW: '32',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: '0.8125rem',
  fontWeight: '600'
});
const status = css({
  position: 'absolute',
  right: '0',
  bottom: '0',
  width: '2.5',
  height: '2.5',
  borderRadius: 'full',
  bg: 'success',
  boxShadow: '0 0 0 2px token(colors.canvas)',
  '&[data-issue]': { bg: 'warning' }
});

/**
 * Top-bar wallet entry: "Connect" when signed out; when signed in, your avatar (with a network
 * dot) and, from md, your `.xlm` name or the short address, so you can tell which account is about
 * to sign. The label always carries the short address too.
 * Opens the You sheet.
 */
export function WalletButton({ onOpenYou }: { onOpenYou: () => void }) {
  const wallet = useWalletSession();
  const { name } = useAddressName(wallet.isAuthenticated ? wallet.address : null);

  if (wallet.isAuthenticated) {
    const short = shortenId(wallet.address, 4, 4);
    const who = name ? `${name} (${short})` : short;
    return (
      <button
        type="button"
        className={trigger}
        onClick={onOpenYou}
        aria-haspopup="dialog"
        aria-label={`You, connected as ${who}${wallet.networkIssue ? ', wallet on the wrong network' : ''}`}
      >
        <span className={avatarSlot}>
          <Avatar address={wallet.address} size="md" />
          <span className={status} data-issue={wallet.networkIssue ? '' : undefined} aria-hidden="true" />
        </span>
        <span className={name ? nameLabel : shortAddress} aria-hidden="true">
          {name ?? short}
        </span>
      </button>
    );
  }

  return (
    <Button
      variant="secondary"
      size="sm"
      className={connectTrigger}
      onClick={() => void wallet.connect()}
      loading={wallet.isAuthBusy}
      aria-label="Connect wallet"
    >
      {wallet.isAuthBusy ? null : <Wallet aria-hidden="true" />}
      {wallet.isAuthBusy ? 'Check wallet' : 'Connect'}
    </Button>
  );
}

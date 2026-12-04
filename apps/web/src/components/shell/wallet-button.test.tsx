import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const wallet = vi.hoisted(() => ({
  isAuthenticated: true,
  isAuthBusy: false,
  address: 'GCLGEIQB4RCG63LSIBSHQ6T67YICWKTHSORNHVXHFVVGXISZU3MQU6CO',
  networkIssue: '',
  connect: vi.fn()
}));
vi.mock('./wallet-session', () => ({ useWalletSession: () => wallet }));
const addressName = vi.hoisted(() => ({ name: null as string | null, known: true }));
vi.mock('@/lib/names/use-name-lookup', () => ({ useAddressName: () => addressName }));

import { WalletButton } from './wallet-button';

// The existing Vitest config uses classic JSX, while Next uses the automatic runtime.
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());

describe('WalletButton', () => {
  beforeEach(() => {
    wallet.isAuthenticated = true;
    wallet.networkIssue = '';
    addressName.name = null;
  });

  it('shows the short address beside the avatar and names the account for screen readers', () => {
    const html = renderToStaticMarkup(<WalletButton onOpenYou={vi.fn()} />);
    expect(html).toContain('GCLG…U6CO');
    expect(html).toContain('aria-label="You, connected as GCLG…U6CO"');
    expect(html).not.toContain(wallet.address);
  });

  it('shows the .xlm name in place of the short address, and keeps the address in the label', () => {
    addressName.name = 'onetree.xlm';
    const html = renderToStaticMarkup(<WalletButton onOpenYou={vi.fn()} />);
    expect(html).toContain('>onetree.xlm<');
    expect(html).not.toContain('>GCLG…U6CO<');
    expect(html).toContain('aria-label="You, connected as onetree.xlm (GCLG…U6CO)"');
  });

  it('mentions a wrong network in the label', () => {
    wallet.networkIssue = 'Switch your wallet to Testnet';
    const html = renderToStaticMarkup(<WalletButton onOpenYou={vi.fn()} />);
    expect(html).toContain('aria-label="You, connected as GCLG…U6CO, wallet on the wrong network"');
  });

  it('offers Connect when signed out', () => {
    wallet.isAuthenticated = false;
    const html = renderToStaticMarkup(<WalletButton onOpenYou={vi.fn()} />);
    expect(html).toContain('Connect');
    expect(html).not.toContain('GCLG');
  });
});

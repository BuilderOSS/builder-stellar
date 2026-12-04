import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ hasSaleGates: undefined as boolean | undefined }));

const dao = vi.hoisted(() => ({
  daoConfig: { name: 'testnet', tokenContractId: 'CTOKEN', marketplaceContractId: 'CMARKET', rpcUrl: 'rpc' },
  routeId: 'tribe'
}));
vi.mock('@/contexts/dao-context', () => ({ useDaoContext: () => dao, useOptionalDaoContext: () => dao }));
vi.mock('@/lib/sale-gates/client', () => ({ useMarketHasSaleGates: () => ({ data: mocks.hasSaleGates }) }));
vi.mock('@/lib/marketplace/hooks', () => ({
  useDaoMarketplace: () => ({
    data: {
      launched: true,
      network: 'testnet',
      config: { paymentAsset: 'CXLM', feeBps: 250, paused: false, treasury: 'CTREASURY', token: 'CTOKEN' },
      community: { marketplaceContract: 'CMARKET' },
      listings: []
    },
    error: undefined,
    isLoading: false
  })
}));
vi.mock('@/stores/auth-session-store', () => ({
  useAuthSessionStore: (pick: (state: object) => unknown) => pick({ address: 'GME', authStatus: 'authenticated' })
}));
vi.mock('@/lib/proposal-actions/use-propose-action', () => ({ useProposeAction: () => ({ propose: vi.fn() }) }));
vi.mock('@/lib/proposal-actions/use-editing-action', () => ({
  useEditingAction: () => ({ editing: null, bundle: [], replaces: undefined, done: vi.fn() })
}));
vi.mock('@/components/proposal-actions/pending-value', () => ({
  usePendingActions: () => [],
  PendingValue: () => null
}));
vi.mock('@/components/sale-gates/gate-action-form', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  DaoSaleGateFields: () => null
}));
vi.mock('./treasury-purchase', () => ({ TreasuryPurchase: () => null }));
vi.mock('swr', () => ({ default: () => ({ data: undefined }) }));
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());

const { AdminMarketplaceView } = await import('./admin-marketplace');

describe('Manage → Market pool form', () => {
  beforeEach(() => {
    mocks.hasSaleGates = undefined;
  });

  it('asks for a market upgrade first when the market has no sale gates', () => {
    mocks.hasSaleGates = false;
    const html = renderToStaticMarkup(<AdminMarketplaceView daoId="CTOKEN" />);
    expect(html).toContain('Upgrade the market first');
    expect(html).toContain('admin/upgrades');
  });

  it('shows no notice for a market with sale gates, or while it is read', () => {
    mocks.hasSaleGates = true;
    expect(renderToStaticMarkup(<AdminMarketplaceView daoId="CTOKEN" />)).not.toContain('Upgrade the market first');
    mocks.hasSaleGates = undefined;
    expect(renderToStaticMarkup(<AdminMarketplaceView daoId="CTOKEN" />)).not.toContain('Upgrade the market first');
  });
});

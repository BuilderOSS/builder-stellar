// src/lib/proposal-actions/context.tsx

'use client';

import { createContext, type ReactNode, useContext, useMemo } from 'react';

import { useGovernorSettings } from '@/lib/admin-queries';
import { useAuctionPaymentTokenLocked } from '@/lib/chain-reads/auction-payment-lock';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { useClaimMinterCanCloseLists } from '@/lib/minter/hooks';
import { useMarketHasSaleGates } from '@/lib/sale-gates/client';
import { useTreasuryBalances } from '@/lib/treasury-queries';
import { proposalRunDelaySeconds } from '@/lib/vetoer';

import type { FormContext } from './types';

const ActionFormContext = createContext<FormContext | null>(null);

export interface ActionFormProviderProps {
  children: ReactNode;
  config: DaoNetworkConfig;
  session: FormContext['session'];
}

/**
 * Provider for shared action form data
 * Wraps the entire action editor to avoid prop drilling
 */
export function ActionFormProvider({ children, config, session }: ActionFormProviderProps) {
  const { data: balances, isLoading: balancesLoading, error: balancesError } = useTreasuryBalances(config);
  const { data: auctionPaymentTokenLocked } = useAuctionPaymentTokenLocked(config);
  const { data: claimsCanCloseLists, error: closeListError } = useClaimMinterCanCloseLists(config);
  const { data: marketHasSaleGates } = useMarketHasSaleGates(config);
  const { data: governor } = useGovernorSettings(config, session.address ?? undefined);
  const runDelay = proposalRunDelaySeconds(governor);

  const contextValue = useMemo<FormContext>(
    () => ({
      config,
      session,
      balances,
      balancesLoading,
      balancesError: balancesError?.message,
      auctionPaymentTokenLocked,
      claimsCanCloseLists,
      claimsCanCloseListsError: Boolean(closeListError),
      marketHasSaleGates,
      proposalRunDelaySeconds: runDelay
    }),
    [
      config,
      session,
      balances,
      balancesLoading,
      balancesError,
      auctionPaymentTokenLocked,
      claimsCanCloseLists,
      closeListError,
      marketHasSaleGates,
      runDelay
    ]
  );

  return <ActionFormContext.Provider value={contextValue}>{children}</ActionFormContext.Provider>;
}

/**
 * Hook to access shared action form context
 */
export function useActionFormContext(): FormContext {
  const context = useContext(ActionFormContext);
  if (!context) {
    throw new Error('useActionFormContext must be used within ActionFormProvider');
  }
  return context;
}

'use client';

import { createContext, type ReactNode, useContext, useMemo } from 'react';
import useSWR from 'swr';

import { attentionItems } from '@/lib/platform/attention';
import { getPlatformConfig } from '@/lib/platform/config';
import { isPlatformAdmin, usePlatformState } from '@/lib/platform/registry';
import { summarizePlatform, usePlatformStorage } from '@/lib/platform/storage';
import { usePlatformTribes } from '@/lib/platform/tribes';
import { loadPlatformUpgrades } from '@/lib/platform-upgrades';
import { useAuthSessionStore } from '@/stores/auth-session-store';

import { whenLedger } from './format';

function usePlatformDataValue() {
  const config = useMemo(() => getPlatformConfig(), []);
  const session = useAuthSessionStore();
  const state = usePlatformState(config);
  const storage = usePlatformStorage(config, state.data);
  const tribes = usePlatformTribes(config);
  const upgrades = useSWR(['platform-page-upgrades', config.managerAddress], () => loadPlatformUpgrades(config), {
    revalidateOnFocus: false
  });

  const admin = state.data && isPlatformAdmin(session, state.data.admin) ? state.data.admin : null;
  const address = session.authStatus === 'authenticated' ? (session.address ?? null) : null;
  const networkReady =
    !session.walletNetworkIssue &&
    (!session.walletNetworkPassphrase || session.walletNetworkPassphrase === config.passphrase);

  const pending = upgrades.data?.manager?.pending;
  const pendingManagerUpgrade =
    pending && !pending.revoked && upgrades.data
      ? `${pending.version ?? `${pending.toHash.slice(0, 8)}…`} can apply from about ${whenLedger(pending.earliestLedger, upgrades.data.latestLedger)}.`
      : null;
  const storageSummary = storage.data ? summarizePlatform(storage.data.inventory) : undefined;
  const attention = attentionItems({
    state: state.data,
    storage: storageSummary,
    tribes: tribes.rows,
    pendingManagerUpgrade
  });
  const allLoaded = Boolean(state.data && storage.data && tribes.rows && tribes.checked === tribes.total);

  const refreshState = async () => {
    await Promise.all([state.mutate(), storage.mutate(), upgrades.mutate()]);
  };

  return {
    config,
    address,
    admin,
    networkReady,
    state,
    storage,
    storageSummary,
    tribes,
    pendingManagerUpgrade,
    attention,
    allLoaded,
    refreshState
  };
}

export type PlatformData = ReturnType<typeof usePlatformDataValue>;

const PlatformDataContext = createContext<PlatformData | null>(null);

/**
 * Loads the Platform pages' chain data once, in their shared layout, so moving between them keeps
 * what is loaded and the tribe checks keep running.
 */
export function PlatformDataProvider({ children }: { children: ReactNode }) {
  const value = usePlatformDataValue();
  return <PlatformDataContext.Provider value={value}>{children}</PlatformDataContext.Provider>;
}

export function usePlatformData(): PlatformData {
  const value = useContext(PlatformDataContext);
  if (!value) throw new Error('usePlatformData needs a PlatformDataProvider');
  return value;
}

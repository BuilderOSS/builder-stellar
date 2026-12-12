'use client';

import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit/sdk';
import { KitEventType } from '@creit.tech/stellar-wallets-kit/types';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { getNetworkConfig, type NetworkName } from '@/config/networks';
import { useSite } from '@/contexts/site-context';
import { activeNetworkName } from '@/lib/active-network';
import {
  createClientAuthMessage,
  isSep53UnsupportedError,
  logoutAuth,
  normalizeWalletSignature,
  requestAuthChallenge,
  requestSep10Challenge,
  useAuthSession,
  verifyAuthProof,
  verifySep10Proof,
  walletErrorMessage
} from '@/lib/auth/client';
import { completeSignIn } from '@/lib/auth/complete-sign-in';
import { restoredSessionAddress } from '@/lib/auth/restore-session';
import { toaster } from '@/lib/toaster';
import { useWalletBalance } from '@/lib/wallet-balance';
import { openConnectModal } from '@/lib/wallet-connect-modal';
import { hasSeenWalletIntro, markWalletIntroSeen } from '@/lib/wallet-intro';
import { initializeWalletKit, isWalletConnectSelected, walletConnectEnabled } from '@/lib/wallet-kit';
import { signSep10Challenge } from '@/lib/wallet-sign';
import { useAuthSessionStore } from '@/stores/auth-session-store';

import { WalletIntro } from './wallet-intro';

export type WalletNetwork = {
  name: NetworkName;
  label: string;
  passphrase: string;
};

type WalletSession = {
  network: WalletNetwork;
  address: string;
  isAuthenticated: boolean;
  isAuthBusy: boolean;
  authStatus: ReturnType<typeof useAuthSessionStore.getState>['authStatus'];
  networkIssue: string;
  balance: string | null | undefined;
  balanceLoading: boolean;
  /** Connect and sign in. The first time in this browser, the wallet intro comes first. */
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  /** Reopen the wallet intro (from the You sheet). */
  openWalletIntro: () => void;
};

const WalletSessionContext = createContext<WalletSession | null>(null);

function deploymentNetwork(): WalletNetwork {
  const config = getNetworkConfig(activeNetworkName());
  return { name: config.name, label: config.label, passphrase: config.networkPassphrase };
}

/** The wallet's network in words ("Mainnet"), never the kit's raw value ("PUBLIC"). */
export function networkLabel(passphrase: string | undefined) {
  switch (passphrase) {
    case 'Public Global Stellar Network ; September 2015':
      return 'Mainnet';
    case 'Test SDF Network ; September 2015':
      return 'Testnet';
    case 'Test SDF Future Network ; October 2022':
      return 'Futurenet';
    case 'Standalone Network ; February 2017':
      return 'a local network';
    default:
      return 'another network';
  }
}

async function validateWalletNetwork(
  currentNetwork: WalletNetwork,
  updateSession: ReturnType<typeof useAuthSessionStore.getState>['updateSession']
) {
  try {
    const walletNetwork = await StellarWalletsKit.getNetwork();
    const matchesConfiguredNetwork = walletNetwork.networkPassphrase === currentNetwork.passphrase;
    const status = matchesConfiguredNetwork
      ? `Connected on ${currentNetwork.label}`
      : `Your wallet is on ${networkLabel(walletNetwork.networkPassphrase)}, not ${currentNetwork.label}`;

    updateSession({
      status,
      walletNetworkPassphrase: walletNetwork.networkPassphrase,
      walletNetworkIssue: matchesConfiguredNetwork
        ? ''
        : `Your wallet is on ${networkLabel(walletNetwork.networkPassphrase)}. Switch it to ${currentNetwork.label}.`
    });
  } catch (error) {
    if (isWalletConnectSelected()) {
      updateSession({
        status: `Connected on ${currentNetwork.label} (verify mobile wallet network)`,
        walletNetworkPassphrase: currentNetwork.passphrase,
        walletNetworkIssue: ''
      });
      return;
    }

    updateSession({
      status: 'Wallet network validation unavailable',
      walletNetworkPassphrase: '',
      walletNetworkIssue:
        error instanceof Error ? error.message : "This wallet can't report its network, so this app can't check it."
    });
  }
}

/**
 * One wallet session for the whole app: Stellar Wallets Kit listeners, the
 * SEP-53 sign-in with SEP-10 fallback, account-change logout and network
 * validation. Mount once (root layout); read it with `useWalletSession`.
 */
export function WalletSessionProvider({ children }: { children: ReactNode }) {
  const network = useMemo(() => deploymentNetwork(), []);
  const site = useSite();
  const session = useAuthSessionStore();
  const updateSession = useAuthSessionStore((state) => state.updateSession);
  const setAuthStatus = useAuthSessionStore((state) => state.setAuthStatus);
  const setAuthenticatedAddress = useAuthSessionStore((state) => state.setAuthenticatedAddress);
  const resetAuth = useAuthSessionStore((state) => state.resetAuth);
  const {
    data: authSession,
    error: authSessionError,
    isLoading: restoringSession,
    mutate: mutateAuthSession
  } = useAuthSession();
  const [walletAddress, setWalletAddress] = useState<string | null | undefined>(undefined);
  const lastErrorRef = useRef('');
  const [introOpen, setIntroOpen] = useState(false);

  const invalidateAuth = useCallback(async () => {
    try {
      await logoutAuth();
    } catch (error) {
      console.warn('Could not clear the remote sign-in session.', error);
    } finally {
      resetAuth();
      await mutateAuthSession({ authenticated: false, address: null }, false).catch(() => undefined);
    }
  }, [mutateAuthSession, resetAuth]);

  const isAuthenticated = session.authStatus === 'authenticated' && Boolean(session.address);
  const isAuthBusy =
    restoringSession ||
    session.authStatus === 'connecting-wallet' ||
    session.authStatus === 'requesting-challenge' ||
    session.authStatus === 'awaiting-signature' ||
    session.authStatus === 'verifying-signature';
  const { data: balance, isLoading: balanceLoading } = useWalletBalance(
    isAuthenticated ? session.address : '',
    network.name
  );

  useEffect(() => {
    initializeWalletKit(network.name, site);

    let disposed = false;
    const handleWalletAddress = (address: string) => {
      if (disposed) return;
      setWalletAddress(address);
      const current = useAuthSessionStore.getState();
      if (current.authStatus === 'authenticated' && current.address && current.address !== address) {
        void invalidateAuth();
      }
    };

    const onStateUpdated = StellarWalletsKit.on(KitEventType.STATE_UPDATED, (event) => {
      const address = event.payload.address;
      if (!address) return;
      handleWalletAddress(address);
    });

    const onDisconnect = StellarWalletsKit.on(KitEventType.DISCONNECT, () => {
      setWalletAddress(null);
      if (useAuthSessionStore.getState().authStatus === 'authenticated') void invalidateAuth();
      else resetAuth();
    });

    void StellarWalletsKit.getAddress()
      .then(({ address }) => handleWalletAddress(address))
      .catch(() => {
        /* Extensions may not be ready after a reload. Keep the verified server session. */
      });

    return () => {
      disposed = true;
      onStateUpdated();
      onDisconnect();
    };
  }, [invalidateAuth, network.name, resetAuth, site]);

  useEffect(() => {
    if (!isAuthenticated) return;
    void validateWalletNetwork(network, updateSession);
  }, [isAuthenticated, network, updateSession]);

  useEffect(() => {
    if (authSessionError || !authSession) return;
    // Signing in is explicit; a stale anonymous response must not interrupt it.
    if (
      ['connecting-wallet', 'requesting-challenge', 'awaiting-signature', 'verifying-signature'].includes(
        session.authStatus
      )
    )
      return;
    const restored = restoredSessionAddress(authSession, walletAddress);
    if (restored) {
      if (session.address && session.address !== restored) {
        void invalidateAuth();
        return;
      }
      setAuthenticatedAddress(restored);
    } else if (restored === null && session.authStatus === 'authenticated') {
      if (authSession.authenticated) void invalidateAuth();
      else resetAuth();
    }
  }, [
    authSession,
    authSessionError,
    invalidateAuth,
    resetAuth,
    session.address,
    session.authStatus,
    setAuthenticatedAddress,
    walletAddress
  ]);

  // Sign-in failures used to be silent; surface them once.
  useEffect(() => {
    if (session.authStatus !== 'error' || !session.authError || lastErrorRef.current === session.authError) return;
    lastErrorRef.current = session.authError;
    toaster.error({ title: "Couldn't connect your wallet", description: session.authError, duration: 8000 });
  }, [session.authError, session.authStatus]);

  const connectWallet = useCallback(async () => {
    lastErrorRef.current = '';
    try {
      setAuthStatus('connecting-wallet');
      const result = await openConnectModal();
      setWalletAddress(result.address);
      if (!isWalletConnectSelected()) {
        const walletNetwork = await StellarWalletsKit.getNetwork();
        if (walletNetwork.networkPassphrase !== network.passphrase) {
          throw new Error(`Switch your wallet to ${network.label} and try again.`);
        }
      }

      setAuthStatus('requesting-challenge');
      const challenge = await requestAuthChallenge(result.address);
      const message = createClientAuthMessage(challenge, result.address);

      let authMethod: 'sep53' | 'sep10' = 'sep53';
      try {
        setAuthStatus('awaiting-signature');
        const { signedMessage, signerAddress } = await StellarWalletsKit.signMessage(message, {
          networkPassphrase: network.passphrase,
          address: result.address
        });
        if (signerAddress && signerAddress !== result.address) {
          throw new Error('The wallet signed with a different address.');
        }

        setAuthStatus('verifying-signature');
        await verifyAuthProof({
          address: result.address,
          message,
          signature: normalizeWalletSignature(signedMessage)
        });
      } catch (error) {
        console.warn('[Auth] SEP-53 failed, attempting SEP-10 fallback', {
          error: error instanceof Error ? error.message : String(error)
        });
        if (!isSep53UnsupportedError(error)) throw error;

        authMethod = 'sep10';
        setAuthStatus('requesting-challenge');
        const sep10Challenge = await requestSep10Challenge(result.address);
        setAuthStatus('awaiting-signature');
        const { signedTxXdr, signerAddress } = await signSep10Challenge(sep10Challenge, {
          address: result.address,
          networkPassphrase: network.passphrase,
          serverPublicKey: challenge.serverPublicKey
        });
        if (signerAddress && signerAddress !== result.address) {
          throw new Error('The wallet signed with a different address.');
        }

        setAuthStatus('verifying-signature');
        await verifySep10Proof(signedTxXdr);
      }

      await completeSignIn({ authenticated: true, address: result.address, authMethod }, mutateAuthSession, () => {
        setAuthenticatedAddress(result.address);
        updateSession({ status: `Connected on ${network.label} via ${authMethod.toUpperCase()}` });
      });
    } catch (error) {
      resetAuth();
      try {
        await StellarWalletsKit.disconnect();
      } catch {
        // The wallet may already be disconnected after a rejected prompt.
      }
      setWalletAddress(null);
      await mutateAuthSession({ authenticated: false, address: null }, false);
      setAuthStatus('error', walletErrorMessage(error));
    }
  }, [mutateAuthSession, network, resetAuth, setAuthStatus, setAuthenticatedAddress, updateSession]);

  const connect = useCallback(async () => {
    if (!hasSeenWalletIntro()) {
      setIntroOpen(true);
      return;
    }
    await connectWallet();
  }, [connectWallet]);

  const openWalletIntro = useCallback(() => setIntroOpen(true), []);

  const continueFromIntro = useCallback(() => {
    markWalletIntroSeen();
    setIntroOpen(false);
    void connectWallet();
  }, [connectWallet]);

  const disconnect = useCallback(async () => {
    try {
      await logoutAuth();
      await StellarWalletsKit.disconnect();
    } finally {
      resetAuth();
      await mutateAuthSession({ authenticated: false, address: null }, false);
    }
  }, [mutateAuthSession, resetAuth]);

  const value = useMemo<WalletSession>(
    () => ({
      network,
      address: session.address,
      isAuthenticated,
      isAuthBusy,
      authStatus: session.authStatus,
      networkIssue: session.walletNetworkIssue,
      balance: isAuthenticated ? balance : null,
      balanceLoading,
      connect,
      disconnect,
      openWalletIntro
    }),
    [
      balance,
      balanceLoading,
      connect,
      disconnect,
      openWalletIntro,
      isAuthBusy,
      isAuthenticated,
      network,
      session.address,
      session.authStatus,
      session.walletNetworkIssue
    ]
  );

  return (
    <WalletSessionContext.Provider value={value}>
      {children}
      <WalletIntro
        open={introOpen}
        onOpenChange={(open) => {
          // Closing it any way counts as seen; Connect is always one tap away.
          if (!open) markWalletIntroSeen();
          setIntroOpen(open);
        }}
        networkLabel={network.label}
        testnet={network.name === 'testnet'}
        walletConnect={walletConnectEnabled(network.name)}
        onContinue={isAuthenticated ? undefined : continueFromIntro}
      />
    </WalletSessionContext.Provider>
  );
}

export function useWalletSession(): WalletSession {
  const context = useContext(WalletSessionContext);
  if (!context) throw new Error('useWalletSession must be used within WalletSessionProvider');
  return context;
}

export function formatXlmBalance(value: string | null | undefined) {
  if (value === null || typeof value === 'undefined') return 'Unavailable';
  return `${Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 })} XLM`;
}

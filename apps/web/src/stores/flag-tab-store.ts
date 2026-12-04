'use client';

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/** A tester's Flag it tab on this device: hidden or not, and where on the right edge it sits. */
export const FLAG_TAB_KEY = 'tribes.flag-tab.v1';

type FlagTabState = {
  /** Hidden from the card; the You sheet brings it back. */
  hidden: boolean;
  /** Distance from the bottom as a share of the screen height, so it fits any screen. */
  at: number;
  hide: () => void;
  show: () => void;
  place: (at: number) => void;
};

const DEFAULT_AT = 0.4;

/** Storage that never throws: blocked storage only means nothing is remembered. */
const safeLocalStorage = createJSONStorage<Pick<FlagTabState, 'hidden' | 'at'>>(() => ({
  getItem: (name) => {
    try {
      return window.localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    try {
      window.localStorage.setItem(name, value);
    } catch {
      // Nothing is remembered.
    }
  },
  removeItem: (name) => {
    try {
      window.localStorage.removeItem(name);
    } catch {
      // Nothing to forget.
    }
  }
}));

export const useFlagTabStore = create<FlagTabState>()(
  persist(
    (set) => ({
      hidden: false,
      at: DEFAULT_AT,
      hide: () => set({ hidden: true }),
      show: () => set({ hidden: false }),
      place: (at) => set({ at: Math.min(Math.max(at, 0), 1) })
    }),
    {
      name: FLAG_TAB_KEY,
      storage: safeLocalStorage,
      partialize: ({ hidden, at }) => ({ hidden, at }),
      merge: (saved, current) => {
        const s = (saved ?? {}) as Partial<FlagTabState>;
        return {
          ...current,
          hidden: s.hidden === true,
          at: typeof s.at === 'number' && s.at > 0 && s.at < 1 ? s.at : DEFAULT_AT
        };
      },
      skipHydration: true
    }
  )
);

/** Read the saved state and follow changes made in another browser tab. Call once in the browser. */
export function syncFlagTab(): () => void {
  void useFlagTabStore.persist.rehydrate();
  const onStorage = (event: StorageEvent) => {
    if (event.key === FLAG_TAB_KEY) void useFlagTabStore.persist.rehydrate();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

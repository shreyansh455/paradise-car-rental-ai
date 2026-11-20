import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { VehicleSummary } from '@shared/api-types';

/**
 * Non-sensitive device preferences. Stored in AsyncStorage (app-private storage).
 * Tokens and personal data never go here; see auth/session.ts for secure storage.
 */
interface PrefsState {
  hydrated: boolean;
  onboardingDone: boolean;
  theme: 'system' | 'light' | 'dark';
  biometricLock: boolean;
  cityCode: string | null;
  recentlyViewed: VehicleSummary[];
  setOnboardingDone: () => void;
  setTheme: (t: PrefsState['theme']) => void;
  setBiometricLock: (v: boolean) => void;
  setCity: (code: string) => void;
  addRecentlyViewed: (v: VehicleSummary) => void;
  clearPersonal: () => void;
}

export const usePrefs = create<PrefsState>()(
  persist(
    (set) => ({
      hydrated: false,
      onboardingDone: false,
      theme: 'system',
      biometricLock: false,
      cityCode: null,
      recentlyViewed: [],
      setOnboardingDone: () => set({ onboardingDone: true }),
      setTheme: (theme) => set({ theme }),
      setBiometricLock: (biometricLock) => set({ biometricLock }),
      setCity: (cityCode) => set({ cityCode }),
      addRecentlyViewed: (v) => set((s) => ({ recentlyViewed: [v, ...s.recentlyViewed.filter((x) => x.id !== v.id)].slice(0, 10) })),
      clearPersonal: () => set({ biometricLock: false, recentlyViewed: [] }),
    }),
    {
      name: 'paradise.prefs',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: ({ hydrated: _h, ...rest }) => rest,
      onRehydrateStorage: () => () => usePrefs.setState({ hydrated: true }),
    },
  ),
);

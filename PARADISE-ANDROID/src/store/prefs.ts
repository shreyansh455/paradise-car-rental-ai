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
  /** Interaction & haptics (Settings): vibration feedback on/off, and motion (follow the phone, always reduce, or full). */
  hapticsEnabled: boolean;
  reduceMotion: 'system' | 'on' | 'off';
  /** Admin Live map type (auto follows the theme). */
  mapStyle: 'auto' | 'dark' | 'light' | 'streets';
  setMapStyle: (v: PrefsState['mapStyle']) => void;
  setHapticsEnabled: (v: boolean) => void;
  setReduceMotion: (v: PrefsState['reduceMotion']) => void;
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
      hapticsEnabled: true,
      // Full motion by default (owner's choice); Settings → Motion can still follow the phone or reduce it.
      reduceMotion: 'off',
      mapStyle: 'auto',
      setMapStyle: (mapStyle) => set({ mapStyle }),
      setHapticsEnabled: (hapticsEnabled) => set({ hapticsEnabled }),
      setReduceMotion: (reduceMotion) => set({ reduceMotion }),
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
      // v1: the motion default became "Full motion"; phones still on the old default ("Follow phone") move to it.
      version: 1,
      migrate: (persisted, version) => {
        const s = (persisted ?? {}) as Partial<PrefsState>;
        if (version < 1 && (s.reduceMotion === undefined || s.reduceMotion === 'system')) s.reduceMotion = 'off';
        return s as PrefsState;
      },
      partialize: ({ hydrated: _h, ...rest }) => rest,
      onRehydrateStorage: () => () => usePrefs.setState({ hydrated: true }),
    },
  ),
);

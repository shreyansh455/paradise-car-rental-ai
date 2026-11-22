import { ReduceMotion, useReducedMotion as useSystemReducedMotion } from 'react-native-reanimated';
import { usePrefs } from '@/store/prefs';

/**
 * AccessibilityPreferences: what the user asked for in Settings → Interaction & haptics, combined with the phone's
 * own settings.
 *
 * Motion: "Follow phone" uses Android's "Remove animations" (iOS: Reduce Motion); "Reduce" always reduces; "Full"
 * keeps full motion even if the phone reduces it. Components ask `useReduceMotion()`; animations made with
 * `ReduceMotion.System` (see lib/motion.ts) follow the same choice through <MotionPreference /> at the app root.
 * Haptics: see lib/haptics.ts (`play` checks the switch; Android's own touch-feedback setting also applies).
 */
export function useReduceMotion(): boolean {
  const system = useSystemReducedMotion();
  const pref = usePrefs((s) => s.reduceMotion);
  return pref === 'on' ? true : pref === 'off' ? false : system;
}

/** The Reanimated mode matching the user's motion choice (for <ReducedMotionConfig>). */
export function useReduceMotionMode(): ReduceMotion {
  const pref = usePrefs((s) => s.reduceMotion);
  return pref === 'on' ? ReduceMotion.Always : pref === 'off' ? ReduceMotion.Never : ReduceMotion.System;
}

export const useHapticsEnabled = () => usePrefs((s) => s.hapticsEnabled);

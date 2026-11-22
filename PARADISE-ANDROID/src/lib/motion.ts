import { Easing as RNEasing, type Animated } from 'react-native';
import { Easing, FadeIn, FadeInDown, ReduceMotion, type WithSpringConfig } from 'react-native-reanimated';

/**
 * Motion system. Physics-based springs (the approach Material 3 Expressive and iOS both use),
 * so movement keeps its momentum and settles naturally instead of following a fixed curve.
 * Every animation follows the phone's "Remove animations" accessibility setting.
 */
const rm = ReduceMotion.System;

export const spring = {
  /** Press-down / release on buttons and cards: very quick, no wobble. */
  press: { damping: 22, stiffness: 520, mass: 0.6, reduceMotion: rm },
  /** Moving things between positions (tab indicator, toggles). Slight overshoot. */
  snappy: { damping: 18, stiffness: 280, mass: 0.8, reduceMotion: rm },
  /** Content arriving on screen. */
  gentle: { damping: 20, stiffness: 160, mass: 1, reduceMotion: rm },
  /** Playful pop for icons and confirmations. */
  pop: { damping: 9, stiffness: 320, mass: 0.6, reduceMotion: rm },
} satisfies Record<string, WithSpringConfig>;

/** Standard ease-out for fades, cubic-bezier(0.2, 0.8, 0.2, 1). */
export const easeOut = Easing.bezier(0.2, 0.8, 0.2, 1);

/**
 * Content fades in and rises into place, one block after another.
 * `i` is the block's position on the screen; the stagger is capped so long screens never wait.
 */
export const enter = (i = 0) =>
  // A short eased rise (not a spring): springs on every block of a screen kept the UI thread busy while the
  // screen was also laying out, which showed as a stutter when opening screens on mid-range Android phones.
  FadeInDown.duration(260)
    .easing(easeOut)
    .delay(Math.min(i, 5) * 40)
    .reduceMotion(rm);

/** Plain fade for things that should not move (overlays, images). */
export const fade = (delay = 0) => FadeIn.duration(320).delay(delay).reduceMotion(rm);

/**
 * Switching bottom tabs: the new screen glides in a little from the side of the tab you tapped while the old one
 * slips away the other way, with a quick cross-fade. Runs on the native driver.
 */
export const tabTransition = {
  animation: 'shift' as const,
  // React Native's Easing (the tab view animates with RN Animated, not Reanimated, whose bezier is not a plain function).
  transitionSpec: { animation: 'timing' as const, config: { duration: 220, easing: RNEasing.bezier(0.22, 1, 0.36, 1) } },
  sceneStyleInterpolator: ({ current }: { current: { progress: Animated.Value } }) => ({
    sceneStyle: {
      opacity: current.progress.interpolate({ inputRange: [-1, -0.5, 0, 0.5, 1], outputRange: [0, 0.35, 1, 0.35, 0] }),
      // Translate only: scaling two full screens at once cost frames on mid-range Android phones.
      transform: [{ translateX: current.progress.interpolate({ inputRange: [-1, 0, 1], outputRange: [-24, 0, 24] }) }],
    },
  }),
};

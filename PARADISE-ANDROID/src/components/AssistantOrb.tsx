import { useIsFocused } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { cancelAnimation, Easing, interpolate, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Paradise Assistant orb: an original "living light" — champagne, rose, violet and teal light swirling inside a
 * glass sphere, with a soft halo. Four states:
 *  idle       slow breathing and drift
 *  listening  swells with the microphone level, brighter halo
 *  processing fast swirl, quick pulse
 *  speaking   rhythmic pulse while the reply is read aloud
 * Built only from views, gradients and Reanimated transforms (runs on the UI thread).
 */
export type OrbState = 'idle' | 'listening' | 'processing' | 'speaking';

const BLOBS = [
  { colors: ['#F3DDAE', '#D9BC86'] as const, x: -0.18, y: -0.12, speed: 1, size: 0.95 },
  { colors: ['#F29CB2', '#B86BD8'] as const, x: 0.2, y: 0.05, speed: -1.35, size: 0.8 },
  { colors: ['#7C8CF8', '#4B3FD1'] as const, x: -0.05, y: 0.24, speed: 0.8, size: 0.85 },
  { colors: ['#5CE1E6', '#2BA6C9'] as const, x: 0.16, y: -0.22, speed: -0.65, size: 0.6 },
];

function Blob({ i, size, spin }: { i: number; size: number; spin: SharedValue<number> }) {
  const b = BLOBS[i]!;
  const d = size * b.size;
  const style = useAnimatedStyle(() => {
    const a = spin.value * b.speed;
    return {
      transform: [
        { translateX: Math.cos(a + i) * size * b.x * 1.4 },
        { translateY: Math.sin(a * 1.2 + i) * size * b.y * 1.4 },
        { rotate: `${a}rad` },
        { scale: 1 + 0.08 * Math.sin(a * 2 + i) },
      ],
    };
  });
  return (
    <Animated.View style={[{ position: 'absolute', width: d, height: d, left: (size - d) / 2, top: (size - d) / 2, borderRadius: d / 2, opacity: 0.85, overflow: 'hidden' }, style]}>
      <LinearGradient colors={b.colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
    </Animated.View>
  );
}

export const AssistantOrb = memo(function AssistantOrb({ state, level, size = 168, still = false }: { state: OrbState; level: SharedValue<number>; size?: number; /** No continuous motion (small entry buttons on busy screens). */ still?: boolean }) {
  const c = useTheme();
  const focused = useIsFocused();
  const spin = useSharedValue(0);
  const breath = useSharedValue(0);
  const energy = useSharedValue(0.3);

  useEffect(() => {
    if (still || !focused) {
      cancelAnimation(spin);
      cancelAnimation(breath);
      if (still) {
        spin.set(0.6);
        breath.set(0.4);
        energy.set(0.3);
      }
      return;
    }
    const period = state === 'processing' ? 2200 : state === 'listening' ? 7000 : state === 'speaking' ? 5000 : 14000;
    cancelAnimation(spin);
    spin.set(withRepeat(withTiming(spin.value + Math.PI * 2, { duration: period, easing: Easing.linear }), -1, false));
    cancelAnimation(breath);
    if (state === 'speaking') breath.set(withRepeat(withSequence(withTiming(1, { duration: 260 }), withTiming(0.25, { duration: 320 })), -1, true));
    else if (state === 'processing') breath.set(withRepeat(withTiming(1, { duration: 520, easing: Easing.inOut(Easing.sin) }), -1, true));
    else breath.set(withRepeat(withTiming(1, { duration: 3600, easing: Easing.inOut(Easing.sin) }), -1, true));
    energy.set(withSpring(state === 'idle' ? 0.3 : state === 'processing' ? 0.75 : 1, { damping: 14, stiffness: 120 }));
  }, [state, still, focused, spin, breath, energy]);

  const core = useAnimatedStyle(() => {
    const pulse = state === 'listening' ? 1 + level.value * 0.16 : 1 + breath.value * (state === 'idle' ? 0.03 : 0.07);
    return { transform: [{ scale: withSpring(pulse, { damping: 12, stiffness: 180 }) }] };
  });
  const halo = useAnimatedStyle(() => ({
    opacity: interpolate(energy.value, [0, 1], [0.25, 0.7]) * (0.75 + 0.25 * breath.value) + level.value * 0.2,
    transform: [{ scale: 1.15 + energy.value * 0.18 + level.value * 0.25 + breath.value * 0.04 }],
  }));
  const halo2 = useAnimatedStyle(() => ({
    opacity: interpolate(energy.value, [0, 1], [0.1, 0.35]),
    transform: [{ scale: 1.45 + energy.value * 0.3 + level.value * 0.35 }, { rotate: `${-spin.value * 0.5}rad` }],
  }));

  return (
    <View style={{ width: size * 1.9, height: size * 1.9, alignItems: 'center', justifyContent: 'center' }} accessibilityRole="image" accessibilityLabel={`Assistant ${state}`}>
      <Animated.View style={[{ position: 'absolute', width: size, height: size, borderRadius: size / 2, overflow: 'hidden' }, halo2]}>
        <LinearGradient colors={['rgba(124,140,248,0.0)', 'rgba(242,156,178,0.55)', 'rgba(217,188,134,0.0)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      </Animated.View>
      <Animated.View style={[{ position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: c.accent, shadowColor: c.accent, shadowOpacity: 0.9, shadowRadius: 40, elevation: 0 }, halo]} />
      <Animated.View style={[{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', backgroundColor: '#120F1C' }, core]}>
        {BLOBS.map((_, i) => (
          <Blob key={i} i={i} size={size} spin={spin} />
        ))}
        {/* Glass: inner shade at the bottom, a soft reflection at the top and a hairline rim. */}
        <LinearGradient colors={['rgba(255,255,255,0.42)', 'rgba(255,255,255,0.0)']} start={{ x: 0.3, y: 0 }} end={{ x: 0.5, y: 0.55 }} style={[StyleSheet.absoluteFill, { borderRadius: size / 2 }]} />
        <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(10,8,20,0.45)']} start={{ x: 0.5, y: 0.45 }} end={{ x: 0.5, y: 1 }} style={[StyleSheet.absoluteFill, { borderRadius: size / 2 }]} />
        <View style={[StyleSheet.absoluteFill, { borderRadius: size / 2, borderWidth: 1, borderColor: 'rgba(255,255,255,0.28)' }]} />
      </Animated.View>
    </View>
  );
});

const BARS = 29;

function Bar({ i, phase, amp, level }: { i: number; phase: SharedValue<number>; amp: SharedValue<number>; level: SharedValue<number> }) {
  const c = useTheme();
  const center = 1 - Math.abs(i - (BARS - 1) / 2) / ((BARS - 1) / 2);
  // Uses GPU scaleY transform instead of animating Yoga `height`, avoiding per-frame layout passes across 29 bars.
  const style = useAnimatedStyle(() => {
    const wave = Math.abs(Math.sin(phase.value + i * 0.55)) * 0.6 + Math.abs(Math.sin(phase.value * 1.7 + i * 0.23)) * 0.4;
    const h = 4 + (amp.value + level.value * 0.9) * 30 * (0.35 + 0.65 * center) * wave;
    return { transform: [{ scaleY: Math.max(0.12, h / 34) }] };
  });
  return <Animated.View style={[{ width: 3, height: 34, borderRadius: 2, backgroundColor: c.accent, opacity: 0.4 + 0.6 * center }, style]} />;
}

/** Voice waveform under the orb: flat when idle, alive while listening (mic level) or speaking. */
export const VoiceWave = memo(function VoiceWave({ state, level }: { state: OrbState; level: SharedValue<number> }) {
  const focused = useIsFocused();
  const phase = useSharedValue(0);
  const amp = useSharedValue(0.05);
  useEffect(() => {
    cancelAnimation(phase);
    if (!focused || state === 'idle') {
      amp.set(withSpring(0.04, { damping: 16, stiffness: 120 }));
      return;
    }
    phase.set(withRepeat(withTiming(phase.value + Math.PI * 2, { duration: state === 'speaking' ? 900 : 1800, easing: Easing.linear }), -1, false));
    amp.set(withSpring(state === 'speaking' ? 0.75 : state === 'processing' ? 0.25 : 0.12, { damping: 16, stiffness: 120 }));
  }, [state, focused, phase, amp]);
  return (
    <View style={{ height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3 }} importantForAccessibility="no-hide-descendants">
      {Array.from({ length: BARS }, (_, i) => (
        <Bar key={i} i={i} phase={phase} amp={amp} level={level} />
      ))}
    </View>
  );
});

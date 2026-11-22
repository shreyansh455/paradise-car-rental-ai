import { useEffect, type ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Animated, { Easing, Keyframe, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { useReduceMotion } from '@/lib/accessibility';
import { enter } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Text } from './Text';

const SOFT_GLOW = require('../../assets/brand/soft-glow.png');
const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);

// The logo arrives with a small pop (one keyframe animation, not a spring, so the screen's first frames stay light).
const logoIn = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.78 }, { translateY: 10 }] },
  60: { opacity: 1, transform: [{ scale: 1.045 }, { translateY: 0 }], easing: EASE_OUT },
  100: { opacity: 1, transform: [{ scale: 1 }, { translateY: 0 }], easing: Easing.out(Easing.quad) },
}).duration(560);

/**
 * Header for the sign-in and sign-up screens: a soft round gold light behind the heading, the logo, a large title and
 * one line of explanation. The light is a radial image (no straight edges, so nothing shows a line over the film)
 * and nothing animates continuously, so typing stays smooth.
 */
export function AuthHero({ title, subtitle, top }: { title: string; subtitle?: ReactNode; top?: ReactNode }) {
  const c = useTheme();
  const reduce = useReduceMotion();
  // A soft gold light blooms once behind the logo as the screen opens (transform + opacity, then gone).
  const bloom = useSharedValue(0);
  useEffect(() => {
    if (reduce || !top) return;
    bloom.set(withDelay(120, withTiming(1, { duration: 1100, easing: EASE_OUT })));
  }, [bloom, reduce, top]);
  const bloomStyle = useAnimatedStyle(() => ({
    opacity: bloom.value < 0.35 ? (bloom.value / 0.35) * 0.55 : 0.55 * (1 - (bloom.value - 0.35) / 0.65),
    transform: [{ scale: 0.5 + bloom.value * 1.1 }],
  }));
  return (
    <View style={styles.wrap}>
      {/* A soft round light behind the heading (no straight strips, so nothing draws an edge over the film). */}
      <Image pointerEvents="none" source={SOFT_GLOW} resizeMode="stretch" style={[styles.headGlow, { tintColor: c.accent, opacity: c.scheme === 'dark' ? 0.22 : 0.3 }]} />
      <View style={{ gap: space.sm }}>
        {top ? (
          <View style={{ alignSelf: 'flex-start' }}>
            <Animated.View pointerEvents="none" style={[styles.bloom, bloomStyle]}>
              <Image source={SOFT_GLOW} style={[StyleSheet.absoluteFill, { tintColor: c.accent }]} resizeMode="stretch" />
            </Animated.View>
            <Animated.View entering={reduce ? undefined : logoIn}>{top}</Animated.View>
          </View>
        ) : null}
        <Animated.View entering={enter(top ? 1 : 0)}>
          <Text variant="hero">{title}</Text>
        </Animated.View>
        {subtitle ? (
          <Animated.View entering={enter(top ? 2 : 1)}>
            <Text tone="secondary">{subtitle}</Text>
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: space.md, paddingTop: space.lg, paddingBottom: space.xs },
  headGlow: { position: 'absolute', top: -120, left: -140, width: 420, height: 360 },
  bloom: { position: 'absolute', width: 220, height: 220, left: -68, top: -68 },
});

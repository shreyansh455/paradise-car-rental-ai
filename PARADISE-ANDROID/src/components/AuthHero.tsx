import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { enter } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Text } from './Text';

/** "#RRGGBB" + alpha (0–1) → "#RRGGBBAA"; colours that are already rgba() pass through. */
const withAlpha = (hex: string, a: number) => (hex.startsWith('#') && hex.length === 7 ? `${hex}${Math.round(a * 255).toString(16).padStart(2, '0')}` : hex);

/**
 * Header for the sign-in and sign-up screens: a soft amber light behind the wordmark, a large title and one line
 * of explanation. The light is two crossed fades (no shapes, so no visible edges) and nothing animates
 * continuously, so typing stays smooth.
 */
export function AuthHero({ title, subtitle, top }: { title: string; subtitle?: ReactNode; top?: ReactNode }) {
  const c = useTheme();
  const glow = withAlpha(c.accent, c.scheme === 'dark' ? 0.16 : 0.18);
  return (
    <View style={styles.wrap}>
      <View pointerEvents="none" style={styles.glowWrap}>
        {/* Light falling from the top left… */}
        <LinearGradient colors={[withAlpha(c.accent, 0), glow, withAlpha(c.accent, 0)]} locations={[0, 0.4, 1]} start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 1 }} style={StyleSheet.absoluteFill} />
        {/* …fading out towards the right edge, so it never ends in a line. */}
        <LinearGradient colors={[withAlpha(c.bg, 0), withAlpha(c.bg, 0.6), c.bg]} locations={[0, 0.55, 1]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
      </View>
      <Animated.View entering={enter(0)} style={{ gap: space.sm }}>
        {top}
        <Text variant="hero">{title}</Text>
        {subtitle ? <Text tone="secondary">{subtitle}</Text> : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: space.md, paddingTop: space.lg, paddingBottom: space.xs },
  glowWrap: { position: 'absolute', top: -(space.md + space.sm), bottom: -40, left: -space.lg, right: -space.lg },
});

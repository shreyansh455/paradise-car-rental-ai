import { Image, Pressable, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { spring } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export interface PressableScaleProps extends Omit<PressableProps, 'style'> {
  style?: StyleProp<ViewStyle>;
  /** Scale while pressed. 0.97 for buttons and cards, ~0.9 for small icons. */
  scaleTo?: number;
  /** Opacity while pressed. */
  dimTo?: number;
  /** A soft gold light that spreads from the exact touch point (cards). The pressable should clip (overflow hidden). */
  glow?: boolean;
}

const GLOW = 300;
// A soft radial light (white, alpha falling off from the centre), tinted gold: no hard circle edge.
const SOFT_GLOW = require('../../assets/brand/soft-glow.png');

/**
 * Pressable that sinks slightly under the finger and springs back on release.
 * Runs entirely on the UI thread, so it stays smooth even while JavaScript is busy.
 */
export function PressableScale({ scaleTo = 0.97, dimTo = 0.92, glow = false, style, onPressIn, onPressOut, disabled, children, ...rest }: PressableScaleProps) {
  const c = useTheme();
  const p = useSharedValue(0);
  const gx = useSharedValue(0);
  const gy = useSharedValue(0);
  const g = useSharedValue(0);
  // One view, transform + opacity only, and only while pressed: no cost at rest.
  const glowStyle = useAnimatedStyle(() => ({
    opacity: g.value * 0.38,
    transform: [{ translateX: gx.value - GLOW / 2 }, { translateY: gy.value - GLOW / 2 }, { scale: 0.35 + 0.65 * g.value }],
  }));
  const anim = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(p.value, [0, 1], [1, scaleTo]) }],
    opacity: interpolate(p.value, [0, 1], [1, dimTo]),
  }));
  return (
    <AnimatedPressable
      disabled={disabled}
      onPressIn={(e) => {
        p.set(withSpring(1, spring.press));
        if (glow) {
          gx.set(e.nativeEvent.locationX);
          gy.set(e.nativeEvent.locationY);
          g.set(withTiming(1, { duration: 160 }));
        }
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        p.set(withSpring(0, spring.press));
        if (glow) g.set(withTiming(0, { duration: 520 }));
        onPressOut?.(e);
      }}
      style={[style, glow && { overflow: 'hidden' }, anim]}
      {...rest}
    >
      {(state) => (
        <>
          {typeof children === 'function' ? children(state) : children}
          {glow ? (
            <Animated.View pointerEvents="none" style={[styles.glow, glowStyle]}>
              <Image source={SOFT_GLOW} style={[StyleSheet.absoluteFill, { tintColor: c.accent }]} resizeMode="stretch" />
            </Animated.View>
          ) : null}
        </>
      )}
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  glow: { position: 'absolute', left: 0, top: 0, width: GLOW, height: GLOW },
});

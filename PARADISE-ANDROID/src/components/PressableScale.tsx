import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { spring } from '@/lib/motion';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export interface PressableScaleProps extends Omit<PressableProps, 'style'> {
  style?: StyleProp<ViewStyle>;
  /** Scale while pressed. 0.97 for buttons and cards, ~0.9 for small icons. */
  scaleTo?: number;
  /** Opacity while pressed. */
  dimTo?: number;
}

/**
 * Pressable that sinks slightly under the finger and springs back on release.
 * Runs entirely on the UI thread, so it stays smooth even while JavaScript is busy.
 */
export function PressableScale({ scaleTo = 0.97, dimTo = 0.92, style, onPressIn, onPressOut, disabled, ...rest }: PressableScaleProps) {
  const p = useSharedValue(0);
  const anim = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(p.value, [0, 1], [1, scaleTo]) }],
    opacity: interpolate(p.value, [0, 1], [1, dimTo]),
  }));
  return (
    <AnimatedPressable
      disabled={disabled}
      onPressIn={(e) => {
        p.set(withSpring(1, spring.press));
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        p.set(withSpring(0, spring.press));
        onPressOut?.(e);
      }}
      style={[style, anim]}
      {...rest}
    />
  );
}

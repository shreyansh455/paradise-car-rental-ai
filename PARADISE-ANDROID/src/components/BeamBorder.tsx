import { useIsFocused } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState, type ReactNode } from 'react';
import { View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Gold border beam for the app: a soft light travels around a card's edge (the app's version of the web
 * "border-beam" effect, which only runs in browsers).
 *
 * How it works: the card sits `width` px inside a rounded frame that clips to its own shape. Behind the card a
 * large square rotates on the UI thread; its upper half carries a narrow gold light ray from the centre. Only
 * the thin ring between frame and card shows, so the ray reads as a light running along the border.
 * One transform per frame, no JavaScript per frame, and it stops while its screen is hidden.
 */
export function BeamBorder({
  children,
  radius,
  width = 1.5,
  duration = 4200,
  active = true,
  style,
  innerStyle,
}: {
  children: ReactNode;
  /** Corner radius of the card (the frame adds `width`). */
  radius: number;
  /** Thickness of the light ring. */
  width?: number;
  /** One lap, in ms. */
  duration?: number;
  active?: boolean;
  style?: StyleProp<ViewStyle>;
  /** Style of the inner card (background, padding...). */
  innerStyle?: StyleProp<ViewStyle>;
}) {
  const c = useTheme();
  const focused = useIsFocused();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const angle = useSharedValue(0);
  const running = active && focused && size.w > 0;

  // The ray moves slowly (one lap in ~4 s), so it steps 30 times a second, in time with the 30 fps background film:
  // the screen then redraws 30 times a second instead of 60, and the movement looks the same (measured on Pixel 4a).
  const pending = useSharedValue(0);
  const frame = useFrameCallback((f) => {
    'worklet';
    // Collect frame time; move the ray only once ~33 ms have passed (and by exactly that much).
    pending.set(pending.value + Math.min(f.timeSincePreviousFrame ?? 16, 100));
    if (pending.value < 33) return;
    angle.set((angle.value + (pending.value / duration) * 360) % 360);
    pending.set(0);
  }, false);
  useEffect(() => {
    frame.setActive(running);
    return () => frame.setActive(false);
  }, [running, frame]);

  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${angle.value}deg` }] }));
  const onLayout = (e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    if (Math.abs(w - size.w) > 1 || Math.abs(h - size.h) > 1) setSize({ w, h });
  };
  // The rotating square must cover the frame at every angle: its side is the frame's diagonal.
  const side = Math.ceil(Math.sqrt(size.w * size.w + size.h * size.h)) + 4;
  const gold = c.scheme === 'dark' ? ['rgba(217,188,134,0)', 'rgba(217,188,134,0.55)', '#FFF1CF', 'rgba(243,221,174,0.55)', 'rgba(217,188,134,0)'] : ['rgba(180,138,78,0)', 'rgba(180,138,78,0.6)', '#E9C98D', 'rgba(180,138,78,0.6)', 'rgba(180,138,78,0)'];

  return (
    <View onLayout={onLayout} style={[{ borderRadius: radius + width, padding: width, overflow: 'hidden', backgroundColor: c.border }, style]}>
      {size.w > 0 && active ? (
        <Animated.View pointerEvents="none" renderToHardwareTextureAndroid shouldRasterizeIOS style={[{ position: 'absolute', width: side, height: side, left: (size.w - side) / 2, top: (size.h - side) / 2 }, spin]}>
          {/* A ray from the centre to the top edge of the square: narrow, bright in the middle, soft at its sides. */}
          <LinearGradient colors={gold as [string, string, ...string[]]} locations={[0.38, 0.46, 0.5, 0.54, 0.62]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ position: 'absolute', left: 0, right: 0, top: 0, height: side / 2 }} />
        </Animated.View>
      ) : null}
      <View style={[{ borderRadius: radius, overflow: 'hidden', backgroundColor: c.surface }, innerStyle]}>{children}</View>
    </View>
  );
}


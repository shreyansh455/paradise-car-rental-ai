import { useEffect, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, useWindowDimensions, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { interpolate, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { haptic } from '@/lib/haptics';
import { spring } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Text } from './Text';


/**
 * Bottom sheet that behaves like a physical card:
 * - springs up when it opens, the backdrop fading in with it;
 * - drag the top (handle and title) down and it follows the finger; let go past a third of its height, or flick
 *   it, and it slides away (closing); otherwise it springs back. Dragging up rubber-bands a little;
 * - closing from anywhere else (Close button, backdrop, back button) slides it down too.
 * All movement runs on the UI thread.
 */
export function Sheet({ visible, onClose, title, subtitle, children }: { visible: boolean; onClose: () => void; title?: string; subtitle?: string; children: ReactNode }) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const { height: SCREEN_H, width } = useWindowDimensions();
  const [mounted, setMounted] = useState(visible);
  const [height, setHeight] = useState(600);
  const y = useSharedValue(2000);

  // Mount as soon as it should show (during render, so the first frame already has the sheet off-screen).
  if (visible && !mounted) setMounted(true);
  useEffect(() => {
    if (visible) {
      y.set(SCREEN_H);
      y.set(withSpring(0, spring.gentle));
    } else {
      // Slide away, then unmount.
      y.set(withTiming(SCREEN_H, { duration: 220 }, (done) => {
        if (done) runOnJS(setMounted)(false);
      }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- SCREEN_H only sets the off-screen start/end point
  }, [visible, y]);

  const pan = usePanGesture({
    activeOffsetY: [-8, 8],
    onUpdate: (e) => {
      'worklet';
      // Follow the finger downwards; resist (rubber band) upwards.
      y.set(e.translationY >= 0 ? e.translationY : e.translationY * 0.15);
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY > height * 0.3 || e.velocityY > 900) {
        y.set(withTiming(SCREEN_H, { duration: 200 }));
        runOnJS(haptic.tap)();
        runOnJS(onClose)();
      } else {
        y.set(withSpring(0, spring.snappy));
      }
    },
  });

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: Math.max(-24, y.value) }] }));
  const backdropStyle = useAnimatedStyle(() => ({ opacity: interpolate(y.value, [0, height], [1, 0], 'clamp') }));

  if (!mounted) return null;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
          <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: c.overlay }, backdropStyle]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
          </Animated.View>
          <View style={{ flex: 1 }} pointerEvents="box-none" />
          <Animated.View
            onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
            style={[styles.sheet, { backgroundColor: c.surface, borderColor: c.glassBorder, paddingBottom: insets.bottom + space.lg, width: Math.min(width, 640), alignSelf: 'center' }, sheetStyle]}
          >
            {/* The drag area: handle and title. The form below scrolls normally. */}
            <GestureDetector gesture={pan}>
              <View style={styles.grab} accessibilityHint="Drag down to close">
                <View style={[styles.handle, { backgroundColor: c.borderStrong }]} />
                {title ? (
                  <View style={{ gap: 2 }}>
                    <Text variant="title">{title}</Text>
                    {subtitle ? <Text tone="secondary">{subtitle}</Text> : null}
                  </View>
                ) : null}
              </View>
            </GestureDetector>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: space.md, paddingTop: title ? space.md : 0 }} showsVerticalScrollIndicator={false}>
              {children}
            </ScrollView>
          </Animated.View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { maxHeight: '88%', paddingHorizontal: space.xl, borderTopLeftRadius: radius.xxl, borderTopRightRadius: radius.xxl, borderWidth: StyleSheet.hairlineWidth, borderBottomWidth: 0 },
  grab: { paddingTop: space.sm, paddingBottom: space.xs },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, marginBottom: space.md },
});

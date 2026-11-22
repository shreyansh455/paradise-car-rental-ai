import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { Extrapolation, interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { interact } from '@/lib/feedback';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Text } from './Text';

export interface SwipeAction {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  onPress: () => void;
  tone?: 'accent' | 'neutral';
}

const ACTION_W = 78;

function Action({ a, i, count, progress, close }: { a: SwipeAction; i: number; count: number; progress: SharedValue<number>; close: () => void }) {
  const c = useTheme();
  // Buttons slide and scale in one after the other as the row is uncovered.
  const style = useAnimatedStyle(() => {
    const start = (count - 1 - i) * 0.25;
    return {
      opacity: interpolate(progress.value, [start, start + 0.5], [0, 1], Extrapolation.CLAMP),
      transform: [{ scale: interpolate(progress.value, [start, start + 0.6, 1], [0.6, 1.06, 1], Extrapolation.CLAMP) }],
    };
  });
  const accent = a.tone !== 'neutral';
  return (
    <Animated.View style={[{ width: ACTION_W }, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={a.label}
        onPress={() => {
          interact('cardOpen');
          close();
          a.onPress();
        }}
        style={[styles.action, { backgroundColor: accent ? c.accent : c.surfaceRaised }]}
      >
        <Ionicons name={a.icon} size={20} color={accent ? c.onAccent : c.text} />
        <Text variant="caption" weight="bold" style={{ color: accent ? c.onAccent : c.text }}>
          {a.label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

/**
 * A row you can swipe left to reveal quick actions (like Mail on iPhone). Actions only run when tapped, so a
 * swipe alone never changes anything. The row follows the finger and springs open or shut on release.
 */
export function SwipeRow({ children, actions }: { children: ReactNode; actions: SwipeAction[] }) {
  return (
    <Swipeable
      friction={1.6}
      rightThreshold={ACTION_W * 0.6}
      overshootRight={false}
      onSwipeableWillOpen={() => interact('optionSelect')}
      renderRightActions={(progress: SharedValue<number>, _t: SharedValue<number>, methods: SwipeableMethods) => (
        <View style={styles.actions}>
          {actions.map((a, i) => (
            <Action key={a.label} a={a} i={i} count={actions.length} progress={progress} close={() => methods.close()} />
          ))}
        </View>
      )}
    >
      {children}
    </Swipeable>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', alignItems: 'stretch', gap: space.sm, paddingLeft: space.sm },
  action: { flex: 1, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', gap: 4 },
});

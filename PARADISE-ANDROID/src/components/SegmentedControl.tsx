import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { interact } from '@/lib/feedback';
import { spring } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';
import { Text } from './Text';

const PAD = 4;

/** Segmented switch whose raised thumb glides to the chosen option with a spring. */
export function SegmentedControl<K extends string>({ options, value, onChange }: { options: { key: K; label: string }[]; value: K; onChange: (k: K) => void }) {
  const c = useTheme();
  const [w, setW] = useState(0);
  const segW = (w - PAD * 2) / options.length;
  const index = Math.max(
    0,
    options.findIndex((o) => o.key === value),
  );
  const x = useSharedValue(0);
  useEffect(() => {
    if (segW > 0) x.set(withSpring(index * segW, spring.snappy));
  }, [index, segW, x]);
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={[styles.track, { backgroundColor: c.surfaceSunken }]} accessibilityRole="tablist">
      {segW > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.thumb, { width: segW, backgroundColor: c.scheme === 'dark' ? c.surfaceRaised : c.surface, borderColor: c.border, shadowColor: c.shadow }, thumb]}
        />
      ) : null}
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => {
              if (on) return;
              interact('optionSelect');
              onChange(o.key);
            }}
            style={styles.item}
          >
            <Text variant="small" weight={on ? 'bold' : 'medium'} tone={on ? 'primary' : 'secondary'}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', borderRadius: radius.md, padding: PAD, height: 44 },
  thumb: { position: 'absolute', top: PAD, bottom: PAD, left: PAD, borderRadius: radius.md - 4, borderWidth: StyleSheet.hairlineWidth, shadowOpacity: 0.15, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});

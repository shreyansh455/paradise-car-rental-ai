import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSpring } from 'react-native-reanimated';
import { rupeesShort, rupeesSigned } from '@/lib/fleet';
import { spring } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Text } from './Text';

export interface MoneyPoint {
  key: string;
  label: string;
  revenuePaise: number;
  expensesPaise: number;
  /** Optional count shown in the tooltip (bookings). */
  count?: number;
}

const H = 140;

function Bar({ value, max, color, delay, dim }: { value: number; max: number; color: string; delay: number; dim: boolean }) {
  const h = useSharedValue(0);
  useEffect(() => {
    h.set(withDelay(delay, withSpring(max > 0 ? Math.max(value > 0 ? 3 : 0, (value / max) * H) : 0, spring.gentle)));
  }, [value, max, delay, h]);
  const style = useAnimatedStyle(() => ({ height: h.value }));
  return <Animated.View style={[{ width: 9, borderTopLeftRadius: 5, borderTopRightRadius: 5, borderBottomLeftRadius: 2, borderBottomRightRadius: 2, backgroundColor: color, opacity: dim ? 0.35 : 1 }, style]} />;
}

/**
 * Revenue (gold) against expenses (rose) per period, with a tap-to-inspect readout.
 * Scrolls sideways when there are many periods (for example every day of a month).
 */
export function MoneyChart({ points, emptyText = 'No revenue or expenses in this period.' }: { points: MoneyPoint[]; emptyText?: string }) {
  const c = useTheme();
  const [sel, setSel] = useState<string | null>(null);
  const max = Math.max(0, ...points.map((p) => Math.max(p.revenuePaise, p.expensesPaise)));
  const selected = points.find((p) => p.key === sel) ?? null;
  const total = points.reduce((a, p) => ({ r: a.r + p.revenuePaise, e: a.e + p.expensesPaise }), { r: 0, e: 0 });
  const shown = selected ? { r: selected.revenuePaise, e: selected.expensesPaise, label: selected.label, count: selected.count } : { r: total.r, e: total.e, label: 'Whole period', count: undefined };
  const wide = points.length > 12;

  const bars = (
    <View style={[styles.chart, !wide && { justifyContent: 'space-between' }]}>
      {points.map((p, i) => (
        <Pressable key={p.key} accessibilityRole="button" accessibilityLabel={`${p.label}: revenue ${rupeesShort(p.revenuePaise)}, expenses ${rupeesShort(p.expensesPaise)}`} onPress={() => setSel(sel === p.key ? null : p.key)} style={[styles.col, wide ? { width: 30 } : { flex: 1 }]} hitSlop={4}>
          <View style={styles.pair}>
            <Bar value={p.revenuePaise} max={max} color={c.accent} delay={Math.min(i, 12) * 25} dim={Boolean(sel && sel !== p.key)} />
            <Bar value={p.expensesPaise} max={max} color={c.danger} delay={Math.min(i, 12) * 25 + 40} dim={Boolean(sel && sel !== p.key)} />
          </View>
          <Text variant="caption" tone={sel === p.key ? 'accent' : 'tertiary'} numberOfLines={1} style={{ fontSize: 10 }}>
            {p.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );

  return (
    <View style={{ gap: space.md }}>
      <View style={[styles.readout, { backgroundColor: c.surfaceSunken }]}>
        <Text variant="caption" tone="tertiary" style={{ flex: 1 }} numberOfLines={1}>
          {shown.label}
          {shown.count !== undefined ? ` · ${shown.count} bookings` : ''}
        </Text>
        <Text variant="small" weight="bold" tone="accent" tabular>
          {rupeesShort(shown.r)}
        </Text>
        <Text variant="small" weight="bold" tone="danger" tabular>
          −{rupeesShort(shown.e)}
        </Text>
        <Text variant="small" weight="bold" tabular>
          = {rupeesSigned(shown.r - shown.e)}
        </Text>
      </View>
      {max === 0 ? (
        <Text tone="secondary" align="center" style={{ paddingVertical: space.xl }}>
          {emptyText}
        </Text>
      ) : wide ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {bars}
        </ScrollView>
      ) : (
        bars
      )}
      <View style={{ flexDirection: 'row', gap: space.lg }}>
        <Legend color={c.accent} label="Revenue" />
        <Legend color={c.danger} label="Expenses" />
      </View>
    </View>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: color }} />
      <Text variant="caption" tone="secondary">
        {label}
      </Text>
    </View>
  );
}

/** A thin labelled meter (utilization, share of total). */
export function Meter({ value, color, height = 8 }: { value: number; color?: string; height?: number }) {
  const c = useTheme();
  const w = useSharedValue(0);
  useEffect(() => {
    w.set(withSpring(Math.max(0, Math.min(1, value)), spring.gentle));
  }, [value, w]);
  const style = useAnimatedStyle(() => ({ width: `${w.value * 100}%` }));
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: c.surfaceSunken, overflow: 'hidden' }}>
      <Animated.View style={[{ height: '100%', borderRadius: height / 2, backgroundColor: color ?? c.accent }, style]} />
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, minHeight: H + 22 },
  col: { alignItems: 'center', gap: 6 },
  pair: { height: H, flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
  readout: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm },
});

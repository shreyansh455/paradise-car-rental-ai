import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { monthTitle } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { DayAvailability } from '@shared/api-types';
import { Text } from './Text';

const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** Month grids coloured by real availability from the API. Days are Indian calendar dates. */
export function AvailabilityCalendar({ days, onSelect, selected }: { days: DayAvailability[]; onSelect?: (date: string) => void; selected?: string | null }) {
  const c = useTheme();
  const months = useMemo(() => {
    const byMonth = new Map<string, DayAvailability[]>();
    for (const d of days) {
      const key = d.date.slice(0, 7);
      byMonth.set(key, [...(byMonth.get(key) ?? []), d]);
    }
    return [...byMonth.entries()];
  }, [days]);

  const color = (s: DayAvailability['status']) => (s === 'free' ? c.success : s === 'partial' ? c.warning : c.danger);

  return (
    <View style={{ gap: space.xl }}>
      {months.map(([key, list]) => {
        const [y, m] = key.split('-').map(Number) as [number, number];
        const firstWeekday = (new Date(Date.UTC(y, m - 1, Number(list[0]!.date.slice(8)))).getUTCDay() + 6) % 7;
        const cells: (DayAvailability | null)[] = [...Array<null>(firstWeekday).fill(null), ...list];
        while (cells.length % 7) cells.push(null);
        return (
          <View key={key} style={{ gap: space.sm }}>
            <Text variant="subheading">{monthTitle(y, m - 1)}</Text>
            <View style={styles.row}>
              {WEEK.map((d, i) => (
                <Text key={i} variant="caption" tone="tertiary" align="center" style={styles.cell}>
                  {d}
                </Text>
              ))}
            </View>
            {Array.from({ length: cells.length / 7 }, (_, r) => (
              <View key={r} style={styles.row}>
                {cells.slice(r * 7, r * 7 + 7).map((d, i) =>
                  d ? (
                    <Pressable
                      key={d.date}
                      accessibilityRole={onSelect ? 'button' : 'text'}
                      accessibilityLabel={`${d.date}: ${d.status === 'free' ? 'available' : d.status === 'partial' ? 'partly booked' : 'booked'}`}
                      disabled={!onSelect || d.status === 'booked'}
                      onPress={() => onSelect?.(d.date)}
                      style={[styles.cell, styles.day, selected === d.date && { backgroundColor: c.accent }]}
                    >
                      <Text variant="small" weight="semibold" style={{ color: selected === d.date ? c.onAccent : d.status === 'booked' ? c.textTertiary : c.text, textDecorationLine: d.status === 'booked' ? 'line-through' : 'none' }}>
                        {Number(d.date.slice(8))}
                      </Text>
                      <View style={[styles.dot, { backgroundColor: color(d.status) }]} />
                    </Pressable>
                  ) : (
                    <View key={`e${i}`} style={styles.cell} />
                  ),
                )}
              </View>
            ))}
          </View>
        );
      })}
      <View style={styles.legend}>
        {(['free', 'partial', 'booked'] as const).map((s) => (
          <View key={s} style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: color(s) }]} />
            <Text variant="caption" tone="secondary">
              {s === 'free' ? 'Available' : s === 'partial' ? 'Partly booked' : 'Booked'}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  cell: { flex: 1, alignItems: 'center' },
  day: { paddingVertical: 6, borderRadius: radius.sm, gap: 3 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  legend: { flexDirection: 'row', gap: space.lg, flexWrap: 'wrap' },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});

import { StyleSheet, View } from 'react-native';
import { serviceStatus } from '@/lib/fleet';
import { useTheme } from '@/theme/ThemeProvider';
import type { FleetUnit } from '@shared/api-types';
import { Text } from './Text';

/** Progress towards the next service: green, then amber within 1,000 km, red when overdue. */
export function ServiceBar({ u }: { u: FleetUnit }) {
  const c = useTheme();
  const s = serviceStatus(u);
  const color = s.tone === 'danger' ? c.danger : s.tone === 'warning' ? c.warning : c.success;
  return (
    <View style={{ gap: 4 }}>
      <View style={[styles.track, { backgroundColor: c.surfaceSunken }]}>
        <View style={[styles.fill, { width: `${Math.round(s.progress * 100)}%`, backgroundColor: color }]} />
      </View>
      <Text variant="caption" style={{ color: s.tone === 'neutral' ? c.textTertiary : color }} weight="semibold">
        {s.label}
      </Text>
    </View>
  );
}


const styles = StyleSheet.create({
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
});

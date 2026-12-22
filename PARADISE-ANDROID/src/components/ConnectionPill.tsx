import { View } from 'react-native';
import { useRealtimeState } from '@/api/realtime';
import { Text } from './Text';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';

/** Shows real-time Socket.IO sync state: Live / Reconnecting / Offline. */
export function ConnectionPill() {
  const c = useTheme();
  const status = useRealtimeState((s) => s.status);
  const label = status === 'connected' ? 'Live' : status === 'reconnecting' ? 'Reconnecting' : 'Offline';
  const dot = status === 'connected' ? c.success : status === 'reconnecting' ? c.warning : c.danger;
  return (
    <View
      accessibilityLabel={`Real-time sync status: ${label}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: space.sm,
        paddingVertical: 4,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface,
      }}
    >
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dot }} />
      <Text variant="caption" tone="secondary">
        {label}
      </Text>
    </View>
  );
}

import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useMarkNotificationsRead, useNotifications } from '@/api/hooks';
import { EmptyState, ErrorState, Skeleton } from '@/components/Feedback';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { relative } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';

const ICON: Record<string, React.ComponentProps<typeof Ionicons>['name']> = {
  BOOKING_APPROVED: 'checkmark-circle',
  BOOKING_CONFIRMED: 'shield-checkmark',
  BOOKING_REJECTED: 'close-circle',
  PAYMENT_FAILED: 'alert-circle',
  REFUND_STARTED: 'return-down-back',
  PICKUP_REMINDER: 'alarm',
};

export default function Notifications() {
  const c = useTheme();
  const q = useNotifications();
  const markRead = useMarkNotificationsRead();
  const items = q.data?.items ?? [];

  // Opening the inbox marks everything as read.
  useEffect(() => {
    if (q.data?.unreadCount) markRead.mutate(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data?.unreadCount]);

  return (
    <Screen back title="Notifications" refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {q.isLoading ? [1, 2, 3].map((i) => <Skeleton key={i} height={72} rounded={radius.lg} />) : null}
      {q.error && !q.data ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : null}
      {!q.isLoading && !items.length && !q.error ? <EmptyState icon="notifications-outline" title="All quiet" body="Approvals, payment updates and pickup reminders will show up here." /> : null}
      {items.map((n) => (
        <Pressable
          key={n.id}
          accessibilityRole={n.link ? 'button' : undefined}
          disabled={!n.link}
          onPress={() => n.link && router.push(n.link as never)}
          style={({ pressed }) => [styles.item, { backgroundColor: n.readAt ? c.surface : c.accentSoft, borderColor: c.border, opacity: pressed ? 0.85 : 1 }]}
        >
          <Ionicons name={ICON[n.type] ?? 'notifications'} size={22} color={c.accentText} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="bodyStrong">{n.title}</Text>
            <Text variant="small" tone="secondary">
              {n.body}
            </Text>
            <Text variant="caption" tone="tertiary">
              {relative(n.createdAt)}
            </Text>
          </View>
        </Pressable>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: 'row', gap: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
});

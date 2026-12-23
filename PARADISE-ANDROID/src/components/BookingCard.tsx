import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { countdown, dateTime, rupees } from '@/lib/format';
import { STATUS } from '@/lib/status';
import { useTheme } from '@/theme/ThemeProvider';
import { lift, radius, space } from '@/theme/tokens';
import type { Booking, BookingStatus } from '@shared/api-types';
import { Skeleton } from './Feedback';
import { Pill } from './Surface';
import { Text } from './Text';

export const BookingCard = memo(function BookingCard({ b, href }: { b: Booking; href?: string }) {
  const c = useTheme();
  const s = STATUS[b.status];
  const deadline = b.status === 'APPROVED' && b.paymentExpiresAt ? countdown(b.paymentExpiresAt) : b.status === 'IN_REVIEW' && b.reviewExpiresAt ? countdown(b.reviewExpiresAt) : '';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${b.vehicle.name}, ${s.label}, pickup ${dateTime(b.pickupAt)}`}
      onPress={() => router.push((href ?? `/booking/${b.id}`) as never)}
      style={({ pressed }) => [styles.card, { backgroundColor: c.surface, borderColor: b.status === 'APPROVED' ? c.accent : c.border, opacity: pressed ? 0.9 : 1 }, lift(c.scheme)]}
    >
      <View style={styles.top}>
        <View style={[styles.thumb, { backgroundColor: c.surfaceSunken }]}>
          <Image source={b.vehicle.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" recyclingKey={b.id} />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <View style={styles.titleRow}>
            <Text variant="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>
              {b.vehicle.name}
            </Text>
            <Pill label={s.label} tone={s.tone} />
          </View>
          <Text variant="caption" tone="tertiary" weight="semibold">
            {b.reference} · {rupees(b.breakdown.payablePaise)}
          </Text>
        </View>
      </View>
      <View style={[styles.dates, { backgroundColor: c.surfaceSunken }]}>
        <View style={{ flex: 1 }}>
          <Text variant="label" tone="tertiary">
            Pickup
          </Text>
          <Text variant="small" weight="semibold">
            {dateTime(b.pickupAt)}
          </Text>
        </View>
        <Ionicons name="arrow-forward" size={16} color={c.textTertiary} />
        <View style={{ flex: 1, alignItems: 'flex-end' }}>
          <Text variant="label" tone="tertiary">
            Drop-off
          </Text>
          <Text variant="small" weight="semibold">
            {dateTime(b.dropAt)}
          </Text>
        </View>
      </View>
      {(['IN_REVIEW', 'APPROVED'] as BookingStatus[]).includes(b.status) && (
        <Text variant="small" tone={b.status === 'APPROVED' ? 'accent' : 'secondary'} weight="semibold">
          {s.next}
          {deadline ? ` ${b.status === 'APPROVED' ? 'Pay within' : 'Expected within'} ${deadline}.` : ''}
        </Text>
      )}
    </Pressable>
  );
});

export function BookingCardSkeleton() {
  const c = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }, lift(c.scheme)]}>
      <View style={styles.top}>
        <Skeleton width={72} height={54} rounded={radius.sm} />
        <View style={{ flex: 1, gap: 8 }}>
          <Skeleton width="60%" height={14} />
          <Skeleton width="40%" height={10} />
        </View>
      </View>
      <Skeleton height={48} rounded={radius.md} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, borderWidth: 1, padding: space.md, gap: space.md },
  top: { flexDirection: 'row', gap: space.md, alignItems: 'center' },
  thumb: { width: 72, height: 54, borderRadius: radius.sm, overflow: 'hidden' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  dates: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md },
});

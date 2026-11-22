import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { rupees } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { lift, radius, space } from '@/theme/tokens';
import type { VehicleSummary } from '@shared/api-types';
import { PressableScale } from './PressableScale';
import { Pill } from './Surface';
import { Skeleton } from './Feedback';
import { Text } from './Text';

function Spec({ icon, label }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string }) {
  const c = useTheme();
  return (
    <View style={styles.spec}>
      <Ionicons name={icon} size={14} color={c.textTertiary} />
      <Text variant="caption" tone="secondary">
        {label}
      </Text>
    </View>
  );
}

/** Full-width card for lists: photo, name, key specs and price per day. */
export const VehicleCard = memo(function VehicleCard({ v, onPress }: { v: VehicleSummary; onPress?: () => void }) {
  const c = useTheme();
  const open = onPress ?? (() => router.push({ pathname: '/vehicle/[id]', params: { id: v.id } }));
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${v.brand} ${v.name}, ${rupees(v.basePricePaise)} per day`}
      onPress={open}
      scaleTo={0.975}
      glow
      dimTo={0.96}
      style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }, lift(c.scheme)]}
    >
      <View style={[styles.photo, { backgroundColor: c.surfaceSunken }]}>
        <Image source={v.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} cachePolicy="memory-disk" recyclingKey={v.id} accessibilityIgnoresInvertColors />
        <LinearGradient colors={['transparent', 'rgba(0,0,0,0.55)']} style={StyleSheet.absoluteFill} />
        <View style={styles.photoTags}>
          <Pill label={v.category} tone="neutral" onPhoto />
          {v.availableForDates === false ? <Pill label="Booked for your dates" tone="danger" onPhoto /> : v.availableForDates ? <Pill label="Available" tone="success" icon="checkmark" onPhoto /> : null}
        </View>
      </View>
      <View style={styles.body}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="caption" tone="tertiary" weight="semibold">
            {v.brand.toUpperCase()}
          </Text>
          <Text variant="subheading" weight="bold" numberOfLines={1}>
            {v.name}
          </Text>
          <View style={styles.specs}>
            <Spec icon="people-outline" label={`${v.seats} seats`} />
            <Spec icon="cog-outline" label={v.transmission} />
            <Spec icon="water-outline" label={v.fuel} />
          </View>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text variant="price" tabular>
            {rupees(v.basePricePaise)}
          </Text>
          <Text variant="caption" tone="tertiary">
            per day
          </Text>
        </View>
      </View>
    </PressableScale>
  );
});

/**
 * Compact card for horizontal carousels. Inside a ParallaxCarousel, `progress` (-1..1) makes the
 * photo drift against the swipe for a sense of depth.
 */
export const VehicleTile = memo(function VehicleTile({ v, width = 260, progress }: { v: VehicleSummary; width?: number; progress?: SharedValue<number> }) {
  const c = useTheme();
  const drift = useAnimatedStyle(() => {
    const p = progress ? Math.max(-1, Math.min(1, progress.value)) : 0;
    return {
      transform: [
        {
          translateX: interpolate(p, [-1, 0, 1], [width * 0.12, 0, -width * 0.12]),
        },
        { scale: 1.15 },
      ],
    };
  });
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${v.brand} ${v.name}, ${rupees(v.basePricePaise)} per day`}
      onPress={() => router.push({ pathname: '/vehicle/[id]', params: { id: v.id } })}
      scaleTo={0.96}
      glow
      style={[
        styles.tile,
        {
          width,
          backgroundColor: c.surface,
          borderColor: c.border,
          shadowColor: c.shadow,
        },
      ]}
    >
      <View style={[styles.tilePhoto, { backgroundColor: c.surfaceSunken }]}>
        <Animated.View style={[StyleSheet.absoluteFill, drift]}>
          <Image source={v.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={300} cachePolicy="memory-disk" recyclingKey={v.id} />
        </Animated.View>
        <LinearGradient colors={['transparent', 'rgba(0,0,0,0.35)']} style={StyleSheet.absoluteFill} pointerEvents="none" />
      </View>
      <View style={{ padding: space.lg, gap: 4 }}>
        <Text variant="caption" tone="tertiary" weight="semibold">
          {v.brand.toUpperCase()}
        </Text>
        <Text variant="subheading" weight="bold" numberOfLines={1}>
          {v.name}
        </Text>
        <Text variant="small" tone="secondary">
          <Text variant="bodyStrong" weight="extrabold">
            {rupees(v.basePricePaise)}
          </Text>{' '}
          / day · {v.seats} seats
        </Text>
      </View>
    </PressableScale>
  );
});

export function VehicleCardSkeleton() {
  const c = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }, lift(c.scheme)]}>
      <Skeleton height={190} rounded={0} />
      <View style={[styles.body, { gap: space.lg }]}>
        <View style={{ flex: 1, gap: 8 }}>
          <Skeleton width="30%" height={10} />
          <Skeleton width="70%" height={16} />
          <Skeleton width="85%" height={12} />
        </View>
        <Skeleton width={70} height={24} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  photo: { height: 200 },
  photoTags: {
    position: 'absolute',
    left: space.md,
    bottom: space.md,
    flexDirection: 'row',
    gap: space.xs,
  },
  body: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    padding: space.lg,
    gap: space.md,
  },
  specs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.md,
    marginTop: 6,
  },
  spec: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  tile: {
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 3,
  },
  tilePhoto: { height: 170, overflow: 'hidden' },
});

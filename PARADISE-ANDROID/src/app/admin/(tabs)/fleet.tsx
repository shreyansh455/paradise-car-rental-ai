import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useFleet } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { IconButton } from '@/components/Button';
import { EmptyState, ErrorState, Skeleton } from '@/components/Feedback';
import { PressableScale } from '@/components/PressableScale';
import { Screen } from '@/components/Screen';
import { Chip, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { FLEET_STATE, km, rupeesShort, rupeesSigned } from '@/lib/fleet';
import { ServiceBar } from '@/components/ServiceBar';
import { enter } from '@/lib/motion';
import { useLayout } from '@/lib/layout';
import { useTheme } from '@/theme/ThemeProvider';
import { font, radius, space } from '@/theme/tokens';
import type { FleetUnit } from '@shared/api-types';

const FILTERS = [
  { key: 'all', label: 'All cars' },
  { key: 'available', label: 'Available' },
  { key: 'booked', label: 'Booked' },
  { key: 'trip', label: 'Rented' },
  { key: 'maintenance', label: 'Under maintenance' },
  { key: 'service', label: 'Needs service' },
  { key: 'alerts', label: 'Alerts' },
  { key: 'retired', label: 'Inactive' },
] as const;
type Filter = (typeof FILTERS)[number]['key'];

function FleetCard({ u, i }: { u: FleetUnit; i: number }) {
  const c = useTheme();
  const st = FLEET_STATE[u.state];
  return (
    <Animated.View entering={enter(i)}>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`${u.name}, ${u.registrationNumber ?? 'no registration'}, ${st.label}`}
        onPress={() => router.push({ pathname: '/admin/car/[id]', params: { id: u.unitId } })}
        scaleTo={0.98}
        style={[styles.card, { backgroundColor: c.surface, borderColor: u.state === 'OVERDUE' ? c.danger : c.border }]}
      >
        <View style={{ flexDirection: 'row', gap: space.md }}>
          <View style={[styles.thumb, { backgroundColor: c.surfaceSunken }]}>
            {u.imageUrl ? <Image source={u.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} cachePolicy="memory-disk" /> : <Ionicons name="car-sport-outline" size={28} color={c.textTertiary} />}
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.sm }}>
              <Text variant="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>
                {u.name}
              </Text>
              <Pill label={st.label} tone={st.tone} />
            </View>
            <Text variant="small" tone={u.registrationNumber ? 'secondary' : 'warning'} weight="semibold">
              {u.registrationNumber ?? 'Add registration number'}{u.fleetCode ? ` · ${u.fleetCode}` : ''}
            </Text>
            {(u.expiryAlerts ?? []).some((a) => a.status === 'EXPIRED' || a.status === 'DUE_SOON') ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                {(u.expiryAlerts ?? []).filter((a) => a.status === 'EXPIRED' || a.status === 'DUE_SOON').slice(0, 2).map((a) => (
                  <Pill key={a.kind} label={`${a.label} ${a.status === 'EXPIRED' ? 'expired' : 'due soon'}`} tone={a.status === 'EXPIRED' ? 'danger' : 'warning'} />
                ))}
              </View>
            ) : null}
            <Text variant="caption" tone="tertiary" numberOfLines={1}>
              {u.state === 'ON_RENT' || u.state === 'OVERDUE'
                ? `With ${u.current?.drivenBy ?? u.current?.customerName ?? 'customer'} · ${u.current?.reference ?? ''}`
                : u.state === 'MAINTENANCE'
                  ? u.current?.note ?? 'Blocked for maintenance'
                  : u.nextBooking
                    ? `Next: ${u.nextBooking.customerName} · ${new Date(u.nextBooking.pickupAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
                    : 'No upcoming booking'}
            </Text>
          </View>
        </View>
        <View style={styles.stats}>
          <View style={{ flex: 1 }}>
            <Text variant="caption" tone="tertiary">
              Odometer
            </Text>
            <Text variant="bodyStrong" tabular>
              {km(u.odometerKm)}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="caption" tone="tertiary">
              Trips
            </Text>
            <Text variant="bodyStrong" tabular>
              {u.trips}
            </Text>
          </View>
          {u.revenueThisMonthPaise !== null ? (
            <View style={{ flex: 1, alignItems: 'flex-end' }}>
              <Text variant="caption" tone="tertiary">
                This month
              </Text>
              <Text variant="bodyStrong" tone="accent" tabular>
                {rupeesShort(u.revenueThisMonthPaise)}
              </Text>
            </View>
          ) : null}
          {u.netEarningsPaise !== null ? (
            <View style={{ flex: 1, alignItems: 'flex-end' }}>
              <Text variant="caption" tone="tertiary">
                Net
              </Text>
              <Text variant="bodyStrong" tone={u.netEarningsPaise < 0 ? 'danger' : 'success'} tabular>
                {rupeesSigned(u.netEarningsPaise)}
              </Text>
            </View>
          ) : null}
        </View>
        {u.status === 'ACTIVE' ? <ServiceBar u={u} /> : null}
      </PressableScale>
    </Animated.View>
  );
}

export default function AdminFleet() {
  const canTrack = useSession((st) => st.user?.role === 'ADMIN' || Boolean(st.user?.permissions?.includes('tracking:view')));
  const c = useTheme();
  const fleet = useFleet();
  const { columns } = useLayout();
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');

  const list = useMemo(() => {
    const term = q.trim().toLowerCase().replace(/[\s\-]/g, '');
    return (fleet.data ?? []).filter((u) => {
      const hay = `${u.name}${u.brand}${u.variant ?? ''}${u.registrationNumber ?? ''}${u.fleetCode ?? ''}${u.nickname ?? ''}${u.vin ?? ''}${u.chassisNumber ?? ''}${u.engineNumber ?? ''}${u.color ?? ''}${u.homeCity ?? ''}${u.unitId}${u.vehicleId}`.toLowerCase().replace(/[\s\-]/g, '');
      if (term && !hay.includes(term)) return false;
      if (filter === 'available') return u.state === 'AVAILABLE';
      if (filter === 'booked') return u.state === 'BOOKED';
      if (filter === 'trip') return u.state === 'ON_RENT' || u.state === 'OVERDUE';
      if (filter === 'maintenance') return u.state === 'MAINTENANCE';
      if (filter === 'service') return u.status === 'ACTIVE' && u.serviceAlert !== 'OK';
      if (filter === 'alerts') return u.status === 'ACTIVE' && (u.expiryAlerts ?? []).length > 0;
      if (filter === 'retired') return u.status === 'RETIRED';
      return u.status === 'ACTIVE';
    });
  }, [fleet.data, filter, q]);

  const active = fleet.data?.filter((u) => u.status === 'ACTIVE') ?? [];
  return (
    <Screen
      backdrop="shared"
      inTabs
      right={canTrack ? <IconButton icon="map-outline" label="Live fleet map" tone="accent" onPress={() => router.navigate('/admin/live')} /> : undefined}
      title="Fleet" subtitle={fleet.data ? `${active.length} cars · ${active.filter((u) => u.state === 'ON_RENT' || u.state === 'OVERDUE').length} on trip` : undefined} refreshing={fleet.isRefetching} onRefresh={() => void fleet.refetch()}>
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder="Search name, reg, VIN, chassis, Fleet ID"
        placeholderTextColor={c.textTertiary}
        autoCapitalize="characters"
        style={[styles.search, { borderColor: c.border, backgroundColor: c.surface, color: c.text }]}
        accessibilityLabel="Search fleet"
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }} style={{ marginHorizontal: -space.lg }} contentInset={{ left: space.lg, right: space.lg }}>
        <View style={{ width: space.lg - space.sm }} />
        {FILTERS.map((f) => (
          <Chip key={f.key} label={f.label} selected={filter === f.key} onPress={() => setFilter(f.key)} />
        ))}
        <View style={{ width: space.lg - space.sm }} />
      </ScrollView>
      {fleet.isLoading ? (
        [0, 1, 2].map((i) => <Skeleton key={i} height={170} rounded={radius.xl} />)
      ) : fleet.error && !fleet.data ? (
        <ErrorState error={fleet.error} onRetry={() => void fleet.refetch()} />
      ) : list.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
          {list.map((u, i) => (
            <View key={u.unitId} style={{ width: columns > 1 ? '48.8%' : '100%' }}>
              <FleetCard u={u} i={i} />
            </View>
          ))}
        </View>
      ) : (
        <EmptyState icon="car-sport-outline" title="No cars here" body={filter === 'service' ? 'Every car is well within its service interval.' : undefined} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, gap: space.md },
  thumb: { width: 88, height: 66, borderRadius: radius.md, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  stats: { flexDirection: 'row', gap: space.md },
  search: { height: 46, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md, fontFamily: font.medium },
});

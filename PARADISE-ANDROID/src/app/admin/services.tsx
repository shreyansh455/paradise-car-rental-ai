import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useServiceOverview } from '@/api/hooks';
import { EmptyState, ErrorState, Skeleton } from '@/components/Feedback';
import { PressableScale } from '@/components/PressableScale';
import { Screen } from '@/components/Screen';
import { ServiceBar } from '@/components/ServiceBar';
import { Card, Pill, SectionHeader } from '@/components/Surface';
import { Text } from '@/components/Text';
import { dateTime, longDate, rupees } from '@/lib/format';
import { km, serviceTypeLabel } from '@/lib/fleet';
import { enter } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { FleetUnit } from '@shared/api-types';

function CarRow({ u, i }: { u: FleetUnit; i: number }) {
  const c = useTheme();
  return (
    <Animated.View entering={enter(i)}>
      <PressableScale accessibilityRole="button" onPress={() => router.push({ pathname: '/admin/car/[id]', params: { id: u.unitId } })} scaleTo={0.98} style={[styles.card, { backgroundColor: c.surface, borderColor: u.serviceAlert === 'OVERDUE' ? c.danger : c.border }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
            {u.name}
          </Text>
          <Text variant="small" tone="secondary">
            {u.registrationNumber ?? 'No registration'}
          </Text>
        </View>
        <ServiceBar u={u} />
        <Text variant="caption" tone="tertiary">
          Odometer {km(u.odometerKm)} · due at {km(u.nextServiceDueKm)}
          {u.nextServiceDueOn ? ` or by ${longDate(u.nextServiceDueOn)}` : ''}
        </Text>
      </PressableScale>
    </Animated.View>
  );
}

/** Service management: what is overdue, what is coming up, which cars are in the workshop, and recent entries. */
export default function AdminServices() {
  const c = useTheme();
  const q = useServiceOverview();
  const d = q.data;
  return (
    <Screen back title="Service & maintenance" subtitle="Alerts by km (1,000 km) and by date (14 days)" refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {q.isLoading ? (
        <Skeleton height={300} rounded={radius.xl} />
      ) : q.error && !d ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : d ? (
        <>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            {[
              { n: d.overdue.length, label: 'Overdue', color: c.danger },
              { n: d.dueSoon.length, label: 'Due soon', color: c.warning },
              { n: d.inMaintenance.length, label: 'In workshop', color: c.info },
            ].map((x) => (
              <Card key={x.label} style={{ flex: 1, gap: 2 }}>
                <Text variant="title" tabular style={{ color: x.color }}>
                  {x.n}
                </Text>
                <Text variant="caption" tone="tertiary">
                  {x.label}
                </Text>
              </Card>
            ))}
          </View>

          {!d.overdue.length && !d.dueSoon.length && !d.inMaintenance.length ? (
            <EmptyState icon="shield-checkmark-outline" title="All cars are fine" body="No car is overdue or due within 1,000 km or 14 days." />
          ) : null}

          {d.overdue.length ? (
            <View style={{ gap: space.sm }}>
              <SectionHeader title="Overdue" />
              {d.overdue.map((u, i) => (
                <CarRow key={u.unitId} u={u} i={i} />
              ))}
            </View>
          ) : null}
          {d.dueSoon.length ? (
            <View style={{ gap: space.sm }}>
              <SectionHeader title="Due soon" />
              {d.dueSoon.map((u, i) => (
                <CarRow key={u.unitId} u={u} i={i} />
              ))}
            </View>
          ) : null}
          {d.inMaintenance.length ? (
            <View style={{ gap: space.sm }}>
              <SectionHeader title="Under maintenance (cannot be booked)" />
              {d.inMaintenance.map((u) => (
                <Card key={u.unitId} onPress={() => router.push({ pathname: '/admin/car/[id]', params: { id: u.unitId } })} style={{ gap: 2 }}>
                  <Text variant="bodyStrong">{u.name}</Text>
                  <Text variant="small" tone="secondary">
                    {u.current?.note ?? 'Maintenance'} · until {u.current ? dateTime(u.current.to) : ''}
                  </Text>
                </Card>
              ))}
            </View>
          ) : null}

          <View style={{ gap: space.sm }}>
            <SectionHeader title="Recent service entries" />
            {d.recent.length ? (
              d.recent.slice(0, 20).map((s) => (
                <PressableScale key={s.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/admin/car/[id]', params: { id: s.unitId } })} scaleTo={0.98} style={[styles.card, { backgroundColor: c.surface, borderColor: c.border, opacity: s.voided ? 0.55 : 1 }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                    <Ionicons name="construct-outline" size={16} color={c.accentText} />
                    <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
                      {s.unitName}
                    </Text>
                    {s.voided ? <Pill label="Voided" tone="neutral" /> : null}
                    <Text variant="small" weight="bold" tabular>
                      {rupees(s.costPaise + s.additionalCostPaise)}
                    </Text>
                  </View>
                  <Text variant="caption" tone="tertiary">
                    {serviceTypeLabel(s.serviceType)} · {longDate(s.servicedOn)} · {km(s.odometerKm)}
                    {s.serviceCentre ? ` · ${s.serviceCentre}` : ''}
                  </Text>
                </PressableScale>
              ))
            ) : (
              <Text tone="secondary">No services recorded yet. Open a car and tap “Record service”.</Text>
            )}
          </View>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: space.sm },
});

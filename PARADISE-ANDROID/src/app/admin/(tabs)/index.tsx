import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useSharedValue } from 'react-native-reanimated';
import { useAdminBadges, useAnalytics, useFleet, useStaffBookings } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { AssistantOrb } from '@/components/AssistantOrb';
import { ErrorState, Skeleton } from '@/components/Feedback';
import { Meter, MoneyChart } from '@/components/MoneyChart';
import { PressableScale } from '@/components/PressableScale';
import { Screen } from '@/components/Screen';
import { Card, SectionHeader } from '@/components/Surface';
import { Text, Wordmark } from '@/components/Text';
import { dateTime, istDateKey, istParts } from '@/lib/format';
import { km, last12Months, monthLabel, percent, presetRange, rupeesShort, rupeesSigned, serviceStatus } from '@/lib/fleet';
import { enter } from '@/lib/motion';
import { BeamBorder } from '@/components/BeamBorder';
import { CountUp } from '@/components/CountUp';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { AnalyticsUnitRow, FleetUnit } from '@shared/api-types';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

function CarLine({ u, line, tone }: { u: FleetUnit; line: string; tone?: 'danger' | 'warning' }) {
  const c = useTheme();
  return (
    <PressableScale accessibilityRole="button" onPress={() => router.push({ pathname: '/admin/car/[id]', params: { id: u.unitId } })} scaleTo={0.98} style={[styles.line, { backgroundColor: c.surface, borderColor: c.border }]}>
      <View style={[styles.dot, { backgroundColor: tone === 'danger' ? c.danger : tone === 'warning' ? c.warning : c.success }]} />
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {u.name} {u.registrationNumber ? `· ${u.registrationNumber}` : ''}
        </Text>
        <Text variant="caption" tone={tone ?? 'secondary'}>
          {line}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={c.textTertiary} />
    </PressableScale>
  );
}

function StatusTile({ n, label, icon, color, onPress }: { n: number | string; label: string; icon: IconName; color: string; onPress: () => void }) {
  const c = useTheme();
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={`${n} ${label}`} onPress={onPress} scaleTo={0.96} style={[styles.tile, { backgroundColor: c.surface, borderColor: c.border }]}>
      <Ionicons name={icon} size={16} color={color} />
      <Text variant="heading" tabular>
        {n}
      </Text>
      <Text variant="caption" tone="tertiary" numberOfLines={1}>
        {label}
      </Text>
    </PressableScale>
  );
}

function Leader({ title, row, metric, tone }: { title: string; row: AnalyticsUnitRow | null; metric: (r: AnalyticsUnitRow) => string; tone: 'success' | 'danger' }) {
  const c = useTheme();
  return (
    <PressableScale
      accessibilityRole="button"
      disabled={!row}
      onPress={() => row && router.push({ pathname: '/admin/car/[id]', params: { id: row.unitId } })}
      scaleTo={0.97}
      style={[styles.leader, { backgroundColor: c.surface, borderColor: c.border }]}
    >
      <Text variant="label" tone="secondary" numberOfLines={1}>
        {title}
      </Text>
      {row ? (
        <>
          <Text variant="bodyStrong" numberOfLines={1}>
            {row.name}
          </Text>
          <Text variant="caption" tone="tertiary" numberOfLines={1}>
            {row.registrationNumber ?? 'No registration'}
          </Text>
          <Text variant="heading" tone={tone} tabular>
            {metric(row)}
          </Text>
        </>
      ) : (
        <Text variant="small" tone="tertiary">
          Nothing recorded yet
        </Text>
      )}
    </PressableScale>
  );
}

export default function AdminToday() {
  const c = useTheme();
  const user = useSession((s) => s.user);
  const canSeeMoney = user?.role === 'ADMIN' || Boolean(user?.permissions?.includes('reports:view'));
  const canBookings = user?.role === 'ADMIN' || Boolean(user?.permissions?.includes('bookings:review'));
  const canRefunds = user?.role === 'ADMIN' || Boolean(user?.permissions?.includes('payments:refund'));
  const badges = useAdminBadges(canBookings || canRefunds);
  const fleet = useFleet();
  const review = useStaffBookings('IN_REVIEW');
  const month = useAnalytics({ ...presetRange('month') }, canSeeMoney);
  const trend = useAnalytics({ ...last12Months(), granularity: 'month' }, canSeeMoney);
  const orbLevel = useSharedValue(0);
  const units = (fleet.data ?? []).filter((u) => u.status === 'ACTIVE');
  const today = istDateKey(new Date());
  const h = istParts(new Date()).h;

  const count = (s: FleetUnit['state'][]) => (fleet.data ?? []).filter((u) => s.includes(u.state)).length;
  const onTrip = units.filter((u) => u.state === 'ON_RENT' || u.state === 'OVERDUE');
  const overdue = units.filter((u) => u.state === 'OVERDUE');
  const service = units.filter((u) => u.serviceAlert !== 'OK').sort((a, b) => a.kmToService - b.kmToService);
  const pickups = units.filter((u) => u.nextBooking && istDateKey(new Date(u.nextBooking.pickupAt)) === today);
  const returns = onTrip.filter((u) => u.current && istDateKey(new Date(u.current.to)) <= today && u.state !== 'OVERDUE');
  const toReview = (canBookings ? badges.data?.pendingBookings : null) ?? review.data?.pages[0]?.items.length ?? 0;
  const t = month.data?.totals;
  const refresh = () => void Promise.all([fleet.refetch(), review.refetch(), badges.refetch(), canSeeMoney ? month.refetch() : null, canSeeMoney ? trend.refetch() : null]);

  return (
    <Screen backdrop="shared" inTabs refreshing={fleet.isRefetching || month.isRefetching} onRefresh={refresh}>
      <Animated.View entering={enter(0)} style={{ flexDirection: 'row', alignItems: 'center', paddingTop: space.sm }}>
        <View style={{ flex: 1, gap: 4 }}>
          <Wordmark size={12} />
          <Text variant="title">{`${h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'}${user?.name ? `, ${user.name.split(' ')[0]}` : ''}`}</Text>
          <Text tone="secondary">Your fleet and earnings, live.</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Open Paradise Assistant" onPress={() => router.push('/admin/assistant')} style={{ marginRight: -space.lg, marginVertical: -space.xl }}>
          <AssistantOrb state="idle" level={orbLevel} size={46} still />
        </Pressable>
      </Animated.View>

      {canSeeMoney ? (
        month.isLoading ? (
          <Skeleton height={190} rounded={radius.xl} />
        ) : t ? (
          <Animated.View entering={enter(1)}>
            <BeamBorder radius={radius.xl} width={2} innerStyle={{ backgroundColor: 'transparent' }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Open insights" onPress={() => router.push('/admin/insights')} style={[styles.hero, { shadowColor: c.accent, borderColor: 'transparent' }]}>
              <LinearGradient colors={c.scheme === 'dark' ? ['#2A2419', '#17140F'] : ['#FFF8EA', '#F1E5CF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
              <LinearGradient colors={['rgba(255,255,255,0.10)', 'rgba(255,255,255,0)']} start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 0.6 }} style={StyleSheet.absoluteFill} />
              <Text variant="label" tone="accent">
                {monthLabel(today.slice(0, 7))} · net earnings
              </Text>
              <CountUp value={t.netEarningsPaise} format={rupeesSigned} style={[styles.big, { color: t.netEarningsPaise < 0 ? c.danger : c.text }]} tabular numberOfLines={1} />
              <View style={{ flexDirection: 'row', gap: space.lg }}>
                <View style={{ flex: 1 }}>
                  <Text variant="caption" tone="tertiary">
                    Revenue
                  </Text>
                  <Text variant="bodyStrong" tone="accent" tabular>
                    {rupeesShort(t.rentalRevenuePaise)}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text variant="caption" tone="tertiary">
                    Expenses
                  </Text>
                  <Text variant="bodyStrong" tone="danger" tabular>
                    {rupeesShort(t.totalExpensesPaise)}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text variant="caption" tone="tertiary">
                    Bookings
                  </Text>
                  <Text variant="bodyStrong" tabular>
                    {t.bookings}
                  </Text>
                </View>
              </View>
              <View style={{ gap: 6 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text variant="caption" tone="tertiary">
                    Fleet utilization
                  </Text>
                  <Text variant="caption" weight="bold" tabular>
                    {percent(t.utilization)} · {km(t.kmDriven)} driven
                  </Text>
                </View>
                <Meter value={t.utilization} />
              </View>
            </Pressable>
            </BeamBorder>
          </Animated.View>
        ) : month.error ? (
          <ErrorState compact error={month.error} onRetry={() => void month.refetch()} />
        ) : null
      ) : null}

      {fleet.isLoading ? (
        <Skeleton height={220} rounded={radius.xl} />
      ) : fleet.error && !fleet.data ? (
        <ErrorState error={fleet.error} onRetry={() => void fleet.refetch()} />
      ) : (
        <>
          <Animated.View entering={enter(2)} style={{ gap: space.sm }}>
            <SectionHeader title={`Fleet · ${units.length} cars`} action="All cars" onAction={() => router.push('/admin/fleet')} />
            <View style={styles.tiles}>
              <StatusTile n={count(['AVAILABLE'])} label="Available" icon="checkmark-circle" color={c.success} onPress={() => router.push('/admin/fleet')} />
              <StatusTile n={count(['BOOKED'])} label="Booked" icon="calendar" color={c.accentText} onPress={() => router.push('/admin/fleet')} />
              <StatusTile n={count(['ON_RENT', 'OVERDUE'])} label="Rented" icon="navigate" color={c.info} onPress={() => router.push('/admin/fleet')} />
              <StatusTile n={count(['MAINTENANCE'])} label="Maintenance" icon="build" color={c.warning} onPress={() => router.push('/admin/services')} />
              <StatusTile n={count(['RETIRED'])} label="Inactive" icon="pause-circle" color={c.textTertiary} onPress={() => router.push('/admin/fleet')} />
              <StatusTile n={`${Math.round(units.reduce((a, u) => a + u.totalKmDriven, 0) / 100) / 10}k`} label="km on rentals" icon="speedometer" color={c.accentText} onPress={() => router.push('/admin/fleet')} />
            </View>
          </Animated.View>

          <Animated.View entering={enter(3)} style={styles.attention}>
            <Pressable accessibilityRole="button" onPress={() => router.push('/admin/bookings')} style={[styles.att, { backgroundColor: toReview ? c.accentSoft : c.surface, borderColor: c.border }]}>
              <Text variant="title" tabular>
                {toReview}
              </Text>
              <Text variant="caption" tone="secondary">
                to review
              </Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => router.push('/admin/fleet')} style={[styles.att, { backgroundColor: overdue.length ? c.dangerSoft : c.surface, borderColor: c.border }]}>
              <Text variant="title" tabular style={overdue.length ? { color: c.danger } : undefined}>
                {overdue.length}
              </Text>
              <Text variant="caption" tone="secondary">
                overdue returns
              </Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => router.push('/admin/services')} style={[styles.att, { backgroundColor: service.length ? c.warningSoft : c.surface, borderColor: c.border }]}>
              <Text variant="title" tabular>
                {service.length}
              </Text>
              <Text variant="caption" tone="secondary">
                need service
              </Text>
            </Pressable>
          </Animated.View>

          {overdue.length ? (
            <Animated.View entering={enter(4)} style={{ gap: space.sm }}>
              <SectionHeader title="Overdue returns" />
              {overdue.map((u) => (
                <CarLine key={u.unitId} u={u} tone="danger" line={`${u.current?.drivenBy ?? u.current?.customerName} · due ${u.current ? dateTime(u.current.to) : ''}`} />
              ))}
            </Animated.View>
          ) : null}

          <Animated.View entering={enter(5)} style={{ gap: space.sm }}>
            <SectionHeader title="Today" />
            {pickups.length || returns.length ? (
              <>
                {pickups.map((u) => (
                  <CarLine key={`p-${u.unitId}`} u={u} line={`Pickup ${dateTime(u.nextBooking!.pickupAt)} · ${u.nextBooking!.customerName}`} />
                ))}
                {returns.map((u) => (
                  <CarLine key={`r-${u.unitId}`} u={u} tone="warning" line={`Return ${dateTime(u.current!.to)} · ${u.current!.drivenBy ?? u.current!.customerName}`} />
                ))}
              </>
            ) : (
              <Card>
                <Text tone="secondary">No pickups or returns scheduled for today.</Text>
              </Card>
            )}
          </Animated.View>

          {canSeeMoney && trend.data ? (
            <Animated.View entering={enter(6)} style={{ gap: space.sm }}>
              <SectionHeader title="Last 12 months" action="Insights" onAction={() => router.push('/admin/insights')} />
              <Card style={{ gap: space.md }}>
                <MoneyChart points={trend.data.series.map((p) => ({ key: p.period, label: p.label.split(' ')[0]!, revenuePaise: p.revenuePaise, expensesPaise: p.expensesPaise, count: p.bookings }))} emptyText="No earnings or expenses recorded in the last 12 months yet." />
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text variant="caption" tone="tertiary">
                    Bookings per month
                  </Text>
                  <Text variant="caption" tone="secondary" tabular>
                    {trend.data.series.map((p) => p.bookings).join(' · ')}
                  </Text>
                </View>
              </Card>
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <Leader title="Most profitable" row={trend.data.mostProfitable} metric={(r) => rupeesSigned(r.netPaise)} tone="success" />
                <Leader title="Highest maintenance" row={trend.data.highestMaintenance} metric={(r) => rupeesShort(r.maintenancePaise)} tone="danger" />
              </View>
            </Animated.View>
          ) : null}

          {service.length ? (
            <Animated.View entering={enter(7)} style={{ gap: space.sm }}>
              <SectionHeader title="Service" action="All services" onAction={() => router.push('/admin/services')} />
              {service.slice(0, 5).map((u) => {
                const s = serviceStatus(u);
                return <CarLine key={`s-${u.unitId}`} u={u} tone={s.tone === 'danger' ? 'danger' : 'warning'} line={`${s.label} · at ${km(u.odometerKm)}`} />;
              })}
            </Animated.View>
          ) : null}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: radius.xl, padding: space.xl, gap: space.md, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, shadowOpacity: 0.25, shadowRadius: 24, shadowOffset: { width: 0, height: 12 }, elevation: 6 },
  big: { fontSize: 40, lineHeight: 46, fontFamily: 'PlusJakartaSans_800ExtraBold', letterSpacing: -1.2 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: { flexBasis: '31%', flexGrow: 1, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: 2 },
  attention: { flexDirection: 'row', gap: space.sm },
  att: { flex: 1, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: 2 },
  leader: { flex: 1, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: 2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md },
  dot: { width: 8, height: 8, borderRadius: 4 },
});

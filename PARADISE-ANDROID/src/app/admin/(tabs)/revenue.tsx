import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useAnalytics, useFleet } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { DateField } from '@/components/DateField';
import { EmptyState, ErrorState, Skeleton } from '@/components/Feedback';
import { Meter, MoneyChart } from '@/components/MoneyChart';
import { PressableScale } from '@/components/PressableScale';
import { Screen } from '@/components/Screen';
import { SegmentedControl } from '@/components/SegmentedControl';
import { Sheet } from '@/components/Sheet';
import { Card, Chip, SectionHeader } from '@/components/Surface';
import { Text } from '@/components/Text';
import { BRANCHES, dayLabel, expenseLabel, km, percent, presetRange, rupeesShort, rupeesSigned, rupeesWhole, todayIst, type RangePreset } from '@/lib/fleet';
import { enter } from '@/lib/motion';
import { BeamBorder } from '@/components/BeamBorder';
import { CountUp } from '@/components/CountUp';
import { useLayout } from '@/lib/layout';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { AnalyticsUnitRow } from '@shared/api-types';

type Sort = 'net' | 'revenue' | 'maintenance' | 'utilization';

function Tile({ label, value, tone, sub }: { label: string; value: string; tone?: 'accent' | 'danger' | 'success'; sub?: string }) {
  const c = useTheme();
  const { wide } = useLayout();
  return (
    <View style={[styles.tile, { backgroundColor: c.surface, borderColor: c.border }, wide && { flexBasis: '23%' }]}>
      <Text variant="caption" tone="tertiary" numberOfLines={1}>
        {label}
      </Text>
      <Text variant="heading" tone={tone ?? 'primary'} tabular numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      {sub ? (
        <Text variant="caption" tone="tertiary" numberOfLines={1}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

function UnitRow({ r, i, max }: { r: AnalyticsUnitRow; i: number; max: number }) {
  const c = useTheme();
  return (
    <Animated.View entering={enter(i)}>
      <PressableScale accessibilityRole="button" onPress={() => router.push({ pathname: '/admin/car/[id]', params: { id: r.unitId } })} scaleTo={0.98} style={[styles.row, { backgroundColor: c.surface, borderColor: c.border }]}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.sm }}>
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong" numberOfLines={1}>
              {r.name}
            </Text>
            <Text variant="caption" tone="tertiary" numberOfLines={1}>
              {r.registrationNumber ?? 'No registration'} · {r.bookings} bookings · {r.rentalDays} days · {km(r.kmDriven)}
            </Text>
          </View>
          <Text variant="bodyStrong" tone={r.netPaise < 0 ? 'danger' : 'success'} tabular>
            {rupeesSigned(r.netPaise)}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: space.md }}>
          <Text variant="caption" tone="accent" tabular style={{ flex: 1 }}>
            Revenue {rupeesShort(r.revenuePaise)}
          </Text>
          <Text variant="caption" tone="danger" tabular style={{ flex: 1 }}>
            Costs {rupeesShort(r.maintenancePaise + r.otherExpensesPaise)}
          </Text>
          <Text variant="caption" tone="secondary" tabular>
            {r.maintenanceCostPerKmPaise !== null ? `₹${(r.maintenanceCostPerKmPaise / 100).toFixed(2)}/km` : '—'}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <View style={{ flex: 1 }}>
            <Meter value={max > 0 ? r.revenuePaise / max : 0} height={5} />
          </View>
          <Text variant="caption" tone="tertiary" tabular style={{ width: 70, textAlign: 'right' }}>
            {percent(r.utilization)} used
          </Text>
        </View>
      </PressableScale>
    </Animated.View>
  );
}

/** Insights: revenue, expenses and profit for any period, car and branch, straight from the API. */
export default function AdminInsights() {
  const c = useTheme();
  const canView = useSession((s) => s.user?.permissions?.includes('reports:view') || s.user?.role === 'ADMIN');
  const fleet = useFleet();
  const [preset, setPreset] = useState<RangePreset>('month');
  const [custom, setCustom] = useState(() => presetRange('month'));
  const [city, setCity] = useState<string | undefined>();
  const [unitId, setUnitId] = useState<string | undefined>();
  const [pickCar, setPickCar] = useState(false);
  const [sort, setSort] = useState<Sort>('net');
  const range = preset === 'custom' ? custom : presetRange(preset);
  const granularity = preset === 'year' ? 'month' : preset === 'today' ? 'day' : undefined;
  const report = useAnalytics({ ...range, granularity, city, unitId }, canView);
  const d = report.data;
  const car = fleet.data?.find((u) => u.unitId === unitId);

  const byUnit = useMemo(() => {
    const rows = [...(d?.byUnit ?? [])];
    const key: Record<Sort, (r: AnalyticsUnitRow) => number> = { net: (r) => r.netPaise, revenue: (r) => r.revenuePaise, maintenance: (r) => r.maintenancePaise, utilization: (r) => r.utilization };
    return rows.sort((a, b) => key[sort](b) - key[sort](a));
  }, [d, sort]);
  const maxRevenue = Math.max(0, ...byUnit.map((r) => r.revenuePaise));
  const maxCategory = Math.max(0, ...(d?.expensesByCategory ?? []).map((x) => x.amountPaise));

  if (!canView) {
    return (
      <Screen backdrop="shared" inTabs title="Insights">
        <EmptyState icon="lock-closed-outline" title="Admins only" body="Ask an admin for the reports permission." />
      </Screen>
    );
  }

  const t = d?.totals;
  return (
    <Screen backdrop="shared" inTabs title="Insights" subtitle="Rental income excludes GST and deposits; refunds are taken off" refreshing={report.isRefetching} onRefresh={() => void report.refetch()}>
      <SegmentedControl
        options={[
          { key: 'today', label: 'Today' },
          { key: 'week', label: 'Week' },
          { key: 'month', label: 'Month' },
          { key: 'year', label: 'Year' },
          { key: 'custom', label: 'Custom' },
        ]}
        value={preset}
        onChange={setPreset}
      />
      {preset === 'custom' ? (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <DateField label="From" value={custom.from} max={custom.to} onChange={(v) => v && setCustom((r) => ({ ...r, from: v }))} />
          <DateField label="To" value={custom.to} min={custom.from} max={todayIst()} onChange={(v) => v && setCustom((r) => ({ ...r, to: v }))} />
        </View>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.lg }} style={{ marginHorizontal: -space.lg }}>
        <Chip label={car ? car.name : 'All cars'} icon="car-sport-outline" selected={Boolean(unitId)} onPress={() => setPickCar(true)} />
        <Chip label="All branches" selected={!city} onPress={() => setCity(undefined)} />
        {BRANCHES.map((b) => (
          <Chip key={b.code} label={b.label} selected={city === b.code} onPress={() => setCity(city === b.code ? undefined : b.code)} />
        ))}
      </ScrollView>

      {report.isLoading ? (
        <Skeleton height={360} rounded={radius.xl} />
      ) : report.error && !d ? (
        <ErrorState error={report.error} onRetry={() => void report.refetch()} />
      ) : d && t ? (
        <>
          <Animated.View entering={enter(0)}>
            <BeamBorder radius={radius.xl} width={2} innerStyle={{ backgroundColor: 'transparent' }}>
            <View style={[styles.hero, { borderColor: 'transparent', shadowColor: c.accent }]}>
            <LinearGradient colors={c.scheme === 'dark' ? ['#2A2419', '#141210'] : ['#FFF8EA', '#EFE2C8']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
            <LinearGradient colors={['rgba(255,255,255,0.10)', 'rgba(255,255,255,0)']} start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 0.6 }} style={StyleSheet.absoluteFill} />
            <Text variant="label" tone="accent">
              Net earnings · {range.from === range.to ? dayLabel(range.from, true) : `${dayLabel(range.from)} – ${dayLabel(range.to, true)}`}
            </Text>
            <CountUp value={t.netEarningsPaise} format={rupeesWhole} style={[styles.big, { color: t.netEarningsPaise < 0 ? c.danger : c.text }]} tabular numberOfLines={1} />
            <Text variant="small" tone="secondary">
              {rupeesWhole(t.rentalRevenuePaise)} revenue − {rupeesWhole(t.totalExpensesPaise)} expenses
            </Text>
            </View>
            </BeamBorder>
          </Animated.View>

          <Animated.View entering={enter(1)} style={styles.grid}>
            <Tile label="Rental revenue" value={rupeesShort(t.rentalRevenuePaise)} tone="accent" sub={`${rupeesShort(t.grossRentalPaise)} booked`} />
            <Tile label="Refunds" value={rupeesShort(t.refundsPaise)} sub="cancellations, adjustments" />
            <Tile label="Discounts given" value={rupeesShort(t.discountsPaise)} sub="already in prices" />
            <Tile label="Total expenses" value={rupeesShort(t.totalExpensesPaise)} tone="danger" />
            <Tile label="Routine maintenance" value={rupeesShort(t.routineMaintenancePaise)} />
            <Tile label="Repairs" value={rupeesShort(t.repairsPaise)} />
            <Tile label="Insurance & other" value={rupeesShort(t.otherExpensesPaise)} />
            <Tile label="Bookings" value={String(t.bookings)} sub={`${t.rentalDays} rental days`} />
            <Tile label="km driven" value={km(t.kmDriven)} />
            <Tile label="Utilization" value={percent(t.utilization)} sub="time cars were rented" />
          </Animated.View>

          <Animated.View entering={enter(2)}>
            <Card style={{ gap: space.md }}>
              <Text variant="bodyStrong">Revenue and expenses</Text>
              <MoneyChart points={d.series.map((p) => ({ key: p.period, label: p.label, revenuePaise: p.revenuePaise, expensesPaise: p.expensesPaise, count: p.bookings }))} />
            </Card>
          </Animated.View>

          {d.mostProfitable || d.highestMaintenance ? (
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              {d.mostProfitable ? (
                <Card style={{ flex: 1, gap: 2 }} onPress={() => router.push({ pathname: '/admin/car/[id]', params: { id: d.mostProfitable!.unitId } })}>
                  <Text variant="label" tone="secondary">
                    Most profitable
                  </Text>
                  <Text variant="bodyStrong" numberOfLines={1}>
                    {d.mostProfitable.name}
                  </Text>
                  <Text variant="heading" tone="success" tabular>
                    {rupeesSigned(d.mostProfitable.netPaise)}
                  </Text>
                </Card>
              ) : null}
              {d.highestMaintenance ? (
                <Card style={{ flex: 1, gap: 2 }} onPress={() => router.push({ pathname: '/admin/car/[id]', params: { id: d.highestMaintenance!.unitId } })}>
                  <Text variant="label" tone="secondary">
                    Highest maintenance
                  </Text>
                  <Text variant="bodyStrong" numberOfLines={1}>
                    {d.highestMaintenance.name}
                  </Text>
                  <Text variant="heading" tone="danger" tabular>
                    {rupeesShort(d.highestMaintenance.maintenancePaise)}
                  </Text>
                </Card>
              ) : null}
            </View>
          ) : null}

          {d.expensesByCategory.length ? (
            <Card style={{ gap: space.sm }}>
              <Text variant="bodyStrong">Where the money went</Text>
              {d.expensesByCategory.map((x) => (
                <View key={`${x.kind}-${x.category}`} style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text variant="small">
                      {expenseLabel(x.category)}
                      {x.kind === 'service' ? ' (service)' : ''}
                    </Text>
                    <Text variant="small" weight="bold" tabular>
                      {rupeesWhole(x.amountPaise)}
                    </Text>
                  </View>
                  <Meter value={maxCategory ? x.amountPaise / maxCategory : 0} color={c.danger} height={5} />
                </View>
              ))}
            </Card>
          ) : null}

          <View style={{ gap: space.sm }}>
            <SectionHeader title={`By car · ${byUnit.length}`} />
            <SegmentedControl
              options={[
                { key: 'net', label: 'Net' },
                { key: 'revenue', label: 'Revenue' },
                { key: 'maintenance', label: 'Costs' },
                { key: 'utilization', label: 'Use' },
              ]}
              value={sort}
              onChange={setSort}
            />
            {byUnit.length ? (
              byUnit.map((r, i) => <UnitRow key={r.unitId} r={r} i={i} max={maxRevenue} />)
            ) : (
              <Text tone="secondary">{city ? 'No car has this branch yet. Set each car’s branch in Edit car.' : 'No cars match.'}</Text>
            )}
          </View>
        </>
      ) : null}

      <Sheet visible={pickCar} onClose={() => setPickCar(false)} title="Show one car">
        <Chip
          label="All cars"
          selected={!unitId}
          onPress={() => {
            setUnitId(undefined);
            setPickCar(false);
          }}
        />
        {(fleet.data ?? []).map((u) => (
          <PressableScale
            key={u.unitId}
            accessibilityRole="button"
            onPress={() => {
              setUnitId(u.unitId);
              setPickCar(false);
            }}
            scaleTo={0.98}
            style={[styles.pick, { backgroundColor: unitId === u.unitId ? c.accentSoft : c.surfaceRaised, borderColor: c.border }]}
          >
            <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
              {u.name}
            </Text>
            <Text variant="small" tone="secondary">
              {u.registrationNumber ?? '—'}
            </Text>
          </PressableScale>
        ))}
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: radius.xl, padding: space.xl, gap: 6, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, shadowOpacity: 0.22, shadowRadius: 22, shadowOffset: { width: 0, height: 10 }, elevation: 5 },
  big: { fontSize: 40, lineHeight: 46, fontFamily: 'PlusJakartaSans_800ExtraBold', letterSpacing: -1.2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: { flexBasis: '48%', flexGrow: 1, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: 2 },
  row: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: space.sm },
  pick: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, padding: space.md },
});

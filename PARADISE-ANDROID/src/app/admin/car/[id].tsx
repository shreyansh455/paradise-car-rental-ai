import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { Extrapolation, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { errorMessage } from '@/api/client';
import { useAddExpense, useMaintenance, useRecordService, useUnit, useUpdateUnit, useVoidEntry, type PickedFile } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { AuthImage } from '@/components/AuthImage';
import { Button, IconButton } from '@/components/Button';
import { DateField } from '@/components/DateField';
import { ErrorState, Skeleton, toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { PressableScale } from '@/components/PressableScale';
import { ServiceBar } from '@/components/ServiceBar';
import { Sheet } from '@/components/Sheet';
import { Card, Chip, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { dateTime, longDate, rupees } from '@/lib/format';
import { BRANCHES, branchLabel, EXPENSE_CATEGORIES, expenseLabel, FLEET_STATE, km, monthLabel, rupeesShort, rupeesSigned, rupeesWhole, SERVICE_TYPES, serviceTypeLabel, todayIst } from '@/lib/fleet';
import { interact, type Interaction } from '@/lib/feedback';
import { enter } from '@/lib/motion';
import { choosePhoto } from '@/lib/pickPhoto';
import { STATUS } from '@/lib/status';
import { MAX_CONTENT, useLayout } from '@/lib/layout';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { ExpenseCategory, FleetUnitDetail, OdometerReading, ServiceType, UnitBookingHistory } from '@shared/api-types';

type Tab = 'trips' | 'services' | 'expenses' | 'months' | 'odometer';
type SheetKind = 'service' | 'expense' | 'edit' | 'maintenance' | 'void' | null;

const digits = (t: string) => t.replace(/\D/g, '');
const paise = (rupeesText: string | undefined) => Math.round(Number(rupeesText || 0) * 100);

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'accent' | 'danger' | 'success' }) {
  const c = useTheme();
  const { wide } = useLayout();
  return (
    <View style={[styles.stat, { backgroundColor: c.surface, borderColor: c.border }, wide && { flexBasis: '23%' }]}>
      <Text variant="caption" tone="tertiary" numberOfLines={1}>
        {label}
      </Text>
      <Text variant="heading" tone={tone ?? 'primary'} tabular numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </View>
  );
}

function TripRow({ t }: { t: UnitBookingHistory }) {
  const c = useTheme();
  const s = STATUS[t.status];
  return (
    <PressableScale
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/staff/booking/[id]', params: { id: t.bookingId } })}
      scaleTo={0.98}
      style={[styles.row, { backgroundColor: c.surface, borderColor: c.border }]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
          {t.drivenBy ?? t.customerName}
        </Text>
        <Pill label={s.label} tone={s.tone} />
      </View>
      <Text variant="caption" tone="tertiary">
        {t.reference} · {dateTime(t.pickupAt)} → {dateTime(t.dropAt)} · {t.rentalDays} {t.rentalDays === 1 ? 'day' : 'days'}
      </Text>
      {t.drivenBy && t.drivenBy !== t.customerName ? (
        <Text variant="caption" tone="secondary">
          Booked by {t.customerName}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: space.md, marginTop: 2 }}>
        <View style={{ flex: 1 }}>
          <Text variant="caption" tone="tertiary">
            Out → In
          </Text>
          <Text variant="small" weight="semibold" tabular>
            {t.odometerOutKm !== null ? km(t.odometerOutKm) : '—'} → {t.odometerInKm !== null ? km(t.odometerInKm) : '—'}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text variant="caption" tone="tertiary">
            Driven
          </Text>
          <Text variant="small" weight="bold" tabular>
            {t.kmDriven !== null ? km(t.kmDriven) : '—'}
          </Text>
        </View>
        {t.earnedPaise !== null ? (
          <View style={{ alignItems: 'flex-end' }}>
            <Text variant="caption" tone="tertiary">
              Earned
            </Text>
            <Text variant="small" weight="bold" tone="accent" tabular>
              {rupeesWhole(t.earnedPaise)}
            </Text>
          </View>
        ) : null}
      </View>
      {t.photoCount ? (
        <Text variant="caption" tone="tertiary">
          <Ionicons name="images-outline" size={12} /> {t.photoCount} condition {t.photoCount === 1 ? 'photo' : 'photos'}
        </Text>
      ) : null}
    </PressableScale>
  );
}

function Months({ u }: { u: FleetUnitDetail }) {
  const c = useTheme();
  const max = Math.max(1, ...u.months.map((m) => Math.max(m.revenuePaise ?? m.trips, m.expensesPaise ?? 0)));
  return (
    <Card style={{ gap: space.md }}>
      {u.months.map((m) => (
        <View key={m.month} style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.sm }}>
            <Text variant="small" weight="semibold" style={{ width: 74 }}>
              {monthLabel(m.month)}
            </Text>
            <Text variant="caption" tone="tertiary" style={{ flex: 1 }}>
              {m.trips} {m.trips === 1 ? 'trip' : 'trips'} · {km(m.kmDriven)}
            </Text>
            {m.netPaise !== null ? (
              <Text variant="small" weight="bold" tone={m.netPaise < 0 ? 'danger' : 'primary'} tabular>
                {rupeesSigned(m.netPaise)}
              </Text>
            ) : null}
          </View>
          <View style={[styles.track, { backgroundColor: c.surfaceSunken }]}>
            <View style={[styles.fill, { width: `${Math.max((m.revenuePaise ?? m.trips) ? 3 : 0, Math.round(((m.revenuePaise ?? m.trips) / max) * 100))}%`, backgroundColor: c.accent }]} />
          </View>
          {m.expensesPaise ? (
            <View style={[styles.track, { backgroundColor: c.surfaceSunken, height: 4 }]}>
              <View style={[styles.fill, { width: `${Math.max(3, Math.round((m.expensesPaise / max) * 100))}%`, backgroundColor: c.danger, opacity: 0.75 }]} />
            </View>
          ) : null}
        </View>
      ))}
      {u.months[0]?.revenuePaise !== null ? (
        <View style={{ flexDirection: 'row', gap: space.lg }}>
          <Legend color={c.accent} label="Revenue" />
          <Legend color={c.danger} label="Expenses" />
          <Text variant="caption" tone="tertiary" style={{ flex: 1, textAlign: 'right' }}>
            Right: net
          </Text>
        </View>
      ) : null}
    </Card>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: color }} />
      <Text variant="caption" tone="secondary">
        {label}
      </Text>
    </View>
  );
}

/** Receipt photo preview (PDF receipts uploaded on the web show as "attached"; open them in the web admin). */
function Receipt({ path }: { path: string }) {
  const c = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Ionicons name="document-attach-outline" size={14} color={c.accentText} />
        <Text variant="caption" tone="accent" weight="bold">
          Receipt attached
        </Text>
      </View>
      <AuthImage path={path} style={styles.receipt} />
    </View>
  );
}

const READING_LABEL: Record<OdometerReading['kind'], string> = { PICKUP: 'Pickup', RETURN: 'Return', SERVICE: 'Service', CORRECTION: 'Correction', MANUAL: 'Entered' };

export default function AdminCar() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const isAdmin = useSession((s) => s.user?.role === 'ADMIN');
  const q = useUnit(id);
  const update = useUpdateUnit(id);
  const service = useRecordService(id);
  const expense = useAddExpense(id);
  const voidEntry = useVoidEntry(id);
  const maintenance = useMaintenance(id);
  const [tab, setTab] = useState<Tab>('trips');
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [receipt, setReceipt] = useState<PickedFile | null>(null);
  const [voidTarget, setVoidTarget] = useState<{ kind: 'services' | 'expenses'; id: string; title: string } | null>(null);
  const set = (k: string) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const u = q.data;
  const money = u?.revenueTotalPaise !== null && u?.revenueTotalPaise !== undefined;
  // Parallax: the photo scrolls at half speed, zooms in gently and fades as the page moves over it.
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.set(e.contentOffset.y);
  });
  const photoStyle = useAnimatedStyle(() => {
    const y = scrollY.value;
    return {
      opacity: interpolate(y, [0, 200], [1, 0.35], Extrapolation.CLAMP),
      transform: [{ translateY: y > 0 ? y * 0.5 : y }, { scale: interpolate(y, [-120, 0, 200], [1.25, 1, 1.08], Extrapolation.CLAMP) }],
    };
  });

  const open = (kind: SheetKind) => {
    if (!u) return;
    setReceipt(null);
    if (kind === 'service') setForm({ type: 'ROUTINE', odometer: String(u.odometerKm), date: todayIst(), cost: '', extra: '', parts: '', centre: '', nextKm: '', nextOn: '', note: '' });
    if (kind === 'expense') setForm({ category: 'INSURANCE', amount: '', date: todayIst(), vendor: '', description: '' });
    if (kind === 'edit') setForm({ reg: u.registrationNumber ?? '', color: u.color ?? '', branch: u.homeCity ?? '', interval: String(u.serviceIntervalKm), notes: u.notes ?? '', odometer: String(u.odometerKm), reason: '' });
    if (kind === 'maintenance') setForm({ until: '', note: '' });
    if (kind === 'void') setForm({ reason: '' });
    setSheet(kind);
  };

  const run = async (fn: () => Promise<unknown>, success: string, feel: Interaction = 'saved') => {
    try {
      await fn();
      interact(feel);
      toast(success, 'success');
      setSheet(null);
    } catch (err) {
      interact('actionFailed');
      toast(errorMessage(err), 'error');
    }
  };

  const attachReceipt = async () => {
    const f = await choosePhoto('Invoice or receipt', 'receipt');
    if (f) setReceipt(f);
  };

  const saveService = () =>
    run(
      () =>
        service.mutateAsync({
          body: {
            serviceType: form.type as ServiceType,
            odometerKm: Number(form.odometer),
            servicedOn: form.date!,
            costPaise: paise(form.cost),
            additionalCostPaise: paise(form.extra),
            partsReplaced: form.parts?.trim() || undefined,
            serviceCentre: form.centre?.trim() || undefined,
            nextDueKm: form.nextKm ? Number(form.nextKm) : undefined,
            nextDueOn: form.nextOn || undefined,
            note: form.note?.trim() || undefined,
          },
          receipt: receipt ?? undefined,
        }),
      'Service recorded',
      'serviceSaved',
    );

  const saveExpense = () =>
    run(
      () => expense.mutateAsync({ body: { category: form.category as ExpenseCategory, amountPaise: paise(form.amount), spentOn: form.date!, vendor: form.vendor?.trim() || undefined, description: form.description?.trim() || undefined }, receipt: receipt ?? undefined }),
      'Expense added',
      'expenseSaved',
    );

  const saveEdit = (extra?: { status: 'ACTIVE' | 'RETIRED' }) => {
    if (!u) return;
    const odometerChanged = Number(form.odometer) !== u.odometerKm;
    return run(
      () =>
        update.mutateAsync({
          registrationNumber: form.reg?.trim() ? form.reg.trim() : null,
          color: form.color?.trim() || null,
          notes: form.notes?.trim() || null,
          homeCity: form.branch || null,
          serviceIntervalKm: Number(form.interval) || u.serviceIntervalKm,
          ...(odometerChanged ? { odometerKm: Number(form.odometer), odometerReason: form.reason?.trim() || undefined } : {}),
          ...extra,
        }),
      extra?.status === 'RETIRED' ? 'Car marked inactive' : extra?.status === 'ACTIVE' ? 'Car back in service' : 'Saved',
      extra?.status === 'RETIRED' ? 'adminDanger' : 'saved',
    );
  };

  const saveMaintenance = () =>
    run(
      () =>
        maintenance.block.mutateAsync({
          from: new Date(Date.now() - 60_000).toISOString(),
          // Blocked until the end of the chosen day, India time.
          to: new Date(Date.parse(`${form.until}T23:59:00+05:30`)).toISOString(),
          note: form.note?.trim() || 'Under maintenance',
        }),
      'Car marked under maintenance. It cannot be booked until then.',
    );

  const release = (allocationId: string) => run(() => maintenance.release.mutateAsync(allocationId), 'Back in service: the car can be booked again.');

  const saveVoid = () => voidTarget && run(() => voidEntry.mutateAsync({ kind: voidTarget.kind, entryId: voidTarget.id, reason: form.reason!.trim() }), 'Entry voided. It stays on record but no longer counts.', 'adminDanger');

  if (q.error && !u) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top }}>
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </View>
    );
  }

  const st = u ? FLEET_STATE[u.state] : null;
  const odometerChanged = u ? Number(form.odometer) !== u.odometerKm : false;
  const tabs: { key: Tab; label: string }[] = u
    ? [
        { key: 'trips', label: `Bookings · ${u.bookings.length}` },
        { key: 'services', label: `Services · ${u.services.length}` },
        ...(money ? [{ key: 'expenses' as Tab, label: `Expenses · ${u.expenses.length}` }] : []),
        { key: 'months', label: money ? 'Revenue' : 'By month' },
        { key: 'odometer', label: 'Odometer' },
      ]
    : [];

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ paddingBottom: insets.bottom + space.huge }} showsVerticalScrollIndicator={false}>
        <View style={{ height: 230, backgroundColor: c.surfaceSunken }}>
          {u?.imageUrl ? (
            <Animated.View style={[StyleSheet.absoluteFill, photoStyle]}>
              <Image source={u.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={250} cachePolicy="memory-disk" />
            </Animated.View>
          ) : null}
          <LinearGradient colors={['rgba(0,0,0,0.55)', 'transparent', c.bg]} locations={[0, 0.4, 1]} style={StyleSheet.absoluteFill} />
          <View style={[styles.top, { top: insets.top + space.sm }]}>
            <IconButton icon="chevron-back" label="Go back" tone="glass" onPress={() => router.back()} />
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              {u ? <IconButton icon="sparkles-outline" label="Ask the assistant about this car" tone="glass" onPress={() => router.push({ pathname: '/admin/assistant', params: { unitId: u.unitId } })} /> : null}
              {u ? <IconButton icon="create-outline" label="Edit car" tone="glass" onPress={() => open('edit')} /> : null}
            </View>
          </View>
        </View>

        <View style={{ paddingHorizontal: space.lg, gap: space.lg, marginTop: -space.xxl, width: '100%', maxWidth: MAX_CONTENT, alignSelf: 'center' }}>
          {u && st ? (
            <Animated.View entering={enter(0)} style={{ gap: space.xs }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
                <Text variant="label" tone="accent">
                  {u.brand}
                </Text>
                <Pill label={st.label} tone={st.tone} />
                {u.homeCity ? <Pill label={branchLabel(u.homeCity)} tone="neutral" icon="location-outline" /> : null}
              </View>
              <Text variant="title">{u.name}</Text>
              <Text variant="bodyStrong" tone={u.registrationNumber ? 'secondary' : 'warning'}>
                {u.registrationNumber ?? 'No registration number yet: tap edit to add it'}
                {u.color ? ` · ${u.color}` : ''}
              </Text>
            </Animated.View>
          ) : (
            <Skeleton height={70} />
          )}

          {u ? (
            <>
              <Animated.View entering={enter(1)} style={styles.grid}>
                <Stat label="Odometer" value={km(u.odometerKm)} />
                <Stat label="Driven on rentals" value={km(u.totalKmDriven)} />
                <Stat label="Completed bookings" value={String(u.completedBookings)} />
                <Stat label="Rental days" value={String(u.rentalDays)} />
                {money ? (
                  <>
                    <Stat label="Revenue (lifetime)" value={rupeesShort(u.revenueTotalPaise!)} tone="accent" />
                    <Stat label="Expenses (lifetime)" value={rupeesShort(u.expensesTotalPaise ?? 0)} />
                    <Stat label="Net earnings" value={rupeesSigned(u.netEarningsPaise ?? 0)} tone={(u.netEarningsPaise ?? 0) < 0 ? 'danger' : 'success'} />
                    <Stat label="Maintenance per km" value={u.maintenanceCostPerKmPaise !== null ? `₹${(u.maintenanceCostPerKmPaise / 100).toFixed(2)}` : '—'} />
                  </>
                ) : null}
              </Animated.View>

              {u.current ? (
                <Card
                  onPress={u.current.bookingId ? () => router.push({ pathname: '/staff/booking/[id]', params: { id: u.current!.bookingId! } }) : undefined}
                  style={{ gap: 4, borderColor: u.state === 'OVERDUE' ? c.danger : u.state === 'MAINTENANCE' ? c.warning : c.border }}
                >
                  <Text variant="label" tone="secondary">
                    {u.state === 'MAINTENANCE' ? 'Under maintenance · cannot be booked' : 'Out now'}
                  </Text>
                  <Text variant="bodyStrong">{u.state === 'MAINTENANCE' ? (u.current.note ?? 'Maintenance block') : `${u.current.drivenBy ?? u.current.customerName} · ${u.current.reference}`}</Text>
                  <Text variant="small" tone={u.state === 'OVERDUE' ? 'danger' : 'secondary'}>
                    {dateTime(u.current.from)} → {dateTime(u.current.to)}
                    {u.state === 'OVERDUE' ? ' · overdue' : ''}
                  </Text>
                  {u.state === 'MAINTENANCE' && u.current.allocationId ? (
                    <Button label="Back in service now" icon="checkmark-circle-outline" variant="secondary" size="md" loading={maintenance.release.isPending} onPress={() => void release(u.current!.allocationId!)} />
                  ) : null}
                </Card>
              ) : u.nextBooking ? (
                <Card onPress={() => router.push({ pathname: '/staff/booking/[id]', params: { id: u.nextBooking!.bookingId } })} style={{ gap: 4 }}>
                  <Text variant="label" tone="secondary">
                    Next booking
                  </Text>
                  <Text variant="bodyStrong">
                    {u.nextBooking.customerName} · {u.nextBooking.reference}
                  </Text>
                  <Text variant="small" tone="secondary">
                    Pickup {dateTime(u.nextBooking.pickupAt)}
                  </Text>
                </Card>
              ) : null}
              {u.maintenance.filter((m) => m.id !== u.current?.allocationId).map((m) => (
                <Card key={m.id} style={{ gap: 4 }}>
                  <Text variant="label" tone="secondary">
                    Planned maintenance
                  </Text>
                  <Text variant="bodyStrong">{m.note ?? 'Maintenance'}</Text>
                  <Text variant="small" tone="secondary">
                    {dateTime(m.from)} → {dateTime(m.to)}
                  </Text>
                  <Button label="Cancel this block" variant="ghost" size="sm" onPress={() => void release(m.id)} />
                </Card>
              ))}

              <Card style={{ gap: space.md }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                  <Ionicons name="construct-outline" size={18} color={c.accentText} />
                  <Text variant="bodyStrong" style={{ flex: 1 }}>
                    Service
                  </Text>
                  <Text variant="caption" tone="tertiary">
                    every {km(u.serviceIntervalKm)}
                  </Text>
                </View>
                {u.status === 'ACTIVE' ? <ServiceBar u={u} /> : null}
                <Text variant="small" tone="secondary">
                  {u.lastServiceKm !== null
                    ? `Last service at ${km(u.lastServiceKm)}${u.lastServiceOn ? ` on ${longDate(u.lastServiceOn)}` : ''}. Next due at ${km(u.nextServiceDueKm)}${u.nextServiceDueOn ? ` or by ${longDate(u.nextServiceDueOn)}` : ''}.`
                    : 'No service recorded yet. Record the last service so reminders are accurate.'}
                </Text>
                <View style={{ flexDirection: 'row', gap: space.sm }}>
                  <View style={{ flex: 1 }}>
                    <Button label="Record service" icon="add-circle-outline" variant="secondary" size="md" onPress={() => open('service')} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Button label="Add expense" icon="receipt-outline" variant="secondary" size="md" onPress={() => open('expense')} />
                  </View>
                </View>
                {u.status === 'ACTIVE' && u.state !== 'MAINTENANCE' && u.state !== 'ON_RENT' && u.state !== 'OVERDUE' ? (
                  <Button label="Mark under maintenance" icon="build-outline" variant="ghost" size="md" onPress={() => open('maintenance')} />
                ) : null}
              </Card>

              {u.notes ? (
                <Card style={{ gap: 4 }}>
                  <Text variant="label" tone="secondary">
                    Notes
                  </Text>
                  <Text variant="small">{u.notes}</Text>
                </Card>
              ) : null}

              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.lg }} style={{ marginHorizontal: -space.lg }}>
                {tabs.map((t) => (
                  <Chip key={t.key} label={t.label} selected={tab === t.key} onPress={() => setTab(t.key)} />
                ))}
              </ScrollView>

              {tab === 'trips' ? (
                u.bookings.length ? (
                  u.bookings.map((t) => <TripRow key={t.bookingId} t={t} />)
                ) : (
                  <Text tone="secondary" align="center">
                    No bookings for this car yet.
                  </Text>
                )
              ) : tab === 'months' ? (
                <Months u={u} />
              ) : tab === 'services' ? (
                u.services.length ? (
                  u.services.map((s) => (
                    <View key={s.id} style={[styles.row, { backgroundColor: c.surface, borderColor: c.border, opacity: s.voided ? 0.55 : 1 }]}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm, alignItems: 'center' }}>
                        <Text variant="bodyStrong" style={{ flex: 1 }}>
                          {serviceTypeLabel(s.serviceType)} · {longDate(s.servicedOn)}
                        </Text>
                        {s.voided ? <Pill label="Voided" tone="neutral" /> : null}
                        <Text variant="bodyStrong" tabular>
                          {km(s.odometerKm)}
                        </Text>
                      </View>
                      {s.serviceCentre ? (
                        <Text variant="small" tone="secondary">
                          {s.serviceCentre}
                        </Text>
                      ) : null}
                      {s.partsReplaced ? (
                        <Text variant="small" tone="secondary">
                          Parts: {s.partsReplaced}
                        </Text>
                      ) : null}
                      {s.note ? (
                        <Text variant="small" tone="secondary">
                          {s.note}
                        </Text>
                      ) : null}
                      <Text variant="small" weight="semibold">
                        {rupees(s.costPaise)}
                        {s.additionalCostPaise ? ` + ${rupees(s.additionalCostPaise)} extra` : ''}
                        {s.nextDueKm || s.nextDueOn ? ` · next at ${s.nextDueKm ? km(s.nextDueKm) : ''}${s.nextDueKm && s.nextDueOn ? ' / ' : ''}${s.nextDueOn ? longDate(s.nextDueOn) : ''}` : ''}
                      </Text>
                      {s.voidReason ? (
                        <Text variant="caption" tone="tertiary">
                          Voided: {s.voidReason}
                        </Text>
                      ) : null}
                      {s.receiptPath ? <Receipt path={s.receiptPath} /> : null}
                      {isAdmin && !s.voided ? (
                        <Button label="Void entry" variant="ghost" size="sm" onPress={() => { setVoidTarget({ kind: 'services', id: s.id, title: `${serviceTypeLabel(s.serviceType)} on ${longDate(s.servicedOn)}` }); open('void'); }} />
                      ) : null}
                    </View>
                  ))
                ) : (
                  <Text tone="secondary" align="center">
                    No services recorded yet.
                  </Text>
                )
              ) : tab === 'expenses' ? (
                u.expenses.length ? (
                  u.expenses.map((e) => (
                    <View key={e.id} style={[styles.row, { backgroundColor: c.surface, borderColor: c.border, opacity: e.voided ? 0.55 : 1 }]}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm, alignItems: 'center' }}>
                        <Text variant="bodyStrong" style={{ flex: 1 }}>
                          {expenseLabel(e.category)} · {longDate(e.spentOn)}
                        </Text>
                        {e.voided ? <Pill label="Voided" tone="neutral" /> : null}
                        <Text variant="bodyStrong" tabular>
                          {rupees(e.amountPaise)}
                        </Text>
                      </View>
                      {e.vendor || e.description ? (
                        <Text variant="small" tone="secondary">
                          {[e.vendor, e.description].filter(Boolean).join(' · ')}
                        </Text>
                      ) : null}
                      {e.voidReason ? (
                        <Text variant="caption" tone="tertiary">
                          Voided: {e.voidReason}
                        </Text>
                      ) : null}
                      {e.receiptPath ? <Receipt path={e.receiptPath} /> : null}
                      {isAdmin && !e.voided ? (
                        <Button label="Void entry" variant="ghost" size="sm" onPress={() => { setVoidTarget({ kind: 'expenses', id: e.id, title: `${expenseLabel(e.category)} on ${longDate(e.spentOn)}` }); open('void'); }} />
                      ) : null}
                    </View>
                  ))
                ) : (
                  <Text tone="secondary" align="center">
                    No other expenses yet. Add insurance, road tax, permits, fuel or cleaning here.
                  </Text>
                )
              ) : u.odometer.length ? (
                <Card style={{ gap: space.md }}>
                  {u.odometer.map((r) => (
                    <View key={r.id} style={{ flexDirection: 'row', gap: space.md, alignItems: 'flex-start' }}>
                      <View style={[styles.dot, { backgroundColor: r.kind === 'CORRECTION' ? c.warning : r.kind === 'SERVICE' ? c.info : c.accent }]} />
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text variant="small" weight="semibold">
                          {READING_LABEL[r.kind]}
                          {r.bookingReference ? ` · ${r.bookingReference}` : ''}
                        </Text>
                        <Text variant="caption" tone="tertiary">
                          {dateTime(r.recordedAt)}
                          {r.recordedBy ? ` · ${r.recordedBy}` : ''}
                        </Text>
                        {r.reason ? (
                          <Text variant="caption" tone="secondary">
                            {r.reason}
                          </Text>
                        ) : null}
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text variant="small" weight="bold" tabular>
                          {km(r.readingKm)}
                        </Text>
                        {r.kind === 'CORRECTION' && r.previousKm !== null ? (
                          <Text variant="caption" tone="tertiary" tabular style={{ textDecorationLine: 'line-through' }}>
                            {km(r.previousKm)}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                  ))}
                </Card>
              ) : (
                <Text tone="secondary" align="center">
                  No readings yet. They are recorded at every pickup, return and service.
                </Text>
              )}
            </>
          ) : (
            <Skeleton height={300} rounded={radius.lg} />
          )}
        </View>
      </Animated.ScrollView>

      <Sheet visible={sheet === 'service'} onClose={() => setSheet(null)} title="Record a service" subtitle="The newest service sets when the next one is due.">
        <View style={styles.chips}>
          {SERVICE_TYPES.map((t) => (
            <Chip key={t.key} label={t.label} selected={form.type === t.key} onPress={() => set('type')(t.key)} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}>
            <Field label="Odometer (km)" icon="speedometer-outline" value={form.odometer ?? ''} onChangeText={(t) => set('odometer')(digits(t))} keyboardType="number-pad" />
          </View>
          <DateField label="Service date" value={form.date ?? null} onChange={(d) => set('date')(d ?? '')} max={todayIst()} />
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}>
            <Field label="Service cost (₹)" icon="cash-outline" value={form.cost ?? ''} onChangeText={(t) => set('cost')(digits(t))} keyboardType="number-pad" placeholder="0" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Other costs (₹)" value={form.extra ?? ''} onChangeText={(t) => set('extra')(digits(t))} keyboardType="number-pad" placeholder="0" />
          </View>
        </View>
        <Field label="Parts replaced" value={form.parts ?? ''} onChangeText={set('parts')} placeholder="Oil filter, brake pads…" />
        <Field label="Service centre / mechanic" icon="business-outline" value={form.centre ?? ''} onChangeText={set('centre')} placeholder="e.g. Maruti Arena, Durg" />
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}>
            <Field label="Next due at (km)" value={form.nextKm ?? ''} onChangeText={(t) => set('nextKm')(digits(t))} keyboardType="number-pad" placeholder={u ? String(Number(form.odometer || u.odometerKm) + u.serviceIntervalKm) : ''} />
          </View>
          <DateField label="Next due by" value={form.nextOn || null} onChange={(d) => set('nextOn')(d ?? '')} min={form.date} optional placeholder="Optional" />
        </View>
        <Field label="Notes" value={form.note ?? ''} onChangeText={set('note')} placeholder="What was done" />
        <Button label={receipt ? 'Receipt attached · change' : 'Attach invoice / receipt'} icon={receipt ? 'checkmark-circle' : 'camera-outline'} variant="secondary" size="md" onPress={() => void attachReceipt()} />
        <Button label="Save service" loading={service.isPending} disabled={!form.odometer || !form.date} onPress={() => void saveService()} />
      </Sheet>

      <Sheet visible={sheet === 'expense'} onClose={() => setSheet(null)} title="Add an expense" subtitle="Counts against this car's net earnings.">
        <View style={styles.chips}>
          {EXPENSE_CATEGORIES.map((e) => (
            <Chip key={e.key} label={e.label} selected={form.category === e.key} onPress={() => set('category')(e.key)} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}>
            <Field label="Amount (₹)" icon="cash-outline" value={form.amount ?? ''} onChangeText={(t) => set('amount')(digits(t))} keyboardType="number-pad" />
          </View>
          <DateField label="Date" value={form.date ?? null} onChange={(d) => set('date')(d ?? '')} max={todayIst()} />
        </View>
        <Field label="Paid to" icon="business-outline" value={form.vendor ?? ''} onChangeText={set('vendor')} placeholder="e.g. ICICI Lombard" />
        <Field label="Details" value={form.description ?? ''} onChangeText={set('description')} placeholder="Policy number, period…" />
        <Button label={receipt ? 'Receipt attached · change' : 'Attach receipt'} icon={receipt ? 'checkmark-circle' : 'camera-outline'} variant="secondary" size="md" onPress={() => void attachReceipt()} />
        <Button label="Save expense" loading={expense.isPending} disabled={paise(form.amount) < 100 || !form.date} onPress={() => void saveExpense()} />
      </Sheet>

      <Sheet visible={sheet === 'maintenance'} onClose={() => setSheet(null)} title="Under maintenance" subtitle="The car is blocked from now until the end of the chosen day. No bookings can be made for that time.">
        <DateField label="Back in service after" value={form.until || null} onChange={(d) => set('until')(d ?? '')} min={todayIst()} />
        <Field label="Reason" value={form.note ?? ''} onChangeText={set('note')} placeholder="e.g. Clutch work at Sahu Motors" />
        <Button label="Mark under maintenance" loading={maintenance.block.isPending} disabled={!form.until || (form.note ?? '').trim().length < 3} onPress={() => void saveMaintenance()} />
      </Sheet>

      <Sheet visible={sheet === 'void'} onClose={() => setSheet(null)} title="Void this entry?" subtitle={voidTarget ? `${voidTarget.title}. It stays on record, marked void, and stops counting in totals.` : undefined}>
        <Field label="Why" value={form.reason ?? ''} onChangeText={set('reason')} placeholder="e.g. Entered twice" />
        <Button label="Void entry" variant="danger" loading={voidEntry.isPending} disabled={(form.reason ?? '').trim().length < 5} onPress={() => void saveVoid()} />
      </Sheet>

      <Sheet visible={sheet === 'edit'} onClose={() => setSheet(null)} title="Edit car" subtitle={u?.name}>
        <Field label="Registration number" icon="document-text-outline" value={form.reg ?? ''} onChangeText={set('reg')} placeholder="CG 07 AB 1234" autoCapitalize="characters" />
        <Field label="Colour" icon="color-palette-outline" value={form.color ?? ''} onChangeText={set('color')} placeholder="e.g. Black" />
        <Text variant="label" tone="secondary">
          Branch
        </Text>
        <View style={styles.chips}>
          {BRANCHES.map((b) => (
            <Chip key={b.code} label={b.label} selected={form.branch === b.code} onPress={() => set('branch')(form.branch === b.code ? '' : b.code)} />
          ))}
        </View>
        <Field label="Service every (km)" icon="construct-outline" value={form.interval ?? ''} onChangeText={(t) => set('interval')(digits(t))} keyboardType="number-pad" />
        <Field
          label="Odometer (km)"
          icon="speedometer-outline"
          value={form.odometer ?? ''}
          onChangeText={(t) => set('odometer')(digits(t))}
          keyboardType="number-pad"
          hint={u && u.odometerKm > 0 ? 'Changing it is a correction: a reason is required, and only an admin can lower it. The old value stays in history.' : 'Enter the car’s current reading.'}
        />
        {odometerChanged && u && u.odometerKm > 0 ? <Field label="Reason for the correction" value={form.reason ?? ''} onChangeText={set('reason')} placeholder="e.g. Meter replaced at the dealer" /> : null}
        <Field label="Notes" value={form.notes ?? ''} onChangeText={set('notes')} placeholder="Known issues, documents…" multiline />
        <Button label="Save changes" loading={update.isPending} disabled={odometerChanged && !!u && u.odometerKm > 0 && (form.reason ?? '').trim().length < 10} onPress={() => void saveEdit()} />
        {u?.status === 'ACTIVE' ? (
          <Button label="Mark inactive (stop renting)" variant="danger" onPress={() => void saveEdit({ status: 'RETIRED' })} />
        ) : u ? (
          <Button label="Put back in service" variant="secondary" onPress={() => void saveEdit({ status: 'ACTIVE' })} />
        ) : null}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { position: 'absolute', left: space.lg, right: space.lg, flexDirection: 'row', justifyContent: 'space-between' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  stat: { flexBasis: '48%', flexGrow: 1, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: 2 },
  row: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: 4 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 4 },
  receipt: { height: 120, borderRadius: radius.md, marginTop: space.xs },
});

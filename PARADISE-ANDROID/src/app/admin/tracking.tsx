import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Linking, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeInDown, runOnJS, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFleetTracking, useTrackerLink, useTrackingHistory } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { Button, IconButton } from '@/components/Button';
import { EmptyState, ErrorState, Skeleton, toast } from '@/components/Feedback';
import { FleetMapView, type FleetMapHandle, type MapPin } from '@/components/fleet-map/FleetMapView';
import { PressableScale } from '@/components/PressableScale';
import { Chip, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { interact } from '@/lib/feedback';
import { useReduceMotion } from '@/lib/accessibility';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { ago, dayIst, historyShapes, matches, moving, rangeFor, type Filter } from '@/lib/tracking';
import type { FleetUnitState, TrackedVehicle, TrackerConnection, TrackingHistoryResponse, TrackingTrip } from '@shared/api-types';

/**
 * LIVE FLEET TRACKING (GPS-01): every car on one map, from the Paradise API only (the app never talks to the GPS
 * vendor). Positions are labelled as test data while the Pinpoint connection is pending.
 */

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'available', label: 'Available' },
  { key: 'rented', label: 'Rented' },
  { key: 'maintenance', label: 'Maintenance' },
  { key: 'offline', label: 'Offline' },
];
const CITIES = [
  { code: '', name: 'All cities' },
  { code: 'BHILAI', name: 'Bhilai' },
  { code: 'DURG', name: 'Durg' },
  { code: 'RAJNANDGAON', name: 'Rajnandgaon' },
];
const STATE_LABEL: Record<FleetUnitState, { label: string; tone: 'success' | 'info' | 'accent' | 'danger' | 'warning' | 'neutral' }> = {
  AVAILABLE: { label: 'Available', tone: 'success' },
  BOOKED: { label: 'Booked', tone: 'info' },
  ON_RENT: { label: 'Rented', tone: 'accent' },
  OVERDUE: { label: 'Overdue', tone: 'danger' },
  MAINTENANCE: { label: 'Maintenance', tone: 'warning' },
  RETIRED: { label: 'Inactive', tone: 'neutral' },
};
const CONNECTION: Record<TrackerConnection, { label: string; tone: 'success' | 'danger' | 'warning' | 'neutral' }> = {
  ONLINE: { label: 'Online', tone: 'success' },
  OFFLINE: { label: 'Offline', tone: 'danger' },
  NO_SIGNAL: { label: 'No signal yet', tone: 'warning' },
  NO_TRACKER: { label: 'No tracker', tone: 'neutral' },
};

const timeIst = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const clockIst = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const duration = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`);

function useNow(every = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

// ------------------------------------------------------------------ screen

export default function LiveFleet() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const { height: H } = useWindowDimensions();
  const reduce = useReduceMotion();
  const user = useSession((s) => s.user);
  const allowed = user?.role === 'ADMIN' || Boolean(user?.permissions?.includes('tracking:view'));
  const canHistory = user?.role === 'ADMIN' || Boolean(user?.permissions?.includes('tracking:history'));
  const canManage = user?.role === 'ADMIN' || Boolean(user?.permissions?.includes('vehicles:manage'));
  const params = useLocalSearchParams<{ unitId?: string }>();

  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  const q = useFleetTracking(allowed && focused);
  const data = q.data;
  const now = useNow(5000);

  const [query, setQuery] = useState('');
  const [city, setCity] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(params.unitId ?? null);
  const [mode, setMode] = useState<'list' | 'detail' | 'history'>(params.unitId ? 'detail' : 'list');
  const map = useRef<FleetMapHandle>(null);

  const selected = data?.vehicles.find((v) => v.unitId === selectedId) ?? null;
  const shown = useMemo(() => {
    const s = query.trim().toLowerCase().replace(/\s+/g, '');
    return (data?.vehicles ?? []).filter(
      (v) => matches(v, filter) && (!city || v.homeCity === city) && (!s || (v.registrationNumber ?? '').toLowerCase().replace(/\s+/g, '').includes(s) || v.name.toLowerCase().replace(/\s+/g, '').includes(s)),
    );
  }, [data, query, city, filter]);
  const counts = useMemo(() => {
    const vs = data?.vehicles ?? [];
    return { online: vs.filter((v) => v.connection === 'ONLINE').length, moving: vs.filter(moving).length, total: vs.length };
  }, [data]);

  // ---- bottom sheet (three heights: peek, half, full), dragged by its header
  const SH = Math.round(H * 0.86);
  const snaps = useMemo(() => ({ full: 0, half: SH - Math.round(H * 0.5), peek: SH - (176 + insets.bottom) }), [H, SH, insets.bottom]);
  const ty = useSharedValue(snaps.half);
  const startY = useSharedValue(0);
  const lastVy = useSharedValue(0);
  const [visible, setVisible] = useState(SH - snaps.half);
  const spring = reduce ? { damping: 60, stiffness: 400 } : { damping: 26, stiffness: 260, mass: 0.9 };
  const onSnapped = useCallback((y: number) => setVisible(SH - y), [SH]);
  const snapTo = useCallback(
    (to: 'full' | 'half' | 'peek') => {
      ty.set(withSpring(snaps[to], spring));
      onSnapped(snaps[to]);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snaps, onSnapped, ty],
  );
  const pan = usePanGesture({
    activeOffsetY: [-6, 6],
    onBegin: () => {
      'worklet';
      startY.set(ty.value);
    },
    onUpdate: (e) => {
      'worklet';
      lastVy.set(e.velocityY);
      ty.set(Math.min(Math.max(startY.value + e.translationY, snaps.full - 20), snaps.peek + 30));
    },
    onFinalize: () => {
      'worklet';
      const projected = ty.value + lastVy.value * 0.18;
      const options = [snaps.full, snaps.half, snaps.peek];
      let best = options[0]!;
      for (const o of options) if (Math.abs(o - projected) < Math.abs(best - projected)) best = o;
      ty.set(withSpring(best, spring));
      runOnJS(onSnapped)(best);
    },
  });
  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: ty.value }] }));

  // ---- map sync
  const pins: MapPin[] = useMemo(
    () =>
      (data?.vehicles ?? [])
        .filter((v) => v.position && (shown.includes(v) || v.unitId === selectedId))
        .map((v) => ({ id: v.unitId, lat: v.position!.lat, lng: v.position!.lng, label: v.registrationNumber ?? v.name, heading: v.position!.heading, moving: moving(v), connection: v.connection })),
    [data, shown, selectedId],
  );
  useEffect(() => {
    map.current?.send({ type: 'vehicles', pins, selected: selectedId, fit: false });
  }, [pins, selectedId]);
  useEffect(() => {
    map.current?.send({ type: 'theme', theme: c.scheme });
  }, [c.scheme]);
  useEffect(() => {
    map.current?.send({ type: 'bottom', bottom: visible });
  }, [visible]);

  const select = useCallback(
    (id: string) => {
      interact('carSelect');
      setSelectedId(id);
      setMode('detail');
      map.current?.send({ type: 'select', id, fly: true });
      snapTo('half');
    },
    [snapTo],
  );
  const backToList = () => {
    setMode('list');
    setSelectedId(null);
    map.current?.send({ type: 'select', id: null, fly: false });
    map.current?.send({ type: 'history', lines: [], marks: [] });
  };

  if (!allowed) {
    return (
      <View style={[styles.fill, { backgroundColor: c.bg, paddingTop: insets.top + space.lg, paddingHorizontal: space.lg }]}>
        <IconButton icon="chevron-back" label="Back" onPress={() => router.back()} />
        <EmptyState icon="lock-closed-outline" title="Live fleet tracking" body="Your account does not have access to vehicle locations. Ask the owner to grant tracking." />
      </View>
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <FleetMapView ref={map} theme={c.scheme} bottom={visible} onSelect={select} onError={() => undefined} />

      {/* Header over the map */}
      <View style={[styles.header, { paddingTop: insets.top + space.sm }]} pointerEvents="box-none">
        <IconButton icon="chevron-back" label="Back" tone="glass" onPress={() => router.back()} />
        <Animated.View entering={reduce ? undefined : FadeInDown.duration(380)} style={[styles.titlePill, { backgroundColor: c.glass, borderColor: c.glassBorder }]}>
          <Text variant="label" tone="accent">
            Live fleet
          </Text>
          <View style={styles.row}>
            <View style={[styles.liveDot, { backgroundColor: c.success }]} />
            <Text variant="caption" tone="secondary">
              {data ? `${counts.online}/${counts.total} online · ${counts.moving} moving` : 'Loading…'}
            </Text>
          </View>
        </Animated.View>
        <IconButton icon="scan-outline" label="Fit all cars" tone="glass" onPress={() => map.current?.send({ type: 'fit' })} />
      </View>
      <View style={[styles.banners, { top: insets.top + 64 }]} pointerEvents="box-none">
        {data?.simulated ? (
          <Animated.View entering={FadeIn.delay(200)} style={[styles.banner, { backgroundColor: c.glass, borderColor: c.accent }]}>
            <Ionicons name="radio-outline" size={14} color={c.accentText} />
            <Text variant="caption" tone="accent" style={{ flexShrink: 1 }}>
              Test data: positions are simulated until the Pinpoint GPS connection is set up.
            </Text>
          </Animated.View>
        ) : null}
        {data?.syncError ? (
          <View style={[styles.banner, { backgroundColor: c.glass, borderColor: c.warning }]}>
            <Ionicons name="cloud-offline-outline" size={14} color={c.warning} />
            <Text variant="caption" tone="warning" style={{ flexShrink: 1 }}>
              {data.syncError}
            </Text>
          </View>
        ) : null}
        {q.error && data ? (
          <View style={[styles.banner, { backgroundColor: c.glass, borderColor: c.warning }]}>
            <Ionicons name="cloud-offline-outline" size={14} color={c.warning} />
            <Text variant="caption" tone="warning">
              Can’t refresh right now. Showing the last positions received.
            </Text>
          </View>
        ) : null}
      </View>

      {/* Bottom sheet */}
      <Animated.View style={[styles.sheet, { height: SH, backgroundColor: c.surface, borderColor: c.border, shadowColor: c.shadow }, sheetStyle]}>
        <GestureDetector gesture={pan}>
          <View style={styles.sheetGrab} accessibilityRole="adjustable" accessibilityLabel="Drag to resize the panel">
            <View style={[styles.handle, { backgroundColor: c.borderStrong }]} />
          </View>
        </GestureDetector>
        <View style={{ flex: 1, paddingBottom: insets.bottom }}>
          {!data && q.isLoading ? (
            <View style={{ padding: space.lg, gap: space.sm }}>
              <Skeleton height={44} rounded={radius.md} />
              <Skeleton height={64} rounded={radius.md} />
              <Skeleton height={64} rounded={radius.md} />
            </View>
          ) : !data && q.error ? (
            <View style={{ padding: space.lg }}>
              <ErrorState error={q.error} onRetry={() => void q.refetch()} />
            </View>
          ) : mode === 'list' || !selected ? (
            <VehicleList
              shown={shown}
              now={now}
              query={query}
              setQuery={setQuery}
              filter={filter}
              setFilter={setFilter}
              city={city}
              setCity={setCity}
              onSelect={select}
              onFocusSearch={() => snapTo('full')}
            />
          ) : mode === 'detail' ? (
            <Detail
              v={selected}
              now={now}
              canHistory={canHistory}
              canManage={canManage}
              liveSource={data?.source !== 'NONE'}
              onBack={backToList}
              onFocus={() => map.current?.send({ type: 'select', id: selected.unitId, fly: true, zoom: 16 })}
              onHistory={() => {
                setMode('history');
                snapTo('half');
              }}
            />
          ) : (
            <HistoryView
              v={selected}
              onBack={() => {
                setMode('detail');
                map.current?.send({ type: 'history', lines: [], marks: [] });
                map.current?.send({ type: 'select', id: selected.unitId, fly: true });
              }}
              onShapes={(h) => map.current?.send({ type: 'history', ...historyShapes(h) })}
              onFocusTrip={(t, h) => {
                const pts = h.points.filter((p) => p.fixAt >= t.startAt && p.fixAt <= t.endAt).map((p) => [p.lng, p.lat] as [number, number]);
                map.current?.send({ type: 'focus', points: pts.length > 1 ? pts : [[t.start.lng, t.start.lat], [t.end.lng, t.end.lat]] });
              }}
            />
          )}
          <Text variant="caption" tone="tertiary" style={styles.attrib}>
            © OpenFreeMap © OpenMapTiles © OpenStreetMap contributors
          </Text>
        </View>
      </Animated.View>
    </View>
  );
}

// ------------------------------------------------------------------ list

function VehicleList(p: {
  shown: TrackedVehicle[];
  now: number;
  query: string;
  setQuery: (s: string) => void;
  filter: Filter;
  setFilter: (f: Filter) => void;
  city: string;
  setCity: (c: string) => void;
  onSelect: (id: string) => void;
  onFocusSearch: () => void;
}) {
  const c = useTheme();
  return (
    <FlatList
      data={p.shown}
      keyExtractor={(v) => v.unitId}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.sm }}
      ListHeaderComponent={
        <View style={{ gap: space.sm, marginBottom: space.xs }}>
          <View style={[styles.search, { backgroundColor: c.surfaceSunken, borderColor: c.border }]}>
            <Ionicons name="search" size={17} color={c.textTertiary} />
            <TextInput
              value={p.query}
              onChangeText={p.setQuery}
              onFocus={p.onFocusSearch}
              placeholder="Search registration or car"
              placeholderTextColor={c.textTertiary}
              autoCapitalize="characters"
              style={[styles.searchInput, { color: c.text }]}
              accessibilityLabel="Search vehicles"
            />
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
            {FILTERS.map((f) => (
              <Chip key={f.key} label={f.label} selected={p.filter === f.key} onPress={() => p.setFilter(f.key)} />
            ))}
          </ScrollView>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
            {CITIES.map((x) => (
              <Chip key={x.code || 'all'} label={x.name} icon="location-outline" selected={p.city === x.code} onPress={() => p.setCity(x.code)} />
            ))}
          </ScrollView>
        </View>
      }
      ListEmptyComponent={
        <Text tone="secondary" align="center" style={{ paddingVertical: space.xl }}>
          No cars match these filters.
        </Text>
      }
      renderItem={({ item: v }) => <VehicleRow v={v} now={p.now} onPress={() => p.onSelect(v.unitId)} />}
    />
  );
}

function Led({ v, size = 10 }: { v: TrackedVehicle; size?: number }) {
  const c = useTheme();
  const color = v.connection === 'ONLINE' ? (moving(v) ? c.accent : c.success) : v.connection === 'OFFLINE' ? c.danger : v.connection === 'NO_SIGNAL' ? c.warning : c.textTertiary;
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, shadowColor: color, shadowOpacity: moving(v) ? 0.9 : 0, shadowRadius: 6, elevation: moving(v) ? 3 : 0 }} />;
}

function VehicleRow({ v, now, onPress }: { v: TrackedVehicle; now: number; onPress: () => void }) {
  const c = useTheme();
  const st = STATE_LABEL[v.state];
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={`${v.registrationNumber ?? v.name}, ${st.label}, ${CONNECTION[v.connection].label}`} onPress={onPress} scaleTo={0.98} glow style={[styles.vrow, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}>
      <Led v={v} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="bodyStrong" numberOfLines={1} style={{ letterSpacing: 0.4 }}>
          {v.registrationNumber ?? 'No registration'}
        </Text>
        <Text variant="small" tone="secondary" numberOfLines={1}>
          {v.name}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        <Text variant="caption" tone={st.tone === 'success' ? 'success' : st.tone === 'danger' ? 'danger' : st.tone === 'warning' ? 'warning' : st.tone === 'accent' ? 'accent' : 'secondary'}>
          {st.label}
        </Text>
        <Text variant="caption" tone="tertiary">
          {v.position ? (moving(v) ? `${Math.round(v.position.speedKmh ?? 0)} km/h` : ago(v.position.fixAt, now)) : CONNECTION[v.connection].label}
        </Text>
      </View>
    </PressableScale>
  );
}

// ------------------------------------------------------------------ detail

function Detail({ v, now, canHistory, canManage, liveSource, onBack, onFocus, onHistory }: { v: TrackedVehicle; now: number; canHistory: boolean; canManage: boolean; liveSource: boolean; onBack: () => void; onFocus: () => void; onHistory: () => void }) {
  const c = useTheme();
  const pos = v.position;
  const st = STATE_LABEL[v.state];
  const conn = CONNECTION[v.connection];
  const { link, unlink } = useTrackerLink(v.unitId);
  const [deviceId, setDeviceId] = useState('');

  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.md }} keyboardShouldPersistTaps="handled">
      <Animated.View entering={FadeInDown.duration(320)} style={[styles.hero, { backgroundColor: c.surfaceSunken }]}>
        {v.imageUrl ? <Image source={v.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} /> : null}
        <View style={styles.heroShade} />
        <View style={styles.heroTop}>
          <IconButton icon="chevron-back" label="All cars" tone="glass" size={36} onPress={onBack} />
        </View>
        <View style={styles.heroText}>
          <View style={[styles.reg, { backgroundColor: c.accent }]}>
            <Text variant="label" tone="onAccent" style={{ letterSpacing: 1.6 }}>
              {v.registrationNumber ?? 'No registration'}
            </Text>
          </View>
          <Text variant="heading" style={{ color: '#F4F2EE' }} numberOfLines={1}>
            {v.name}
          </Text>
          <Text variant="caption" style={{ color: 'rgba(244,242,238,0.72)' }}>
            {v.brand} · {v.category}
          </Text>
        </View>
      </Animated.View>

      <View style={[styles.row, { flexWrap: 'wrap', gap: space.xs }]}>
        <Pill label={st.label} tone={st.tone} />
        <Pill label={conn.label} tone={conn.tone} icon={v.connection === 'ONLINE' ? 'radio' : v.connection === 'NO_TRACKER' ? 'remove-circle-outline' : 'cloud-offline-outline'} />
        {v.booking ? (
          <PressableScale accessibilityRole="link" onPress={() => router.push({ pathname: '/staff/booking/[id]', params: { id: v.booking!.bookingId } })}>
            <Pill label={`${v.booking.reference} · until ${timeIst(v.booking.until)}`} tone="accent" icon="receipt-outline" />
          </PressableScale>
        ) : null}
      </View>

      {pos ? (
        <>
          <View style={styles.metrics}>
            <Metric label="Speed" value={pos.speedKmh === null ? '—' : String(Math.round(pos.speedKmh))} unit={pos.speedKmh === null ? '' : 'km/h'} />
            <Metric label="Ignition" value={pos.ignition === null ? '—' : pos.ignition ? 'On' : 'Off'} />
            <Metric label={v.connection === 'ONLINE' ? 'Updated' : 'Last seen'} value={ago(pos.fixAt, now)} />
          </View>
          <View style={[styles.rows, { borderColor: c.border }]}>
            <InfoRow icon="location-outline" label={v.connection === 'ONLINE' ? 'Current location' : 'Last known location'} value={`${pos.lat.toFixed(6)}, ${pos.lng.toFixed(6)}`} accent />
            <InfoRow icon="time-outline" label="GPS time" value={timeIst(pos.fixAt)} />
            {v.tracker ? <InfoRow icon="hardware-chip-outline" label="Tracker" value={v.tracker.deviceId} /> : null}
          </View>
          <View style={styles.actions}>
            <Button label="View on map" variant="secondary" size="md" icon="locate-outline" fullWidth={false} style={styles.action} onPress={onFocus} />
            <Button
              label="Navigate"
              size="md"
              icon="navigate"
              fullWidth={false}
              style={styles.action}
              onPress={() => void Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${pos.lat},${pos.lng}`)}
            />
            {canHistory ? <Button label="History & trips" variant="secondary" size="md" icon="time-outline" fullWidth={false} style={styles.action} onPress={onHistory} /> : null}
            <Button label="Vehicle details" variant="secondary" size="md" icon="car-outline" fullWidth={false} style={styles.action} onPress={() => router.push({ pathname: '/admin/car/[id]', params: { id: v.unitId } })} />
          </View>
        </>
      ) : (
        <View style={[styles.empty, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}>
          <Ionicons name={v.connection === 'NO_TRACKER' ? 'radio-outline' : 'cellular-outline'} size={24} color={c.textTertiary} />
          <Text variant="bodyStrong" align="center">
            {v.connection === 'NO_TRACKER' ? 'No GPS tracker linked' : 'Waiting for the first GPS signal'}
          </Text>
          <Text variant="small" tone="secondary" align="center">
            {v.connection === 'NO_TRACKER' ? 'Link the Pinpoint tracker fitted in this car using its device ID or IMEI.' : `Tracker ${v.tracker?.deviceId} has not sent a valid position yet.`}
          </Text>
          <Button label="Vehicle details" variant="secondary" size="sm" icon="car-outline" fullWidth={false} onPress={() => router.push({ pathname: '/admin/car/[id]', params: { id: v.unitId } })} />
        </View>
      )}

      {canManage ? (
        v.tracker ? (
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              unlink.mutate(undefined, {
                onSuccess: () => toast('Tracker unlinked'),
                onError: (e) => toast(e instanceof Error ? e.message : 'Could not unlink', 'error'),
              })
            }
            style={styles.unlink}
          >
            <Ionicons name="unlink-outline" size={14} color={c.textTertiary} />
            <Text variant="caption" tone="tertiary">
              Unlink tracker {v.tracker.deviceId}
            </Text>
          </Pressable>
        ) : (
          <View style={[styles.linkRow, { borderColor: c.border, backgroundColor: c.surfaceSunken }]}>
            <Ionicons name="key-outline" size={16} color={c.textTertiary} />
            <TextInput
              value={deviceId}
              onChangeText={setDeviceId}
              placeholder="Tracker device ID / IMEI"
              placeholderTextColor={c.textTertiary}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={64}
              style={[styles.searchInput, { color: c.text }]}
              accessibilityLabel="Tracker device ID"
            />
            <Button
              label="Link"
              size="sm"
              fullWidth={false}
              loading={link.isPending}
              disabled={deviceId.trim().length < 3}
              onPress={() =>
                link.mutate(deviceId.trim(), {
                  onSuccess: () => {
                    interact('saved');
                    toast(liveSource ? 'Tracker linked' : 'Tracker linked. It shows here once live tracking is on.');
                    setDeviceId('');
                  },
                  onError: (e) => toast(e instanceof Error ? e.message : 'Could not link', 'error'),
                })
              }
            />
          </View>
        )
      ) : null}
    </ScrollView>
  );
}

function Metric({ label, value, unit }: { label: string; value: string; unit?: string }) {
  const c = useTheme();
  return (
    <View style={[styles.metric, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}>
      <Text variant="label" tone="tertiary">
        {label}
      </Text>
      <Text variant="subheading" weight="extrabold" tabular numberOfLines={1}>
        {value}
        {unit ? (
          <Text variant="caption" tone="secondary">
            {' '}
            {unit}
          </Text>
        ) : null}
      </Text>
    </View>
  );
}

function InfoRow({ icon, label, value, accent }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string; accent?: boolean }) {
  const c = useTheme();
  return (
    <View style={styles.info}>
      <Ionicons name={icon} size={16} color={c.textTertiary} />
      <Text variant="small" tone="secondary" style={{ flex: 1 }}>
        {label}
      </Text>
      <Text variant="small" tone={accent ? 'accent' : 'primary'} weight="semibold" tabular selectable>
        {value}
      </Text>
    </View>
  );
}

// ------------------------------------------------------------------ history

function HistoryView({ v, onBack, onShapes, onFocusTrip }: { v: TrackedVehicle; onBack: () => void; onShapes: (h: TrackingHistoryResponse) => void; onFocusTrip: (t: TrackingTrip, h: TrackingHistoryResponse) => void }) {
  const c = useTheme();
  const [key, setKey] = useState('today');
  const range = useMemo(() => rangeFor(key), [key]);
  const h = useTrackingHistory(v.unitId, range);
  const [tab, setTab] = useState<'trips' | 'stops'>('trips');
  const [focused, setFocused] = useState<string | null>(null);
  const dayN = key.startsWith('day-') ? Number(key.slice(4)) : 0;

  useEffect(() => {
    if (h.data) onShapes(h.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [h.data]);

  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.md }}>
      <View style={styles.row}>
        <IconButton icon="chevron-back" label="Back to live" size={36} onPress={onBack} />
        <View style={{ flex: 1 }}>
          <Text variant="heading">Location history</Text>
          <Text variant="small" tone="secondary">
            {v.registrationNumber ?? v.name}
          </Text>
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
        {['today', 'day-1', '24h', '7d'].map((k) => (
          <Chip key={k} label={rangeFor(k).label} selected={key === k} onPress={() => setKey(k)} />
        ))}
      </ScrollView>
      {/* Any earlier day, one day at a time. */}
      <View style={[styles.dayStep, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}>
        <IconButton icon="chevron-back" label="Earlier day" size={34} tone="clear" onPress={() => setKey(`day-${Math.min(dayN + 1, 89)}`)} />
        <Text variant="small" weight="semibold" style={{ flex: 1, color: c.text }} align="center">
          {dayN ? rangeFor(key).label : 'Pick an earlier day'}
        </Text>
        <IconButton icon="chevron-forward" label="Later day" size={34} tone="clear" onPress={() => setKey(dayN > 1 ? `day-${dayN - 1}` : 'today')} />
      </View>

      {h.isLoading ? (
        <View style={{ gap: space.sm }}>
          <Skeleton height={70} rounded={radius.md} />
          <Skeleton height={56} rounded={radius.md} />
        </View>
      ) : h.error ? (
        <ErrorState error={h.error} onRetry={() => void h.refetch()} compact />
      ) : h.data ? (
        <Animated.View entering={FadeIn.duration(250)} style={{ gap: space.md, opacity: h.isFetching ? 0.6 : 1 }}>
          <View style={styles.metrics}>
            <Metric label="Distance" value={h.data.distanceKm.toFixed(1)} unit="km" />
            <Metric label="Trips" value={String(h.data.trips.length)} />
            <Metric label="Stops" value={String(h.data.stops.length)} />
          </View>
          {h.data.note ? <Note text={h.data.note} /> : null}
          {h.data.dataGaps > 0 ? <Note text={`${h.data.dataGaps} gap${h.data.dataGaps > 1 ? 's' : ''} without GPS data; the route is not joined across them.`} /> : null}
          {h.data.trips.length || h.data.stops.length ? (
            <>
              <View style={[styles.tabs, { backgroundColor: c.surfaceSunken }]}>
                {(['trips', 'stops'] as const).map((t) => (
                  <Pressable key={t} onPress={() => setTab(t)} style={[styles.tab, tab === t && { backgroundColor: c.surfaceRaised }]} accessibilityRole="tab" accessibilityState={{ selected: tab === t }}>
                    <Text variant="small" weight="semibold" tone={tab === t ? 'primary' : 'secondary'}>
                      {t === 'trips' ? 'Trips' : 'Stops'}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {tab === 'trips'
                ? [...h.data.trips].reverse().map((t) => (
                    <PressableScale
                      key={t.startAt}
                      accessibilityRole="button"
                      onPress={() => {
                        setFocused(t.startAt);
                        onFocusTrip(t, h.data!);
                      }}
                      scaleTo={0.98}
                      style={[styles.trip, { backgroundColor: focused === t.startAt ? c.accentSoft : c.surfaceRaised, borderColor: focused === t.startAt ? c.accent : c.border }]}
                    >
                      <Ionicons name="git-commit-outline" size={18} color={c.accentText} />
                      <View style={{ flex: 1 }}>
                        <Text variant="small" weight="semibold">
                          {clockIst(t.startAt)} – {clockIst(t.endAt)}
                        </Text>
                        <Text variant="caption" tone="secondary">
                          {dayIst(t.startAt)} · {duration(t.minutes)}
                          {t.maxSpeedKmh !== null ? ` · max ${Math.round(t.maxSpeedKmh)} km/h` : ''}
                        </Text>
                      </View>
                      <Text variant="small" weight="bold" tabular>
                        {t.distanceKm.toFixed(1)} km
                      </Text>
                    </PressableScale>
                  ))
                : [...h.data.stops].reverse().map((s) => (
                    <View key={s.from} style={[styles.trip, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}>
                      <Ionicons name="pause-circle-outline" size={18} color={c.warning} />
                      <View style={{ flex: 1 }}>
                        <Text variant="small" weight="semibold">
                          {clockIst(s.from)} – {clockIst(s.to)}
                        </Text>
                        <Text variant="caption" tone="secondary" tabular>
                          {s.lat.toFixed(5)}, {s.lng.toFixed(5)}
                        </Text>
                      </View>
                      <Text variant="small" weight="bold">
                        {duration(s.minutes)}
                      </Text>
                    </View>
                  ))}
            </>
          ) : null}
          <Text variant="caption" tone="tertiary">
            {h.data.totalPoints.toLocaleString('en-IN')} GPS positions recorded
          </Text>
        </Animated.View>
      ) : null}
    </ScrollView>
  );
}

function Note({ text }: { text: string }) {
  const c = useTheme();
  return (
    <View style={[styles.note, { backgroundColor: c.warningSoft }]}>
      <Ionicons name="information-circle-outline" size={16} color={c.warning} />
      <Text variant="small" tone="warning" style={{ flex: 1 }}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  header: { position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, gap: space.sm },
  titlePill: { flex: 1, alignItems: 'center', paddingVertical: 6, paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, gap: 1 },
  liveDot: { width: 7, height: 7, borderRadius: 4 },
  banners: { position: 'absolute', left: space.lg, right: space.lg, gap: space.xs, alignItems: 'center' },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: 7, borderRadius: radius.md, borderWidth: 1, maxWidth: '100%' },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopLeftRadius: radius.xxl, borderTopRightRadius: radius.xxl, borderWidth: StyleSheet.hairlineWidth, shadowOpacity: 0.35, shadowRadius: 24, shadowOffset: { width: 0, height: -6 }, elevation: 16, overflow: 'hidden' },
  sheetGrab: { alignItems: 'center', paddingTop: 10, paddingBottom: 12 },
  handle: { width: 42, height: 5, borderRadius: 3 },
  search: { flexDirection: 'row', alignItems: 'center', gap: space.sm, height: 46, paddingHorizontal: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 0 },
  vrow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: 12, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  hero: { height: 176, borderRadius: radius.xl, overflow: 'hidden' },
  heroShade: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(8,8,10,0.35)' },
  heroTop: { position: 'absolute', top: space.sm, left: space.sm },
  heroText: { position: 'absolute', left: space.md, right: space.md, bottom: space.md, gap: 2 },
  reg: { alignSelf: 'flex-start', paddingHorizontal: 9, paddingVertical: 3, borderRadius: 7, marginBottom: 4 },
  metrics: { flexDirection: 'row', gap: space.sm },
  metric: { flex: 1, padding: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, gap: 4 },
  rows: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  info: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  action: { flexGrow: 1, flexBasis: '46%' },
  empty: { alignItems: 'center', gap: space.sm, padding: space.xl, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  unlink: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: space.xs },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.md, paddingRight: 6, height: 52, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  dayStep: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 4 },
  tabs: { flexDirection: 'row', padding: 3, borderRadius: radius.md },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: radius.sm },
  trip: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  note: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md },
  attrib: { textAlign: 'center', paddingVertical: 4, fontSize: 10, opacity: 0.7 },
});

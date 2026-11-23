import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, BackHandler, FlatList, Linking, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, Easing, Extrapolation, FadeIn, FadeInDown, FadeOut, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withRepeat, withSpring, withTiming, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFleetTracking, useTrackerLink, useTrackingHistory } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { Button, IconButton } from '@/components/Button';
import { EmptyState, ErrorState, Skeleton, toast } from '@/components/Feedback';
import { FleetMapView, type FleetMapHandle, type MapPin, type MapStyle } from '@/components/fleet-map/FleetMapView';
import { usePrefs } from '@/store/prefs';
import { PressableScale } from '@/components/PressableScale';
import { Chip, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { interact } from '@/lib/feedback';
import { useReduceMotion } from '@/lib/accessibility';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { setTabBarHidden, TAB_BAR_HEIGHT } from '@/components/FloatingTabBar';
import { ago, dayIst, historyShapes, matches, moving, rangeFor, type Filter } from '@/lib/tracking';
import type { FleetUnitState, TrackedVehicle, TrackerConnection, TrackingHistoryResponse, TrackingTrip } from '@shared/api-types';

/**
 * LIVE FLEET TRACKING (GPS-01): every car on one map, from the Paradise API only (the app never talks to the GPS
 * vendor). Positions are labelled as test data while the Pinpoint connection is pending.
 */

// The counts over the map filter by movement and signal; these chips by booking state, so nothing repeats (BUG-066).
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'rented', label: 'On trip' },
  { key: 'maintenance', label: 'Workshop' },
];
const CITIES = [
  { code: '', name: 'All cities' },
  { code: 'BHILAI', name: 'Bhilai' },
  { code: 'DURG', name: 'Durg' },
  { code: 'RAJNANDGAON', name: 'Rajnandgaon' },
];
const STATE_LABEL: Record<
  FleetUnitState,
  {
    label: string;
    tone: 'success' | 'info' | 'accent' | 'danger' | 'warning' | 'neutral';
  }
> = {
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

const timeIst = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
const clockIst = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
const duration = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`);

/** A clock for "x min ago" labels; it stops while the screen is out of sight (tabs stay mounted). */
function useNow(every = 1000, running = true) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const first = setTimeout(() => setNow(Date.now()), 0);
    const t = setInterval(() => setNow(Date.now()), every);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [every, running]);
  return now;
}

const SNAP_ORDER = ['full', 'half', 'peek'] as const;
type Snap = (typeof SNAP_ORDER)[number];
const RAIL = 44;

// ------------------------------------------------------------------ screen

/** The Live fleet screen. `inTab`: shown as an admin bottom tab (no back button; the panel sits above the tab bar). */
export function LiveFleet({ inTab = false }: { inTab?: boolean }) {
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
  const now = useNow(5000, focused);

  const [query, setQuery] = useState('');
  const [city, setCity] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(params.unitId ?? null);
  const [mode, setMode] = useState<'list' | 'detail' | 'history'>(params.unitId ? 'detail' : 'list');
  const map = useRef<FleetMapHandle>(null);
  const mapStyle = usePrefs((st) => st.mapStyle);
  const setMapStyle = usePrefs((st) => st.setMapStyle);
  const [picker, setPicker] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapTrouble, setMapTrouble] = useState(false);

  const selected = data?.vehicles.find((v) => v.unitId === selectedId) ?? null;
  const shown = useMemo(() => {
    const s = query.trim().toLowerCase().replace(/\s+/g, '');
    return (data?.vehicles ?? []).filter(
      (v) => matches(v, filter) && (!city || v.homeCity === city) && (!s || (v.registrationNumber ?? '').toLowerCase().replace(/\s+/g, '').includes(s) || v.name.toLowerCase().replace(/\s+/g, '').includes(s)),
    );
  }, [data, query, city, filter]);
  const counts = useMemo(() => {
    const vs = data?.vehicles ?? [];
    return { moving: vs.filter((v) => matches(v, 'moving')).length, parked: vs.filter((v) => matches(v, 'parked')).length, offline: vs.filter((v) => matches(v, 'offline')).length, total: vs.length };
  }, [data]);

  // ---- bottom sheet (three heights: peek, half, full), dragged by its handle
  // In the tab version the sheet floats above the tab bar; otherwise it reaches the bottom edge. At full height it stops
  // under the counts, so they stay visible.
  const barSpace = inTab ? TAB_BAR_HEIGHT + Math.max(insets.bottom, space.sm) + space.sm : 0;
  const SH = H - barSpace - (insets.top + 112);
  const snaps = useMemo(() => ({ full: 0, half: Math.max(0, SH - Math.round(H * 0.46)), peek: SH - (inTab ? 150 : 176 + insets.bottom) }), [H, SH, inTab, insets.bottom]);
  const [snap, setSnap] = useState<Snap>('half');
  const snapRef = useRef<Snap>('half');
  const ty = useSharedValue(snaps.half);
  const startY = useSharedValue(0);
  const lastVy = useSharedValue(0);
  const dragged = useSharedValue(false);
  const spring = reduce ? { damping: 60, stiffness: 400 } : { damping: 26, stiffness: 260, mass: 0.9 };
  const onSnapped = useCallback((to: Snap) => {
    snapRef.current = to;
    setSnap(to);
  }, []);
  const [full, setFull] = useState(false);
  // Kept in step by setFullScreen (the only place full screen changes), for callbacks that must not re-create.
  const fullRef = useRef(false);
  const snapTo = useCallback(
    (to: Snap) => {
      onSnapped(to);
      if (!fullRef.current) ty.set(reduce ? withTiming(snaps[to], { duration: 0 }) : withSpring(snaps[to], spring));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snaps, onSnapped, ty, reduce],
  );
  // The window can change size (split screen, display size): keep the sheet at the same named height.
  useEffect(() => {
    if (!fullRef.current) ty.set(snaps[snapRef.current]);
  }, [snaps, ty]);
  const pan = usePanGesture({
    activeOffsetY: [-6, 6],
    onBegin: () => {
      'worklet';
      cancelAnimation(ty);
      startY.set(ty.value);
      lastVy.set(0);
      dragged.set(false);
    },
    onActivate: () => {
      'worklet';
      dragged.set(true);
    },
    onUpdate: (e) => {
      'worklet';
      lastVy.set(e.velocityY);
      ty.set(Math.min(Math.max(startY.value + e.translationY, snaps.full - 20), snaps.peek + 30));
    },
    onFinalize: () => {
      'worklet';
      const at = [snaps.full, snaps.half, snaps.peek];
      let best = 0;
      if (!dragged.value) {
        // A tap on the handle steps through the heights: peek → half → full → peek.
        let cur = 0;
        for (let i = 0; i < 3; i++) if (Math.abs(at[i]! - startY.value) < Math.abs(at[cur]! - startY.value)) cur = i;
        best = cur === 0 ? 2 : cur - 1;
      } else {
        const projected = ty.value + lastVy.value * 0.18;
        for (let i = 0; i < 3; i++) if (Math.abs(at[i]! - projected) < Math.abs(at[best]! - projected)) best = i;
      }
      ty.set(withSpring(at[best]!, spring));
      runOnJS(onSnapped)(SNAP_ORDER[best]!);
    },
  });
  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: ty.value }] }));
  // How much of the sheet is on screen, and how much of its content is hidden below (padded so it can be scrolled to).
  const visible = SH - snaps[snap] + barSpace;
  const hiddenBelow = snaps[snap];

  // ---- full-screen map: the sheet, title, counts and (in the tab) the tab bar slide away; the map keeps its controls.
  // Tapping a car there shows a small card instead of bringing the sheet back.
  const setFullScreen = useCallback(
    (on: boolean) => {
      interact('optionSelect');
      setPicker(false);
      setFull(on);
      fullRef.current = on;
      ty.set(on ? withTiming(SH + barSpace + 40, { duration: reduce ? 0 : 280, easing: Easing.in(Easing.quad) }) : reduce ? withTiming(snaps[snapRef.current], { duration: 0 }) : withSpring(snaps[snapRef.current], spring));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [SH, barSpace, reduce, ty, snaps],
  );
  useEffect(() => {
    if (!inTab) return;
    setTabBarHidden('admin', full && focused);
    return () => setTabBarHidden('admin', false);
  }, [full, focused, inTab]);
  const card = full && selected;
  const mapBottom = full ? insets.bottom + (card ? 190 : space.lg) : visible;
  const banner = Boolean(data?.simulated || data?.syncError || (q.error && data) || mapTrouble);
  // The header's height over the map (title, counts, banners), so routes and cars are framed below it.
  const mapTop = insets.top + (full ? (banner ? 64 : space.md) : banner ? 148 : 104);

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
    map.current?.send({ type: 'bottom', bottom: mapBottom, top: mapTop });
  }, [mapBottom, mapTop]);

  const clearHistory = () => map.current?.send({ type: 'history', lines: [], marks: [] });
  const select = useCallback(
    (id: string) => {
      interact('carSelect');
      if (mode === 'history') map.current?.send({ type: 'history', lines: [], marks: [] });
      setSelectedId(id);
      setMode('detail');
      setPicker(false);
      // The camera keeps the car clear of what will cover the map once this lands (the half sheet, or the card).
      const bottom = fullRef.current ? insets.bottom + 190 : SH - snaps.half + barSpace;
      map.current?.send({ type: 'bottom', bottom, top: mapTop });
      map.current?.send({ type: 'select', id, fly: true });
      if (!fullRef.current) snapTo('half');
    },
    [mode, snapTo, SH, snaps, barSpace, insets.bottom, mapTop],
  );
  const backToList = useCallback(() => {
    setMode('list');
    setSelectedId(null);
    map.current?.send({ type: 'select', id: null, fly: false });
    map.current?.send({ type: 'history', lines: [], marks: [] });
  }, []);
  const historyBack = useCallback(() => {
    setMode('detail');
    map.current?.send({ type: 'history', lines: [], marks: [] });
    if (selectedId) map.current?.send({ type: 'select', id: selectedId, fly: true });
  }, [selectedId]);
  // A link to this screen with another car selects it (the tab stays mounted, so the first value is not enough).
  const [linked, setLinked] = useState(params.unitId);
  if (params.unitId !== linked) {
    setLinked(params.unitId);
    if (params.unitId) {
      setSelectedId(params.unitId);
      setMode('detail');
    }
  }
  useEffect(() => {
    if (linked) map.current?.send({ type: 'select', id: linked, fly: true });
  }, [linked]);

  // Android back steps back one level before leaving: map types, full screen, history, the car, then the screen.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (picker) setPicker(false);
        else if (full && selected) {
          setSelectedId(null);
          setMode('list');
          map.current?.send({ type: 'select', id: null, fly: false });
        } else if (full) setFullScreen(false);
        else if (mode === 'history') historyBack();
        else if (mode === 'detail') backToList();
        else return false;
        return true;
      });
      return () => sub.remove();
    }, [picker, full, selected, mode, setFullScreen, historyBack, backToList]),
  );

  // A tap on empty map: close the map types, or in full screen close the car card, or tuck the list away.
  const onTap = useCallback(() => {
    if (picker) return setPicker(false);
    if (fullRef.current) {
      if (selectedId) {
        setSelectedId(null);
        setMode('list');
        map.current?.send({ type: 'select', id: null, fly: false });
      }
      return;
    }
    if (mode === 'list' && snapRef.current !== 'peek') snapTo('peek');
  }, [picker, selectedId, mode, snapTo]);

  const live = !q.error && !data?.syncError;
  const railTop = insets.top + (banner ? 56 : space.sm);
  // The control row rides just above the sheet and fades out as the sheet reaches full height.
  const anchorStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: ty.value }],
    opacity: interpolate(ty.value, [snaps.full + 20, snaps.full + 110], [0, 1], Extrapolation.CLAMP),
  }));
  // Above the control row when it fits (the card is about 330 high); otherwise from the top of the screen.
  const pickerBottom = barSpace + SH - snaps[snap] + RAIL + space.md + space.sm;
  const pickerPos = full ? { top: railTop, right: space.lg + RAIL + space.sm } : H - pickerBottom - insets.top - space.sm >= 330 ? { bottom: pickerBottom, right: space.lg } : { top: insets.top + space.sm, right: space.lg };

  if (!allowed) {
    return (
      <View style={[styles.fill, { backgroundColor: c.bg, paddingTop: insets.top + space.lg, paddingHorizontal: space.lg }]}>
        {inTab ? null : <IconButton icon="chevron-back" label="Back" onPress={() => router.back()} />}
        <EmptyState icon="lock-closed-outline" title="Live fleet tracking" body="Your account does not have access to vehicle locations. Ask the owner to grant tracking." />
      </View>
    );
  }

  const mapButtons = (
    <>
      <RailButton icon={full ? 'contract-outline' : 'expand-outline'} label={full ? 'Exit full screen' : 'Full-screen map'} active={full} onPress={() => setFullScreen(!full)} />
      <RailButton icon="layers-outline" label="Map type" active={picker} onPress={() => setPicker((p) => !p)} />
      <RailButton icon="car-sport-outline" label="Show all cars" onPress={() => map.current?.send({ type: 'fit' })} />
      {selected?.position ? <RailButton icon="locate-outline" label="Centre on the selected car" onPress={() => map.current?.send({ type: 'select', id: selected.unitId, fly: true, zoom: 16 })} /> : null}
    </>
  );
  const credit = (
    <Text variant="caption" tone="tertiary" style={styles.credit} numberOfLines={2}>
      © OpenFreeMap © OpenMapTiles © OpenStreetMap
    </Text>
  );

  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <FleetMapView
        ref={map}
        theme={c.scheme}
        style={mapStyle}
        bottom={mapBottom}
        top={mapTop}
        reduceMotion={reduce}
        onSelect={select}
        onTap={onTap}
        onReady={() => setMapReady(true)}
        onTrouble={setMapTrouble}
      />
      {/* Keeps the status bar readable over light maps. */}
      <LinearGradient pointerEvents="none" colors={c.scheme === 'dark' ? ['rgba(10,10,12,0.55)', 'rgba(10,10,12,0)'] : ['rgba(244,240,232,0.8)', 'rgba(244,240,232,0)']} style={[styles.statusScrim, { height: insets.top + space.xl }]} />
      {!mapReady ? (
        <View style={styles.mapLoading} pointerEvents="none">
          <View style={[styles.banner, { backgroundColor: c.glass, borderColor: c.glassBorder }]}>
            <Ionicons name="map-outline" size={14} color={c.textSecondary} />
            <Text variant="caption" tone="secondary">
              Loading map…
            </Text>
          </View>
        </View>
      ) : null}

      {/* Header over the map: title with a live pulse, and counts that double as quick filters (hidden in full screen) */}
      {full ? null : (
        <>
          <View style={[styles.header, { paddingTop: insets.top + space.sm }]} pointerEvents="box-none">
            {inTab ? null : <IconButton icon="chevron-back" label="Back" tone="glass" onPress={() => router.back()} />}
            <Animated.View entering={reduce ? undefined : FadeInDown.duration(380)} style={[styles.titlePill, { backgroundColor: c.glass, borderColor: c.glassBorder }]}>
              <LivePulse color={live ? c.success : c.warning} />
              <Text variant="subheading" weight="bold">
                Live fleet
              </Text>
            </Animated.View>
          </View>
          <Animated.View entering={reduce ? undefined : FadeInDown.delay(80).duration(380)} style={[styles.stats, { top: insets.top + 62 }]} pointerEvents="box-none">
            <StatChip color={c.accent} label="Moving" value={data ? counts.moving : null} on={filter === 'moving'} onPress={() => setFilter(filter === 'moving' ? 'all' : 'moving')} />
            <StatChip color={c.success} label="Parked" value={data ? counts.parked : null} on={filter === 'parked'} onPress={() => setFilter(filter === 'parked' ? 'all' : 'parked')} />
            <StatChip color={c.danger} label="Offline" value={data ? counts.offline : null} on={filter === 'offline'} onPress={() => setFilter(filter === 'offline' ? 'all' : 'offline')} />
          </Animated.View>
        </>
      )}
      <View style={[styles.banners, { top: insets.top + (full ? space.sm : 108), right: full ? space.lg + RAIL + space.sm : space.lg }]} pointerEvents="box-none">
        {data?.simulated ? (
          <Animated.View entering={reduce ? undefined : FadeIn.delay(200)} style={[styles.banner, { backgroundColor: c.glass, borderColor: c.accent }]}>
            <Ionicons name="radio-outline" size={14} color={c.accentText} />
            <Text variant="caption" tone="accent" weight="bold" style={{ flexShrink: 1 }}>
              Test GPS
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
            <Text variant="caption" tone="warning" style={{ flexShrink: 1 }}>
              Can’t refresh right now. Showing the last positions received.
            </Text>
          </View>
        ) : null}
        {mapTrouble ? (
          <View style={[styles.banner, { backgroundColor: c.glass, borderColor: c.warning }]}>
            <Ionicons name="map-outline" size={14} color={c.warning} />
            <Text variant="caption" tone="warning" style={{ flexShrink: 1 }}>
              Map tiles aren’t loading. The car list is still live.
            </Text>
          </View>
        ) : null}
      </View>

      {/* Map controls: a column at the top in full screen, otherwise a row riding on top of the sheet. */}
      {full ? (
        <>
          <Animated.View entering={reduce ? undefined : FadeIn.duration(250)} style={[styles.rail, { top: railTop }]}>
            {mapButtons}
          </Animated.View>
          {!card ? <View style={[styles.creditFull, { bottom: insets.bottom + space.xs }]}>{credit}</View> : null}
        </>
      ) : (
        <Animated.View pointerEvents={snap === 'full' ? 'none' : 'box-none'} style={[styles.anchor, { bottom: barSpace + SH + space.md }, anchorStyle]}>
          {credit}
          <View style={styles.anchorButtons}>{mapButtons}</View>
        </Animated.View>
      )}
      {picker ? (
        <MapTypePicker
          pos={pickerPos}
          value={mapStyle}
          onChange={(v) => {
            interact('optionSelect');
            setMapStyle(v);
            map.current?.send({ type: 'style', style: v });
            setPicker(false);
          }}
          onClose={() => setPicker(false)}
        />
      ) : null}

      {/* Full screen: a small card for the tapped car */}
      {card && selected ? (
        <CarCard
          v={selected}
          now={now}
          bottom={insets.bottom + space.md}
          onClose={() => {
            setSelectedId(null);
            setMode('list');
            map.current?.send({ type: 'select', id: null, fly: false });
          }}
          onOpen={() => {
            setFullScreen(false);
            snapTo('half');
          }}
        />
      ) : null}

      {/* Bottom sheet */}
      <Animated.View
        pointerEvents={full ? 'none' : 'auto'}
        style={[styles.sheet, { height: SH, bottom: barSpace, backgroundColor: c.surface, borderColor: c.border, shadowColor: c.shadow }, inTab && styles.sheetFloating, sheetStyle]}
      >
        <GestureDetector gesture={pan}>
          <View
            style={styles.sheetGrab}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel="Panel size"
            accessibilityValue={{ text: snap === 'full' ? 'Full' : snap === 'half' ? 'Half' : 'Small' }}
            accessibilityHint="Drag or tap to resize"
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(e) => {
              const i = SNAP_ORDER.indexOf(snapRef.current);
              snapTo(SNAP_ORDER[e.nativeEvent.actionName === 'increment' ? Math.max(0, i - 1) : Math.min(2, i + 1)]!);
            }}
          >
            <View style={[styles.handle, { backgroundColor: c.borderStrong }]} />
          </View>
        </GestureDetector>
        <View style={{ flex: 1, paddingBottom: inTab ? 0 : insets.bottom }}>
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
              total={data?.vehicles.length ?? 0}
              now={now}
              padBottom={hiddenBelow}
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
              padBottom={hiddenBelow}
              canHistory={canHistory}
              canManage={canManage}
              liveSource={data?.source !== 'NONE'}
              onBack={backToList}
              onTyping={() => snapTo('full')}
              onFocus={() => map.current?.send({ type: 'select', id: selected.unitId, fly: true, zoom: 16 })}
              onHistory={() => {
                setMode('history');
                snapTo('half');
              }}
            />
          ) : (
            <HistoryView
              v={selected}
              padBottom={hiddenBelow}
              onBack={historyBack}
              onShapes={(h) => (h ? map.current?.send({ type: 'history', ...historyShapes(h) }) : clearHistory())}
              onFocusTrip={(t, h) => {
                const pts = h.points.filter((p) => p.fixAt >= t.startAt && p.fixAt <= t.endAt).map((p) => [p.lng, p.lat] as [number, number]);
                map.current?.send({
                  type: 'focus',
                  points: pts.length > 1 ? pts : [
                    [t.start.lng, t.start.lat],
                    [t.end.lng, t.end.lat],
                  ],
                });
              }}
            />
          )}
        </View>
      </Animated.View>
    </View>
  );
}

/** Full screen: the tapped car in a small glass card, so the map stays full screen. */
function CarCard({ v, now, bottom, onClose, onOpen }: { v: TrackedVehicle; now: number; bottom: number; onClose: () => void; onOpen: () => void }) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const pos = v.position;
  const speed = pos && moving(v) ? Math.round(pos.speedKmh ?? 0) : null;
  return (
    <Animated.View
      entering={reduce ? undefined : FadeInDown.springify().damping(20).stiffness(220)}
      exiting={reduce ? undefined : FadeOut.duration(140)}
      style={[styles.card, { bottom, backgroundColor: c.surface, borderColor: c.border, shadowColor: c.shadow }]}
    >
      <View style={styles.row}>
        <View style={[styles.thumb, { backgroundColor: c.surfaceSunken }]}>
          {/* The icon shows until (or unless) the photo loads. */}
          <Ionicons name="car-sport-outline" size={20} color={c.textTertiary} />
          {v.imageUrl ? <Image source={v.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} /> : null}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {v.registrationNumber ?? v.name}
          </Text>
          <Text variant="small" tone="secondary" numberOfLines={1}>
            {v.registrationNumber ? v.name : 'No registration'}
          </Text>
        </View>
        <IconButton icon="close" label="Close" size={44} tone="clear" onPress={onClose} />
      </View>
      <View style={[styles.row, { flexWrap: 'wrap', gap: space.xs }]}>
        <Pill label={CONNECTION[v.connection].label} tone={CONNECTION[v.connection].tone} icon={v.connection === 'ONLINE' ? 'radio' : 'cloud-offline-outline'} />
        {speed !== null ? <Pill label={`${speed} km/h`} tone="accent" icon="speedometer-outline" /> : null}
        {pos ? <Pill label={ago(pos.fixAt, now)} tone="neutral" icon="time-outline" /> : null}
      </View>
      <View style={styles.row}>
        <Button label="Details" variant="secondary" size="md" icon="list-outline" fullWidth={false} style={{ flex: 1 }} onPress={onOpen} />
        {pos ? (
          <Button
            label="Navigate"
            size="md"
            icon="navigate"
            fullWidth={false}
            style={{ flex: 1 }}
            onPress={() => void Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${pos.lat},${pos.lng}`)}
          />
        ) : null}
      </View>
    </Animated.View>
  );
}

// ------------------------------------------------------------------ map chrome

/** A dot with a slow ring, so the screen reads as live (still when motion is reduced). Green when fresh, amber when not. */
function LivePulse({ color }: { color: string }) {
  const reduce = useReduceMotion();
  const t = useSharedValue(0);
  // One ring when the screen opens, then still: an endless loop kept the UI thread busy for nothing (BUG-066).
  useEffect(() => {
    if (reduce) return;
    t.set(withRepeat(withTiming(1, { duration: 1800, easing: Easing.out(Easing.quad) }), 2, false));
  }, [reduce, t]);
  const ring = useAnimatedStyle(() => ({
    opacity: 0.55 * (1 - t.value),
    transform: [{ scale: 1 + t.value * 1.6 }],
  }));
  return (
    <View style={styles.pulseBox}>
      <Animated.View style={[styles.pulseRing, { backgroundColor: color }, ring]} />
      <View style={[styles.pulseDot, { backgroundColor: color }]} />
    </View>
  );
}

function StatChip({ color, label, value, on, glow, onPress }: { color: string; label: string; value: number | null; on?: boolean; glow?: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${value ?? 0} ${label}. Show only these`}
      accessibilityState={{ selected: Boolean(on) }}
      onPress={onPress}
      scaleTo={0.94}
      style={[styles.stat, { backgroundColor: c.glass, borderColor: on ? color : c.glassBorder }, on && { borderWidth: 1.5 }]}>
      {/* Selected: a wash of the chip's colour, so the filter is obvious. */}
      {on ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: color, opacity: 0.2 }]} /> : null}
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: color,
          shadowColor: color,
          shadowOpacity: glow ? 0.9 : 0,
          shadowRadius: 5,
          elevation: glow ? 3 : 0,
        }}
      />
      <Text variant="small" weight="bold" tabular>
        {value ?? '–'}
      </Text>
      <Text variant="caption" tone="secondary">
        {label}
      </Text>
    </PressableScale>
  );
}

function RailButton({ icon, label, active, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; active?: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      scaleTo={0.9}
      style={[
        styles.railBtn,
        {
          backgroundColor: active ? c.accent : c.glass,
          borderColor: active ? c.accent : c.glassBorder,
        },
      ]}
    >
      <Ionicons name={icon} size={20} color={active ? c.onAccent : c.text} />
    </PressableScale>
  );
}

const MAP_TYPES: {
  key: MapStyle;
  label: string;
  hint: string;
  swatch: [string, string, string];
}[] = [
  {
    key: 'auto',
    label: 'Auto',
    hint: 'Follows the app theme',
    swatch: ['#15151a', '#efe9df', '#d9bc86'],
  },
  {
    key: 'dark',
    label: 'Dark',
    hint: 'Charcoal, calm at night',
    swatch: ['#121216', '#2a2a31', '#5b5b66'],
  },
  {
    key: 'light',
    label: 'Light',
    hint: 'Clean and bright',
    swatch: ['#f2efe9', '#dedad2', '#b8b2a6'],
  },
  {
    key: 'streets',
    label: 'Streets',
    hint: 'Colour roads and places',
    swatch: ['#f4efe3', '#f7c86b', '#9fd1a3'],
  },
];

/** Map type picker: a small card beside the controls. Satellite and Mappls types join this list with the Mappls keys. */
function MapTypePicker({ pos, value, onChange, onClose }: { pos: { top?: number; bottom?: number; right: number }; value: MapStyle; onChange: (v: MapStyle) => void; onClose: () => void }) {
  const c = useTheme();
  const reduce = useReduceMotion();
  return (
    <>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close map types" />
      <Animated.View
        entering={reduce ? undefined : ZoomIn.springify().damping(18).stiffness(220)}
        exiting={reduce ? undefined : FadeOut.duration(140)}
        style={[
          styles.picker,
          {
            ...pos,
            backgroundColor: c.surface,
            borderColor: c.border,
            shadowColor: c.shadow,
          },
        ]}
      >
        <Text variant="label" tone="tertiary" style={{ marginBottom: space.xs }}>
          Map type
        </Text>
        <View style={styles.pickerGrid}>
          {MAP_TYPES.map((m) => {
            const on = m.key === value;
            return (
              <PressableScale
                key={m.key}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${m.label} map`}
                onPress={() => onChange(m.key)}
                scaleTo={0.95}
                style={[
                  styles.pickerTile,
                  {
                    borderColor: on ? c.accent : c.border,
                    backgroundColor: on ? c.accentSoft : c.surfaceRaised,
                  },
                ]}
              >
                <View style={[styles.swatch, { backgroundColor: m.swatch[0] }]}>
                  <View
                    style={[
                      styles.swatchRoad,
                      {
                        backgroundColor: m.swatch[1],
                        transform: [{ rotate: '-24deg' }],
                      },
                    ]}
                  />
                  <View
                    style={[
                      styles.swatchRoad,
                      {
                        backgroundColor: m.swatch[2],
                        top: 22,
                        transform: [{ rotate: '18deg' }],
                      },
                    ]}
                  />
                  {on ? (
                    <View style={[styles.swatchCheck, { backgroundColor: c.accent }]}>
                      <Ionicons name="checkmark" size={12} color={c.onAccent} />
                    </View>
                  ) : null}
                </View>
                <Text variant="small" weight="bold">
                  {m.label}
                </Text>
                <Text variant="caption" tone="tertiary" numberOfLines={1}>
                  {m.hint}
                </Text>
              </PressableScale>
            );
          })}
        </View>
        <View style={[styles.pickerNote, { borderTopColor: c.border }]}>
          <Ionicons name="earth-outline" size={14} color={c.textTertiary} />
          <Text variant="caption" tone="tertiary" style={{ flex: 1 }}>
            Satellite, hybrid and Mappls maps are added once the Mappls keys are set up.
          </Text>
        </View>
      </Animated.View>
    </>
  );
}

// ------------------------------------------------------------------ list

function VehicleList(p: {
  shown: TrackedVehicle[];
  /** All cars, before filters. */
  total: number;
  now: number;
  /** Sheet content hidden below the screen at the current height; padded so the last rows can be scrolled into view. */
  padBottom: number;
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
      contentContainerStyle={{
        paddingHorizontal: space.lg,
        paddingBottom: space.xl + p.padBottom,
        gap: space.sm,
      }}
      ListFooterComponent={
        p.shown.length ? (
          <Text variant="caption" tone="tertiary" align="center" style={{ paddingTop: space.xs }}>
            {p.shown.length === p.total ? `${p.total} cars` : `${p.shown.length} of ${p.total} cars`}
          </Text>
        ) : undefined
      }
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
        p.total === 0 ? (
          <EmptyState icon="car-sport-outline" title="No cars yet" body="Cars appear here once they are added to the fleet." />
        ) : (
          <View style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.xl }}>
            <Text tone="secondary" align="center">
              No cars match these filters.
            </Text>
            <Button
              label="Show all cars"
              variant="secondary"
              size="sm"
              fullWidth={false}
              onPress={() => {
                p.setQuery('');
                p.setFilter('all');
                p.setCity('');
              }}
            />
          </View>
        )
      }
      renderItem={({ item: v }) => <VehicleRow v={v} now={p.now} onPress={() => p.onSelect(v.unitId)} />}
    />
  );
}

function Led({ v, size = 10 }: { v: TrackedVehicle; size?: number }) {
  const c = useTheme();
  const color = v.connection === 'ONLINE' ? (moving(v) ? c.accent : c.success) : v.connection === 'OFFLINE' ? c.danger : v.connection === 'NO_SIGNAL' ? c.warning : c.textTertiary;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: color,
        shadowColor: color,
        shadowOpacity: moving(v) ? 0.9 : 0,
        shadowRadius: 6,
        elevation: moving(v) ? 3 : 0,
      }}
    />
  );
}

function VehicleRow({ v, now, onPress }: { v: TrackedVehicle; now: number; onPress: () => void }) {
  const c = useTheme();
  const st = STATE_LABEL[v.state];
  const speed = v.position && moving(v) ? Math.round(v.position.speedKmh ?? 0) : null;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${v.registrationNumber ?? v.name}, ${st.label}, ${CONNECTION[v.connection].label}`}
      onPress={onPress}
      scaleTo={0.98}
      glow
      style={[styles.vrow, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}
    >
      <View style={[styles.thumb, { backgroundColor: c.surfaceSunken }]}>
        <Ionicons name="car-sport-outline" size={20} color={c.textTertiary} />
        {v.imageUrl ? <Image source={v.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} recyclingKey={v.unitId} /> : null}
        <View style={[styles.thumbLed, { borderColor: c.surfaceRaised }]}>
          <Led v={v} size={9} />
        </View>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        {v.registrationNumber ? (
          <>
            <View style={[styles.plate, { borderColor: c.borderStrong }]}>
              <Text variant="caption" weight="bold" numberOfLines={1} style={{ letterSpacing: 1.2 }}>
                {v.registrationNumber}
              </Text>
            </View>
            <Text variant="small" tone="secondary" numberOfLines={1}>
              {v.name}
            </Text>
          </>
        ) : (
          <>
            {/* No plate yet: the car's name leads. */}
            <Text variant="bodyStrong" numberOfLines={1}>
              {v.name}
            </Text>
            {CITIES.find((x) => x.code && x.code === v.homeCity) ? (
              <Text variant="caption" tone="tertiary" numberOfLines={1}>
                {CITIES.find((x) => x.code === v.homeCity)!.name}
              </Text>
            ) : null}
          </>
        )}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 4 }}>
        {speed !== null ? (
          <View style={[styles.speed, { backgroundColor: c.accentSoft }]}>
            <Ionicons name="speedometer-outline" size={12} color={c.accentText} />
            <Text variant="caption" tone="accent" weight="bold" tabular>
              {speed} km/h
            </Text>
          </View>
        ) : (
          <Text variant="caption" tone="tertiary">
            {/* Same wording as the web Live page: "Parked · 5 min ago", "Offline · 3 h ago", or the tracker state. */}
            {v.position ? `${v.connection === 'ONLINE' ? 'Parked' : CONNECTION[v.connection].label} · ${ago(v.position.fixAt, now)}` : CONNECTION[v.connection].label}
          </Text>
        )}
        {/* Most cars are Available, so only the exceptions (booked, on trip, workshop…) are labelled. */}
        {v.state !== 'AVAILABLE' ? (
          <Text variant="caption" tone={st.tone === 'success' ? 'success' : st.tone === 'danger' ? 'danger' : st.tone === 'warning' ? 'warning' : st.tone === 'accent' ? 'accent' : 'secondary'}>
            {st.label}
          </Text>
        ) : null}
      </View>
    </PressableScale>
  );
}

// ------------------------------------------------------------------ detail

function Detail({
  v,
  now,
  canHistory,
  canManage,
  liveSource,
  padBottom,
  onBack,
  onFocus,
  onHistory,
  onTyping,
}: {
  v: TrackedVehicle;
  now: number;
  canHistory: boolean;
  canManage: boolean;
  liveSource: boolean;
  padBottom: number;
  onBack: () => void;
  onFocus: () => void;
  onHistory: () => void;
  /** The tracker field got focus: the sheet opens fully so the keyboard does not cover it. */
  onTyping: () => void;
}) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const pos = v.position;
  const st = STATE_LABEL[v.state];
  const conn = CONNECTION[v.connection];
  const { link, unlink } = useTrackerLink(v.unitId);
  const [deviceId, setDeviceId] = useState('');

  return (
    <ScrollView
      contentContainerStyle={{
        paddingHorizontal: space.lg,
        paddingBottom: space.xl + padBottom,
        gap: space.md,
      }}
      keyboardShouldPersistTaps="handled"
    >
      <Animated.View entering={reduce ? undefined : FadeInDown.duration(320)} style={[styles.hero, { backgroundColor: c.surfaceSunken }]}>
        {v.imageUrl ? <Image source={v.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} /> : null}
        <View style={styles.heroShade} />
        <View style={styles.heroTop}>
          <IconButton icon="chevron-back" label="All cars" tone="glass" size={44} onPress={onBack} />
        </View>
        <View style={styles.heroText}>
          {v.registrationNumber ? (
            <View style={[styles.reg, { backgroundColor: c.accent }]}>
              <Text variant="label" tone="onAccent" style={{ letterSpacing: 1.6 }}>
                {v.registrationNumber}
              </Text>
            </View>
          ) : (
            <View style={[styles.reg, { backgroundColor: 'rgba(20,18,14,0.55)' }]}>
              <Text variant="label" style={{ color: 'rgba(244,242,238,0.8)', letterSpacing: 1.2 }}>
                No registration
              </Text>
            </View>
          )}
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
          <PressableScale
            accessibilityRole="link"
            onPress={() =>
              router.push({
                pathname: '/staff/booking/[id]',
                params: { id: v.booking!.bookingId },
              })
            }
          >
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
            <Button label="Navigate" size="md" icon="navigate" fullWidth={false} style={styles.action} onPress={() => void Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${pos.lat},${pos.lng}`)} />
            {canHistory ? <Button label="History & trips" variant="secondary" size="md" icon="time-outline" fullWidth={false} style={styles.action} onPress={onHistory} /> : null}
            <Button
              label="Vehicle details"
              variant="secondary"
              size="md"
              icon="car-outline"
              fullWidth={false}
              style={styles.action}
              onPress={() =>
                router.push({
                  pathname: '/admin/car/[id]',
                  params: { id: v.unitId },
                })
              }
            />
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
          <Button
            label="Vehicle details"
            variant="secondary"
            size="sm"
            icon="car-outline"
            fullWidth={false}
            onPress={() =>
              router.push({
                pathname: '/admin/car/[id]',
                params: { id: v.unitId },
              })
            }
          />
        </View>
      )}

      {canManage ? (
        v.tracker ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: unlink.isPending, busy: unlink.isPending }}
            disabled={unlink.isPending}
            onPress={() =>
              Alert.alert(`Unlink tracker ${v.tracker!.deviceId}?`, `${v.registrationNumber ?? v.name} will stop showing on the map. Its recorded history is kept.`, [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Unlink',
                  style: 'destructive',
                  onPress: () =>
                    unlink.mutate(undefined, {
                      onSuccess: () => toast('Tracker unlinked'),
                      onError: (e) => toast(e instanceof Error ? e.message : 'Could not unlink', 'error'),
                    }),
                },
              ])
            }
            style={[styles.unlink, unlink.isPending && { opacity: 0.5 }]}
          >
            <Ionicons name="unlink-outline" size={14} color={c.textTertiary} />
            <Text variant="caption" tone="tertiary">
              {unlink.isPending ? 'Unlinking…' : `Unlink tracker ${v.tracker.deviceId}`}
            </Text>
          </Pressable>
        ) : (
          <View style={[styles.linkRow, { borderColor: c.border, backgroundColor: c.surfaceSunken }]}>
            <Ionicons name="key-outline" size={16} color={c.textTertiary} />
            <TextInput
              value={deviceId}
              onChangeText={setDeviceId}
              onFocus={onTyping}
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

function HistoryView({
  v,
  padBottom,
  onBack,
  onShapes,
  onFocusTrip,
}: {
  v: TrackedVehicle;
  padBottom: number;
  onBack: () => void;
  /** The route to draw; null clears it (loading another range, or an error). */
  onShapes: (h: TrackingHistoryResponse | null) => void;
  onFocusTrip: (t: TrackingTrip, h: TrackingHistoryResponse) => void;
}) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const [key, setKey] = useState('today');
  // Ranges that end "now" move forward every minute, so today's route keeps growing while it is open.
  const [tick, setTick] = useState(0);
  const rolling = key === 'today' || key === '24h' || key === '7d';
  useEffect(() => {
    if (!rolling) return;
    const t = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, [rolling]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const range = useMemo(() => rangeFor(key), [key, tick]);
  const h = useTrackingHistory(v.unitId, range);
  const [tab, setTab] = useState<'trips' | 'stops'>('trips');
  const [focused, setFocused] = useState<string | null>(null);
  const dayN = key.startsWith('day-') ? Number(key.slice(4)) : 0;

  useEffect(() => {
    onShapes(h.data ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [h.data]);
  // A chosen trip belongs to the range it was chosen in.
  const choose = (k: string) => {
    setKey(k);
    setFocused(null);
  };

  return (
    <ScrollView
      contentContainerStyle={{
        paddingHorizontal: space.lg,
        paddingBottom: space.xl + padBottom,
        gap: space.md,
      }}
    >
      <View style={styles.row}>
        <IconButton icon="chevron-back" label="Back to live" size={44} onPress={onBack} />
        <View style={{ flex: 1 }}>
          <Text variant="heading">Location history</Text>
          <Text variant="small" tone="secondary">
            {v.registrationNumber ?? v.name}
          </Text>
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
        {['today', 'day-1', '24h', '7d'].map((k) => (
          <Chip key={k} label={rangeFor(k).label} selected={key === k} onPress={() => choose(k)} />
        ))}
      </ScrollView>
      {/* Any earlier day, one day at a time. */}
      <View style={[styles.dayStep, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}>
        <IconButton icon="chevron-back" label="Earlier day" size={44} tone="clear" onPress={() => choose(`day-${Math.min(dayN + 1, 89)}`)} />
        <Text variant="small" weight="semibold" style={{ flex: 1, color: c.text }} align="center">
          {dayN ? rangeFor(key).label : 'Pick an earlier day'}
        </Text>
        <IconButton icon="chevron-forward" label="Later day" size={44} tone="clear" onPress={() => choose(dayN > 1 ? `day-${dayN - 1}` : 'today')} />
      </View>

      {h.isLoading ? (
        <View style={{ gap: space.sm }}>
          <Skeleton height={70} rounded={radius.md} />
          <Skeleton height={56} rounded={radius.md} />
        </View>
      ) : h.error ? (
        <ErrorState error={h.error} onRetry={() => void h.refetch()} compact />
      ) : h.data ? (
        <Animated.View entering={reduce ? undefined : FadeIn.duration(250)} style={{ gap: space.md, opacity: h.isFetching ? 0.6 : 1 }}>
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
                      style={[
                        styles.trip,
                        {
                          backgroundColor: focused === t.startAt ? c.accentSoft : c.surfaceRaised,
                          borderColor: focused === t.startAt ? c.accent : c.border,
                        },
                      ]}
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
                    <View
                      key={s.from}
                      style={[
                        styles.trip,
                        {
                          backgroundColor: c.surfaceRaised,
                          borderColor: c.border,
                        },
                      ]}
                    >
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
  header: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    gap: space.sm,
  },
  titlePill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    marginHorizontal: 'auto',
    gap: space.sm,
    paddingVertical: 9,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pulseBox: {
    width: 12,
    height: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseRing: { position: 'absolute', width: 12, height: 12, borderRadius: 6 },
  pulseDot: { width: 8, height: 8, borderRadius: 4 },
  stats: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: space.xs,
  },
  stat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space.md,
    height: 40,
    overflow: 'hidden',
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  rail: { position: 'absolute', right: space.lg, gap: space.sm },
  railBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  picker: {
    position: 'absolute',
    right: space.lg + 52,
    width: 268,
    padding: space.md,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.4,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 10 },
    elevation: 18,
  },
  pickerGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  pickerTile: {
    width: 116,
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    gap: 2,
  },
  swatch: { height: 52, borderRadius: 10, overflow: 'hidden', marginBottom: 4 },
  swatchRoad: {
    position: 'absolute',
    left: -10,
    right: -10,
    top: 14,
    height: 5,
    borderRadius: 3,
  },
  swatchCheck: {
    position: 'absolute',
    right: 5,
    top: 5,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickerNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: space.sm,
    paddingTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  thumb: {
    width: 58,
    height: 42,
    borderRadius: 10,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbLed: {
    position: 'absolute',
    right: 3,
    top: 3,
    borderRadius: 7,
    borderWidth: 2,
  },
  plate: {
    alignSelf: 'flex-start',
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 1,
  },
  speed: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  liveDot: { width: 7, height: 7, borderRadius: 4 },
  banners: {
    position: 'absolute',
    left: space.lg,
    right: 72,
    gap: space.xs,
    alignItems: 'flex-start',
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space.md,
    paddingVertical: 7,
    borderRadius: radius.md,
    borderWidth: 1,
    maxWidth: '100%',
  },
  sheetFloating: { left: space.sm, right: space.sm, borderRadius: radius.xxl },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: radius.xxl,
    borderTopRightRadius: radius.xxl,
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.35,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: -6 },
    elevation: 16,
    overflow: 'hidden',
  },
  // A thumb-sized grab area (the visible handle is small).
  sheetGrab: { alignItems: 'center', justifyContent: 'center', height: 44 },
  handle: { width: 42, height: 5, borderRadius: 3 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: 46,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 0 },
  vrow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: 12,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  hero: { height: 176, borderRadius: radius.xl, overflow: 'hidden' },
  heroShade: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(8,8,10,0.35)',
  },
  heroTop: { position: 'absolute', top: space.sm, left: space.sm },
  heroText: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    bottom: space.md,
    gap: 2,
  },
  reg: {
    alignSelf: 'flex-start',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 7,
    marginBottom: 4,
  },
  metrics: { flexDirection: 'row', gap: space.sm },
  metric: {
    flex: 1,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  rows: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  info: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: 12,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  action: { flexGrow: 1, flexBasis: '46%' },
  empty: {
    alignItems: 'center',
    gap: space.sm,
    padding: space.xl,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  unlink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    minHeight: 44,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingLeft: space.md,
    paddingRight: 6,
    height: 52,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  dayStep: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 4,
  },
  tabs: { flexDirection: 'row', padding: 3, borderRadius: radius.md },
  tab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: radius.sm,
  },
  trip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  note: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
  },
  credit: { fontSize: 9, lineHeight: 12, opacity: 0.75, flexShrink: 1 },
  statusScrim: { position: 'absolute', left: 0, right: 0, top: 0 },
  creditFull: { position: 'absolute', left: space.lg, right: space.lg },
  // The control row that rides on top of the sheet: map credits on the left, buttons on the right.
  anchor: {
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  anchorButtons: { flexDirection: 'row', gap: space.sm },
  mapLoading: { position: 'absolute', left: 0, right: 0, top: '40%', alignItems: 'center' },
  card: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.xxl,
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.4,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 10 },
    elevation: 16,
  },
});

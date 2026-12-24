import { memo, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, LngLatBoundsLike, Map as MlMap, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre finds its worker by a relative path that bundlers cannot see; bundle it explicitly and point MapLibre at it.
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import {
  ArrowLeft, CarFront, Clock, Copy, Layers, Crosshair, History, KeyRound, LocateFixed, MapPin, Maximize2, Minimize2, Minus, Plus, Navigation, Radio, Route, Search, Signal, SignalZero, Unlink, X,
} from 'lucide-react';
import type { FleetTrackingResponse, TrackedVehicle, TrackerConnection, TrackingHistoryResponse, TrackingTrip, User } from '../../../../shared/api-types';
import { ApiError, call, get, post, qs } from '../api';
import { CITIES, cityName, errorText, navigate, STATE } from '../lib';
import { Button, CarThumb, Empty, ErrorBox, Input, Pill, Select, Skeleton } from '../ui';
import { toast } from '../ui';

/**
 * LIVE FLEET TRACKING (GPS-01). Positions come only from the Paradise API (/v1/staff/tracking), which talks to the
 * tracker provider; this page never contacts a GPS vendor. Test positions are labelled on screen while the Pinpoint
 * connection is pending.
 */

maplibregl.setWorkerUrl(mapWorkerUrl);

/** Map types (Mappls and satellite types join this list once the Mappls keys are set up). `auto` follows the theme. */
type MapType = 'auto' | 'dark' | 'light' | 'streets';
const STYLE_URL = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/positron',
  streets: 'https://tiles.openfreemap.org/styles/liberty',
} as const;
const MAP_TYPES: { key: MapType; label: string; hint: string; swatch: [string, string, string] }[] = [
  { key: 'auto', label: 'Auto', hint: 'Follows the theme', swatch: ['#15151a', '#efe9df', '#d9bc86'] },
  { key: 'dark', label: 'Dark', hint: 'Charcoal', swatch: ['#121216', '#2a2a31', '#5b5b66'] },
  { key: 'light', label: 'Light', hint: 'Clean, bright', swatch: ['#f2efe9', '#dedad2', '#b8b2a6'] },
  { key: 'streets', label: 'Streets', hint: 'Colour roads', swatch: ['#f4efe3', '#f7c86b', '#9fd1a3'] },
];
const MAP_TYPE_KEY = 'paradise_admin_map_type';
const readMapType = (): MapType => {
  try {
    const v = localStorage.getItem(MAP_TYPE_KEY) as MapType | null;
    return v === 'auto' || (v !== null && v in STYLE_URL) ? (v as MapType) : 'auto';
  } catch {
    return 'auto';
  }
};
const styleFor = (t: MapType) => STYLE_URL[t === 'auto' ? theme() : t];
const HOME: [number, number] = [81.28, 21.18]; // Bhilai–Durg

/** One row of filters (BUG-066): by movement and signal, then by booking state. */
type Filter = 'all' | 'moving' | 'parked' | 'offline' | 'rented' | 'maintenance';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'moving', label: 'Moving' },
  { key: 'parked', label: 'Parked' },
  { key: 'offline', label: 'Offline' },
  { key: 'rented', label: 'On trip' },
  { key: 'maintenance', label: 'Workshop' },
];

const CONNECTION: Record<TrackerConnection, { label: string; tone: 'good' | 'bad' | 'warn' | 'muted' }> = {
  ONLINE: { label: 'Online', tone: 'good' },
  OFFLINE: { label: 'Offline', tone: 'bad' },
  NO_SIGNAL: { label: 'No signal yet', tone: 'warn' },
  NO_TRACKER: { label: 'No tracker', tone: 'muted' },
};

const can = (u: User, p: string) => u.role === 'ADMIN' || u.permissions.includes(p as never);
const theme = (): 'dark' | 'light' => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

function matches(v: TrackedVehicle, f: Filter): boolean {
  if (f === 'all') return true;
  if (f === 'moving') return moving(v);
  if (f === 'parked') return v.connection === 'ONLINE' && !moving(v);
  // A car without a tracker is not "offline": it has nothing to go offline.
  if (f === 'offline') return v.connection === 'OFFLINE' || v.connection === 'NO_SIGNAL';
  if (f === 'rented') return v.state === 'ON_RENT' || v.state === 'OVERDUE';
  return v.state === 'MAINTENANCE';
}

function ago(iso: string | null, now: number): string {
  if (!iso) return '—';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}
const timeIst = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const clockIst = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const duration = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`);
const moving = (v: TrackedVehicle) => v.connection === 'ONLINE' && (v.position?.speedKmh ?? 0) >= 5;

function useNow(every = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(t);
  }, [every]);
  return now;
}

// ------------------------------------------------------------------ data

function useFleet(enabled: boolean) {
  const [data, setData] = useState<FleetTrackingResponse>();
  const [error, setError] = useState<ApiError | null>(null);
  // A slow server (a sleeping test server takes 30 s or more to wake) must not pile up requests, and a late answer
  // must never replace a newer one (markers would glide backwards).
  const inFlight = useRef(false);
  const newest = useRef(0);
  const load = useCallback(async (force = false) => {
    if (inFlight.current && !force) return;
    inFlight.current = true;
    try {
      const d = await get<FleetTrackingResponse>('/v1/staff/tracking/fleet');
      const at = Date.parse(d.generatedAt) || Date.now();
      if (at >= newest.current) {
        newest.current = at;
        setData(d);
      }
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', String(e)));
    } finally {
      inFlight.current = false;
    }
  }, []);
  // Fetch right after each GPS sync instead of on a blind timer (BUG-066): the server syncs every `pollSeconds`, so the
  // next fetch is planned for just after the next sync (10–60 s). Nothing is fetched while the tab is hidden.
  const plan = useRef<number | undefined>(undefined);
  const latest = useRef<FleetTrackingResponse | undefined>(undefined);
  latest.current = data;
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const schedule = () => {
      window.clearTimeout(plan.current);
      if (!live || document.visibilityState !== 'visible') return;
      const d = latest.current;
      const every = Math.min(60, Math.max(10, d?.pollSeconds ?? 15)) * 1000;
      const nextSync = d?.lastSyncAt ? Date.parse(d.lastSyncAt) + every + 1500 : NaN;
      const wait = Number.isFinite(nextSync) && nextSync - Date.now() > 3000 ? Math.min(every, nextSync - Date.now()) : every;
      plan.current = window.setTimeout(() => void load().finally(schedule), wait);
    };
    void load().finally(schedule);
    const onVis = () => {
      if (document.visibilityState === 'visible') void load().finally(schedule);
      else window.clearTimeout(plan.current);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      live = false;
      window.clearTimeout(plan.current);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [enabled, load]);
  const reload = useCallback(() => load(true), [load]);
  return { data, error, reload };
}

// ------------------------------------------------------------------ map

interface PinState {
  marker: Marker;
  el: HTMLDivElement;
  from: [number, number];
  to: [number, number];
  start: number;
}

const pinLabel = (v: TrackedVehicle) => v.registrationNumber ?? v.name;

function pinHtml(el: HTMLDivElement, v: TrackedVehicle, selected: boolean) {
  const mv = moving(v);
  const cls = ['trk-pin', `c-${v.connection.toLowerCase()}`, mv ? 'is-moving' : 'is-parked', selected ? 'is-selected' : ''].join(' ');
  if (el.className !== cls) el.className = cls;
  const heading = v.position?.heading ?? null;
  const arrow = heading !== null && mv;
  const label = pinLabel(v);
  const key = `${label}|${arrow}`;
  if (el.dataset.key !== key) {
    el.dataset.key = key;
    el.innerHTML = `<span class="trk-pulse"></span><span class="trk-dot">${arrow ? '<svg viewBox="0 0 24 24"><path d="M12 3 19 20 12 16 5 20Z"/></svg>' : '<i></i>'}</span><span class="trk-tag"></span>`;
    (el.querySelector('.trk-tag') as HTMLSpanElement).textContent = label; // text, never HTML
  }
  // The arrow turns the short way round to the new heading (CSS animates the change).
  const svg = el.querySelector('svg');
  if (svg && arrow) {
    const prev = Number(svg.dataset.deg ?? heading);
    const next = prev + ((((heading - prev) % 360) + 540) % 360) - 180;
    svg.dataset.deg = String(next);
    svg.style.transform = `rotate(${next}deg)`;
  }
}

/**
 * Hides registration tags that would overlap another tag or a car, so close-together cars stay readable. The chosen
 * car wins, then moving cars; a hidden tag shows again on hover or when zoomed in far enough to separate the cars.
 */
function declutter(pins: Map<string, PinState>, selectedId: string | null, isMoving: (id: string) => boolean) {
  const items = [...pins.entries()].map(([id, p]) => ({ id, tag: p.el.querySelector<HTMLElement>('.trk-tag'), dot: p.el.querySelector<HTMLElement>('.trk-dot') }));
  // Read every box first, then write, so the browser lays out once.
  const boxes = items.map((it) => ({ ...it, t: it.tag?.getBoundingClientRect(), d: it.dot?.getBoundingClientRect() }));
  const taken: { id: string; r: DOMRect }[] = boxes.flatMap((b) => (b.d ? [{ id: b.id, r: b.d }] : []));
  const rank = (id: string) => (id === selectedId ? 0 : isMoving(id) ? 1 : 2);
  boxes.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
  const hide: HTMLElement[] = [];
  const show: HTMLElement[] = [];
  for (const b of boxes) {
    if (!b.tag || !b.t) continue;
    const r = b.t;
    // A car's own dot never hides its tag.
    const hit = taken.some(({ id, r: o }) => id !== b.id && r.left < o.right + 2 && r.right > o.left - 2 && r.top < o.bottom + 1 && r.bottom > o.top - 1);
    if (hit) hide.push(b.tag);
    else {
      show.push(b.tag);
      taken.push({ id: `${b.id}:tag`, r });
    }
  }
  hide.forEach((t) => t.classList.add('is-hidden'));
  show.forEach((t) => t.classList.remove('is-hidden'));
}

const ease = (t: number) => 1 - Math.pow(1 - t, 3);
/**
 * Keeps routes and the chosen car clear of the open panel, measured from where the panel really is: beside the map
 * on wide screens, a bottom sheet on phones. Never more padding than the map can hold (MapLibre would refuse to fit).
 */
const panelPadding = (map: MlMap) => {
  const box = map.getContainer();
  const c = box.getBoundingClientRect();
  const pad = { top: Math.min(80, c.height / 5), bottom: 50, left: 50, right: 50 };
  const panel = box.parentElement?.querySelector('.trk-panel');
  if (panel) {
    const r = panel.getBoundingClientRect();
    const sheet = r.width >= c.width * 0.8;
    if (sheet) pad.bottom = Math.max(pad.bottom, c.bottom - r.top + 24);
    else pad.right = Math.max(pad.right, c.right - r.left + 24);
  }
  pad.right = Math.max(20, Math.min(pad.right, c.width - pad.left - 120));
  pad.bottom = Math.max(20, Math.min(pad.bottom, c.height - pad.top - 100));
  return pad;
};

export interface MapControl {
  zoom: (by: number) => void;
}

const FleetMap = memo(function FleetMap({
  vehicles, selectedId, onSelect, onBlank, onTrouble, control, history, focusTrip, fitSignal, flySignal, mapType,
}: {
  mapType: MapType;
  /** A click on the map itself (not a car). */
  onBlank: () => void;
  /** Map tiles or style failing to load (true) or loading again (false). */
  onTrouble: (bad: boolean) => void;
  control: MutableRefObject<MapControl | null>;
  vehicles: TrackedVehicle[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  history: TrackingHistoryResponse | null;
  focusTrip: TrackingTrip | null;
  fitSignal: number;
  flySignal: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const pins = useRef(new Map<string, PinState>());
  const raf = useRef(0);
  const [ready, setReady] = useState(false);
  const fitted = useRef(false);
  const lastFit = useRef(0);
  const flown = useRef('');
  const overlay = useRef<Overlay>({ history, focusTrip });
  overlay.current = { history, focusTrip };
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const vehiclesRef = useRef(vehicles);
  vehiclesRef.current = vehicles;
  const onBlankRef = useRef(onBlank);
  onBlankRef.current = onBlank;
  const onTroubleRef = useRef(onTrouble);
  onTroubleRef.current = onTrouble;
  const tidy = useRef(0);
  const scheduleDeclutter = useCallback(() => {
    if (tidy.current) return;
    tidy.current = requestAnimationFrame(() => {
      tidy.current = 0;
      const byId = new Map<string, TrackedVehicle>(vehiclesRef.current.map((v) => [v.unitId, v]));
      declutter(pins.current, selectedRef.current, (id) => {
        const v = byId.get(id);
        return Boolean(v && moving(v));
      });
    });
  }, []);
  const mapTypeRef = useRef(mapType);
  useEffect(() => {
    const map = mapRef.current;
    // diff: false always rebuilds the style, so 'style.load' fires and the route layers are added back.
    if (map && mapTypeRef.current !== mapType && styleFor(mapTypeRef.current) !== styleFor(mapType)) map.setStyle(styleFor(mapType), { diff: false });
    mapTypeRef.current = mapType;
  }, [mapType]);

  // Create the map once; switch its style with the admin theme.
  useEffect(() => {
    if (!box.current) return;
    const map = new maplibregl.Map({
      container: box.current,
      style: styleFor(mapTypeRef.current),
      center: HOME,
      zoom: 10.5,
      // Credits sit bottom-left, clear of the panel and the assistant button; zoom buttons are with the map tools.
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      fadeDuration: 150,
    });
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
    map.touchZoomRotate.disableRotation();
    map.on('load', () => setReady(true));
    let trouble = false;
    map.on('error', (e) => {
      console.warn('[map]', e.error?.message ?? e);
      if (!trouble) onTroubleRef.current((trouble = true));
    });
    map.on('idle', () => {
      if (trouble) onTroubleRef.current((trouble = false));
    });
    map.on('click', () => onBlankRef.current());
    map.on('move', scheduleDeclutter);
    control.current = { zoom: (by) => map.easeTo({ zoom: map.getZoom() + by, duration: 300 }) };
    // The free style references a decorative pattern it does not ship; a transparent pixel keeps the log clean.
    map.setMissingStyleImageResolver((id) => {
      if (!map.hasImage(id)) map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
    });
    map.on('style.load', () => drawOverlay(map, overlay, true));
    mapRef.current = map;
    // Development only: lets the browser tests inspect the map (never in production builds).
    if (import.meta.env.DEV) (window as Window & { __trkMap?: MlMap }).__trkMap = map;
    const obs = new MutationObserver(() => {
      if (mapTypeRef.current === 'auto') map.setStyle(styleFor('auto'), { diff: false });
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      obs.disconnect();
      control.current = null;
      cancelAnimationFrame(raf.current);
      cancelAnimationFrame(tidy.current);
      tidy.current = 0;
      pins.current.forEach((p) => p.marker.remove());
      pins.current.clear();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Markers: create, restyle, and glide to new positions (1.2 s ease) instead of jumping.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const seen = new Set<string>();
    const now = performance.now();
    for (const v of vehicles) {
      if (!v.position) continue;
      seen.add(v.unitId);
      const target: [number, number] = [v.position.lng, v.position.lat];
      let p = pins.current.get(v.unitId);
      if (!p) {
        // MapLibre owns the outer element's classes and transform; the pin is styled on an inner element.
        const outer = document.createElement('div');
        const el = document.createElement('div');
        outer.appendChild(el);
        // Keyboard users can Tab to a car and press Enter.
        outer.tabIndex = 0;
        outer.setAttribute('role', 'button');
        outer.addEventListener('click', (e) => {
          e.stopPropagation();
          onSelectRef.current(v.unitId);
        });
        outer.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          onSelectRef.current(v.unitId);
        });
        const marker = new maplibregl.Marker({ element: outer, anchor: 'center' }).setLngLat(target).addTo(map);
        p = { marker, el, from: target, to: target, start: 0 };
        pins.current.set(v.unitId, p);
      } else if (p.to[0] !== target[0] || p.to[1] !== target[1]) {
        const cur = p.marker.getLngLat();
        p.from = [cur.lng, cur.lat];
        p.to = target;
        p.start = now;
      }
      pinHtml(p.el, v, v.unitId === selectedId);
      const outerEl = p.marker.getElement();
      outerEl.style.zIndex = v.unitId === selectedId ? '5' : moving(v) ? '3' : '1';
      outerEl.setAttribute('aria-label', `${pinLabel(v)}, ${v.name}, ${moving(v) ? `moving at ${Math.round(v.position.speedKmh ?? 0)} km/h` : CONNECTION[v.connection].label}`);
    }
    for (const [id, p] of pins.current) {
      if (!seen.has(id)) {
        p.marker.remove();
        pins.current.delete(id);
      }
    }
    cancelAnimationFrame(raf.current);
    const step = () => {
      const t = performance.now();
      let busy = false;
      for (const p of pins.current.values()) {
        if (!p.start) continue;
        const k = Math.min(1, (t - p.start) / 1200);
        const e = ease(k);
        p.marker.setLngLat([p.from[0] + (p.to[0] - p.from[0]) * e, p.from[1] + (p.to[1] - p.from[1]) * e]);
        if (k < 1) busy = true;
        else p.start = 0;
      }
      scheduleDeclutter();
      if (busy) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  }, [vehicles, selectedId, scheduleDeclutter]);

  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // Fit to the whole fleet once on first data, then only when "Fit all" is pressed (never on a refresh or a search).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const pts = vehicles.filter((v) => v.position).map((v) => [v.position!.lng, v.position!.lat] as [number, number]);
    if (!pts.length) return;
    if (fitted.current && fitSignal === lastFit.current) return;
    fitted.current = true;
    lastFit.current = fitSignal;
    const b = new maplibregl.LngLatBounds(pts[0], pts[0]);
    pts.forEach((p) => b.extend(p));
    map.fitBounds(b, { padding: selectedRef.current ? panelPadding(map) : { top: 90, bottom: 60, left: 60, right: 90 }, maxZoom: 14, duration: fitSignal ? 900 : 0 });
  }, [vehicles, ready, fitSignal]);

  // Fly to the selected car: once per selection or "View on map" press, including when its position arrives later
  // (a /tracking/<car> link opened before the fleet has loaded).
  const selectedHasPosition = vehicles.some((x) => x.unitId === selectedId && x.position);
  useEffect(() => {
    const map = mapRef.current;
    const v = vehicles.find((x) => x.unitId === selectedId);
    if (!selectedId) flown.current = '';
    if (!map || !ready || !v?.position || history) return;
    const key = `${selectedId}|${flySignal}`;
    if (flown.current === key) return;
    flown.current = key;
    // An offset, not `padding`: padding given to flyTo stays on the map and would be added to every later fit.
    const p = panelPadding(map);
    map.flyTo({ center: [v.position.lng, v.position.lat], zoom: Math.max(map.getZoom(), flySignal ? 16 : 14), speed: 1.4, curve: 1.3, offset: [(p.left - p.right) / 2, (p.top - p.bottom) / 2], essential: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, ready, flySignal, selectedHasPosition, history]);

  // Re-check overlapping tags when the chosen car changes (it gets priority).
  useEffect(scheduleDeclutter, [selectedId, scheduleDeclutter]);

  // History route, trip ends and stops.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    drawOverlay(map, overlay);
    if (history && history.points.length > 1) {
      const b = new maplibregl.LngLatBounds([history.points[0].lng, history.points[0].lat], [history.points[0].lng, history.points[0].lat]);
      history.points.forEach((p) => b.extend([p.lng, p.lat]));
      map.fitBounds(b, { padding: panelPadding(map), maxZoom: 15, duration: 800 });
    }
  }, [history, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    drawOverlay(map, overlay);
    if (!focusTrip || !history) return;
    const inTrip = history.points.filter((p) => p.fixAt >= focusTrip.startAt && p.fixAt <= focusTrip.endAt);
    const pts = inTrip.length > 1 ? inTrip : [{ lng: focusTrip.start.lng, lat: focusTrip.start.lat }, { lng: focusTrip.end.lng, lat: focusTrip.end.lat }];
    const b = new maplibregl.LngLatBounds([pts[0].lng, pts[0].lat], [pts[0].lng, pts[0].lat]);
    pts.forEach((p) => b.extend([p.lng, p.lat]));
    map.fitBounds(b as LngLatBoundsLike, { padding: panelPadding(map), maxZoom: 16, duration: 700 });
  }, [focusTrip, history, ready]);

  return <div ref={box} className="trk-map" role="region" aria-label="Fleet map" />;
});

interface Overlay {
  history: TrackingHistoryResponse | null;
  focusTrip: TrackingTrip | null;
}

/**
 * Route as separate lines wherever data stopped for 10+ minutes (no straight line is drawn across a gap), trip
 * starts and ends, stops, and the chosen trip drawn brighter on top.
 */
function drawOverlay(map: MlMap, ref: MutableRefObject<Overlay>, styleJustLoaded = false) {
  const { history: h, focusTrip } = ref.current;
  // Layers can be added once the style is in: on 'style.load' it is, even though isStyleLoaded() can still be false
  // while tiles load. Otherwise wait for the map to settle and draw the latest data then.
  if (!map.getSource('trk-route') && !styleJustLoaded && !map.isStyleLoaded()) {
    map.once('idle', () => drawOverlay(map, ref));
    return;
  }
  const lines: [number, number][][] = [];
  let cur: [number, number][] = [];
  if (h) {
    h.points.forEach((p, i) => {
      if (i > 0 && Date.parse(p.fixAt) - Date.parse(h.points[i - 1].fixAt) > 10 * 60_000) {
        if (cur.length > 1) lines.push(cur);
        cur = [];
      }
      cur.push([p.lng, p.lat]);
    });
    if (cur.length > 1) lines.push(cur);
  }
  const route = { type: 'FeatureCollection' as const, features: lines.map((coordinates) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates } })) };
  const marks = {
    type: 'FeatureCollection' as const,
    features: h
      ? [
          ...h.stops.map((s) => ({ type: 'Feature' as const, properties: { kind: 'stop' }, geometry: { type: 'Point' as const, coordinates: [s.lng, s.lat] } })),
          ...h.trips.flatMap((t) => [
            { type: 'Feature' as const, properties: { kind: 'start' }, geometry: { type: 'Point' as const, coordinates: [t.start.lng, t.start.lat] } },
            { type: 'Feature' as const, properties: { kind: 'end' }, geometry: { type: 'Point' as const, coordinates: [t.end.lng, t.end.lat] } },
          ]),
        ]
      : [],
  };
  const r = map.getSource('trk-route') as GeoJSONSource | undefined;
  if (r) r.setData(route);
  else {
    map.addSource('trk-route', { type: 'geojson', data: route });
    map.addLayer({ id: 'trk-route-glow', type: 'line', source: 'trk-route', paint: { 'line-color': '#d9bc86', 'line-width': 10, 'line-opacity': 0.18, 'line-blur': 4 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
    map.addLayer({ id: 'trk-route', type: 'line', source: 'trk-route', paint: { 'line-color': '#e3c58c', 'line-width': 3.5 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
  }
  const focusLine = {
    type: 'FeatureCollection' as const,
    features:
      h && focusTrip
        ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: h.points.filter((p) => p.fixAt >= focusTrip.startAt && p.fixAt <= focusTrip.endAt).map((p) => [p.lng, p.lat]) } }].filter((f) => f.geometry.coordinates.length > 1)
        : [],
  };
  const f = map.getSource('trk-focus') as GeoJSONSource | undefined;
  if (f) f.setData(focusLine);
  else {
    map.addSource('trk-focus', { type: 'geojson', data: focusLine });
    map.addLayer({ id: 'trk-focus', type: 'line', source: 'trk-focus', paint: { 'line-color': '#fff1cf', 'line-width': 5.5 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
  }
  // Pale gold reads on dark maps; light maps need a deeper gold. The rest of the route steps back while one trip is chosen.
  const light = styleFor(readMapType()) !== STYLE_URL.dark;
  map.setPaintProperty('trk-route', 'line-color', light ? '#a8771f' : '#e3c58c');
  map.setPaintProperty('trk-route-glow', 'line-color', light ? '#c9a36a' : '#d9bc86');
  map.setPaintProperty('trk-focus', 'line-color', light ? '#6b4508' : '#fff1cf');
  map.setPaintProperty('trk-route', 'line-opacity', focusLine.features.length ? 0.4 : 1);
  const m = map.getSource('trk-marks') as GeoJSONSource | undefined;
  if (m) m.setData(marks);
  else {
    map.addSource('trk-marks', { type: 'geojson', data: marks });
    map.addLayer({
      id: 'trk-marks',
      type: 'circle',
      source: 'trk-marks',
      paint: {
        'circle-radius': ['match', ['get', 'kind'], 'stop', 6, 5],
        'circle-color': ['match', ['get', 'kind'], 'start', '#5fd38c', 'end', '#ff7a70', '#f3b955'],
        'circle-stroke-color': '#111',
        'circle-stroke-width': 2,
      },
    });
  }
}

// ------------------------------------------------------------------ detail + history panels

function Detail({
  v, meta, user, onClose, onHistory, onFocus, onChanged,
}: {
  v: TrackedVehicle;
  meta: FleetTrackingResponse;
  user: User;
  onClose: () => void;
  onHistory: () => void;
  onFocus: () => void;
  onChanged: () => void;
}) {
  const now = useNow(10_000);
  const st = STATE[v.state];
  const conn = CONNECTION[v.connection];
  const pos = v.position;
  const coords = pos ? `${pos.lat.toFixed(6)}, ${pos.lng.toFixed(6)}` : null;
  const [deviceId, setDeviceId] = useState('');
  const [busy, setBusy] = useState(false);
  const manage = can(user, 'vehicles:manage');

  const link = async () => {
    setBusy(true);
    try {
      await call('PUT', `/v1/staff/tracking/units/${v.unitId}/tracker`, { deviceId: deviceId.trim() });
      if (meta.source !== 'NONE') await post('/v1/staff/tracking/sync').catch(() => undefined);
      toast('Tracker linked');
      setDeviceId('');
      onChanged();
    } catch (e) {
      toast(errorText(e), 'bad');
    } finally {
      setBusy(false);
    }
  };
  const unlink = async () => {
    if (!window.confirm(`Unlink tracker ${v.tracker?.deviceId} from ${v.registrationNumber ?? v.name}? Its history is kept.`)) return;
    setBusy(true);
    try {
      await call('DELETE', `/v1/staff/tracking/units/${v.unitId}/tracker`);
      toast('Tracker unlinked');
      onChanged();
    } catch (e) {
      toast(errorText(e), 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="trk-panel glass" role="dialog" aria-label={`${v.name} tracking`}>
      <button className="icon-btn trk-close" onClick={onClose} aria-label="Close">
        <X size={18} />
      </button>
      <div className="trk-hero">
        <CarThumb src={v.imageUrl} alt={v.name} className="trk-hero-img" />
        <div className="trk-hero-shade" />
        <div className="trk-hero-text">
          {v.registrationNumber ? <div className="trk-reg">{v.registrationNumber}</div> : <div className="trk-reg is-missing">No registration</div>}
          <div className="strong">{v.name}</div>
          <div className="muted small">{v.brand} · {v.category} · {cityName(v.homeCity)}</div>
        </div>
      </div>
      <div className="trk-pills">
        <Pill tone={st.tone}>{st.label}</Pill>
        <Pill tone={conn.tone}>
          <span className={`trk-led c-${v.connection.toLowerCase()}`} />
          {conn.label}
        </Pill>
        {v.booking ? (
          <a className="pill pill-gold" href={`#/bookings/${v.booking.bookingId}`}>
            {v.booking.reference} · until {timeIst(v.booking.until)}
          </a>
        ) : null}
      </div>

      {pos ? (
        <>
          <div className="trk-metrics">
            <div>
              <span>Speed</span>
              <b className="num">{pos.speedKmh === null ? '—' : `${Math.round(pos.speedKmh)}`}<small>{pos.speedKmh === null ? '' : ' km/h'}</small></b>
            </div>
            <div>
              <span>Ignition</span>
              <b>{pos.ignition === null ? '—' : pos.ignition ? 'On' : 'Off'}</b>
            </div>
            <div>
              <span>{v.connection === 'ONLINE' ? 'Updated' : 'Last seen'}</span>
              <b>{ago(pos.fixAt, now)}</b>
            </div>
          </div>
          <div className="trk-rows">
            <div>
              <MapPin size={15} />
              <span>{v.connection === 'ONLINE' ? 'Current location' : 'Last known location'}</span>
              <button className="trk-copy num" onClick={() => void navigator.clipboard?.writeText(coords ?? '').then(() => toast('Coordinates copied'))} title="Copy coordinates">
                {coords} <Copy size={13} />
              </button>
            </div>
            <div>
              <Clock size={15} />
              <span>GPS time</span>
              <b>{timeIst(pos.fixAt)}</b>
            </div>
            {v.tracker ? (
              <div>
                <Radio size={15} />
                <span>Tracker</span>
                <b className="num">{v.tracker.deviceId}</b>
              </div>
            ) : null}
          </div>
          <div className="trk-actions">
            <Button onClick={onFocus}>
              <Crosshair size={16} /> View on map
            </Button>
            <a className="btn btn-primary" href={`https://www.google.com/maps/dir/?api=1&destination=${pos.lat},${pos.lng}`} target="_blank" rel="noopener noreferrer">
              <Navigation size={16} /> Navigate
            </a>
            {can(user, 'tracking:history') ? (
              <Button onClick={onHistory}>
                <History size={16} /> History & trips
              </Button>
            ) : null}
            <Button onClick={() => navigate(`/car/${v.unitId}`)}>
              <CarFront size={16} /> Vehicle details
            </Button>
          </div>
        </>
      ) : (
        <div className="trk-empty">
          {v.connection === 'NO_TRACKER' ? <SignalZero size={22} /> : <Signal size={22} />}
          <div className="strong">{v.connection === 'NO_TRACKER' ? 'No GPS tracker linked' : 'Waiting for the first GPS signal'}</div>
          <div className="muted small">
            {v.connection === 'NO_TRACKER'
              ? 'Link the Pinpoint tracker fitted in this car using its device ID or IMEI.'
              : `Tracker ${v.tracker?.deviceId} has not sent a valid position yet. It appears here once it does.`}
          </div>
          <div className="row gap-xs">
            <Button onClick={() => navigate(`/car/${v.unitId}`)}>
              <CarFront size={16} /> Vehicle details
            </Button>
            {v.tracker && can(user, 'tracking:history') ? (
              <Button onClick={onHistory}>
                <History size={16} /> History
              </Button>
            ) : null}
          </div>
        </div>
      )}

      {manage ? (
        <div className="trk-manage">
          {v.tracker ? (
            <button className="trk-link-btn" onClick={() => void unlink()} disabled={busy}>
              <Unlink size={14} /> Unlink tracker {v.tracker.deviceId}
            </button>
          ) : (
            <form
              className="trk-link-form"
              onSubmit={(e) => {
                e.preventDefault();
                void link();
              }}
            >
              <KeyRound size={15} />
              <Input placeholder="Tracker device ID / IMEI" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} maxLength={64} aria-label="Tracker device ID" />
              <Button variant="primary" busy={busy} disabled={deviceId.trim().length < 3}>
                Link
              </Button>
            </form>
          )}
        </div>
      ) : null}
    </div>
  );
}

type Preset = 'today' | 'yesterday' | '24h' | '7d' | 'custom';
function rangeFor(p: Preset, customFrom: string, customTo: string): { from: string; to: string } {
  const now = new Date();
  const istMidnight = (daysAgo: number) => {
    const ist = new Date(now.getTime() + 5.5 * 3_600_000);
    const ymd = ist.toISOString().slice(0, 10);
    return new Date(Date.parse(`${ymd}T00:00:00+05:30`) - daysAgo * 86_400_000);
  };
  if (p === 'today') return { from: istMidnight(0).toISOString(), to: now.toISOString() };
  if (p === 'yesterday') return { from: istMidnight(1).toISOString(), to: istMidnight(0).toISOString() };
  if (p === '7d') return { from: new Date(now.getTime() - 7 * 86_400_000 + 60_000).toISOString(), to: now.toISOString() };
  if (p === 'custom' && customFrom && customTo) return { from: new Date(`${customFrom}:00+05:30`).toISOString(), to: new Date(`${customTo}:00+05:30`).toISOString() };
  return { from: new Date(now.getTime() - 86_400_000).toISOString(), to: now.toISOString() };
}

function HistoryPanel({
  v, onBack, onLoaded, onFocusTrip, focusTrip,
}: {
  v: TrackedVehicle;
  onBack: () => void;
  onLoaded: (h: TrackingHistoryResponse | null) => void;
  onFocusTrip: (t: TrackingTrip | null) => void;
  focusTrip: TrackingTrip | null;
}) {
  const [preset, setPreset] = useState<Preset>('today');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [data, setData] = useState<TrackingHistoryResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<'trips' | 'stops'>('trips');
  // Only the newest request may show: "7 days" answered after "Today" must not replace it.
  const seq = useRef(0);

  const load = useCallback(async () => {
    const r = rangeFor(preset, customFrom, customTo);
    const id = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const h = await get<TrackingHistoryResponse>(`/v1/staff/tracking/units/${v.unitId}/history${qs(r)}`);
      if (id !== seq.current) return;
      setData(h);
      onLoaded(h);
    } catch (e) {
      if (id !== seq.current) return;
      setError(e);
      setData(null);
      onLoaded(null);
    } finally {
      if (id === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, customFrom, customTo, v.unitId]);

  useEffect(() => {
    // A chosen trip belongs to the old range.
    onFocusTrip(null);
    if (preset !== 'custom') void load();
    else {
      seq.current++;
      setData(null);
      setLoading(false);
      onLoaded(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, load]);
  useEffect(
    () => () => {
      seq.current++;
      onLoaded(null);
    },
    [onLoaded],
  );
  const span = customFrom && customTo ? Date.parse(`${customTo}:00+05:30`) - Date.parse(`${customFrom}:00+05:30`) : 0;
  const customOk = span > 0 && span <= 7 * 86_400_000;
  const customHint = !customFrom || !customTo ? 'India time · up to 7 days at a time' : span <= 0 ? 'The end must be after the start.' : span > 7 * 86_400_000 ? 'Choose 7 days or less.' : 'India time';
  const nowLocal = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 16);

  return (
    <div className="trk-panel glass trk-history" role="dialog" aria-label={`${v.name} history`}>
      <div className="trk-hist-head">
        <button className="icon-btn" onClick={onBack} aria-label="Back to live">
          <ArrowLeft size={18} />
        </button>
        <div>
          <div className="strong">Location history</div>
          <div className="muted small">{v.registrationNumber ?? v.name}</div>
        </div>
      </div>
      <div className="trk-presets">
        {(['today', 'yesterday', '24h', '7d', 'custom'] as Preset[]).map((p) => (
          <button key={p} className={`chip ${preset === p ? 'on' : ''}`} onClick={() => setPreset(p)}>
            {p === 'today' ? 'Today' : p === 'yesterday' ? 'Yesterday' : p === '24h' ? 'Last 24 h' : p === '7d' ? '7 days' : 'Custom'}
          </button>
        ))}
      </div>
      {preset === 'custom' ? (
        <form
          className="trk-custom"
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
        >
          <Input type="datetime-local" value={customFrom} max={nowLocal} onChange={(e) => setCustomFrom(e.target.value)} aria-label="From (India time)" />
          <Input type="datetime-local" value={customTo} max={nowLocal} onChange={(e) => setCustomTo(e.target.value)} aria-label="To (India time)" />
          <Button variant="primary" disabled={!customOk} busy={loading}>
            Show
          </Button>
          <div className="muted small trk-custom-note">{customHint}</div>
        </form>
      ) : null}

      {loading && !data ? (
        <div className="trk-hist-body">
          <Skeleton h={70} />
          <Skeleton h={56} />
          <Skeleton h={56} />
        </div>
      ) : error ? (
        <ErrorBox error={error} onRetry={() => void load()} />
      ) : data ? (
        <div className={`trk-hist-body ${loading ? 'is-loading' : ''}`}>
          <div className="trk-metrics">
            <div>
              <span>Distance</span>
              <b className="num">{data.distanceKm.toFixed(1)}<small> km</small></b>
            </div>
            <div>
              <span>Trips</span>
              <b className="num">{data.trips.length}</b>
            </div>
            <div>
              <span>Stops</span>
              <b className="num">{data.stops.length}</b>
            </div>
          </div>
          {data.note ? <div className="trk-note">{data.note}</div> : null}
          {data.dataGaps > 0 ? <div className="trk-note">{data.dataGaps} gap{data.dataGaps > 1 ? 's' : ''} without GPS data in this period; the route is not joined across them.</div> : null}
          {data.trips.length || data.stops.length ? (
            <>
              <div className="trk-tabs">
                <button className={tab === 'trips' ? 'on' : ''} onClick={() => setTab('trips')}>
                  Trips
                </button>
                <button className={tab === 'stops' ? 'on' : ''} onClick={() => setTab('stops')}>
                  Stops
                </button>
              </div>
              <div className="trk-list-scroll">
                {tab === 'trips'
                  ? [...data.trips].reverse().map((t) => (
                      <button key={t.startAt} className={`trk-trip ${focusTrip?.startAt === t.startAt ? 'on' : ''}`} onClick={() => onFocusTrip(focusTrip?.startAt === t.startAt ? null : t)}>
                        <Route size={16} />
                        <div>
                          <div className="strong small">
                            {clockIst(t.startAt)} – {clockIst(t.endAt)}
                          </div>
                          <div className="muted small">
                            {new Date(t.startAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })} · {duration(t.minutes)}
                            {t.maxSpeedKmh !== null ? ` · max ${Math.round(t.maxSpeedKmh)} km/h` : ''}
                          </div>
                        </div>
                        <b className="num">{t.distanceKm.toFixed(1)} km</b>
                      </button>
                    ))
                  : [...data.stops].reverse().map((s) => (
                      <div key={s.from} className="trk-trip">
                        <MapPin size={16} />
                        <div>
                          <div className="strong small">
                            {clockIst(s.from)} – {clockIst(s.to)}
                          </div>
                          <div className="muted small num">
                            {s.lat.toFixed(5)}, {s.lng.toFixed(5)}
                          </div>
                        </div>
                        <b>{duration(s.minutes)}</b>
                      </div>
                    ))}
              </div>
            </>
          ) : null}
          <div className="muted small">{data.totalPoints.toLocaleString('en-IN')} GPS positions recorded</div>
        </div>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ page

export function Tracking({ user, unitParam }: { user: User; unitParam?: string }) {
  const allowed = can(user, 'tracking:view');
  const { data, error, reload } = useFleet(allowed);
  const [query, setQuery] = useState('');
  const [city, setCity] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(unitParam ?? null);
  const [mode, setMode] = useState<'live' | 'history'>('live');
  const [history, setHistory] = useState<TrackingHistoryResponse | null>(null);
  const [focusTrip, setFocusTrip] = useState<TrackingTrip | null>(null);
  const [fitSignal, setFitSignal] = useState(0);
  const [focusSignal, setFocusSignal] = useState(0);
  const [mapType, setMapType] = useState<MapType>(readMapType);
  const [picker, setPicker] = useState(false);
  // Full-screen map: the map fills the window, and the browser goes full screen where it allows (not iPhone Safari).
  const stage = useRef<HTMLElement>(null);
  const [full, setFull] = useState(false);
  const toggleFull = () => {
    setPicker(false);
    if (full) {
      setFull(false);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      return;
    }
    setFull(true);
    // The whole page goes full screen (so messages such as "Coordinates copied" still show) and the map fills it.
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };
  useEffect(() => {
    const sync = () => {
      if (!document.fullscreenElement) setFull(false);
    };
    document.addEventListener('fullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);
  const chooseMapType = (t: MapType) => {
    setMapType(t);
    setPicker(false);
    try {
      localStorage.setItem(MAP_TYPE_KEY, t);
    } catch {
      /* private mode */
    }
  };
  const now = useNow(10_000);

  // Browser back/forward between cars: start each car in its live view.
  useEffect(() => {
    setSelectedId(unitParam ?? null);
    setMode('live');
    setFocusTrip(null);
  }, [unitParam]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/\s+/g, '');
    return (data?.vehicles ?? []).filter(
      (v) =>
        matches(v, filter) &&
        (!city || v.homeCity === city) &&
        (!q || (v.registrationNumber ?? '').toLowerCase().replace(/\s+/g, '').includes(q) || v.name.toLowerCase().replace(/\s+/g, '').includes(q)),
    );
  }, [data, query, city, filter]);
  const selected = data?.vehicles.find((v) => v.unitId === selectedId) ?? null;
  const mapVehicles = useMemo(() => (selected && !shown.includes(selected) ? [...shown, selected] : shown), [shown, selected]);
  const counts = useMemo(() => {
    const vs = data?.vehicles ?? [];
    return Object.fromEntries(FILTERS.map((f) => [f.key, vs.filter((v) => matches(v, f.key)).length])) as Record<Filter, number>;
  }, [data]);

  const select = useCallback((id: string) => {
    setMode('live');
    setFocusTrip(null);
    setSelectedId(id);
    navigate(`/tracking/${id}`);
  }, []);
  const close = () => {
    setSelectedId(null);
    setMode('live');
    setHistory(null);
    navigate('/tracking');
  };
  const onHistoryLoaded = useCallback((h: TrackingHistoryResponse | null) => setHistory(h), []);
  const mapControl = useRef<MapControl | null>(null);
  const [mapTrouble, setMapTrouble] = useState(false);
  // Clicking empty map closes the car panel (not during history, where the route is being read).
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const onBlank = useCallback(() => {
    setPicker(false);
    if (modeRef.current === 'live' && selectedRef.current) {
      setSelectedId(null);
      navigate('/tracking');
    }
  }, []);

  // Esc steps back one level: map types, then full screen, then history, then the car panel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target instanceof HTMLElement && e.target.closest('input, select, textarea'))) return;
      if (picker) setPicker(false);
      else if (full && !document.fullscreenElement) setFull(false);
      else if (mode === 'history') {
        setMode('live');
        setFocusTrip(null);
      } else if (selectedId) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picker, full, mode, selectedId, close]);
  // A click outside the map types closes them.
  useEffect(() => {
    if (!picker) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest('.trk-tools'))) setPicker(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [picker]);
  // With a car panel open on a narrow map, the tools move to the bottom-left so nothing is cut off.
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth < 820));
    ro.observe(el);
    return () => ro.disconnect();
  }, [allowed]);

  if (!allowed) {
    return (
      <div className="page">
        <Empty icon={<LocateFixed size={22} />} title="Live fleet tracking" body="Your account does not have access to vehicle locations. Ask the owner to grant “tracking”." />
      </div>
    );
  }

  return (
    <div className={`page trk ${error && data ? 'is-stale' : ''}`}>
      <aside className="trk-side glass">
        <div className="trk-title">
          <div className="eyebrow">Live</div>
          <div className="trk-count num">{data ? `${counts.all} ${counts.all === 1 ? 'car' : 'cars'}` : '…'}</div>
        </div>
        <div className="trk-filters" role="group" aria-label="Show">
          {FILTERS.filter((f) => f.key === 'all' || f.key === filter || counts[f.key] > 0).map((f) => (
            <button key={f.key} className={`chip trk-chip k-${f.key} ${filter === f.key ? 'on' : ''}`} aria-pressed={filter === f.key} onClick={() => setFilter(filter === f.key ? 'all' : f.key)}>
              {f.key !== 'all' && f.key !== 'rented' && f.key !== 'maintenance' ? <i /> : null}
              {f.label} <b className="num">{counts[f.key]}</b>
            </button>
          ))}
        </div>
        <div className="trk-find">
          <label className="trk-search">
            <Search size={16} />
            <input placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search vehicles" />
          </label>
          <Select value={city} onChange={(e) => setCity(e.target.value)} aria-label="City">
            <option value="">All cities</option>
            {CITIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="trk-list">
          {!data && !error
            ? [0, 1, 2, 3, 4].map((i) => <Skeleton key={i} h={64} />)
            : shown.map((v) => (
                <button key={v.unitId} className={`trk-row ${v.unitId === selectedId ? 'on' : ''}`} onClick={() => select(v.unitId)}>
                  <span className={`trk-led c-${v.connection.toLowerCase()} ${moving(v) ? 'is-moving' : ''}`} />
                  <div className="trk-row-text">
                    <div className="strong small trk-row-reg truncate">{v.registrationNumber ?? v.name}</div>
                    <div className="muted small truncate">{v.registrationNumber ? v.name : (CITIES.find((c) => c.code === v.homeCity)?.name ?? '')}</div>
                  </div>
                  <div className="trk-row-meta">
                    {v.state !== 'AVAILABLE' ? <span className={`small ${STATE[v.state].tone}-text`}>{STATE[v.state].label}</span> : null}
                    <span className={`small ${moving(v) ? 'trk-speed' : 'muted'}`}>
                      {moving(v)
                        ? `${Math.round(v.position?.speedKmh ?? 0)} km/h`
                        : v.connection === 'ONLINE'
                          ? `Parked${v.position ? ` · ${ago(v.position.fixAt, now)}` : ''}`
                          : `${CONNECTION[v.connection].label}${v.position ? ` · ${ago(v.position.fixAt, now)}` : ''}`}
                    </span>
                  </div>
                </button>
              ))}
          {data && shown.length === 0 ? <div className="muted small trk-none">No cars match these filters.</div> : null}
        </div>
      </aside>

      <section ref={stage} className={`trk-stage ${full ? 'is-full' : ''} ${narrow ? 'narrow' : ''}`}>
        <FleetMap
          vehicles={mapVehicles}
          selectedId={selectedId}
          onSelect={select}
          onBlank={onBlank}
          onTrouble={setMapTrouble}
          control={mapControl}
          history={mode === 'history' ? history : null}
          focusTrip={focusTrip}
          fitSignal={fitSignal}
          flySignal={focusSignal}
          mapType={mapType}
        />
        <div className={`trk-tools ${selected ? 'with-panel' : ''}`}>
          <button className={`trk-tool ${full ? 'on' : ''}`} onClick={toggleFull} title={full ? 'Exit full screen (Esc)' : 'Full-screen map'} aria-label={full ? 'Exit full screen' : 'Full-screen map'} aria-pressed={full}>
            {full ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>
          <button className={`trk-tool ${picker ? 'on' : ''}`} onClick={() => setPicker((p) => !p)} title="Map type" aria-label="Map type" aria-expanded={picker}>
            <Layers size={18} />
          </button>
          <button className="trk-tool" onClick={() => setFitSignal((n) => n + 1)} title="Fit all cars" aria-label="Fit all cars on the map">
            <LocateFixed size={18} />
          </button>
          <div className="trk-zoom">
            <button className="trk-tool" onClick={() => mapControl.current?.zoom(1)} title="Zoom in" aria-label="Zoom in">
              <Plus size={18} />
            </button>
            <button className="trk-tool" onClick={() => mapControl.current?.zoom(-1)} title="Zoom out" aria-label="Zoom out">
              <Minus size={18} />
            </button>
          </div>
          {picker ? (
            <div className="trk-picker glass" role="radiogroup" aria-label="Map type">
              <div className="eyebrow">Map type</div>
              <div className="trk-picker-grid">
                {MAP_TYPES.map((m) => (
                  <button key={m.key} role="radio" aria-checked={mapType === m.key} className={`trk-type ${mapType === m.key ? 'on' : ''}`} onClick={() => chooseMapType(m.key)}>
                    <span className="trk-swatch" style={{ background: m.swatch[0] }}>
                      <i style={{ background: m.swatch[1] }} />
                      <i style={{ background: m.swatch[2] }} />
                    </span>
                    <b>{m.label}</b>
                    <small>{m.hint}</small>
                  </button>
                ))}
              </div>
              <div className="trk-picker-note">Satellite, hybrid and Mappls maps are added once the Mappls keys are set up.</div>
            </div>
          ) : null}
        </div>
        <div className="trk-banners">
          {data?.syncError ? (
            <div className="trk-banner warn">
              <SignalZero size={15} /> {data.syncError}
            </div>
          ) : null}
          {error ? (
            <div className="trk-banner warn">
              <SignalZero size={15} /> {error.message} {data ? 'Showing the last positions received.' : ''}
            </div>
          ) : null}
          {mapTrouble ? (
            <div className="trk-banner warn">
              <SignalZero size={15} /> Map tiles aren’t loading. The car list is still live.
            </div>
          ) : null}
          {data?.lastSyncAt && !data.syncError ? (
            <div className="trk-banner quiet" title={data.simulated ? 'Test data: positions are simulated until the Pinpoint GPS connection is set up.' : undefined}>
              <span className="trk-live-dot" /> Synced {ago(data.lastSyncAt, now)}
              {data.simulated ? (
                <span className="trk-test">
                  <Radio size={13} /> Test GPS
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
        {selected && data ? (
          mode === 'history' ? (
            <HistoryPanel
              key={selected.unitId}
              v={selected}
              onBack={() => {
                setMode('live');
                setFocusTrip(null);
                setFocusSignal((n) => n + 1);
              }}
              onLoaded={onHistoryLoaded}
              onFocusTrip={setFocusTrip}
              focusTrip={focusTrip}
            />
          ) : (
            <Detail
              key={selected.unitId}
              v={selected}
              meta={data}
              user={user}
              onClose={close}
              onHistory={() => setMode('history')}
              onFocus={() => setFocusSignal((n) => n + 1)}
              onChanged={() => void reload()}
            />
          )
        ) : null}
        {!data && error ? (
          <div className="trk-center">
            <ErrorBox error={error} onRetry={() => void reload()} />
          </div>
        ) : null}
        {data && data.vehicles.every((v) => !v.position) ? (
          <div className="trk-center glass">
            <Empty icon={<SignalZero size={20} />} title="No GPS positions yet" body="Cars appear on the map as soon as their trackers send a valid position." />
          </div>
        ) : null}
      </section>
    </div>
  );
}

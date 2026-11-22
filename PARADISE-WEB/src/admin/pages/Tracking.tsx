import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, LngLatBoundsLike, Map as MlMap, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre finds its worker by a relative path that bundlers cannot see; bundle it explicitly and point MapLibre at it.
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import {
  ArrowLeft, CarFront, Clock, Copy, Crosshair, ExternalLink, History, KeyRound, LocateFixed, MapPin, Navigation, Radio, Route, Search, Signal, SignalZero, Unlink, X,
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

const REFRESH_MS = 10_000;
const STYLE = { dark: 'https://tiles.openfreemap.org/styles/dark', light: 'https://tiles.openfreemap.org/styles/positron' };
const HOME: [number, number] = [81.28, 21.18]; // Bhilai–Durg

type Filter = 'all' | 'available' | 'rented' | 'maintenance' | 'offline';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'available', label: 'Available' },
  { key: 'rented', label: 'Rented' },
  { key: 'maintenance', label: 'Maintenance' },
  { key: 'offline', label: 'Offline' },
];

const CONNECTION: Record<TrackerConnection, { label: string; tone: 'good' | 'bad' | 'warn' | 'muted' }> = {
  ONLINE: { label: 'Online', tone: 'good' },
  OFFLINE: { label: 'Offline', tone: 'bad' },
  NO_SIGNAL: { label: 'No signal yet', tone: 'warn' },
  NO_TRACKER: { label: 'No tracker', tone: 'muted' },
};

const can = (u: User, p: string) => u.role === 'ADMIN' || u.permissions.includes(p as never);
const theme = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

function matches(v: TrackedVehicle, f: Filter): boolean {
  if (f === 'all') return true;
  if (f === 'available') return v.state === 'AVAILABLE' || v.state === 'BOOKED';
  if (f === 'rented') return v.state === 'ON_RENT' || v.state === 'OVERDUE';
  if (f === 'maintenance') return v.state === 'MAINTENANCE';
  return v.connection === 'OFFLINE' || v.connection === 'NO_SIGNAL';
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
  const load = useCallback(async () => {
    try {
      setData(await get<FleetTrackingResponse>('/v1/staff/tracking/fleet'));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', String(e)));
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    void load();
    let timer = window.setInterval(() => void load(), REFRESH_MS);
    const onVis = () => {
      window.clearInterval(timer);
      if (document.visibilityState === 'visible') {
        void load();
        timer = window.setInterval(() => void load(), REFRESH_MS);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [enabled, load]);
  return { data, error, reload: load };
}

// ------------------------------------------------------------------ map

interface PinState {
  marker: Marker;
  el: HTMLDivElement;
  from: [number, number];
  to: [number, number];
  start: number;
}

function pinHtml(el: HTMLDivElement, v: TrackedVehicle, selected: boolean) {
  const cls = ['trk-pin', `c-${v.connection.toLowerCase()}`, moving(v) ? 'is-moving' : 'is-parked', selected ? 'is-selected' : ''].join(' ');
  if (el.className !== cls) el.className = cls;
  const heading = v.position?.heading;
  const label = v.registrationNumber ?? v.name;
  const key = `${label}|${heading ?? ''}|${moving(v)}`;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.innerHTML = `<span class="trk-pulse"></span><span class="trk-dot">${
    heading !== null && heading !== undefined && moving(v)
      ? `<svg viewBox="0 0 24 24" style="transform:rotate(${heading}deg)"><path d="M12 3 19 20 12 16 5 20Z"/></svg>`
      : '<i></i>'
  }</span><span class="trk-tag"></span>`;
  (el.querySelector('.trk-tag') as HTMLSpanElement).textContent = label; // text, never HTML
}

const ease = (t: number) => 1 - Math.pow(1 - t, 3);
/** Keeps routes and the chosen car clear of the detail panel (right side on desktop, bottom sheet on phones). */
const panelPadding = (map: MlMap) => {
  const { clientWidth: w, clientHeight: h } = map.getContainer();
  // Never more padding than the map can hold (MapLibre would refuse to fit).
  return window.innerWidth > 760 ? { top: 80, bottom: 80, left: 70, right: Math.max(40, Math.min(420, w - 260)) } : { top: Math.min(70, h / 4), bottom: 40, left: 40, right: 40 };
};

function FleetMap({
  vehicles, selectedId, onSelect, history, focusTrip, fitSignal, flySignal,
}: {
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
  const historyRef = useRef(history);
  historyRef.current = history;

  // Create the map once; switch its style with the admin theme.
  useEffect(() => {
    if (!box.current) return;
    const map = new maplibregl.Map({
      container: box.current,
      style: STYLE[theme()],
      center: HOME,
      zoom: 10.5,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
      fadeDuration: 150,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.on('load', () => setReady(true));
    map.on('error', (e) => console.warn('[map]', e.error?.message ?? e));
    // The free style references a decorative pattern it does not ship; a transparent pixel keeps the log clean.
    map.setMissingStyleImageResolver((id) => {
      if (!map.hasImage(id)) map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
    });
    map.on('style.load', () => drawHistory(map, historyRef.current));
    mapRef.current = map;
    // Development only: lets the browser tests inspect the map (never in production builds).
    if (import.meta.env.DEV) (window as Window & { __trkMap?: MlMap }).__trkMap = map;
    const obs = new MutationObserver(() => map.setStyle(STYLE[theme()]));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      obs.disconnect();
      cancelAnimationFrame(raf.current);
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
        outer.addEventListener('click', (e) => {
          e.stopPropagation();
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
      p.marker.getElement().style.zIndex = v.unitId === selectedId ? '5' : moving(v) ? '3' : '1';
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
      if (busy) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  }, [vehicles, selectedId]);

  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // Fit to the whole fleet on first data and whenever "Fit all" is pressed.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const pts = vehicles.filter((v) => v.position).map((v) => [v.position!.lng, v.position!.lat] as [number, number]);
    if (!pts.length) return;
    if (fitted.current && fitSignal === 0) return;
    fitted.current = true;
    const b = new maplibregl.LngLatBounds(pts[0], pts[0]);
    pts.forEach((p) => b.extend(p));
    map.fitBounds(b, { padding: { top: 90, bottom: 90, left: 60, right: 60 }, maxZoom: 14, duration: fitSignal ? 900 : 0 });
  }, [vehicles, ready, fitSignal]);

  // Fly to the selected car.
  useEffect(() => {
    const map = mapRef.current;
    const v = vehicles.find((x) => x.unitId === selectedId);
    if (!map || !ready || !v?.position || history) return;
    // An offset, not `padding`: padding given to flyTo stays on the map and would be added to every later fit.
    const p = panelPadding(map);
    map.flyTo({ center: [v.position.lng, v.position.lat], zoom: Math.max(map.getZoom(), flySignal ? 16 : 14), speed: 1.4, curve: 1.3, offset: [(p.left - p.right) / 2, (p.top - p.bottom) / 2], essential: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, ready, flySignal]);

  // History route, trip ends and stops.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    drawHistory(map, history);
    if (history && history.points.length > 1) {
      const b = new maplibregl.LngLatBounds([history.points[0].lng, history.points[0].lat], [history.points[0].lng, history.points[0].lat]);
      history.points.forEach((p) => b.extend([p.lng, p.lat]));
      map.fitBounds(b, { padding: panelPadding(map), maxZoom: 15, duration: 800 });
    }
  }, [history, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !focusTrip || !history) return;
    const inTrip = history.points.filter((p) => p.fixAt >= focusTrip.startAt && p.fixAt <= focusTrip.endAt);
    const pts = inTrip.length > 1 ? inTrip : [{ lng: focusTrip.start.lng, lat: focusTrip.start.lat }, { lng: focusTrip.end.lng, lat: focusTrip.end.lat }];
    const b = new maplibregl.LngLatBounds([pts[0].lng, pts[0].lat], [pts[0].lng, pts[0].lat]);
    pts.forEach((p) => b.extend([p.lng, p.lat]));
    map.fitBounds(b as LngLatBoundsLike, { padding: panelPadding(map), maxZoom: 16, duration: 700 });
  }, [focusTrip, history, ready]);

  return <div ref={box} className="trk-map" aria-label="Fleet map" />;
}

/** Route as separate lines wherever data stopped for 10+ minutes: no straight line is drawn across a gap. */
function drawHistory(map: MlMap, h: TrackingHistoryResponse | null) {
  if (!map.isStyleLoaded()) return;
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
  const now = useNow();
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
          <div className="trk-reg">{v.registrationNumber ?? 'No registration'}</div>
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

  const load = useCallback(async () => {
    const r = rangeFor(preset, customFrom, customTo);
    setLoading(true);
    setError(null);
    try {
      const h = await get<TrackingHistoryResponse>(`/v1/staff/tracking/units/${v.unitId}/history${qs(r)}`);
      setData(h);
      onLoaded(h);
    } catch (e) {
      setError(e);
      setData(null);
      onLoaded(null);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, customFrom, customTo, v.unitId]);

  useEffect(() => {
    if (preset !== 'custom') void load();
  }, [preset, load]);
  useEffect(() => () => onLoaded(null), [onLoaded]);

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
          <Input type="datetime-local" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} aria-label="From" />
          <Input type="datetime-local" value={customTo} onChange={(e) => setCustomTo(e.target.value)} aria-label="To" />
          <Button variant="primary" disabled={!customFrom || !customTo} busy={loading}>
            Show
          </Button>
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
  const now = useNow(5000);

  useEffect(() => setSelectedId(unitParam ?? null), [unitParam]);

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
    return { online: vs.filter((v) => v.connection === 'ONLINE').length, moving: vs.filter(moving).length, total: vs.length };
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

  if (!allowed) {
    return (
      <div className="page">
        <Empty icon={<LocateFixed size={22} />} title="Live fleet tracking" body="Your account does not have access to vehicle locations. Ask the owner to grant “tracking”." />
      </div>
    );
  }

  return (
    <div className="page trk">
      <aside className="trk-side glass">
        <div className="trk-title">
          <div>
            <div className="eyebrow">Live fleet tracking</div>
            <div className="trk-count">
              <span className="trk-live-dot" /> {counts.online}/{counts.total} online · {counts.moving} moving
            </div>
          </div>
          <button className="icon-btn" title="Fit all cars on the map" aria-label="Fit all cars" onClick={() => setFitSignal((n) => n + 1)}>
            <LocateFixed size={18} />
          </button>
        </div>
        <label className="trk-search">
          <Search size={16} />
          <input placeholder="Search registration or car" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search vehicles" />
        </label>
        <div className="trk-filters">
          {FILTERS.map((f) => (
            <button key={f.key} className={`chip ${filter === f.key ? 'on' : ''}`} onClick={() => setFilter(f.key)}>
              {f.label}
            </button>
          ))}
        </div>
        <Select value={city} onChange={(e) => setCity(e.target.value)} aria-label="City">
          <option value="">All cities</option>
          {CITIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </Select>
        <div className="trk-list">
          {!data && !error
            ? [0, 1, 2, 3, 4].map((i) => <Skeleton key={i} h={64} />)
            : shown.map((v) => (
                <button key={v.unitId} className={`trk-row ${v.unitId === selectedId ? 'on' : ''}`} onClick={() => select(v.unitId)}>
                  <span className={`trk-led c-${v.connection.toLowerCase()} ${moving(v) ? 'is-moving' : ''}`} />
                  <div className="trk-row-text">
                    <div className="strong small trk-row-reg">{v.registrationNumber ?? 'No registration'}</div>
                    <div className="muted small truncate">{v.name}</div>
                  </div>
                  <div className="trk-row-meta">
                    <span className={`small ${STATE[v.state].tone}-text`}>{STATE[v.state].label}</span>
                    <span className="muted small">
                      {v.position ? (moving(v) ? `${Math.round(v.position.speedKmh ?? 0)} km/h` : ago(v.position.fixAt, now)) : CONNECTION[v.connection].label}
                    </span>
                  </div>
                </button>
              ))}
          {data && shown.length === 0 ? <div className="muted small trk-none">No cars match these filters.</div> : null}
        </div>
      </aside>

      <section className="trk-stage">
        <FleetMap
          vehicles={mapVehicles}
          selectedId={selectedId}
          onSelect={select}
          history={mode === 'history' ? history : null}
          focusTrip={focusTrip}
          fitSignal={fitSignal}
          flySignal={focusSignal}
        />
        <div className="trk-banners">
          {data?.simulated ? (
            <div className="trk-banner test">
              <Radio size={15} /> Test data: these positions are simulated until the Pinpoint GPS connection is set up.
            </div>
          ) : null}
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
          {data?.lastSyncAt && !data.syncError ? (
            <div className="trk-banner quiet">
              <span className="trk-live-dot" /> Synced {ago(data.lastSyncAt, now)}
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
            <Empty icon={<ExternalLink size={20} />} title="No GPS positions yet" body="Cars appear on the map as soon as their trackers send a valid position." />
          </div>
        ) : null}
      </section>
    </div>
  );
}

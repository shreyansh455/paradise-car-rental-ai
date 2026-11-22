/**
 * The fleet map that runs inside the admin app's WebView (GPS-01). Bundled with MapLibre into one HTML string by
 * scripts/build-fleet-map.mjs, so the app loads no third-party script from the internet (only map tiles).
 *
 * It only draws what the app sends it (positions already fetched from the Paradise API) and reports taps back.
 * It never contacts the API or any GPS vendor and holds no session.
 */
import { LngLatBounds, Map as MlMap, Marker, setWorkerUrl, type GeoJSONSource, type PaddingOptions } from 'maplibre-gl';

declare const __WORKER_SOURCE__: string;
declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (s: string) => void };
    __paradise: (msg: Inbound) => void;
  }
}

setWorkerUrl(URL.createObjectURL(new Blob([__WORKER_SOURCE__], { type: 'text/javascript' })));

export interface Pin {
  id: string;
  lat: number;
  lng: number;
  label: string;
  heading: number | null;
  moving: boolean;
  connection: 'ONLINE' | 'OFFLINE' | 'NO_SIGNAL' | 'NO_TRACKER';
}

type Inbound =
  | { type: 'init'; theme: 'dark' | 'light'; bottom: number }
  | { type: 'vehicles'; pins: Pin[]; selected: string | null; fit: boolean }
  | { type: 'select'; id: string | null; fly: boolean; zoom?: number }
  | { type: 'fit' }
  | { type: 'history'; lines: [number, number][][]; marks: { kind: 'start' | 'end' | 'stop'; lng: number; lat: number }[] }
  | { type: 'focus'; points: [number, number][] }
  | { type: 'theme'; theme: 'dark' | 'light' }
  | { type: 'bottom'; bottom: number };

const STYLE = { dark: 'https://tiles.openfreemap.org/styles/dark', light: 'https://tiles.openfreemap.org/styles/positron' };
const post = (m: unknown) => window.ReactNativeWebView?.postMessage(JSON.stringify(m));

let theme: 'dark' | 'light' = 'dark';
let bottom = 160;
let map: MlMap | null = null;
let ready = false;
let selected: string | null = null;
let lastHistory: Extract<Inbound, { type: 'history' }> | null = null;
let lastPins: Pin[] = [];
let fitted = false;
const queue: Inbound[] = [];

interface PinState {
  marker: Marker;
  el: HTMLDivElement;
  from: [number, number];
  to: [number, number];
  start: number;
}
const pins = new Map<string, PinState>();
let raf = 0;

const pad = (): Required<PaddingOptions> => ({ top: 110, bottom: bottom + 30, left: 40, right: 40 });
const ease = (t: number) => 1 - Math.pow(1 - t, 3);

function pinHtml(el: HTMLDivElement, p: Pin) {
  const cls = ['trk-pin', `c-${p.connection.toLowerCase()}`, p.moving ? 'is-moving' : 'is-parked', p.id === selected ? 'is-selected' : ''].join(' ');
  if (el.className !== cls) el.className = cls;
  const key = `${p.label}|${p.heading ?? ''}|${p.moving}`;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.innerHTML = `<span class="trk-pulse"></span><span class="trk-dot">${
    p.heading !== null && p.moving ? `<svg viewBox="0 0 24 24" style="transform:rotate(${Math.round(p.heading)}deg)"><path d="M12 3 19 20 12 16 5 20Z"/></svg>` : '<i></i>'
  }</span><span class="trk-tag"></span>`;
  (el.querySelector('.trk-tag') as HTMLSpanElement).textContent = p.label;
}

function animate() {
  cancelAnimationFrame(raf);
  const step = () => {
    const t = performance.now();
    let busy = false;
    for (const p of pins.values()) {
      if (!p.start) continue;
      const k = Math.min(1, (t - p.start) / 1200);
      const e = ease(k);
      p.marker.setLngLat([p.from[0] + (p.to[0] - p.from[0]) * e, p.from[1] + (p.to[1] - p.from[1]) * e]);
      if (k < 1) busy = true;
      else p.start = 0;
    }
    if (busy) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

function setPins(list: Pin[]) {
  if (!map) return;
  lastPins = list;
  const seen = new Set<string>();
  const now = performance.now();
  for (const v of list) {
    seen.add(v.id);
    const target: [number, number] = [v.lng, v.lat];
    let p = pins.get(v.id);
    if (!p) {
      const outer = document.createElement('div');
      const el = document.createElement('div');
      outer.appendChild(el);
      outer.addEventListener('click', (e) => {
        e.stopPropagation();
        post({ type: 'select', id: v.id });
      });
      const marker = new Marker({ element: outer, anchor: 'center' }).setLngLat(target).addTo(map);
      p = { marker, el, from: target, to: target, start: 0 };
      pins.set(v.id, p);
    } else if (p.to[0] !== target[0] || p.to[1] !== target[1]) {
      const cur = p.marker.getLngLat();
      p.from = [cur.lng, cur.lat];
      p.to = target;
      p.start = now;
    }
    pinHtml(p.el, v);
    p.marker.getElement().style.zIndex = v.id === selected ? '5' : v.moving ? '3' : '1';
  }
  for (const [id, p] of pins) {
    if (!seen.has(id)) {
      p.marker.remove();
      pins.delete(id);
    }
  }
  animate();
}

function fitAll(animated: boolean) {
  if (!map || !lastPins.length) return;
  const first = lastPins[0]!;
  const b = new LngLatBounds([first.lng, first.lat], [first.lng, first.lat]);
  lastPins.forEach((p) => b.extend([p.lng, p.lat]));
  map.fitBounds(b, { padding: pad(), maxZoom: 14, duration: animated ? 900 : 0 });
}

function fitPoints(points: [number, number][], maxZoom: number) {
  if (!map || !points.length) return;
  const b = new LngLatBounds(points[0]!, points[0]!);
  points.forEach((p) => b.extend(p));
  map.fitBounds(b, { padding: pad(), maxZoom, duration: 800 });
}

function drawHistory() {
  if (!map || !map.isStyleLoaded()) return;
  const h = lastHistory;
  const route = {
    type: 'FeatureCollection' as const,
    features: (h?.lines ?? []).filter((l) => l.length > 1).map((coordinates) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates } })),
  };
  const marks = {
    type: 'FeatureCollection' as const,
    features: (h?.marks ?? []).map((m) => ({ type: 'Feature' as const, properties: { kind: m.kind }, geometry: { type: 'Point' as const, coordinates: [m.lng, m.lat] } })),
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

function handle(msg: Inbound) {
  if (!map && msg.type !== 'init') {
    queue.push(msg);
    return;
  }
  switch (msg.type) {
    case 'init': {
      if (map) return;
      theme = msg.theme;
      bottom = msg.bottom;
      document.documentElement.dataset.theme = theme;
      map = new MlMap({
        container: 'map',
        style: STYLE[theme],
        center: [81.28, 21.18],
        zoom: 10.5,
        attributionControl: { compact: true },
        dragRotate: false,
        pitchWithRotate: false,
        fadeDuration: 150,
      });
      map.touchZoomRotate.disableRotation();
      map.setMissingStyleImageResolver((id) => {
        if (!map!.hasImage(id)) map!.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
      });
      map.on('style.load', () => drawHistory());
      map.on('load', () => {
        ready = true;
        post({ type: 'ready' });
        if (!fitted) {
          fitted = true;
          fitAll(false);
        }
      });
      map.on('error', (e) => post({ type: 'error', message: String((e as unknown as { error?: { message?: string } }).error?.message ?? 'map error') }));
      map.on('click', () => post({ type: 'tap' }));
      queue.splice(0).forEach(handle);
      return;
    }
    case 'vehicles':
      selected = msg.selected;
      setPins(msg.pins);
      if (msg.fit || (!fitted && ready)) {
        fitted = true;
        fitAll(Boolean(msg.fit));
      }
      return;
    case 'select': {
      selected = msg.id;
      setPins(lastPins);
      const p = lastPins.find((x) => x.id === msg.id);
      if (msg.fly && p && map) {
        // An offset, not `padding`: padding given to flyTo stays on the map and would be added to every later fit.
        const q = pad();
        map.flyTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), msg.zoom ?? 14), speed: 1.4, curve: 1.3, offset: [(q.left - q.right) / 2, (q.top - q.bottom) / 2], essential: true });
      }
      return;
    }
    case 'fit':
      fitAll(true);
      return;
    case 'history':
      lastHistory = msg.lines.length || msg.marks.length ? msg : null;
      drawHistory();
      if (lastHistory) fitPoints(msg.lines.flat(), 15);
      return;
    case 'focus':
      fitPoints(msg.points, 16);
      return;
    case 'theme':
      if (msg.theme === theme || !map) return;
      theme = msg.theme;
      document.documentElement.dataset.theme = theme;
      map.setStyle(STYLE[theme]);
      return;
    case 'bottom':
      bottom = msg.bottom;
      return;
  }
}

window.__paradise = (msg) => {
  try {
    handle(msg);
  } catch (e) {
    post({ type: 'error', message: String(e) });
  }
};
post({ type: 'boot' });

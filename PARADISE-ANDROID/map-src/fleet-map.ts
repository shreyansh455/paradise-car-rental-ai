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
  | { type: 'init'; theme: 'dark' | 'light'; bottom: number; top?: number; style?: MapStyle; reduceMotion?: boolean }
  | { type: 'vehicles'; pins: Pin[]; selected: string | null; fit: boolean }
  | { type: 'select'; id: string | null; fly: boolean; zoom?: number }
  | { type: 'fit' }
  | { type: 'history'; lines: [number, number][][]; marks: { kind: 'start' | 'end' | 'stop'; lng: number; lat: number }[] }
  | { type: 'focus'; points: [number, number][] }
  | { type: 'theme'; theme: 'dark' | 'light' }
  | { type: 'style'; style: MapStyle }
  | { type: 'bottom'; bottom: number; top?: number };

/** Map types. `auto` follows the app theme. (Mappls and satellite types are added when the Mappls keys are set up.) */
type MapStyle = 'auto' | 'dark' | 'light' | 'streets';
const STYLE_URL = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/positron',
  streets: 'https://tiles.openfreemap.org/styles/liberty',
} as const;
let mapStyle: MapStyle = 'auto';
const styleUrl = () => STYLE_URL[mapStyle === 'auto' ? theme : mapStyle];
const post = (m: unknown) => window.ReactNativeWebView?.postMessage(JSON.stringify(m));

let theme: 'dark' | 'light' = 'dark';
let bottom = 160;
// Space the app's header (title, counts, banners) takes at the top, so routes and cars are framed below it.
let top = 110;
let map: MlMap | null = null;
let ready = false;
let selected: string | null = null;
let lastHistory: Extract<Inbound, { type: 'history' }> | null = null;
let lastPins: Pin[] = [];
let lastFocus: [number, number][] = [];
let fitted = false;
let reduceMotion = false;
let troubled = false;
const ms = (d: number) => (reduceMotion ? 0 : d);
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

const pad = (): Required<PaddingOptions> => ({ top: top + 20, bottom: bottom + 30, left: 40, right: 40 });
const ease = (t: number) => 1 - Math.pow(1 - t, 3);

function pinHtml(el: HTMLDivElement, p: Pin) {
  const cls = ['trk-pin', `c-${p.connection.toLowerCase()}`, p.moving ? 'is-moving' : 'is-parked', p.id === selected ? 'is-selected' : ''].join(' ');
  if (el.className !== cls) el.className = cls;
  const arrow = p.heading !== null && p.moving;
  const key = `${p.label}|${arrow}`;
  if (el.dataset.key !== key) {
    el.dataset.key = key;
    el.innerHTML = `<span class="trk-pulse"></span><span class="trk-dot">${arrow ? '<svg viewBox="0 0 24 24"><path d="M12 3 19 20 12 16 5 20Z"/></svg>' : '<i></i>'}</span><span class="trk-tag"></span>`;
    (el.querySelector('.trk-tag') as HTMLSpanElement).textContent = p.label;
  }
  // The arrow turns the short way round to the new heading (CSS animates it).
  const svg = el.querySelector('svg');
  if (svg && arrow) {
    const prev = Number(svg.dataset.deg ?? p.heading);
    const next = prev + ((((p.heading! - prev) % 360) + 540) % 360) - 180;
    svg.dataset.deg = String(next);
    svg.style.transform = `rotate(${next}deg)`;
  }
}

/**
 * Hides registration tags that would overlap another tag or a car, so close-together cars stay readable. The chosen
 * car wins, then moving cars; hidden tags come back when zooming in separates the cars.
 */
let tidy = 0;
function declutter() {
  tidy = 0;
  const moving = new Set(lastPins.filter((p) => p.moving).map((p) => p.id));
  const boxes = [...pins.entries()].map(([id, p]) => {
    const tag = p.el.querySelector<HTMLElement>('.trk-tag');
    const dot = p.el.querySelector<HTMLElement>('.trk-dot');
    return { id, tag, t: tag?.getBoundingClientRect(), d: dot?.getBoundingClientRect() };
  });
  const taken = boxes.flatMap((b) => (b.d ? [{ id: b.id, r: b.d }] : []));
  const rank = (id: string) => (id === selected ? 0 : moving.has(id) ? 1 : 2);
  boxes.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
  const hide: HTMLElement[] = [];
  const show: HTMLElement[] = [];
  for (const b of boxes) {
    if (!b.tag || !b.t) continue;
    const r = b.t;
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
const scheduleDeclutter = () => {
  if (!tidy) tidy = requestAnimationFrame(declutter);
};

function animate() {
  cancelAnimationFrame(raf);
  const step = () => {
    const t = performance.now();
    let busy = false;
    for (const p of pins.values()) {
      if (!p.start) continue;
      const k = reduceMotion ? 1 : Math.min(1, (t - p.start) / 1200);
      const e = ease(k);
      p.marker.setLngLat([p.from[0] + (p.to[0] - p.from[0]) * e, p.from[1] + (p.to[1] - p.from[1]) * e]);
      if (k < 1) busy = true;
      else p.start = 0;
    }
    scheduleDeclutter();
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
  map.fitBounds(b, { padding: pad(), maxZoom: 14, duration: animated ? ms(900) : 0 });
}

function fitPoints(points: [number, number][], maxZoom: number) {
  if (!map || !points.length) return;
  const b = new LngLatBounds(points[0]!, points[0]!);
  points.forEach((p) => b.extend(p));
  map.fitBounds(b, { padding: pad(), maxZoom, duration: ms(800) });
}

function drawHistory(styleJustLoaded = false) {
  if (!map) return;
  // Layers can be added once the style is in: on 'style.load' it is, even though isStyleLoaded() can still be false
  // while tiles load. Otherwise wait for the map to settle and draw the latest data then.
  if (!map.getSource('trk-route') && !styleJustLoaded && !map.isStyleLoaded()) {
    map.once('idle', () => drawHistory());
    return;
  }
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
  // The chosen trip, drawn brighter on top while the rest of the route steps back.
  const focusLine = {
    type: 'FeatureCollection' as const,
    features: h && lastFocus.length > 1 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: lastFocus } }] : [],
  };
  const f = map.getSource('trk-focus') as GeoJSONSource | undefined;
  if (f) f.setData(focusLine);
  else {
    map.addSource('trk-focus', { type: 'geojson', data: focusLine });
    map.addLayer({ id: 'trk-focus', type: 'line', source: 'trk-focus', paint: { 'line-color': '#fff1cf', 'line-width': 5.5 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
  }
  // Pale gold reads on dark maps; light maps need a deeper gold.
  const light = (mapStyle === 'auto' ? theme : mapStyle) !== 'dark';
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
      top = msg.top ?? top;
      mapStyle = msg.style ?? 'auto';
      reduceMotion = Boolean(msg.reduceMotion);
      document.documentElement.dataset.theme = theme;
      document.documentElement.classList.toggle('reduce', reduceMotion);
      map = new MlMap({
        container: 'map',
        style: styleUrl(),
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
      map.on('style.load', () => drawHistory(true));
      map.on('load', () => {
        ready = true;
        post({ type: 'ready' });
        if (!fitted) {
          fitted = true;
          fitAll(false);
        }
      });
      // Report trouble once (not once per failed tile), and report when the map has loaded again.
      map.on('error', (e) => {
        if (troubled) return;
        troubled = true;
        post({ type: 'error', message: String((e as unknown as { error?: { message?: string } }).error?.message ?? 'map error') });
      });
      map.on('idle', () => {
        if (!troubled) return;
        troubled = false;
        post({ type: 'recovered' });
      });
      map.on('click', () => post({ type: 'tap' }));
      map.on('move', scheduleDeclutter);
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
      scheduleDeclutter();
      const p = lastPins.find((x) => x.id === msg.id);
      if (msg.fly && p && map) {
        // An offset, not `padding`: padding given to flyTo stays on the map and would be added to every later fit.
        const q = pad();
        const opts = { center: [p.lng, p.lat] as [number, number], zoom: Math.max(map.getZoom(), msg.zoom ?? 14), offset: [(q.left - q.right) / 2, (q.top - q.bottom) / 2] as [number, number] };
        if (reduceMotion) map.jumpTo(opts);
        else map.flyTo({ ...opts, speed: 1.4, curve: 1.3, essential: true });
      }
      return;
    }
    case 'fit':
      fitAll(true);
      return;
    case 'history':
      lastHistory = msg.lines.length || msg.marks.length ? msg : null;
      lastFocus = [];
      drawHistory();
      if (lastHistory) fitPoints(msg.lines.flat(), 15);
      return;
    case 'focus':
      lastFocus = msg.points;
      drawHistory();
      fitPoints(msg.points, 16);
      return;
    case 'theme': {
      if (msg.theme === theme || !map) return;
      const before = styleUrl();
      theme = msg.theme;
      document.documentElement.dataset.theme = theme;
      // diff: false always rebuilds the style, so 'style.load' fires and the route layers are added back.
      if (styleUrl() !== before) map.setStyle(styleUrl(), { diff: false });
      return;
    }
    case 'style': {
      if (!map || msg.style === mapStyle) return;
      const before = styleUrl();
      mapStyle = msg.style;
      // diff: false always rebuilds the style, so 'style.load' fires and the route layers are added back.
      if (styleUrl() !== before) map.setStyle(styleUrl(), { diff: false });
      return;
    }
    case 'bottom':
      bottom = msg.bottom;
      top = msg.top ?? top;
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

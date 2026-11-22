// LIVE FLEET TRACKING in the web admin (GPS-01), checked in headless Chrome against the local API with
// GPS_PROVIDER=simulated (labelled test positions). A temporary staff account with tracking permissions is created
// in the development database for the run and deleted at the end.
//
//   node e2e/live-tracking.e2e.mjs <out-dir>
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const outDir = resolve(process.argv[2] ?? './live-tracking-e2e');
const ADMIN = 'http://localhost:3000/admin/';
const API = 'http://localhost:4000';
const BACKEND = resolve(dirname(fileURLToPath(import.meta.url)), '../../backend');
const EMAIL = `e2e-tracking-${randomBytes(3).toString('hex')}@paradise.local`;
const PASSWORD = `E2e-${randomBytes(12).toString('base64url')}`;
mkdirSync(outDir, { recursive: true });

// ---- temporary staff account (development database only)
const db = (code) => execFileSync('node', ['--env-file=.env', '--input-type=module', '-e', code], { cwd: BACKEND, encoding: 'utf8', env: { ...process.env, E2E_EMAIL: EMAIL, E2E_PASSWORD: PASSWORD } }).trim();
db(`
  import { pool } from './src/db/pool.ts';
  import { hashPassword } from './src/lib/security.ts';
  const perms = ['tracking:view', 'tracking:history', 'vehicles:manage', 'bookings:review'];
  await pool.query("INSERT INTO users (name, email, role, permissions, password_hash, must_change_password) VALUES ('E2E Tracking', $1, 'STAFF', $2, $3, false)", [process.env.E2E_EMAIL, perms, await hashPassword(process.env.E2E_PASSWORD)]);
  await pool.end();
`);
const cleanup = () => {
  try {
    db(`import { pool } from './src/db/pool.ts'; await pool.query('DELETE FROM users WHERE email = $1', [process.env.E2E_EMAIL]); await pool.end();`);
  } catch (e) {
    console.error('cleanup failed', e.message);
  }
};

const profile = `${outDir}/profile`;
rmSync(profile, { recursive: true, force: true });
const PORT = 9347;
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => { try { chrome.kill('SIGKILL'); } catch {} });
process.on('uncaughtException', (e) => { console.error('FATAL', e.message); finish(1); });
process.on('unhandledRejection', (e) => { console.error('FATAL', e?.message ?? e); finish(1); });

let targets;
for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch { await sleep(200); } }
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0; const pending = new Map(); const exceptions = []; const consoleErrors = []; const apiErrors = []; const reqs = new Map(); const external = new Set();
ws.addEventListener('message', ({ data }) => {
  const m = JSON.parse(data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails.exception?.description?.slice(0, 200));
  if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) consoleErrors.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300));
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') consoleErrors.push(`${m.params.entry.source}: ${m.params.entry.text}`.slice(0, 300));
  if (m.method === 'Network.requestWillBeSent') {
    reqs.set(m.params.requestId, `${m.params.request.method} ${m.params.request.url}`);
    const host = new URL(m.params.request.url).host;
    // Car photos are hot-linked images; everything else external must be map tiles.
    if (!/^localhost|^127\./.test(host) && !m.params.request.url.startsWith('data:') && m.params.type !== 'Image') external.add(host);
  }
  if (m.method === 'Network.responseReceived' && m.params.response.url.includes(':4000/') && m.params.response.status >= 500) apiErrors.push(`${m.params.response.status} ${reqs.get(m.params.requestId)}`);
});
const send = (method, params = {}) => new Promise((res, rej) => { const mid = ++id; pending.set(mid, (m) => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result))); ws.send(JSON.stringify({ id: mid, method, params })); });
const evaluate = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
const text = () => evaluate("document.body?.innerText ?? ''");
const shot = async (name) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${outDir}/${name}.png`, Buffer.from(data, 'base64')); };
const waitText = async (re, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { if (new RegExp(re, 'i').test(await text())) return true; await sleep(250); } return false; };
const waitFor = async (expr, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await evaluate(`(() => { const v = (${expr}); return v instanceof Node ? true : v; })()`); if (v) return v; await sleep(250); } return null; };
const J = JSON.stringify;
const clickText = (re, sel = 'button, a', scope = 'document') => evaluate(`(() => { const root = ${scope}; if (!root) return false; const re = new RegExp(${J(re)}, 'i'); const el = [...root.querySelectorAll(${J(sel)})].find((e) => e.getClientRects().length && !e.disabled && re.test(e.innerText.trim())); if (!el) return false; el.scrollIntoView({ block: 'center' }); el.click(); return true; })()`);
const setValue = (selector, value) => evaluate(`(() => { const el = document.querySelector(${J(selector)}); if (!el) return false; const proto = Object.getPrototypeOf(el); Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${J(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
const viewport = (w, h, mobile = false) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });

const checks = [];
const check = (name, ok, detail = '') => { checks.push({ ok: Boolean(ok), name, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
function finish(code = 0) {
  cleanup();
  const summary = { passed: checks.filter((c) => c.ok).length, total: checks.length, exceptions, consoleErrors: [...new Set(consoleErrors)].slice(0, 15), apiErrors, externalHosts: [...external] };
  console.log(JSON.stringify(summary));
  try { writeFileSync(`${outDir}/report.json`, JSON.stringify({ checks, ...summary }, null, 2)); } catch {}
  try { ws.close(); } catch {}
  process.exit(code);
}

await Promise.all(['Page.enable', 'Runtime.enable', 'Network.enable', 'Log.enable'].map((m) => send(m)));
// Record where any MapLibre "cannot fit" warning comes from (a skipped camera move).
await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const w = console.warn; console.warn = (...a) => { if (String(a[0]).includes('cannot fit')) (window.__fitWarn ||= []).push({ at: performance.now() | 0, w: innerWidth, stack: new Error().stack.split('\\n').slice(2, 6).join(' | ') }); return w.apply(console, a); }; })();` });
await viewport(1440, 900);

// ---- sign in to the admin
await send('Page.navigate', { url: ADMIN });
await waitFor(`document.querySelector('input[autocomplete=username]')`, 15000);
await setValue('input[autocomplete=username]', EMAIL);
await setValue('input[autocomplete=current-password]', PASSWORD);
await evaluate(`document.querySelector('form button[type=submit]').click()`);
check('Staff with tracking access signs in to the admin', await waitFor(`[...document.querySelectorAll('.side-nav a')].some((a) => a.innerText.trim() === 'Live')`, 15000));

// ---- the page
await clickText('^Live$', '.side-nav a');
check('Live opens LIVE FLEET TRACKING', await waitText('Live fleet tracking', 15000));
const rows = await waitFor(`document.querySelectorAll('.trk-row').length >= 10 && document.querySelectorAll('.trk-row').length`, 15000);
const map = await waitFor(`(() => { const c = document.querySelector('.trk-map canvas'); return c && c.width > 300 && c.height > 300 && { w: c.width, h: c.height }; })()`, 20000);
check('Interactive map renders (MapLibre canvas)', map, J(map));
const mapState = await waitFor(`(() => { const m = window.__trkMap; if (!m) return null; return m.isStyleLoaded() && m.areTilesLoaded() ? { style: true, tiles: true, layers: m.getStyle().layers.length } : null; })()`, 25000);
check('Map style and street tiles load', mapState, J(mapState ?? await evaluate(`(() => { const m = window.__trkMap; return m ? { style: m.isStyleLoaded(), tiles: m.areTilesLoaded() } : 'no map'; })()`)));
const pins = await waitFor(`document.querySelectorAll('.trk-pin').length`, 15000);

// Compare with the API, through the page's own session.
const apiFleet = await evaluate(`(async () => {
  const h = { 'X-Paradise-Client': 'web-admin', 'Content-Type': 'application/json' };
  const r = await fetch('${API}/v1/auth/refresh', { method: 'POST', headers: h, body: '{}', credentials: 'include' });
  const tok = (await r.json()).tokens.accessToken;
  return (await fetch('${API}/v1/staff/tracking/fleet', { headers: { ...h, Authorization: 'Bearer ' + tok }, credentials: 'include' })).json();
})()`);
const withPos = apiFleet.vehicles.filter((v) => v.position).length;
check('Every active car is listed in the sidebar', rows === apiFleet.vehicles.length, `${rows} rows / ${apiFleet.vehicles.length} cars`);
check('A marker for every car with a GPS position', pins === withPos, `${pins} markers / ${withPos} with positions`);
const tags = await evaluate(`[...document.querySelectorAll('.trk-pin .trk-tag')].map((t) => t.textContent)`);
const expectedTags = apiFleet.vehicles.filter((v) => v.position).map((v) => v.registrationNumber ?? v.name).sort();
check('Markers are labelled with the registration number (or the car name when none is set)', J([...tags].sort()) === J(expectedTags));
check('Test-data banner is shown while positions are simulated', apiFleet.simulated && (await waitText('Test data: these positions are simulated', 5000)));
const counts = { on: apiFleet.vehicles.filter((v) => v.connection === 'ONLINE').length, total: apiFleet.vehicles.length };
check('Online count matches the API', (await text()).includes(`${counts.on}/${counts.total} online`));
await sleep(2500);
await shot('01-live-1440');

// ---- map type picker
const sig = `(() => { const st = window.__trkMap?.getStyle(); return st ? st.layers.length + ':' + st.layers.map((l) => l.id).slice(0, 3).join(',') : null; })()`;
const styleName = () => evaluate(sig);
const before = await styleName();
await evaluate(`document.querySelector('[aria-label="Map type"]').click()`);
check('Map type picker opens with Auto, Dark, Light and Streets', (await waitFor(`document.querySelectorAll('.trk-type').length === 4`, 3000)) && /Satellite, hybrid and Mappls/.test(await text()));
await shot('01b-map-types');
await clickText('Streets', '.trk-type');
const streets = await waitFor(`(() => { const m = window.__trkMap; const s = ${sig}; return m && m.isStyleLoaded() && s !== ${J(before)} ? s : null; })()`, 15000);
check('Choosing Streets switches the map style', streets, `${before} → ${streets}`);
await sleep(1500);
check('Markers stay on the map after a style change', (await evaluate(`document.querySelectorAll('.trk-pin').length`)) === withPos);
await shot('01c-streets');
check('The choice is remembered', (await evaluate(`localStorage.getItem('paradise_admin_map_type')`)) === 'streets');
await evaluate(`document.querySelector('[aria-label="Map type"]').click()`);
await waitFor(`document.querySelectorAll('.trk-type').length === 4`, 3000);
await clickText('Auto', '.trk-type');
const restored = await waitFor(`${sig} === ${J(before)} && window.__trkMap.isStyleLoaded()`, 15000);
check('Back to Auto restores the theme map', restored, restored ? '' : `now ${await styleName()} · picker ${await evaluate(`document.querySelectorAll('.trk-type').length`)} · stored ${await evaluate(`localStorage.getItem('paradise_admin_map_type')`)}`);

// ---- full-screen map (a scripted click is not a user gesture, so this exercises the fill-the-window fallback)
const fullRect = `(() => { const r = document.querySelector('.trk-stage').getBoundingClientRect(); const c = window.__trkMap.getCanvas(); return { x: r.x, y: r.y, w: r.width, h: r.height, cw: c.clientWidth, ch: c.clientHeight, vw: innerWidth, vh: innerHeight }; })()`;
const isFull = (r) => r && r.x === 0 && r.y === 0 && Math.abs(r.w - r.vw) <= 1 && Math.abs(r.h - r.vh) <= 1 && Math.abs(r.cw - r.vw) <= 1 && Math.abs(r.ch - r.vh) <= 1;
const normal = await evaluate(fullRect);
await evaluate(`document.querySelector('[aria-label="Full-screen map"]').click()`);
await sleep(900);
const fullNow = await evaluate(fullRect);
check('Full-screen button: the map fills the whole window and redraws at that size', isFull(fullNow), J({ before: normal, after: fullNow }));
check('Full screen keeps every marker and the map tools', (await evaluate(`document.querySelectorAll('.trk-pin').length`)) === withPos && (await evaluate(`Boolean(document.querySelector('[aria-label="Exit full screen"]')) && Boolean(document.querySelector('[aria-label="Map type"]'))`)));
await shot('02b-fullscreen-1440');
await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
await sleep(900);
const afterEsc = await evaluate(fullRect);
check('Esc leaves full screen and the map returns to its place', !isFull(afterEsc) && Math.abs(afterEsc.w - normal.w) <= 1 && Math.abs(afterEsc.cw - normal.cw) <= 1, J(afterEsc));

// ---- live refresh: moving test cars' markers glide to new positions (any of them; one may pull into a stop)
const movingLabels = apiFleet.vehicles.filter((v) => v.connection === 'ONLINE' && (v.position?.speedKmh ?? 0) >= 5).map((v) => v.registrationNumber ?? v.name);
const positions = () => evaluate(`Object.fromEntries([...document.querySelectorAll('.trk-pin')].map((p) => [p.querySelector('.trk-tag').textContent, p.closest('.maplibregl-marker')?.style.transform ?? '']))`);
// "Fit all" once, then move the map: later refreshes must leave the view alone (it used to snap back every 10 s).
await evaluate(`document.querySelector('[aria-label="Fit all cars on the map"]').click()`);
await sleep(1500);
await evaluate(`void window.__trkMap.panBy([180, 60], { duration: 0 })`);
await sleep(300);
const viewAt = () => evaluate(`(() => { const c = window.__trkMap.getCenter(); return [+c.lng.toFixed(5), +c.lat.toFixed(5), +window.__trkMap.getZoom().toFixed(3)]; })()`);
const v1 = await viewAt();
const p1 = await positions();
await sleep(32000); // the API polls every 30 s; the page refreshes every 10 s
const p2 = await positions();
const v2 = await viewAt();
check('After "Fit all", refreshes no longer move the map back', J(v1) === J(v2), `${J(v1)} → ${J(v2)}`);
await evaluate(`document.querySelector('[aria-label="Fit all cars on the map"]').click()`);
await sleep(1300);
const overlaps = await evaluate(`(() => { const r = [...document.querySelectorAll('.trk-tag:not(.is-hidden)')].map((t) => t.getBoundingClientRect()); let n = 0; for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const a = r[i], b = r[j]; if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) n++; } return { n, shown: r.length, hidden: document.querySelectorAll('.trk-tag.is-hidden').length }; })()`);
check('Car labels never overlap (crowded ones wait until zoomed in or hovered)', overlaps.n === 0 && overlaps.shown > 0, J(overlaps));
const z0 = await evaluate(`window.__trkMap.getZoom()`);
await evaluate(`document.querySelector('[aria-label="Zoom in"]').click()`);
await sleep(600);
const z1 = await evaluate(`window.__trkMap.getZoom()`);
check('Zoom buttons zoom the map', Math.abs(z1 - z0 - 1) < 0.05, `${z0.toFixed(2)} → ${z1.toFixed(2)}`);
await evaluate(`document.querySelector('[aria-label="Zoom out"]').click()`);
await sleep(600);
const moved = movingLabels.filter((l) => p1[l] && p2[l] && p1[l] !== p2[l]);
check('Live update: moving cars’ markers moved without reloading the page', moved.length > 0, `${moved.length}/${movingLabels.length} moving markers moved`);
const movingId = apiFleet.vehicles.find((v) => moved.includes(v.registrationNumber ?? v.name))?.unitId ?? apiFleet.vehicles.find((v) => v.position)?.unitId;

// ---- search, filters, city
await setValue('.trk-search input', 'scorpio');
await sleep(300);
const searched = await evaluate(`[...document.querySelectorAll('.trk-row')].map((r) => r.innerText)`);
check('Search narrows the list', searched.length >= 1 && searched.length < rows && searched.every((s) => /scorpio/i.test(s)), `${searched.length} rows`);
await setValue('.trk-search input', '');
await clickText('^Offline$', '.trk-filters button');
await sleep(300);
const offlineRows = await evaluate(`document.querySelectorAll('.trk-row').length`);
const apiOffline = apiFleet.vehicles.filter((v) => v.connection === 'OFFLINE' || v.connection === 'NO_SIGNAL').length;
check('Offline filter shows offline and never-seen trackers', offlineRows === apiOffline, `${offlineRows} / ${apiOffline}`);
await clickText('^All$', '.trk-filters button');
await setValue('.trk-side select', 'DURG');
await sleep(300);
const durgRows = await evaluate(`document.querySelectorAll('.trk-row').length`);
check('City filter applies', durgRows === apiFleet.vehicles.filter((v) => v.homeCity === 'DURG').length, `${durgRows} rows in Durg`);
await setValue('.trk-side select', '');
await sleep(300);
const chipFilter = async (label) => {
  await clickText(label, '.trk-stat');
  await sleep(300);
  const r = await evaluate(`({ rows: document.querySelectorAll('.trk-row').length, chip: +[...document.querySelectorAll('.trk-stat')].find((b) => b.innerText.includes(${J(label)})).querySelector('b').innerText, on: [...document.querySelectorAll('.trk-stat.on')].map((b) => b.innerText) })`);
  await clickText(label, '.trk-stat');
  await sleep(300);
  return r;
};
const mv = await chipFilter('Moving');
check('The Moving count filters the list to moving cars', mv.rows === mv.chip && mv.on.length === 1, J(mv));
const on = await chipFilter('Online');
check('The Online count filters the list to online cars', on.rows === on.chip && on.on.length === 1, J(on));

// ---- select a car: detail panel
const moving = apiFleet.vehicles.find((v) => v.unitId === movingId);
await evaluate(`(() => { const r = [...document.querySelectorAll('.trk-row')].find((x) => x.innerText.includes(${J(moving.name)})); r.click(); return true; })()`);
check('Selecting a car opens its tracking panel', await waitFor(`document.querySelector('.trk-panel')`, 5000));
await sleep(1800);
const panel = await evaluate(`document.querySelector('.trk-panel').innerText`);
check('Panel: registration, location, speed, ignition, updated, tracker', /Speed/i.test(panel) && /Ignition/i.test(panel) && /Current location|Last known location/i.test(panel) && /GPS time/i.test(panel) && /Tracker/i.test(panel));
const nav = await evaluate(`document.querySelector('.trk-panel a[href*="google.com/maps/dir"]')?.getAttribute('href')`);
check('Navigate opens Google Maps directions to the car', /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=-?\d+\.\d+,-?\d+\.\d+$/.test(nav ?? ''), nav);
const navRel = await evaluate(`document.querySelector('.trk-panel a[href*="google.com/maps/dir"]')?.rel`);
check('External link opens with noopener noreferrer', /noopener/.test(navRel) && /noreferrer/.test(navRel));
check('Selected marker is highlighted', await evaluate(`document.querySelectorAll('.trk-pin.is-selected').length === 1`));
await shot('02-detail-1440');
await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
check('Esc closes the car panel', await waitFor(`!document.querySelector('.trk-panel')`, 2000));
const keyLabel = moving.registrationNumber ?? moving.name;
await evaluate(`(() => { const m = [...document.querySelectorAll('.maplibregl-marker')].find((x) => x.querySelector('.trk-tag')?.textContent === ${J(keyLabel)}); m.focus(); m.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
check('Keyboard: Enter on a focused car marker opens that car', await waitFor(`document.querySelector('.trk-panel')?.innerText.includes(${J(moving.name)})`, 3000));
check('Markers are labelled for screen readers', await evaluate(`[...document.querySelectorAll('.maplibregl-marker')].every((m) => m.getAttribute('role') === 'button' && (m.getAttribute('aria-label') ?? '').length > 3)`));
await sleep(1600);
// A real mouse click on empty map closes the panel.
const blank = await evaluate(`(() => { const r = document.querySelector('.trk-stage').getBoundingClientRect(); const pins = [...document.querySelectorAll('.trk-dot, .trk-tag:not(.is-hidden), .trk-banner, .trk-tools, .maplibregl-ctrl')].map((e) => e.getBoundingClientRect()); for (let y = r.bottom - 60; y > r.top + 120; y -= 37) for (let x = r.left + 40; x < r.left + r.width * 0.45; x += 41) if (!pins.some((p) => x > p.left - 12 && x < p.right + 12 && y > p.top - 12 && y < p.bottom + 12)) return { x, y }; return null; })()`);
for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: blank.x, y: blank.y, button: 'left', clickCount: 1 });
check('Clicking empty map closes the car panel', await waitFor(`!document.querySelector('.trk-panel')`, 2000), J(blank));
await evaluate(`(() => { const r = [...document.querySelectorAll('.trk-row')].find((x) => x.innerText.includes(${J(moving.name)})); r.click(); return true; })()`);
await waitFor(`document.querySelector('.trk-panel')`, 3000);
await sleep(1500);

// ---- history and trips
await clickText('History & trips', '.trk-panel button');
check('History shows trips for today', await waitFor(`document.querySelectorAll('.trk-trip').length > 0`, 15000));
const routeCount = `(window.__trkMap.getSource('trk-route')?.serialize().data.features.length ?? 0)`;
check('The route is drawn on the map', await waitFor(`${routeCount} > 0`, 5000));
await clickText('^Last 24 h$', '.trk-presets button');
await sleep(1500);
const hist = await evaluate(`document.querySelector('.trk-history').innerText`);
check('History shows distance, trips and stops counts', /Distance/i.test(hist) && /Trips/i.test(hist) && /Stops/i.test(hist) && /GPS positions recorded/i.test(hist));
await evaluate(`document.querySelector('button.trk-trip')?.click()`);
await sleep(1200);
check('Choosing a trip highlights it', await evaluate(`document.querySelectorAll('.trk-trip.on').length === 1`));
check('The chosen trip is drawn brighter over the route', await evaluate(`(window.__trkMap.getSource('trk-focus')?.serialize().data.features.length ?? 0) === 1 && window.__trkMap.getPaintProperty('trk-route', 'line-opacity') < 1`));
await evaluate(`document.querySelector('[aria-label="Map type"]').click()`);
await sleep(300);
await clickText('Streets', '.trk-type');
await waitFor(`window.__trkMap.isStyleLoaded()`, 15000);
await sleep(800);
check('Switching map type keeps the route and the chosen trip', await waitFor(`${routeCount} > 0 && Boolean(window.__trkMap.getLayer('trk-route')) && (window.__trkMap.getSource('trk-focus')?.serialize().data.features.length ?? 0) === 1`, 8000));
await evaluate(`document.querySelector('[aria-label="Map type"]').click()`);
await sleep(300);
await clickText('Auto', '.trk-type');
await waitFor(`window.__trkMap.isStyleLoaded()`, 15000);
await shot('03-history-1440');
await clickText('^Stops$', '.trk-tabs button');
await sleep(300);
await shot('04-stops-1440');

// A car with no tracker says so (no invented route).
await evaluate(`document.querySelector('[aria-label="Back to live"]').click()`);
const none = apiFleet.vehicles.find((v) => v.connection === 'NO_TRACKER');
if (none) {
  await evaluate(`[...document.querySelectorAll('.trk-row')].find((x) => x.innerText.includes(${J(none.name)}) && x.innerText.includes('No tracker'))?.click()`);
  check('A car without a tracker says so and offers to link one', await waitText('No GPS tracker linked', 5000) && (await evaluate(`Boolean(document.querySelector('.trk-link-form input'))`)));
}

// ---- laptop width with a car open: the tools and map types stay on the map
await viewport(1024, 720);
await sleep(1500);
if (!(await evaluate(`Boolean(document.querySelector('.trk-panel'))`))) await evaluate(`document.querySelectorAll('.trk-row')[0].click()`);
await sleep(1200);
await evaluate(`document.querySelector('[aria-label="Map type"]').click()`);
await sleep(500);
const inStage = await evaluate(`(() => { const s = document.querySelector('.trk-stage').getBoundingClientRect(); const inside = (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r ? r.left >= s.left - 1 && r.right <= s.right + 1 && r.top >= s.top - 1 && r.bottom <= s.bottom + 1 : null; }; return { tools: inside('.trk-tools'), picker: inside('.trk-picker') }; })()`);
check('1024 px with a car open: map tools and map types are fully visible', inStage.tools === true && inStage.picker === true, J(inStage));
await shot('07-laptop-1024');
await evaluate(`document.querySelector('.trk-title').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
check('Clicking elsewhere closes map types', await waitFor(`!document.querySelector('.trk-picker')`, 1500));
await viewport(1440, 900);
await sleep(1000);

// ---- light theme
await evaluate(`document.querySelector('.side-foot .side-btn').click()`);
await sleep(2500);
await shot('05-light-1440');
await evaluate(`document.querySelector('.side-foot .side-btn').click()`);

// ---- phone layout
await viewport(390, 844, true);
await sleep(1500);
await evaluate(`(() => { const r = document.querySelectorAll('.trk-row')[1]; r.click(); })()`);
await sleep(1500);
const sheet = await evaluate(`(() => { const p = document.querySelector('.trk-panel'); if (!p) return null; const r = p.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, w: r.width, vw: innerWidth, vh: innerHeight }; })()`);
check('Phone: the panel is a bottom sheet within the screen', sheet && sheet.w <= sheet.vw && sheet.bottom <= sheet.vh && sheet.top > 0, J(sheet));
const overflow = await evaluate(`document.documentElement.scrollWidth <= innerWidth + 1`);
check('Phone: no sideways scrolling', overflow);
await waitFor(`!window.__trkMap.isMoving()`, 6000);
await sleep(300);
const visibleCar = await evaluate(`(() => { const sel = document.querySelector('.trk-pin.is-selected .trk-dot')?.getBoundingClientRect(); const sheet = document.querySelector('.trk-panel')?.getBoundingClientRect(); const stage = document.querySelector('.trk-stage').getBoundingClientRect(); return sel && sheet ? { car: sel.top, sheetTop: sheet.top, stageTop: stage.top, ok: sel.bottom < sheet.top && sel.top > stage.top } : null; })()`);
check('Phone: the chosen car stays visible above the sheet', visibleCar?.ok, J(visibleCar));
await evaluate(`document.querySelector('[aria-label="Full-screen map"]').click()`);
await sleep(900);
check('Phone: full-screen map fills the screen', isFull(await evaluate(fullRect)), J(await evaluate(fullRect)));
await shot('06b-phone-fullscreen');
await evaluate(`document.querySelector('[aria-label="Exit full screen"]').click()`);
await sleep(600);
await shot('06-phone-390');

const fitWarn = await evaluate('window.__fitWarn ?? []');
check('Every camera move fits (no skipped fit)', fitWarn.length === 0, JSON.stringify(fitWarn).slice(0, 600));
check('No page errors', exceptions.length === 0, exceptions.join(' | '));
check('No API server errors', apiErrors.length === 0, apiErrors.join(' | '));
check('No GPS vendor contacted from the browser (only the API, map tiles and car photos)', [...external].every((h) => /(^|\.)openfreemap\.org$|^fonts\.(googleapis|gstatic)\.com$/.test(h)), [...external].join(', '));
finish(checks.every((c) => c.ok) ? 0 : 1);

// Website parity test for the app's 22 Nov 2026 additions: fleet film background (sign-in, Home, Dashboard, admin),
// step progress (booking form), rental pass and the payment result screen (Dashboard), in headless Chrome against the
// real API in development mode, signed in as the development test account (OTP read from the API's development log).
// Bookings on the customer website still live in the browser (WEB-02), so the test seeds two in this throwaway profile.
// Usage: node e2e/backdrop-pass-payment.e2e.mjs <apiLogFile> <outDir>
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const [logFile, outDir = './signin-e2e'] = process.argv.slice(2);
const SITE = 'http://localhost:3000/';
mkdirSync(outDir, { recursive: true });
const profile = `${outDir}/profile`;
rmSync(profile, { recursive: true, force: true });
const PORT = 9337;
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => { try { chrome.kill('SIGKILL'); } catch {} });
process.on('uncaughtException', (e) => { console.error('FATAL', e.message); process.exit(1); });
process.on('unhandledRejection', (e) => { console.error('FATAL', e?.message ?? e); process.exit(1); });

let targets;
for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch { await sleep(200); } }
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0; const pending = new Map(); const exceptions = []; const apiErrors = [];
const reqs = new Map();
ws.addEventListener('message', ({ data }) => {
  const m = JSON.parse(data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails.exception?.description?.slice(0, 200));
  if (m.method === 'Network.requestWillBeSent') reqs.set(m.params.requestId, m.params.request.url);
  if (m.method === 'Network.responseReceived' && m.params.response.url.includes(':4000/') && m.params.response.status >= 500) apiErrors.push(`${m.params.response.status} ${m.params.response.url}`);
  if (m.method === 'Network.loadingFailed' && (reqs.get(m.params.requestId) ?? '').includes(':4000/')) apiErrors.push(`FAILED ${reqs.get(m.params.requestId)} ${m.params.errorText}`);
});
const send = (method, params = {}) => new Promise((resolve, reject) => { const mid = ++id; pending.set(mid, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result))); ws.send(JSON.stringify({ id: mid, method, params })); });
const evaluate = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
const text = () => evaluate("document.body?.innerText ?? ''");
const shot = async (name) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${outDir}/${name}.png`, Buffer.from(data, 'base64')); };
const waitText = async (re, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (new RegExp(re, 'i').test(await text())) return true; await sleep(250); } return false; };
const clickText = (re, scope = 'button, a') => evaluate(`(() => { const re = new RegExp(${JSON.stringify(re)}, 'i'); const el = [...document.querySelectorAll(${JSON.stringify(scope)})].find((e) => e.offsetParent !== null && re.test(e.innerText.trim())); if (!el) return false; el.click(); return true; })()`);
const fill = (selector, value, nth = 0) => evaluate(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${nth}]; if (!el) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const pasteCode = (code) => fill('input[autocomplete="one-time-code"]', code); // the code field is one input behind six animated boxes
const submit = () => evaluate(`(() => { const b = [...document.querySelectorAll('form button[type=submit]')].find(b => b.offsetParent !== null); if (!b || b.disabled) return false; b.click(); return true; })()`);
const lastCode = async (to) => { for (let i = 0; i < 30; i++) { const m = [...readFileSync(logFile, 'utf8').matchAll(new RegExp(`code for ${to.replace('+', '\\+')}: (\\d{6})`, 'g'))]; if (m.length) return m.at(-1)[1]; await sleep(300); } throw new Error(`no code for ${to}`); };
const codeCountFor = (to) => [...readFileSync(logFile, 'utf8').matchAll(new RegExp(`code for ${to.replace('+', '\\+')}: `, 'g'))].length;
const waitNewCode = async (to, before) => { for (let i = 0; i < 40; i++) { if (codeCountFor(to) > before) return lastCode(to); await sleep(250); } throw new Error(`no new code for ${to}`); };
const openSignIn = async () => { await send('Page.navigate', { url: SITE }); await waitText('PARADISE', 10000); await sleep(1500); if (!(await clickText('^SIGN IN$'))) throw new Error('no sign-in button'); return waitText('Welcome to Paradise'); };
const signedInAs = (name) => waitText(name, 8000);
const signOutViaNav = async () => { const ok = await evaluate(`(() => { const b = document.querySelector('.lucide-log-out')?.closest('button'); if (!b) return false; b.click(); return true; })()`); await sleep(1500); return ok; };

const checks = [];
const check = (name, ok, detail = '') => { checks.push({ ok: Boolean(ok), name, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
// Records what the boxes look like every 30 ms inside the page (screenshots over CDP are too slow for springs).
const startTrace = () => evaluate(`(() => { window.__t = []; clearInterval(window.__ti); window.__ti = setInterval(() => { const i = document.querySelector('input[autocomplete="one-time-code"]'); const row = i?.parentElement?.firstElementChild; if (!row) return; const bx = [...row.children].slice(0, 6); const r = bx.map((b) => b.getBoundingClientRect()); window.__t.push({ d: bx.map((b) => b.querySelector('span')?.textContent ?? '').join(''), gap: Math.round(r[1].left - r[0].right), bg: getComputedStyle(bx[0]).backgroundColor, ok: Number(getComputedStyle(row.lastElementChild).opacity), x: Math.round(r[0].left) }); }, 30); return true; })()`);
const trace = () => evaluate('window.__t || []');
const boxes = () => evaluate(`(() => { const i = document.querySelector('input[autocomplete="one-time-code"]'); const row = i?.parentElement?.firstElementChild; if (!row) return null; const bx = [...row.children].slice(0, 6); return { digits: bx.map((b) => b.querySelector('span')?.textContent ?? ''), lefts: bx.map((b) => Math.round(b.getBoundingClientRect().left)), widths: bx.map((b) => Math.round(b.getBoundingClientRect().width)), bg: getComputedStyle(bx[0]).backgroundColor, ok: Number(getComputedStyle(row.lastElementChild).opacity) }; })()`);


const timed = (label, p, ms = 12000) => Promise.race([p, sleep(ms).then(() => { throw new Error(`timed out: ${label}`); })]);
const video = (scope = 'document') => evaluate(`(() => { const v = ${scope}.querySelector('.drive-backdrop video'); if (!v) return null; return { src: v.currentSrc.split('/').pop(), playing: !v.paused, ready: v.readyState }; })()`);
const waitPlaying = async (ms = 6000) => { const end = Date.now() + ms; let v = null; while (Date.now() < end) { v = await video(); if (v && v.playing && v.ready >= 2) return v; await sleep(250); } return v; };

await Promise.all(['Page.enable', 'Runtime.enable', 'Network.enable'].map((m) => send(m)));
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });

// Home: the film in the hero.
await send('Page.navigate', { url: SITE });
await waitText('PARADISE', 10000);
let v = await waitPlaying();
check('Home: the fleet film plays behind the hero (wide cut on a laptop)', v?.playing && v.src === 'drive-loop-wide.mp4', JSON.stringify(v));
await shot('01-home');

// Sign-in: the film behind the whole page.
check('Sign-in opens', await openSignIn());
v = await waitPlaying();
check('Sign-in: the fleet film plays behind the page', v?.playing, JSON.stringify(v));
await shot('02-sign-in');

// Sign in as the development test account.
await fill('input[autocomplete="tel-national"]', '9000000001');
const before = codeCountFor('+919000000001');
await submit();
await waitText('Enter your code');
await fill('input[autocomplete="one-time-code"]', await waitNewCode('+919000000001', before));
const signedIn = await evaluate(`new Promise((res) => { let n = 0; const iv = setInterval(() => { if (document.querySelector('.lucide-log-out') || ++n > 50) { clearInterval(iv); res(Boolean(document.querySelector('.lucide-log-out'))); } }, 200); })`);
check('Signed in as the test account', signedIn);

// Seed two bookings for this user in the browser's own store (approved and waiting for payment; confirmed).
const me = await timed('refresh session', evaluate(`fetch('http://localhost:4000/v1/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Paradise-Client': 'web' }, body: '{}' }).then((r) => r.json())`));
console.log('me', JSON.stringify(me).slice(0, 120));
const userId = me.user?.id ?? me.id;
// The website creates its browser store the first time the Dashboard reads bookings.
const openDashboard = async () => { await evaluate(`(() => { const b = document.querySelector('.lucide-user')?.closest('button'); b?.click(); return Boolean(b); })()`); await sleep(1500); };
await openDashboard();
const seeded = await timed('seed IndexedDB', evaluate(`new Promise((res, rej) => { const r = indexedDB.open('ParadiseRentalDB'); r.onerror = () => rej(r.error); r.onsuccess = () => { try { const db = r.result; if (!db.objectStoreNames.contains('bookings')) return rej(new Error('no bookings store: ' + [...db.objectStoreNames].join(','))); const tx = db.transaction(['cars', 'bookings'], 'readwrite'); tx.onerror = () => rej(tx.error); const cars = tx.objectStore('cars'); const g = cars.getAll(); g.onsuccess = () => { const car = g.result[0]; if (!car) return rej(new Error('no cars')); const base = { carId: car.id, userId: ${JSON.stringify(userId)}, customerName: 'Test Driver', customerPhone: '9000000001', customerEmail: 'test@example.com', customerAddress: 'Bhilai', emergencyContact: '9000000002', pickupCity: 'BHILAI', totalDays: 2, rentalAmount: 4000, gstAmount: 720, securityDeposit: 5000, totalAmount: 9720, depositStatus: 'Held', verificationStatus: 'Verified', documents: { dlFront: '', dlBack: '', aadhaarFront: '', aadhaarBack: '' }, timestamp: Date.now() }; const b = tx.objectStore('bookings'); b.put({ ...base, id: 'BK-PAYME1', status: 'Approved for Payment', pickupDate: '23 Nov 2026', dropDate: '25 Nov 2026' }); b.put({ ...base, id: 'BK-PASS01', status: 'Upcoming', pickupDate: '28 Nov 2026', dropDate: '30 Nov 2026', paymentId: 'PAY-TEST' }); tx.oncomplete = () => res(car.name); }; } catch (e) { rej(e); } }; })`));
check('Seeded an approved and a confirmed test booking', Boolean(seeded), seeded);

// Dashboard: the film, the rental pass on the confirmed booking (reload so the Dashboard reads the seeded bookings).
await send('Page.reload'); await waitText('PARADISE', 10000);
await evaluate(`new Promise((res) => { let n = 0; const iv = setInterval(() => { if (document.querySelector('.lucide-user') || ++n > 50) { clearInterval(iv); res(true); } }, 200); })`);
await openDashboard();
await waitText('BK-PASS01', 8000);
await sleep(1200);
v = await waitPlaying();
check('Dashboard: the fleet film plays behind the page', v?.playing, JSON.stringify(v));
const frames = await evaluate(`new Promise((res) => { const t = []; let last = performance.now(); const end = last + 3000; const f = (now) => { t.push(now - last); last = now; if (now < end) requestAnimationFrame(f); else res({ n: t.length, slow: t.filter((d) => d > 25).length, worst: Math.round(Math.max(...t)) }); }; requestAnimationFrame(f); })`);
check('Dashboard with the film stays smooth (under 5 % of frames over 25 ms)', frames.slow / frames.n < 0.05, JSON.stringify(frames));
const pass = await evaluate(`(() => { const p = document.querySelector('[aria-label^="Rental pass BK-PASS01"]'); return p ? p.innerText.replace(/\\s+/g, ' ') : null; })()`);
check('Rental pass on the confirmed booking: status, route, details, pickup code', pass && /Confirmed/.test(pass) && /BHI/.test(pass) && /Pickup code/.test(pass) && /Days/.test(pass), pass?.slice(0, 160));
await evaluate(`document.querySelector('[aria-label^="Rental pass BK-PASS01"]').scrollIntoView({ block: 'center' })`);
await sleep(400); await shot('03-rental-pass');

// The confirmed booking's return date changes before the next refresh: only the changed characters roll over.
await evaluate(`new Promise((res) => { const r = indexedDB.open('ParadiseRentalDB'); r.onsuccess = () => { const tx = r.result.transaction('bookings', 'readwrite'); const s = tx.objectStore('bookings'); const g = s.get('BK-PASS01'); g.onsuccess = () => { s.put({ ...g.result, dropDate: '31 Nov 2026' }); tx.oncomplete = () => res(true); }; }; })`);

// Pay the approved booking: the big success moment, then back to the bookings.
await evaluate(`[...document.querySelectorAll('button')].find((b) => /PAY NOW/.test(b.innerText))?.scrollIntoView({ block: 'center' })`);
await evaluate(`(() => { window.__d = []; const t0 = performance.now(); const iv = setInterval(() => { const d = document.querySelector('[role=dialog]'); window.__d.push([Math.round(performance.now() - t0), d ? getComputedStyle(d).opacity : '-', document.querySelectorAll('[role=dialog]').length]); if (performance.now() - t0 > 1500) clearInterval(iv); }, 50); return true; })()`);
check('Pay now shown on the approved booking', await clickText('PAY NOW'));
setTimeout(async () => console.log('dialog timeline', JSON.stringify(await evaluate('window.__d'))), 1700);
await sleep(450); await shot('04-success-drawing');
await sleep(500); await shot('05-success');
const success = await text();
check('Success screen: "Payment successful", the amount and the booking', /Payment successful/.test(success) && /9,720/.test(success) && /BK-PAYME1/.test(success));
const rolled = await evaluate(`(() => { const p = document.querySelector('[aria-label^="Rental pass BK-PASS01"]'); return p ? { text: p.innerText.includes('31 Nov 2026'), animating: [...p.querySelectorAll('span')].some((s) => /rp-in/.test(s.style.animation)) } : null; })()`);
check('Rental pass picked up the changed return date and rolled only the changed characters', rolled?.text && rolled?.animating, JSON.stringify(rolled));
await sleep(2600);
check('Success screen continues to the bookings by itself', !/Payment successful/.test(await text()));
await shot('06-after-success');

// A failed payment: the booking disappears before the payment is finalised (the store says "Booking not found").
await evaluate(`new Promise((res) => { const r = indexedDB.open('ParadiseRentalDB'); r.onsuccess = () => { const tx = r.result.transaction('bookings', 'readwrite'); const s = tx.objectStore('bookings'); s.put({ ...{ id: 'BK-FAIL01' }, carId: 'x', userId: ${JSON.stringify(userId)}, customerName: 'Test Driver', pickupCity: 'BHILAI', pickupDate: '1 Dec 2026', dropDate: '2 Dec 2026', totalDays: 1, totalAmount: 1234, status: 'Approved for Payment', documents: {} }); tx.oncomplete = () => res(true); }; })`);
await send('Page.reload'); await waitText('PARADISE', 10000);
await evaluate(`new Promise((res) => { let n = 0; const iv = setInterval(() => { if (document.querySelector('.lucide-user') || ++n > 50) { clearInterval(iv); res(true); } }, 200); })`);
await openDashboard(); await waitText('BK-FAIL01', 10000); await sleep(1000);
await evaluate(`new Promise((res) => { const r = indexedDB.open('ParadiseRentalDB'); r.onsuccess = () => { const tx = r.result.transaction('bookings', 'readwrite'); tx.objectStore('bookings').delete('BK-FAIL01'); tx.oncomplete = () => res(true); }; })`);
await clickText('PAY NOW');
await sleep(800); await shot('07-failure');
const failure = await text();
check('Failure screen: "Payment failed", what happens to the money, Try again and Close', /Payment failed/.test(failure) && /refunded/.test(failure) && /Try again/.test(failure) && /Close/.test(failure));
await clickText('^Close$');
await sleep(400);

// Booking form: the step progress.
await send('Page.navigate', { url: SITE }); await waitText('PARADISE', 10000); await sleep(800);
await clickText('^FLEET$'); await sleep(1200);
await clickText('BOOK NOW'); await sleep(1500);
const steps = await evaluate(`(() => { const p = document.querySelector('[role=progressbar]'); return p ? p.getAttribute('aria-label') : null; })()`);
check('Booking form: step progress at step 1 of 3 (Driver, Documents, Review)', steps === 'Step 1 of 3: Driver', steps);
await shot('08-steps');

// Phone sizes: the portrait cut of the film.
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.navigate', { url: SITE }); await waitText('PARADISE', 10000);
v = await waitPlaying();
check('Phone: the portrait cut of the film plays', v?.playing && v.src === 'drive-loop-tall.mp4', JSON.stringify(v));
await shot('09-home-phone');

// Admin panel sign-in: the film behind the glass.
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SITE + 'admin/' }); await waitText('Staff sign-in', 10000);
v = await waitPlaying();
check('Admin sign-in: the fleet film plays behind the glass', v?.playing, JSON.stringify(v));
await shot('10-admin-sign-in');

console.log(JSON.stringify({ passed: checks.filter((c) => c.ok).length, total: checks.length, exceptions, apiErrors }));
writeFileSync(`${outDir}/report.json`, JSON.stringify({ checks, exceptions, apiErrors }, null, 2));
ws.close(); process.exit(0);

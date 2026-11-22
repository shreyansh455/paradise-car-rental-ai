// Customer booking on the central API, end to end, in headless Chrome against the real website and API (WEB-02):
// Fleet (real cars) → Book now → sign in → Trip (city, dates, server price) → Driver → Documents (upload or reuse)
// → Review → submit → Dashboard "In review" → staff approval → Pay now (test checkout: one failed, one successful
// payment) → Confirmed with the rental pass → Cancel booking (keeps the local test data tidy).
//
// Usage: node e2e/customer-booking.e2e.mjs <outDir> [approveScript]
//   approveScript: a development helper run as `node --env-file=.env <approveScript>` from backend/ that approves the
//   newest IN_REVIEW booking. Without it the test waits up to 10 minutes for someone to approve in the admin panel.
// Needs: website on :3000, API on :4000 in development (test codes shown on the page, DEMO_PAYMENTS on).
// The API allows a new sign-in code for the same number only every 60 s: don't re-run back to back.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const [outArg = './customer-booking-e2e', approveScript] = process.argv.slice(2);
const outDir = resolve(outArg);
const SITE = 'http://localhost:3000/';
const API = 'http://localhost:4000';
const PHONE = '9000000001';
const BACKEND = resolve(dirname(fileURLToPath(import.meta.url)), '../../backend');
mkdirSync(outDir, { recursive: true });
const profile = `${outDir}/profile`;
rmSync(profile, { recursive: true, force: true });
const PORT = 9341;
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => { try { chrome.kill('SIGKILL'); } catch {} });
process.on('uncaughtException', (e) => { console.error('FATAL', e.message); finish(1); });
process.on('unhandledRejection', (e) => { console.error('FATAL', e?.message ?? e); finish(1); });

let targets;
for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch { await sleep(200); } }
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0; const pending = new Map(); const exceptions = []; const apiErrors = []; const apiCalls = [];
const reqs = new Map();
ws.addEventListener('message', ({ data }) => {
  const m = JSON.parse(data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails.exception?.description?.slice(0, 200));
  if (m.method === 'Network.requestWillBeSent') reqs.set(m.params.requestId, `${m.params.request.method} ${m.params.request.url}`);
  if (m.method === 'Network.responseReceived' && m.params.response.url.includes(':4000/')) {
    const line = `${m.params.response.status} ${reqs.get(m.params.requestId) ?? m.params.response.url}`;
    apiCalls.push(line);
    if (m.params.response.status >= 500) apiErrors.push(line);
  }
  if (m.method === 'Network.loadingFailed' && (reqs.get(m.params.requestId) ?? '').includes(':4000/')) apiErrors.push(`FAILED ${reqs.get(m.params.requestId)} ${m.params.errorText}`);
});
const send = (method, params = {}) => new Promise((res, rej) => { const mid = ++id; pending.set(mid, (m) => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result))); ws.send(JSON.stringify({ id: mid, method, params })); });
const evaluate = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
const text = () => evaluate("document.body?.innerText ?? ''");
const shot = async (name) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${outDir}/${name}.png`, Buffer.from(data, 'base64')); };
const waitText = async (re, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { if (new RegExp(re, 'i').test(await text())) return true; await sleep(250); } return false; };
const waitFor = async (expr, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await evaluate(`(() => { const v = (${expr}); return v instanceof Node ? true : v; })()`); if (v) return v; await sleep(250); } return null; };
const J = JSON.stringify;
// Clicks the first visible element inside `scope` whose text matches.
const clickText = (re, sel = 'button, a', scope = 'document') => evaluate(`(() => { const root = ${scope}; if (!root) return false; const re = new RegExp(${J(re)}, 'i'); const el = [...root.querySelectorAll(${J(sel)})].find((e) => e.getClientRects().length && !e.disabled && re.test(e.innerText.trim())); if (!el) return false; el.scrollIntoView({ block: 'center' }); el.click(); return true; })()`);
const setValue = (selector, value) => evaluate(`(() => { const el = document.querySelector(${J(selector)}); if (!el) return false; const proto = Object.getPrototypeOf(el); Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${J(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
const submit = () => evaluate(`(() => { const b = [...document.querySelectorAll('form button[type=submit]')].find(b => b.getClientRects().length); if (!b || b.disabled) return false; b.click(); return true; })()`);
const viewport = (w, h, mobile = false) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });
const card = (ref) => `document.querySelector('[data-booking="${ref}"]')`;
const statusOf = (ref) => evaluate(`${card(ref)}?.dataset.status ?? null`);
const refresh = () => evaluate(`(() => { const b = document.querySelector('[aria-label="Refresh bookings"]'); b?.click(); return Boolean(b); })()`);

const checks = [];
const check = (name, ok, detail = '') => { checks.push({ ok: Boolean(ok), name, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
function finish(code = 0) {
  const summary = { passed: checks.filter((c) => c.ok).length, total: checks.length, exceptions, apiErrors };
  console.log(JSON.stringify(summary));
  try { writeFileSync(`${outDir}/report.json`, JSON.stringify({ checks, exceptions, apiErrors, apiCalls }, null, 2)); } catch {}
  try { ws.close(); } catch {}
  process.exit(code);
}

// "₹1,23,456.50" exactly as the site prints paise (src/shared/format.ts).
const rupees = (paise) => { const [int, frac] = Math.abs(paise / 100).toFixed(2).split('.'); const rest = int.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ','); return `₹${rest ? `${rest},${int.slice(-3)}` : int}${frac !== '00' ? `.${frac}` : ''}`; };
// India dates, days from today.
const istDay = (days) => new Date(Date.now() + days * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
const PICKUP_DATE = istDay(8);
const DROP_DATE = istDay(9);
const pickupIso = new Date(`${PICKUP_DATE}T10:00:00+05:30`).toISOString();
const dropIso = new Date(`${DROP_DATE}T10:00:00+05:30`).toISOString();
const CITY = 'DURG';

await Promise.all(['Page.enable', 'Runtime.enable', 'Network.enable', 'DOM.enable'].map((m) => send(m)));
await viewport(1280, 860);

// ---- What the API says (to compare with the page)
const fleet = (await (await fetch(`${API}/v1/vehicles?limit=50`)).json()).items;
let car = null;
let apiQuote = null;
for (const v of fleet) {
  const q = await (await fetch(`${API}/v1/quotes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: J({ vehicleId: v.id, pickupCity: CITY, pickupAt: pickupIso, dropAt: dropIso }) })).json();
  if (q.available) { car = v; apiQuote = q; break; }
}
if (!car) { check('A car is free for the test dates', false, `${PICKUP_DATE} → ${DROP_DATE}`); finish(1); }

// ---- Fleet: real cars from the API
await send('Page.navigate', { url: SITE });
await waitText('PARADISE', 15000);
await sleep(1200);
check('Navbar FLEET opens the fleet', (await clickText('^FLEET$')) && (await waitText('OUR FLEET')));
await waitFor(`document.querySelectorAll('.glass-card img').length >= ${Math.min(fleet.length, 2)}`, 12000);
await sleep(800);
const fleetPage = await evaluate(`(() => ({ text: document.body.innerText, imgs: [...document.querySelectorAll('.glass-card img')].map((i) => i.getAttribute('src')), books: [...document.querySelectorAll('button')].filter((b) => /^BOOK NOW$/.test(b.innerText.trim())).length }))()`);
const shownWithinBudget = fleet.filter((v) => v.basePricePaise / 100 <= 15000);
const missing = shownWithinBudget.filter((v) => !fleetPage.text.toLowerCase().includes(v.name.toLowerCase()));
check('Fleet shows every API car (within the default budget filter) by name', missing.length === 0 && fleetPage.books === shownWithinBudget.length, `${fleetPage.books} cards / ${shownWithinBudget.length} API cars${missing.length ? `; missing ${missing.map((v) => v.name).join(', ')}` : ''}`);
check('Fleet uses the API photos', shownWithinBudget.filter((v) => v.imageUrl).every((v) => fleetPage.imgs.includes(v.imageUrl)));
const priceText = rupees(car.basePricePaise);
check(`Fleet shows the API price for ${car.name} (${priceText}/day)`, fleetPage.text.includes(priceText));
check('Fleet shows availability for the trip times', /AVAILABLE/.test(fleetPage.text) && /Availability for/i.test(fleetPage.text));
await shot('01-fleet-1280');
await viewport(390, 844, true);
await sleep(700);
await shot('02-fleet-390');
await viewport(1280, 860);
await sleep(500);

// ---- Book now (signed out) → sign in → booking
const booked = await evaluate(`(() => { const h = [...document.querySelectorAll('h3')].find((x) => x.innerText.trim().toLowerCase() === ${J(car.name.toLowerCase())}); const b = h && [...h.closest('.glass-card').querySelectorAll('button')].find((x) => /BOOK NOW/.test(x.innerText)); if (!b) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true; })()`);
check(`Book now on ${car.name} asks to sign in`, booked && (await waitText('Welcome to Paradise', 10000)));
await setValue('input[autocomplete="tel-national"]', PHONE);
await submit();
check('Sign-in code step', await waitText('Enter your code', 10000));
await sleep(700);
const filled = await evaluate(`document.querySelector('input[autocomplete="one-time-code"]')?.value ?? ''`);
check('Test mode code shown and filled in', /^\d{6}$/.test(filled));
await submit();
check('After sign-in the booking opens at step 1 of 4 (Trip)', await waitFor(`document.querySelector('[role=progressbar]')?.getAttribute('aria-label') === 'Step 1 of 4: Trip'`, 15000));

// The API allows at most 2 unpaid requests (IN_REVIEW / APPROVED) per customer: cancel leftovers of the test
// customer from earlier runs first (from inside the page, with its own session cookie).
const leftovers = await evaluate(`(async () => {
  const h = { 'X-Paradise-Client': 'web', 'Content-Type': 'application/json' };
  const r = await fetch('${API}/v1/auth/refresh', { method: 'POST', headers: h, body: '{}', credentials: 'include' });
  if (!r.ok) return 'refresh failed ' + r.status;
  const a = { ...h, Authorization: 'Bearer ' + (await r.json()).tokens.accessToken };
  const list = await (await fetch('${API}/v1/bookings?scope=upcoming&limit=50', { headers: a, credentials: 'include' })).json();
  const open = list.items.filter((b) => b.status === 'IN_REVIEW' || b.status === 'APPROVED');
  for (const b of open) await fetch('${API}/v1/bookings/' + b.id + '/cancel', { method: 'POST', headers: a, credentials: 'include', body: JSON.stringify({ reason: 'E2E cleanup of a leftover test request' }) });
  return open.map((b) => b.reference).join(', ') || 'none';
})()`);
console.log(`  leftover unpaid requests cancelled: ${leftovers}`);

// ---- Trip
await waitFor(`document.querySelector('[data-city="${CITY}"]')`, 8000);
await evaluate(`document.querySelector('[data-city="${CITY}"]').click()`);
await setValue('input[name=pickupDate]', PICKUP_DATE);
await setValue('select[name=pickupTime]', '10:00');
await setValue('input[name=dropDate]', DROP_DATE);
await setValue('select[name=dropTime]', '10:00');
check('Trip: the server says the car is available', await waitText('Available · 1 day', 12000));
await sleep(600);
const total = await evaluate(`document.querySelector('[data-testid=total-payable]')?.innerText ?? ''`);
const breakdown = await evaluate(`document.querySelector('[data-testid=price-breakdown]')?.innerText ?? ''`);
const expectTotal = rupees(apiQuote.breakdown.payablePaise);
check('Trip: total payable is the server quote', total === expectTotal, `page ${total}, API ${expectTotal}`);
check('Trip: breakdown shows rental, GST and deposit', /Rental/i.test(breakdown) && /GST/i.test(breakdown) && /deposit/i.test(breakdown));
await shot('03-trip-1280');
await viewport(390, 844, true);
await sleep(700);
await shot('04-trip-390');
const overflow390 = await evaluate('document.documentElement.scrollWidth - window.innerWidth');
check('Booking page has no sideways scroll at 390 px', overflow390 <= 0, `${overflow390}px`);
await viewport(1280, 860);
await sleep(500);
check('Trip → Driver', (await clickText('^CONTINUE')) && (await waitFor(`document.querySelector('[role=progressbar]')?.getAttribute('aria-label') === 'Step 2 of 4: Driver'`, 5000)));

// ---- Driver (validation first, then real details)
await setValue('input[name=name]', 'E2E Test Driver');
await setValue('input[name=phone]', PHONE);
await setValue('input[name=email]', '');
await setValue('input[name=emergencyContact]', PHONE);
await setValue('textarea[name=address]', '12 Civic Centre, Bhilai, Chhattisgarh 490006');
await clickText('^CONTINUE');
check('Driver: same emergency number is refused', await waitText('Use a different number', 4000));
await setValue('input[name=emergencyContact]', '9000000002');
check('Driver → Documents', (await clickText('^CONTINUE')) && (await waitFor(`document.querySelector('[role=progressbar]')?.getAttribute('aria-label') === 'Step 3 of 4: Documents'`, 5000)));

// ---- Documents: upload the missing ones (small generated JPEGs), reuse what is on file
await waitFor(`document.querySelectorAll('[data-doc]').length >= 2`, 10000);
const tiles = await evaluate(`[...document.querySelectorAll('[data-doc]')].map((t) => ({ type: t.dataset.doc, text: t.innerText, canUpload: Boolean(t.querySelector('input[type=file]')) }))`);
const toUpload = tiles.filter((t) => !/Verified|Uploaded/i.test(t.text));
console.log(`  documents: ${tiles.map((t) => `${t.type}=${/Verified/i.test(t.text) ? 'verified' : /Uploaded/i.test(t.text) ? 'pending' : 'missing'}`).join(', ')}`);
const { root } = await send('DOM.getDocument', { depth: -1 });
for (const t of toUpload) {
  const b64 = await evaluate(`(() => { const c = document.createElement('canvas'); c.width = 320; c.height = 200; const g = c.getContext('2d'); g.fillStyle = '#e8e2d0'; g.fillRect(0, 0, 320, 200); g.fillStyle = '#222'; g.font = '20px sans-serif'; g.fillText('TEST ${t.type}', 20, 100); return c.toDataURL('image/jpeg', 0.8).split(',')[1]; })()`);
  const file = `${outDir}/${t.type.toLowerCase()}.jpg`;
  writeFileSync(file, Buffer.from(b64, 'base64'));
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: `[data-doc="${t.type}"] input[type=file]` });
  await send('DOM.setFileInputFiles', { nodeId, files: [file] });
  const ok = await waitFor(`/Uploaded|Verified/i.test(document.querySelector('[data-doc="${t.type}"]')?.innerText ?? '')`, 15000);
  check(`Documents: ${t.type} uploaded to the API`, ok, ok ? '' : await evaluate(`document.querySelector('[data-doc="${t.type}"]')?.innerText`));
}
if (!toUpload.length) check('Documents: everything already on file is reused (no re-upload asked)', tiles.every((t) => /Verified|Uploaded/i.test(t.text)));
await shot('05-documents');
check('Documents → Review', (await clickText('^CONTINUE')) && (await waitFor(`document.querySelector('[role=progressbar]')?.getAttribute('aria-label') === 'Step 4 of 4: Review'`, 5000)));

// ---- Review and submit
const submitDisabled = await evaluate(`[...document.querySelectorAll('button')].find((b) => /SUBMIT BOOKING REQUEST/.test(b.innerText))?.disabled`);
check('Review: submit stays locked until every term is accepted', submitDisabled === true);
await evaluate(`[...document.querySelectorAll('[data-agree]')].forEach((b) => b.click())`);
await sleep(300);
await shot('06-review');
check('Review: submit booking request', await clickText('SUBMIT BOOKING REQUEST'));
check('Request sent, then the dashboard opens', await waitText('REQUEST SENT', 10000) && (await waitFor(`document.querySelector('[data-booking]')`, 15000)));
await sleep(800);
const mine = await evaluate(`(() => { const c = document.querySelector('[data-booking]'); return c ? { ref: c.dataset.booking, status: c.dataset.status, text: c.innerText } : null; })()`);
const REF = mine?.ref;
check('Dashboard: the new booking is "In review" with its reference', mine?.status === 'IN_REVIEW' && /In review/i.test(mine.text) && /^[A-Z0-9-]{5,}$/.test(REF ?? ''), J({ ref: REF, status: mine?.status }));
check('Dashboard: the booking shows the car, city and server total', mine && mine.text.toLowerCase().includes(car.name.toLowerCase()) && /Durg/i.test(mine.text) && mine.text.includes(expectTotal));
await shot('07-dashboard-in-review');

// Customer notification banner: "Request received" arrives on the next 20 s check.
const banner = await waitFor(`document.querySelector('[data-testid=customer-notification]')?.innerText ?? ''`, 26000);
check('Notification banner shows the new inbox item (request received)', /Request received/i.test(banner ?? ''), (banner ?? '').replace(/\s+/g, ' ').slice(0, 90));
if (banner) await shot('08-notification-banner');

// ---- Staff approval (local development database)
if (approveScript) {
  const out = execFileSync('node', ['--env-file=.env', resolve(approveScript)], { cwd: BACKEND, encoding: 'utf8' }).trim();
  console.log(`  approve: ${out}`);
  check('Staff approval approved this booking', out.includes(REF ?? '<none>'), out);
} else {
  console.log('  waiting up to 10 minutes for staff approval in the admin panel...');
}
let approved = false;
for (let i = 0; i < (approveScript ? 10 : 120) && !approved; i++) { await refresh(); await sleep(approveScript ? 1000 : 5000); approved = (await statusOf(REF)) === 'APPROVED'; }
const approvedText = await evaluate(`${card(REF)}?.innerText ?? ''`);
check('Dashboard: approved with a pay-by deadline and Pay now', approved && /Pay by/i.test(approvedText) && /PAY NOW/.test(approvedText));
await shot('09-approved');

// ---- Test checkout: a failed payment first
check('Pay now opens the test checkout', (await clickText('PAY NOW', 'button', card(REF))) && (await waitFor(`document.querySelector('[data-testid=test-checkout]')`, 5000)));
check('Checkout says test mode, no real money', await waitText('Test mode: no real money is charged', 3000));
await shot('10-checkout');
await clickText('^Simulate a failed payment$');
check('Failed payment shows the failure screen', await waitText('Payment failed', 12000));
const failure = await text();
check('Failure screen: the server recorded a declined test payment (no money taken), Try again and Close', /bank declined this test payment/i.test(failure) && /No money was taken/i.test(failure) && /Try again/.test(failure) && /Close/.test(failure));
await shot('11-payment-failed');
check('Try again reopens the checkout', (await clickText('^Try again$')) && (await waitFor(`document.querySelector('[data-testid=test-checkout]')`, 5000)));
check('Booking is still approved after the failed payment', (await statusOf(REF)) === 'APPROVED');

// ---- Then a successful one (card)
await evaluate(`document.querySelector('[data-method=card]')?.click()`);
await sleep(300);
await clickText('^Pay ₹.*\\(test\\)$');
check('Successful payment shows the success screen with amount and reference', (await waitText('Payment successful', 12000)) && (await text()).includes(expectTotal) && (await text()).includes(REF));
await shot('12-payment-success');
check('Success screen continues to the bookings by itself', await waitFor(`!/Payment successful/.test(document.body.innerText)`, 8000));
const confirmed = await waitFor(`${card(REF)}?.dataset.status === 'CONFIRMED'`, 8000);
const pass = await evaluate(`${card(REF)}?.querySelector('[aria-label^="Rental pass"]')?.getAttribute('aria-label') ?? ''`);
const passText = await evaluate(`${card(REF)}?.querySelector('[aria-label^="Rental pass"]')?.innerText ?? ''`);
check('Booking is CONFIRMED (server) and shows the rental pass', confirmed && pass === `Rental pass ${REF}, Confirmed`, pass);
check('Rental pass: city code, days, gear, driver and pickup code', /DUR/.test(passText) && /Days/.test(passText) && /Pickup code/.test(passText) && /E2E Test Driver/.test(passText) && passText.includes(REF));
check('Paid: payment received shown', /PAYMENT RECEIVED/.test(await evaluate(`${card(REF)}?.innerText ?? ''`)));
await evaluate(`${card(REF)}?.scrollIntoView({ block: 'start' })`);
await sleep(500);
await shot('13-confirmed-pass-1280');
await viewport(390, 844, true);
await sleep(800);
await evaluate(`${card(REF)}?.scrollIntoView({ block: 'start' })`);
await sleep(400);
await shot('14-confirmed-pass-390');
const overflowDash = await evaluate('document.documentElement.scrollWidth - window.innerWidth');
check('Dashboard has no sideways scroll at 390 px', overflowDash <= 0, `${overflowDash}px`);
await viewport(1280, 860);
await sleep(500);

// ---- Cancel (tidy the local test data)
check('Cancel booking opens the refund preview', (await clickText('^Cancel booking$', 'button', card(REF))) && (await waitFor(`${card(REF)}?.querySelector('[data-testid=cancel-panel]')`, 3000)));
const preview = await evaluate(`${card(REF)}?.querySelector('[data-testid=cancel-panel]')?.innerText ?? ''`);
check('Refund preview shown', /You get back ₹/.test(preview), preview.replace(/\s+/g, ' ').slice(0, 120));
await shot('15-cancel-preview');
await setValue(`[data-booking="${REF}"] textarea[name=cancelReason]`, 'End-to-end test booking, cancelling to tidy up.');
await clickText('^Confirm cancellation$', 'button', card(REF));
check('Booking is cancelled on the server', await waitFor(`${card(REF)}?.dataset.status === 'CANCELLED'`, 10000));
await shot('16-cancelled');

finish(0);

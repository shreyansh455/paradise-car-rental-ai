// One sign-in page for customers and the owner/staff (as in the app), plus the temporary code system:
// the development API hands the code back, so the page shows it and fills it in. Headless Chrome against the real API.
// Usage: node e2e/unified-signin.e2e.mjs <apiLogFile> <outDir>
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


await Promise.all(['Page.enable', 'Runtime.enable', 'Network.enable'].map((m) => send(m)));
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });

// Customer: the test code is shown and filled in; Verify signs in.
check('Sign-in opens', await openSignIn());
await fill('input[autocomplete="tel-national"]', '9000000001');
await submit();
check('Code step', await waitText('Enter your code'));
await sleep(600);
const shown = await evaluate(`(() => { const t = document.body.innerText; const m = t.match(/Test mode[^\\n]*?(\\d{6})/); const v = document.querySelector('input[autocomplete="one-time-code"]')?.value; return { code: m?.[1] ?? null, filled: v }; })()`);
check('Test mode shows the code and fills it in', shown.code && shown.filled === shown.code, JSON.stringify(shown));
await shot('01-test-code');
await submit();
check('Verify signs the customer in', await evaluate(`new Promise((res) => { let n = 0; const iv = setInterval(() => { if (document.querySelector('.lucide-log-out') || ++n > 50) { clearInterval(iv); res(Boolean(document.querySelector('.lucide-log-out'))); } }, 200); })`));
await evaluate(`(() => { const b = document.querySelector('.lucide-log-out')?.closest('button'); b?.click(); return Boolean(b); })()`);
await sleep(1500);

// Owner / staff: the link opens the admin panel's own sign-in (the customer site never handles a staff session).
check('Sign-in opens again', await openSignIn());
check('"Owner or staff? Sign in here" link', await clickText('^Sign in here$'));
await sleep(2500);
const atAdmin = await evaluate(`({ path: location.pathname, text: /Staff sign-in/.test(document.body.innerText) })`);
check('It opens the admin panel sign-in (/admin/)', atAdmin.path === '/admin/' && atAdmin.text, JSON.stringify(atAdmin));
await fill('input[autocomplete="username"]', 'nobody@example.com');
await fill('input[type="password"]', 'wrong-password-1');
await shot('02-admin-sign-in');
await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /^Sign in$/i.test(x.innerText.trim())); b?.click(); return Boolean(b); })()`);
check('A wrong staff password is refused there', await waitText('(incorrect|wrong|not match|invalid|staff ID)', 6000));
await shot('03-staff-error');

// The page cannot be framed by another site (clickjacking).
const framed = await evaluate(`fetch('/admin/').then((r) => ({ xfo: r.headers.get('x-frame-options'), csp: r.headers.get('content-security-policy') }))`);
check('Admin panel refuses framing (X-Frame-Options DENY, frame-ancestors none)', framed.xfo === 'DENY' && /frame-ancestors 'none'/.test(framed.csp ?? ''), JSON.stringify(framed));

// Press and hold PARADISE (narrow layout) also opens the admin panel sign-in instead of going home.
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
check('Sign-in opens', await openSignIn());
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await sleep(500);
await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.offsetParent && x.innerText.trim() === 'PARADISE'); if (!b) return false; b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); setTimeout(() => { b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); b.click(); }, 900); return true; })()`);
await sleep(3000);
const held = await evaluate(`({ path: location.pathname })`);
check('Press and hold PARADISE opens the admin panel sign-in', held.path === '/admin/', JSON.stringify(held));
await shot('04-hold');

console.log(JSON.stringify({ passed: checks.filter((c) => c.ok).length, total: checks.length, exceptions, apiErrors }));
writeFileSync(`${outDir}/report.json`, JSON.stringify({ checks, exceptions, apiErrors }, null, 2));
ws.close(); process.exit(0);

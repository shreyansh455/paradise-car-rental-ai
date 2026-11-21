// End-to-end sign-in test: real website (localhost:3000) + real API (localhost:4000) in headless Chrome.
// OTP codes are read from the API's development log. Usage: node signin-e2e.mjs <apiLogFile> <outDir>
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const [logFile, outDir = './signin-e2e'] = process.argv.slice(2);
const SITE = 'http://localhost:3000/';
mkdirSync(outDir, { recursive: true });
const profile = `${outDir}/profile`;
rmSync(profile, { recursive: true, force: true });
const PORT = 9335;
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
const pasteCode = (code) => evaluate(`(() => { const box = document.querySelector('input[aria-label="Digit 1"]')?.parentElement; if (!box) return false; const dt = new DataTransfer(); dt.setData('text', ${JSON.stringify(code)}); box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true; })()`);
const submit = () => evaluate(`(() => { const b = [...document.querySelectorAll('form button[type=submit]')].find(b => b.offsetParent !== null); if (!b || b.disabled) return false; b.click(); return true; })()`);
const lastCode = async (to) => { for (let i = 0; i < 30; i++) { const m = [...readFileSync(logFile, 'utf8').matchAll(new RegExp(`code for ${to.replace('+', '\\+')}: (\\d{6})`, 'g'))]; if (m.length) return m.at(-1)[1]; await sleep(300); } throw new Error(`no code for ${to}`); };
const codeCountFor = (to) => [...readFileSync(logFile, 'utf8').matchAll(new RegExp(`code for ${to.replace('+', '\\+')}: `, 'g'))].length;
const waitNewCode = async (to, before) => { for (let i = 0; i < 40; i++) { if (codeCountFor(to) > before) return lastCode(to); await sleep(250); } throw new Error(`no new code for ${to}`); };
const openSignIn = async () => { await send('Page.navigate', { url: SITE }); await waitText('PARADISE', 10000); await sleep(1500); if (!(await clickText('^SIGN IN$'))) throw new Error('no sign-in button'); return waitText('Welcome to Paradise'); };
const signedInAs = (name) => waitText(name, 8000);
const signOutViaNav = async () => { const ok = await evaluate(`(() => { const b = document.querySelector('.lucide-log-out')?.closest('button'); if (!b) return false; b.click(); return true; })()`); await sleep(1500); return ok; };

const checks = [];
const check = (name, ok, detail = '') => { checks.push({ ok: Boolean(ok), name, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
const rnd = () => `9${String(Math.floor(100000000 + Math.random() * 899999999))}`;

await Promise.all(['Page.enable', 'Runtime.enable', 'Network.enable'].map((m) => send(m)));
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

const openSignInMobile = async () => { await send('Page.navigate', { url: SITE }); await waitText('PARADISE', 10000); await sleep(1500); await evaluate(`document.querySelector('.lucide-menu')?.closest('button')?.click()`); await sleep(800); if (!(await clickText('sign in|access|login'))) throw new Error('no sign-in in menu'); return waitText('Welcome to Paradise'); };
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
check('Phone layout: sign-in opens from the menu', await openSignInMobile()); await sleep(600);
check('Phone layout: no sideways scrolling', (await evaluate('document.documentElement.scrollWidth - window.innerWidth')) <= 0);
await shot('04-signin-phone');
await clickText('^Email$', 'button[role=tab]'); await sleep(400); await shot('05-signin-phone-email');
console.log(JSON.stringify({ passed: checks.filter((c) => c.ok).length, total: checks.length, exceptions, apiErrors }));
writeFileSync(`${outDir}/report.json`, JSON.stringify({ checks, exceptions, apiErrors }, null, 2));
ws.close(); process.exit(0);

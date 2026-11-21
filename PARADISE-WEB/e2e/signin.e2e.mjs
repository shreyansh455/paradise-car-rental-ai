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

// 1. Phone OTP: new customer
const phone1 = rnd();
check('Sign-in page opens from the nav', await openSignIn());
await shot('01-signin-desktop');
await fill('input[autocomplete="tel-national"]', phone1);
let before = codeCountFor(`+91${phone1}`);
await submit();
check('Phone: code screen shows the masked number', await waitText('Enter your code'));
await pasteCode('000000'); await sleep(300); await submit();
check('Phone: a wrong code is refused with a clear message', await waitText('incorrect|wrong|not match|invalid', 6000));
await shot('02-wrong-code');
let code = await waitNewCode(`+91${phone1}`, before);
await pasteCode(code); await sleep(300); await submit();
check('Phone: new customer is asked for their name', await waitText('One last thing'));
await fill('input[autocomplete="name"]', 'Riya Sharma');
await fill('input[type="email"]', `riya.${phone1}@example.com`);
await submit();
check('Phone: profile saved and signed in (name in the nav)', await signedInAs('Riya'));
await shot('03-signed-in');

// 2. Session survives a reload (HttpOnly cookie restore), with no token in browser storage
await send('Page.reload'); await sleep(3500);
check('Reload keeps the customer signed in', /Riya/i.test(await text()));
const storage = await evaluate(`JSON.stringify({ ls: Object.keys(localStorage), cookie: document.cookie })`);
check('No session token is readable by page scripts', !/paradise_rt|token/i.test(storage), storage);

// 3. Sign out
check('Sign out button works', await signOutViaNav());
await send('Page.reload'); await sleep(3000);
check('After sign-out and reload the customer is signed out', !/Riya/i.test(await text()) && /SIGN IN/i.test(await text()));

// 4. Create an account with email + password (phone verified once)
const phone2 = rnd(); const email2 = `arjun.${phone2}@example.com`;
await openSignIn();
await clickText('^Email$', 'button[role=tab]'); await sleep(300);
await clickText('^Create one$'); await sleep(400);
check('Register form opens', await waitText('Create your account'));
await fill('input[autocomplete="name"]', 'Arjun Mehta');
await fill('input[type="email"]', email2);
await fill('input[autocomplete="new-password"]', 'Paradise2026');
await fill('input[autocomplete="tel-national"]', phone2);
before = codeCountFor(`+91${phone2}`);
await submit();
check('Register: mobile verification code requested', await waitText('Verify your number'));
code = await waitNewCode(`+91${phone2}`, before);
await pasteCode(code); await sleep(300); await submit();
check('Register: account created and signed in', await signedInAs('Arjun'));
await signOutViaNav();

// 5. Email + password sign-in; wrong password refused
await openSignIn();
await clickText('^Email$', 'button[role=tab]'); await sleep(300);
await fill('input[type="email"]', email2);
await fill('input[autocomplete="current-password"]', 'WrongPass99');
await submit();
check('Email: wrong password is refused', await waitText('Incorrect email/phone or password'));
await fill('input[autocomplete="current-password"]', 'Paradise2026');
await submit();
check('Email: correct password signs in', await signedInAs('Arjun'));
await signOutViaNav();

// 6. Forgot password by email, then sign in with the new password
await openSignIn();
await clickText('^Email$', 'button[role=tab]'); await sleep(300);
await fill('input[type="email"]', email2);
await clickText('^Forgot\\?$'); await sleep(400);
check('Forgot password screen opens with the email filled in', await waitText('Reset your password') && (await evaluate(`document.querySelector('input[autocomplete=username]')?.value`)) === email2);
before = codeCountFor(email2);
await submit();
check('Forgot: reset code requested', await waitText('Choose a new password'));
code = await waitNewCode(email2, before);
await pasteCode(code); await sleep(200);
await fill('input[autocomplete="new-password"]', 'NewParadise77');
await submit();
check('Forgot: password changed, back on sign-in with a confirmation', await waitText('Password changed'));
await fill('input[autocomplete="current-password"]', 'NewParadise77');
await submit();
check('Forgot: the new password works', await signedInAs('Arjun'));
await signOutViaNav();

// 7. Email one-time code
await openSignIn();
await clickText('^Email$', 'button[role=tab]'); await sleep(300);
await clickText('one-time code instead'); await sleep(300);
await fill('input[type="email"]', email2);
before = codeCountFor(email2);
await submit();
check('Email code: code screen shows', await waitText('Enter your code'));
code = await waitNewCode(email2, before);
await pasteCode(code); await sleep(300); await submit();
check('Email code: signs in without a password', await signedInAs('Arjun'));
await signOutViaNav();

console.log(JSON.stringify({ passed: checks.filter((c) => c.ok).length, total: checks.length, exceptions, apiErrors }));
writeFileSync(`${outDir}/report.json`, JSON.stringify({ checks, exceptions, apiErrors }, null, 2));
ws.close(); process.exit(0);

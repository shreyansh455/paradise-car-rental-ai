// Development CORS follows the laptop across networks (BUG-064): pages served by this computer at any of its current
// addresses may call the API; any other site may not.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import type { Harness } from './helpers.ts';

let h: Harness;
before(async () => {
  const helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
});
after(async () => {
  await h.close();
});

const preflight = (origin: string) => fetch(`${h.base}/v1/vehicles`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } });

test("a page served from this computer's own address is allowed; other sites are not", async () => {
  const own = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === 'IPv4')!.address;
  const ok = await preflight(`http://${own}:3000`);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), `http://${own}:3000`);
  const v6 = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === 'IPv6' && !a.address.startsWith('fe80'));
  if (v6) assert.equal((await preflight(`http://[${v6.address}]:3000`)).status, 204);
  assert.equal((await preflight(`http://${os.hostname().replace(/\.local$/, '')}.local:3000`)).status, 204);
  for (const evil of ['http://203.0.113.5:3000', 'https://evil.example', 'http://localhost.evil.example', 'null']) {
    const r = await preflight(evil);
    assert.equal(r.status, 403, evil);
    assert.equal(r.headers.get('access-control-allow-origin'), null);
  }
});

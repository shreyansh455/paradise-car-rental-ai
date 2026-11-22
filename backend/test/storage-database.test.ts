// DOCUMENT_STORAGE=database keeps encrypted document bytes in PostgreSQL (for hosts whose disk is wiped on restart).
// The document key is given in base64 here (what hosting dashboards generate); config normalises it to hex.
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Harness } from './helpers.ts';

const B64_KEY = randomBytes(32).toString('base64');
let h: Harness;
let storage: typeof import('../src/integrations/storage.ts');
let pool: typeof import('../src/db/pool.ts').pool;

before(async () => {
  process.env.DOCUMENT_STORAGE = 'database';
  process.env.DOCUMENT_ENCRYPTION_KEY = B64_KEY;
  const helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
  storage = await import('../src/integrations/storage.ts');
  pool = (await import('../src/db/pool.ts')).pool;
});
after(async () => {
  await h.close();
});

test('documents round-trip through the database, encrypted at rest, and are removed', async () => {
  const bytes = Buffer.from('licence scan bytes ' + 'x'.repeat(2000));
  const key = await storage.putDocument(bytes);
  assert.match(key, /^[0-9a-f-]{36}$/);

  const row = (await pool.query<{ data: Buffer }>('SELECT data FROM document_blobs WHERE key = $1', [key])).rows[0];
  assert.ok(row, 'stored in document_blobs');
  assert.equal(row.data.includes(Buffer.from('licence scan bytes')), false, 'stored bytes are encrypted');

  assert.deepEqual(await storage.getDocument(key), bytes);

  await storage.removeDocument(key);
  const gone = await pool.query('SELECT 1 FROM document_blobs WHERE key = $1', [key]);
  assert.equal(gone.rowCount, 0);
  await assert.rejects(() => storage.getDocument(key));
});

test('invalid keys are refused', async () => {
  await assert.rejects(() => storage.getDocument('../../etc/passwd'), /Invalid storage key/);
});

test('a base64 document key is accepted and normalised to the same 32 bytes in hex', async () => {
  const { config } = await import('../src/config.ts');
  assert.equal(config.DOCUMENT_ENCRYPTION_KEY, Buffer.from(B64_KEY, 'base64').toString('hex'));
});

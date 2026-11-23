import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { databaseSsl } from '../src/db/ssl.ts';

const PEM = '-----BEGIN CERTIFICATE-----\nMIIBtest\n-----END CERTIFICATE-----\n';

test('database TLS: off, verified with system CAs, or verified with a given CA (file or one-line text)', () => {
  assert.equal(databaseSsl(false), undefined);
  assert.deepEqual(databaseSsl(true), { rejectUnauthorized: true });

  const dir = mkdtempSync(join(tmpdir(), 'paradise-ca-'));
  const file = join(dir, 'ca.crt');
  writeFileSync(file, PEM);
  assert.deepEqual(databaseSsl(true, file), { rejectUnauthorized: true, ca: PEM });
  assert.deepEqual(databaseSsl(true, PEM.replace(/\n/g, '\\n')), { rejectUnauthorized: true, ca: PEM });

  assert.throws(() => databaseSsl(false, file), /DATABASE_SSL is not true/);
  writeFileSync(file, 'not a certificate');
  assert.throws(() => databaseSsl(true, file), /PEM certificate/);
});

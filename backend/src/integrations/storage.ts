import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from '../config.ts';
import { pool } from '../db/pool.ts';
import { decrypt, encrypt } from '../lib/security.ts';

/**
 * Private document storage. Files are encrypted with AES-256-GCM before they are stored and named with random ids.
 *
 * Two places, chosen by DOCUMENT_STORAGE:
 * - `disk` (default): files outside any public web root. Suits a single server with a persistent, backed-up volume.
 * - `database`: a `document_blobs` table, for hosts whose disk is wiped on restart (free cloud plans).
 * For multiple instances at scale, swap in an S3-compatible implementation of the same three functions.
 */

const root = path.resolve(config.DOCUMENT_STORAGE_DIR);
const inDatabase = config.DOCUMENT_STORAGE === 'database';

function checkKey(key: string): void {
  if (!/^[0-9a-f-]{36}$/.test(key)) throw new Error('Invalid storage key');
}

function fullPath(key: string): string {
  checkKey(key);
  return path.join(root, key.slice(0, 2), `${key}.bin`);
}

export async function putDocument(bytes: Buffer): Promise<string> {
  const key = randomUUID();
  const sealed = encrypt(bytes, config.DOCUMENT_ENCRYPTION_KEY);
  if (inDatabase) {
    await pool.query('INSERT INTO document_blobs (key, data) VALUES ($1, $2)', [key, sealed]);
    return key;
  }
  const file = fullPath(key);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, sealed, { mode: 0o600 });
  return key;
}

export async function getDocument(key: string): Promise<Buffer> {
  if (inDatabase) {
    checkKey(key);
    const r = await pool.query<{ data: Buffer }>('SELECT data FROM document_blobs WHERE key = $1', [key]);
    if (!r.rows[0]) throw Object.assign(new Error('Document not found'), { code: 'ENOENT' });
    return decrypt(r.rows[0].data, config.DOCUMENT_ENCRYPTION_KEY);
  }
  return decrypt(await readFile(fullPath(key)), config.DOCUMENT_ENCRYPTION_KEY);
}

export async function removeDocument(key: string): Promise<void> {
  if (inDatabase) {
    checkKey(key);
    await pool.query('DELETE FROM document_blobs WHERE key = $1', [key]);
    return;
  }
  await rm(fullPath(key), { force: true });
}

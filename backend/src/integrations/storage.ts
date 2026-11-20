import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from '../config.ts';
import { decrypt, encrypt } from '../lib/security.ts';

/**
 * Private document storage. Files are encrypted with AES-256-GCM before they touch disk,
 * named with random ids, and kept outside any public web root.
 *
 * This disk implementation suits a single server with a persistent, backed-up volume.
 * For multiple instances, swap in an S3-compatible implementation of the same three
 * functions (put/get/remove) with server-side encryption; callers do not change.
 */

const root = path.resolve(config.DOCUMENT_STORAGE_DIR);

function fullPath(key: string): string {
  if (!/^[0-9a-f-]{36}$/.test(key)) throw new Error('Invalid storage key');
  return path.join(root, key.slice(0, 2), `${key}.bin`);
}

export async function putDocument(bytes: Buffer): Promise<string> {
  const key = randomUUID();
  const file = fullPath(key);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, encrypt(bytes, config.DOCUMENT_ENCRYPTION_KEY), { mode: 0o600 });
  return key;
}

export async function getDocument(key: string): Promise<Buffer> {
  return decrypt(await readFile(fullPath(key)), config.DOCUMENT_ENCRYPTION_KEY);
}

export async function removeDocument(key: string): Promise<void> {
  await rm(fullPath(key), { force: true });
}

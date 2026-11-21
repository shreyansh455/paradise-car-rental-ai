import { argon2 as argon2Cb, createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;
type Argon2Params = { message: string; nonce: Buffer; parallelism: number; tagLength: number; memory: number; passes: number };
const argon2 = promisify(argon2Cb) as unknown as (algorithm: 'argon2id', params: Argon2Params) => Promise<Buffer>;

/**
 * Passwords are hashed with Argon2id (built into Node.js 24.7+, no extra dependency) with the OWASP
 * recommended minimum: 19 MiB memory, 2 passes, 1 lane (~60 ms per hash). Stored as a PHC string:
 *   $argon2id$v=19$m=19456,t=2,p=1$<saltB64>$<hashB64>
 * Older scrypt hashes (scrypt$N$r$p$salt$hash) still verify and are upgraded on the next successful sign-in.
 */
const ARGON2 = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 };
const ARGON2_PREFIX = `$argon2id$v=19$m=${ARGON2.memory},t=${ARGON2.passes},p=${ARGON2.parallelism}$`;
const SCRYPT = { maxmem: 64 * 1024 * 1024 };

const argon2Hash = (password: string, salt: Buffer, p: { memory: number; passes: number; parallelism: number; tagLength: number }) =>
  argon2('argon2id', { message: password.normalize('NFKC'), nonce: salt, ...p });

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await argon2Hash(password, salt, ARGON2);
  return `${ARGON2_PREFIX}${salt.toString('base64')}$${hash.toString('base64')}`;
}

/** True when a stored hash uses an older scheme or weaker parameters and should be replaced after a successful sign-in. */
export function needsRehash(stored: string | null): boolean {
  return !!stored && !stored.startsWith(ARGON2_PREFIX);
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored) {
    // Spend comparable time so response timing does not reveal whether the account has a password.
    await argon2Hash('timing-equaliser', randomBytes(16), ARGON2);
    return false;
  }
  if (stored.startsWith('$argon2id$')) {
    const m = /^\$argon2id\$v=19\$m=(\d{4,7}),t=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+)$/.exec(stored);
    if (!m) return false;
    const expected = Buffer.from(m[5]!, 'base64');
    const actual = await argon2Hash(password, Buffer.from(m[4]!, 'base64'), { memory: Number(m[1]), passes: Number(m[2]), parallelism: Number(m[3]), tagLength: expected.length });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts as [string, string, string, string, string, string];
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT.maxmem,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * A strong temporary password for a new or reset staff account: 4 groups of 5 characters from an alphabet
 * without look-alikes (no 0/O, 1/l/I), always containing letters and digits. About 115 bits of entropy.
 */
export function generateTemporaryPassword(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  for (;;) {
    const p = Array.from({ length: 4 }, () => Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join('')).join('-');
    if (/[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p)) return p;
  }
}

/** Opaque random token (URL-safe). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

export function hmacHex(secret: string, input: string | Buffer): string {
  return createHmac('sha256', secret).update(input).digest('hex');
}

/** Constant-time comparison of two hex/ascii strings. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Six-digit numeric OTP from a CSPRNG. */
export function generateOtp(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** AES-256-GCM. Output layout: 12-byte IV | 16-byte auth tag | ciphertext. */
export function encrypt(plain: Buffer, keyHex: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function decrypt(blob: Buffer, keyHex: string): Buffer {
  const iv = blob.subarray(0, 12);
  const tag = blob.subarray(12, 28);
  const body = blob.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

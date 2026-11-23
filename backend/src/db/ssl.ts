import { readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';

/**
 * TLS options for the database connection. The certificate is always verified. `ca` is for managed databases that sign
 * with their own authority (Supabase): a path to a PEM file, or the PEM text itself, where literal "\n" stands for a line
 * break so the value fits in a one-line environment variable.
 */
export function databaseSsl(enabled: boolean, ca?: string): ConnectionOptions | undefined {
  if (!enabled) {
    if (ca) throw new Error('DATABASE_SSL_CA is set but DATABASE_SSL is not true.');
    return undefined;
  }
  if (!ca) return { rejectUnauthorized: true };
  const pem = ca.includes('-----BEGIN') ? ca.replace(/\\n/g, '\n') : readFileSync(ca, 'utf8');
  if (!pem.includes('-----BEGIN CERTIFICATE-----')) throw new Error('DATABASE_SSL_CA does not contain a PEM certificate.');
  return { rejectUnauthorized: true, ca: pem };
}

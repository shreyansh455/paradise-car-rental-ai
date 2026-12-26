import pg from 'pg';
import { config } from '../config.ts';
import { log } from '../lib/logger.ts';
import { databaseSsl } from './ssl.ts';

// Return BIGINT/COUNT as numbers (values here never exceed 2^53) and keep timestamps as Date.
pg.types.setTypeParser(20, (v) => Number(v));
// DATE columns stay as 'YYYY-MM-DD' strings so they are never shifted by time zones.
pg.types.setTypeParser(1082, (v) => v);

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  ssl: databaseSsl(config.DATABASE_SSL === 'true', config.DATABASE_SSL_CA),
  // Keep below Supabase free-tier Session Pooler limit (15) so concurrent requests & deploys never exhaust slots.
  max: 8,
  idleTimeoutMillis: 30_000,
  statement_timeout: 15_000,
});

pool.on('error', (err) => log.error('postgres pool error', { err }));

export type Db = pg.Pool | pg.PoolClient;

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(db: Db, text: string, params: unknown[] = []): Promise<T[]> {
  const res = await db.query<T>(text, params);
  return res.rows;
}

export async function one<T extends pg.QueryResultRow = pg.QueryResultRow>(db: Db, text: string, params: unknown[] = []): Promise<T | undefined> {
  const res = await db.query<T>(text, params);
  return res.rows[0];
}

/** Runs fn in a transaction. Rolls back on any thrown error. */
export async function tx<T>(fn: (client: pg.PoolClient) => Promise<T>, isolation: 'READ COMMITTED' | 'SERIALIZABLE' = 'READ COMMITTED'): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Postgres error code helper. */
export function pgCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : undefined;
}
export const PG_EXCLUSION_VIOLATION = '23P01';
export const PG_UNIQUE_VIOLATION = '23505';

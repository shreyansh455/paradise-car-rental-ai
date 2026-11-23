import type { NextFunction, Request, Response } from 'express';
import { pool } from '../db/pool.ts';
import { tooMany } from './errors.ts';
import { networkKey } from './http.ts';

/**
 * Durable fixed-window limiter stored in Postgres, shared by every API instance.
 * Used for abuse-sensitive actions: OTP sends, OTP checks, password logins, uploads, assistant.
 * Throws 429 when the limit is exceeded.
 */
export async function consume(key: string, limit: number, windowSeconds: number, message = 'Too many attempts. Please wait and try again.'): Promise<void> {
  const res = await pool.query<{ count: number; window_start: Date }>(
    `INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 1)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start < now() - make_interval(secs => $2) THEN 1 ELSE rate_limits.count + 1 END,
       window_start = CASE WHEN rate_limits.window_start < now() - make_interval(secs => $2) THEN now() ELSE rate_limits.window_start END
     RETURNING count, window_start`,
    [key, windowSeconds],
  );
  const row = res.rows[0]!;
  if (row.count > limit) {
    const retryAfter = Math.max(1, Math.ceil((row.window_start.getTime() + windowSeconds * 1000 - Date.now()) / 1000));
    throw tooMany(message, retryAfter);
  }
}

/** Clears a key, e.g. after a successful login. */
export async function resetLimit(key: string): Promise<void> {
  await pool.query('DELETE FROM rate_limits WHERE key = $1', [key]);
}

/**
 * In-memory token bucket per client IP for general API traffic.
 * Cheap first line of defence; per instance, so the effective limit scales with instance count.
 */
export function ipThrottle(opts: { capacity: number; refillPerSecond: number }) {
  const buckets = new Map<string, { tokens: number; at: number }>();
  setInterval(() => {
    const cutoff = Date.now() - 10 * 60_000;
    for (const [k, b] of buckets) if (b.at < cutoff) buckets.delete(k);
  }, 60_000).unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = networkKey(req);
    const now = Date.now();
    const b = buckets.get(ip) ?? { tokens: opts.capacity, at: now };
    b.tokens = Math.min(opts.capacity, b.tokens + ((now - b.at) / 1000) * opts.refillPerSecond);
    b.at = now;
    if (b.tokens < 1) {
      buckets.set(ip, b);
      res.setHeader('Retry-After', '5');
      next(tooMany('Too many requests. Please slow down.', 5));
      return;
    }
    b.tokens -= 1;
    buckets.set(ip, b);
    next();
  };
}

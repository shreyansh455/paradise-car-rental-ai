import express, { type NextFunction, type Request, type Response } from 'express';
import helmet, { type HelmetOptions } from 'helmet';
import { randomUUID } from 'node:crypto';
import zlib from 'node:zlib';
import multer from 'multer';
import { config } from './config.ts';
import { originAllowed } from './lib/origins.ts';
import { pool } from './db/pool.ts';
import { AppError } from './lib/errors.ts';
import { log } from './lib/logger.ts';
import { ipThrottle } from './lib/rate-limit.ts';
import { staffOnly } from './lib/http.ts';
import { authenticate } from './modules/auth/sessions.ts';
import { authRouter } from './modules/auth/routes.ts';
import { catalogRouter } from './modules/vehicles/routes.ts';
import { bookingsRouter } from './modules/bookings/routes.ts';
import { meRouter, supportRouter } from './modules/users/routes.ts';
import { staffRouter } from './modules/staff/routes.ts';
import { trackingRouter } from './modules/tracking/routes.ts';
import { assistantRouter } from './modules/assistant/routes.ts';
import { verifyWebhookSignature } from './integrations/razorpay.ts';
import { handleWebhook } from './modules/payments/service.ts';
import type { ApiErrorBody } from '../../shared/api-types.ts';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.TRUST_PROXY === 'true') app.set('trust proxy', 1);

  // Handle both ESM default export and CJS module namespace interop (e.g. Vercel's TS build).
  const applyHelmet = (
    typeof helmet === 'function'
      ? helmet
      : (helmet as unknown as { default: (options?: Readonly<HelmetOptions>) => express.RequestHandler }).default
  ) as (options?: Readonly<HelmetOptions>) => express.RequestHandler;
  app.use(applyHelmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], styleSrc: ["'unsafe-inline'"], imgSrc: ["'self'", 'data:'], frameAncestors: ["'none'"] } } }));

  // Lightweight zero-dependency gzip compression for JSON/text payloads >= 1 KB (cuts fleet/analytics payloads ~85%).
  app.use((req, res, next) => {
    const accept = String(req.headers['accept-encoding'] ?? '');
    if (req.method === 'HEAD' || !/\bgzip\b/i.test(accept)) {
      next();
      return;
    }
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.headersSent || res.getHeader('Content-Encoding')) return origJson(body);
      const raw = Buffer.from(JSON.stringify(body), 'utf8');
      if (raw.length < 1024) return origJson(body);
      zlib.gzip(raw, { level: 6 }, (err, gz) => {
        if (err || res.headersSent || gz.length >= raw.length) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(raw);
          return;
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Encoding', 'gzip');
        res.vary('Accept-Encoding');
        res.setHeader('Content-Length', String(gz.length));
        res.end(gz);
      });
      return res;
    }) as typeof res.json;
    next();
  });

  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    const started = Date.now();
    res.on('finish', () => {
      if (req.path === '/health') return;
      log.info('request', { id: req.requestId, method: req.method, path: req.route?.path ? `${req.baseUrl}${req.route.path}` : req.baseUrl || req.path, status: res.statusCode, ms: Date.now() - started });
    });
    next();
  });

  // CORS for the website and admin only; mobile apps are not browsers and do not need it.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (originAllowed(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key, X-Paradise-Client');
      // The website's refresh token travels in an HttpOnly cookie, so credentialed requests must be allowed.
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') {
      res.status(originAllowed(origin) ? 204 : 403).end();
      return;
    }
    next();
  });

  app.get('/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  // Razorpay webhook needs the raw body for signature verification, so it is registered before the JSON parser.
  app.post('/v1/payments/webhook', express.raw({ type: 'application/json', limit: '256kb' }), async (req, res) => {
    const raw = req.body as Buffer;
    if (!verifyWebhookSignature(raw, req.header('x-razorpay-signature'))) {
      res.status(400).json({ error: { code: 'INVALID_SIGNATURE', message: 'Invalid signature.' } });
      return;
    }
    const eventId = req.header('x-razorpay-event-id') ?? `${Date.now()}-${randomUUID()}`;
    await handleWebhook(eventId, JSON.parse(raw.toString('utf8')));
    res.json({ ok: true });
  });

  app.use(express.json({ limit: '100kb' }));
  app.use(ipThrottle({ capacity: config.RATE_LIMIT_BURST, refillPerSecond: config.RATE_LIMIT_PER_SECOND }));
  app.use(authenticate);

  app.use('/v1/auth', authRouter);
  app.use('/v1', catalogRouter);
  app.use('/v1/bookings', bookingsRouter);
  app.use('/v1/me', meRouter);
  app.use('/v1/support', supportRouter);
  app.use('/v1/staff/tracking', staffOnly, trackingRouter);
  app.use('/v1/staff', staffOnly, staffRouter);
  app.use('/v1/assistant', assistantRouter);

  app.use((req, _res, next) => next(new AppError(404, 'NOT_FOUND', `No route for ${req.method} ${req.path}.`)));

  // Errors: known AppErrors are returned as-is; anything else is logged and hidden from the client.
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    let e: AppError;
    if (err instanceof AppError) e = err;
    else if (err instanceof multer.MulterError) e = new AppError(400, err.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'UPLOAD_FAILED', err.code === 'LIMIT_FILE_SIZE' ? 'The photo is larger than 5 MB.' : 'The upload could not be read.');
    else if (err instanceof SyntaxError && 'body' in (err as object)) e = new AppError(400, 'INVALID_JSON', 'The request body is not valid JSON.');
    else if ((err as { type?: string })?.type === 'entity.too.large') e = new AppError(413, 'TOO_LARGE', 'The request is too large.');
    else {
      log.error('unhandled error', { id: req.requestId, err });
      e = new AppError(500, 'INTERNAL', 'Something went wrong on our side. Please try again.');
    }
    const retryAfter = (e as AppError & { retryAfter?: number }).retryAfter;
    if (retryAfter) res.setHeader('Retry-After', String(retryAfter));
    const body: ApiErrorBody = { error: { code: e.code, message: e.message, fields: e.fields, requestId: req.requestId } };
    res.status(e.status).json(body);
  });

  return app;
}

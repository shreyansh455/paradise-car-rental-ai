import { z } from 'zod';
import { argon2 as argon2Available } from 'node:crypto';

const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_SSL: z.enum(['true', 'false']).default('false'),

  /** HMAC secret for access tokens. Generate with: openssl rand -base64 48 */
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  /** Staff and admin sessions end after this many hours without use (sliding), and always after STAFF_SESSION_MAX_DAYS. */
  STAFF_SESSION_IDLE_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  STAFF_SESSION_MAX_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  /** Consecutive wrong staff passwords before the account is locked (15 min, then 1 h, then 24 h). */
  STAFF_LOCKOUT_THRESHOLD: z.coerce.number().int().min(3).max(20).default(5),

  /** Secret mixed into OTP hashes so a database leak does not reveal codes. */
  OTP_PEPPER: z.string().min(32, 'OTP_PEPPER must be at least 32 characters'),

  /** 32-byte key (64 hex chars) for AES-256-GCM document encryption. openssl rand -hex 32 */
  DOCUMENT_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'DOCUMENT_ENCRYPTION_KEY must be 64 hex characters'),
  DOCUMENT_STORAGE_DIR: z.string().default('./storage/documents'),

  /** Comma-separated list of browser origins allowed to call the API. Mobile apps do not need CORS. */
  CORS_ORIGINS: z.string().default(''),
  TRUST_PROXY: z.enum(['true', 'false']).default('false'),

  SMS_PROVIDER: z.enum(['msg91', 'console']).default('console'),
  MSG91_AUTH_KEY: optional,
  MSG91_OTP_TEMPLATE_ID: optional,
  MSG91_OTP_VARIABLE: z.string().default('otp'),

  EMAIL_PROVIDER: z.enum(['resend', 'console']).default('console'),
  RESEND_API_KEY: optional,
  EMAIL_FROM: optional,

  RAZORPAY_KEY_ID: optional,
  RAZORPAY_KEY_SECRET: optional,
  RAZORPAY_WEBHOOK_SECRET: optional,
  /** Only overridden by automated tests. */
  RAZORPAY_API_BASE: z.string().default('https://api.razorpay.com'),
  /** Development only: a clearly labelled test checkout (no money moves) while Razorpay keys are not set. */
  DEMO_PAYMENTS: z.enum(['true', 'false']).default('false'),

  /** Google sign-in: OAuth client ids from Google Cloud Console. Any that are set are accepted as token audiences. */
  GOOGLE_WEB_CLIENT_ID: optional,
  GOOGLE_ANDROID_CLIENT_ID: optional,
  GOOGLE_IOS_CLIENT_ID: optional,
  /** Only overridden by automated tests. */
  GOOGLE_JWKS_URL: z.string().default('https://www.googleapis.com/oauth2/v3/certs'),

  /** Firebase service account JSON, either inline JSON or base64 of it. */
  FCM_SERVICE_ACCOUNT_JSON: optional,

  GEMINI_API_KEY: optional,
  GEMINI_MODEL: z.string().default('gemini-3-flash-preview'),

  /** Optional Python pricing service that supplies a demand factor. */
  PRICING_SERVICE_URL: optional,

  SUPPORT_PHONE: optional,
  SUPPORT_EMAIL: optional,
  SUPPORT_WHATSAPP: optional,

  JOBS_ENABLED: z.enum(['true', 'false']).default('true'),

  /** General per-IP request budget (token bucket). Sensitive actions have their own stricter limits. */
  RATE_LIMIT_BURST: z.coerce.number().int().min(10).default(120),
  RATE_LIMIT_PER_SECOND: z.coerce.number().min(0.5).default(4),
});

export type Config = z.infer<typeof schema> & {
  corsOrigins: string[];
  devSignIn: boolean;
  isProduction: boolean;
  isTest: boolean;
  paymentsEnabled: boolean;
  /** Test checkout instead of Razorpay. Never in production, and off as soon as real keys are set. */
  demoPayments: boolean;
  assistantEnabled: boolean;
  googleClientIds: string[];
  googleSignInEnabled: boolean;
};

function load(): Config {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${problems}\nSee backend/.env.example.`);
  }
  const env = parsed.data;
  const corsOrigins = env.CORS_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const config: Config = {
    ...env,
    corsOrigins,
    isProduction: env.NODE_ENV === 'production',
    isTest: env.NODE_ENV === 'test',
    paymentsEnabled: Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET),
    demoPayments: env.DEMO_PAYMENTS === 'true' && env.NODE_ENV !== 'production' && !(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET),
    assistantEnabled: Boolean(env.GEMINI_API_KEY),
    googleClientIds: [env.GOOGLE_WEB_CLIENT_ID, env.GOOGLE_ANDROID_CLIENT_ID, env.GOOGLE_IOS_CLIENT_ID].filter((v): v is string => Boolean(v)),
    googleSignInEnabled: Boolean(env.GOOGLE_WEB_CLIENT_ID || env.GOOGLE_ANDROID_CLIENT_ID || env.GOOGLE_IOS_CLIENT_ID),
    /**
     * Development-only temporary sign-in: codes are returned in API responses and test accounts exist.
     * Requires console (printed) delivery, which production refuses below, so this can never be on in production.
     */
    devSignIn: env.NODE_ENV !== 'production' && env.SMS_PROVIDER === 'console',
  };

  if (typeof argon2Available !== 'function') throw new Error('Node.js 24.7 or newer is required (Argon2id password hashing).');

  if (config.isProduction) {
    const fatal: string[] = [];
    if (env.SMS_PROVIDER === 'console') fatal.push('SMS_PROVIDER=console prints OTPs to the log and is not allowed in production.');
    if (env.EMAIL_PROVIDER === 'console') fatal.push('EMAIL_PROVIDER=console is not allowed in production.');
    if (env.SMS_PROVIDER === 'msg91' && !(env.MSG91_AUTH_KEY && env.MSG91_OTP_TEMPLATE_ID)) fatal.push('MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID are required.');
    if (env.EMAIL_PROVIDER === 'resend' && !(env.RESEND_API_KEY && env.EMAIL_FROM)) fatal.push('RESEND_API_KEY and EMAIL_FROM are required.');
    if (env.DEMO_PAYMENTS === 'true') fatal.push('DEMO_PAYMENTS (test checkout, no money moves) is not allowed in production.');
    if (config.paymentsEnabled && !env.RAZORPAY_WEBHOOK_SECRET) fatal.push('RAZORPAY_WEBHOOK_SECRET is required when Razorpay is enabled.');
    if (env.RAZORPAY_API_BASE !== 'https://api.razorpay.com') fatal.push('RAZORPAY_API_BASE must not be overridden in production.');
    if (env.GOOGLE_JWKS_URL !== 'https://www.googleapis.com/oauth2/v3/certs') fatal.push('GOOGLE_JWKS_URL must not be overridden in production.');
    if (corsOrigins.includes('*')) fatal.push('CORS_ORIGINS must list exact origins, not *.');
    if (config.devSignIn) fatal.push('Development sign-in must be off in production.');
    if (fatal.length) throw new Error(`Refusing to start in production:\n  - ${fatal.join('\n  - ')}`);
  }
  return config;
}

export const config = load();

import { z } from 'zod';
import { argon2 as argon2Available } from 'node:crypto';

const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  /** Network interface to listen on. Localhost only by default; set HOST=0.0.0.0 on purpose to serve the LAN. */
  HOST: z.string().default('127.0.0.1'),
  /** Development temporary sign-in (codes returned in responses). Must be switched on explicitly; refused in production. */
  DEV_SIGN_IN: z.enum(['true', 'false']).default('false'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_SSL: z.enum(['true', 'false']).default('false'),
  /**
   * Certificate authority for DATABASE_SSL when the database uses its own CA (Supabase: Project Settings → Database →
   * SSL certificate). A path to a PEM file, or the PEM text itself (\\n escapes allowed, for hosts that take one-line values).
   */
  DATABASE_SSL_CA: optional,

  /** HMAC secret for access tokens. Generate with: openssl rand -base64 48 */
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  /**
   * Staff and admin sessions end after STAFF_SESSION_IDLE_HOURS without use (sliding), and always STAFF_SESSION_MAX_HOURS
   * after the password sign-in (owner's choice, D-035: 12 h). The web admin's cookie also ends when the browser closes.
   */
  STAFF_SESSION_IDLE_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  STAFF_SESSION_MAX_HOURS: z.coerce.number().int().min(1).max(720).default(12),
  /**
   * The staff sign-in second step: 'otp' = a one-time code by SMS (or email), like customer sign-in (the owner's choice
   * for now, D-038); 'authenticator' = a code from an authenticator app with backup codes (D-036).
   */
  STAFF_SECOND_STEP: z.enum(['otp', 'authenticator']).default('otp'),
  /** Consecutive wrong staff passwords before the account is locked (15 min, then 1 h, then 24 h). */
  STAFF_LOCKOUT_THRESHOLD: z.coerce.number().int().min(3).max(20).default(5),

  /** Secret mixed into OTP hashes so a database leak does not reveal codes. */
  OTP_PEPPER: z.string().min(32, 'OTP_PEPPER must be at least 32 characters'),

  /**
   * 32-byte key for AES-256-GCM document encryption: 64 hex characters (openssl rand -hex 32) or base64 of 32 bytes
   * (what hosting dashboards generate). Normalised to hex.
   */
  DOCUMENT_ENCRYPTION_KEY: z
    .string()
    .trim()
    .transform((v) => (/^[0-9a-fA-F]{64}$/.test(v) ? v : /^[A-Za-z0-9+/]{43}=?$/.test(v) ? Buffer.from(v, 'base64').toString('hex') : ''))
    .refine((v) => /^[0-9a-f]{64}$/i.test(v), 'DOCUMENT_ENCRYPTION_KEY must be 64 hex characters or base64 of 32 bytes'),
  DOCUMENT_STORAGE_DIR: z.string().default('./storage/documents'),
  /**
   * Where encrypted document bytes live: `disk` (DOCUMENT_STORAGE_DIR, needs a persistent volume) or `database`
   * (a table in PostgreSQL; for hosts whose disk is wiped on restart, such as free cloud plans).
   */
  DOCUMENT_STORAGE: z.enum(['disk', 'database']).default('disk'),

  /** Comma-separated list of browser origins allowed to call the API. Mobile apps do not need CORS. */
  CORS_ORIGINS: z.string().default(''),
  CORS_ALLOW_OWN_HOST: z.enum(['true', 'false']).optional(),
  /**
   * The web admin panel's own origin(s), e.g. https://admin.example.com (also listed in CORS_ORIGINS). When set, the
   * staff web session (X-Paradise-Client: web-admin) is only issued to and refreshed from these origins, so a script on
   * the customer website can never obtain a staff session. Required in production.
   */
  ADMIN_ORIGINS: z.string().default(''),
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

  /** When true (default), paid providers (e.g. Anthropic/OpenAI) are completely disabled. */
  ZERO_PAID_API: z.enum(['true', 'false']).default('true'),
  GEMINI_API_KEY: optional,
  GEMINI_MODEL: z.string().default('gemini-3-flash-preview'),
  /** Optional local Ollama fallback (disabled unless OLLAMA_ENABLED=true AND OLLAMA_BASE_URL is set). */
  OLLAMA_ENABLED: z.enum(['true', 'false']).default('false'),
  OLLAMA_BASE_URL: optional,
  OLLAMA_MODEL: z.string().default('qwen2.5:3b'),
  /**
   * The admin Paradise Assistant on Claude (D-039): understands voice and text in English, Hindi and Hinglish, reads the
   * fleet and business figures with tools, and prepares fleet and inventory changes for one-tap confirmation. Without a
   * key the assistant falls back to the built-in rule-based one.
   */
  ANTHROPIC_API_KEY: optional,
  ASSISTANT_MODEL: z.string().default('claude-opus-5-5'),
  ASSISTANT_EFFORT: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('medium'),

  /**
   * Fleet GPS tracking (GPS-01). `none` = off; `pinpoint` = the vendor's API (connector waits for the vendor's
   * official documentation and credentials); `simulated` = clearly labelled test positions, development only.
   */
  GPS_PROVIDER: z.enum(['none', 'pinpoint', 'simulated']).default('none'),
  /** How often the backend asks the provider for the latest positions (seconds). Keep within the vendor's limits. */
  GPS_POLL_SECONDS: z.coerce.number().int().min(10).max(3600).default(30),
  /** A tracker with no new fix for this long is shown as offline. */
  GPS_OFFLINE_AFTER_MINUTES: z.coerce.number().int().min(2).max(1440).default(15),
  /** Position history kept in the database. */
  GPS_HISTORY_DAYS: z.coerce.number().int().min(1).max(730).default(90),
  /** Pinpoint API access (backend only, never sent to apps). Filled in once the vendor provides them. */
  PINPOINT_API_URL: optional,
  PINPOINT_API_KEY: optional,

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
  /** Development: also allow pages served by this computer at any of its current addresses (lib/origins.ts). */
  corsOwnHost: boolean;
  adminOrigins: string[];
  devSignIn: boolean;
  isProduction: boolean;
  isTest: boolean;
  paymentsEnabled: boolean;
  /** Test checkout instead of Razorpay. Never in production, and off as soon as real keys are set. */
  demoPayments: boolean;
  zeroPaidApi: boolean;
  assistantEnabled: boolean;
  /** Admin assistant uses Gemini (primary when GEMINI_API_KEY set). */
  geminiAdminEnabled: boolean;
  /** Optional local Ollama fallback (only when explicitly enabled). */
  ollamaEnabled: boolean;
  /** The admin assistant uses Claude (ANTHROPIC_API_KEY set). */
  claudeAssistant: boolean;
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
    corsOwnHost: env.NODE_ENV !== 'production' && env.CORS_ALLOW_OWN_HOST !== 'false',
    adminOrigins: env.ADMIN_ORIGINS.split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean),
    isProduction: env.NODE_ENV === 'production',
    isTest: env.NODE_ENV === 'test',
    paymentsEnabled: Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET),
    demoPayments: env.DEMO_PAYMENTS === 'true' && env.NODE_ENV !== 'production' && !(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET),
    zeroPaidApi: env.ZERO_PAID_API !== 'false',
    assistantEnabled: Boolean(env.GEMINI_API_KEY),
    geminiAdminEnabled: Boolean(env.GEMINI_API_KEY),
    ollamaEnabled: env.OLLAMA_ENABLED === 'true' && Boolean(env.OLLAMA_BASE_URL),
    claudeAssistant: env.ZERO_PAID_API === 'false' && Boolean(env.ANTHROPIC_API_KEY),
    googleClientIds: [env.GOOGLE_WEB_CLIENT_ID, env.GOOGLE_ANDROID_CLIENT_ID, env.GOOGLE_IOS_CLIENT_ID].filter((v): v is string => Boolean(v)),
    googleSignInEnabled: Boolean(env.GOOGLE_WEB_CLIENT_ID || env.GOOGLE_ANDROID_CLIENT_ID || env.GOOGLE_IOS_CLIENT_ID),
    /**
     * Development-only temporary sign-in: codes are returned in API responses and test accounts exist.
     * Requires console (printed) delivery, which production refuses below, so this can never be on in production.
     */
    devSignIn: env.DEV_SIGN_IN === 'true' && env.NODE_ENV !== 'production' && env.SMS_PROVIDER === 'console',
  };

  if (typeof argon2Available !== 'function') throw new Error('Node.js 24.7 or newer is required (Argon2id password hashing).');

  if (config.isProduction) {
    const fatal: string[] = [];
    if (env.GPS_PROVIDER === 'simulated') fatal.push('GPS_PROVIDER=simulated shows test positions and is not allowed in production.');
    if (env.SMS_PROVIDER === 'console') fatal.push('SMS_PROVIDER=console prints OTPs to the log and is not allowed in production.');
    if (env.EMAIL_PROVIDER === 'console') fatal.push('EMAIL_PROVIDER=console is not allowed in production.');
    if (env.SMS_PROVIDER === 'msg91' && !(env.MSG91_AUTH_KEY && env.MSG91_OTP_TEMPLATE_ID)) fatal.push('MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID are required.');
    if (env.EMAIL_PROVIDER === 'resend' && !(env.RESEND_API_KEY && env.EMAIL_FROM)) fatal.push('RESEND_API_KEY and EMAIL_FROM are required.');
    if (env.DEMO_PAYMENTS === 'true') fatal.push('DEMO_PAYMENTS (test checkout, no money moves) is not allowed in production.');
    if (config.paymentsEnabled && !env.RAZORPAY_WEBHOOK_SECRET) fatal.push('RAZORPAY_WEBHOOK_SECRET is required when Razorpay is enabled.');
    if (env.RAZORPAY_API_BASE !== 'https://api.razorpay.com') fatal.push('RAZORPAY_API_BASE must not be overridden in production.');
    if (env.GOOGLE_JWKS_URL !== 'https://www.googleapis.com/oauth2/v3/certs') fatal.push('GOOGLE_JWKS_URL must not be overridden in production.');
    if (corsOrigins.includes('*')) fatal.push('CORS_ORIGINS must list exact origins, not *.');
    if (env.CORS_ALLOW_OWN_HOST === 'true') fatal.push('CORS_ALLOW_OWN_HOST is for development only.');
    if (!config.adminOrigins.length) fatal.push('ADMIN_ORIGINS must name the web admin panel\'s own origin (a separate host from the website).');
    if (config.devSignIn || env.DEV_SIGN_IN === 'true') fatal.push('DEV_SIGN_IN (codes returned in responses) is not allowed in production.');
    if (fatal.length) throw new Error(`Refusing to start in production:\n  - ${fatal.join('\n  - ')}`);
  }
  return config;
}

export const config = load();

# Paradise Car Rental — Supabase & Backend Production Audit

> **Audit Date:** 2026-12-24 · **Repo State:** Local `main` at `ee894ca` (`1` commit ahead of `origin/main` `581a91e`) · **Scope:** Read-only architecture and live state audit (zero credentials exposed, zero mutations applied).

---

## Executive Summary

Paradise Car Rental **already runs on cloud infrastructure** (`Render` + `Supabase` in Mumbai), so customer browsing, bookings, admin Web/Android panels, and Socket.IO sync work without your MacBook. **However, it cannot operate reliably 24/7 or as a real launch yet** for three primary reasons:

1. **Both cloud tiers sleep/pause:** Render Free (`paradise-api`) hibernates after **15 minutes** of inactivity — observed live returning **`HTTP 429` (`x-render-routing: hibernate-rate-limited`)** on wake — which halts background jobs (`jobs.ts`), drops Socket.IO connections, and drops/delays Razorpay webhooks. Supabase Free pauses after **7 days** of low activity and caps PostgreSQL at **500 MB**.
2. **Cloud is in Test Mode (`NODE_ENV=development`):** Live `/v1/config` confirms `DEV_SIGN_IN=true` (codes returned without real SMS), `DEMO_PAYMENTS=true` (no Razorpay), `GPS_PROVIDER=simulated`, and no AI/Google OAuth keys configured. Furthermore, [`backend/src/config.ts`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/config.ts) strictly refuses to boot with `NODE_ENV=production` until real providers and `ADMIN_ORIGINS` are configured.
3. **Code & distribution drift:** Local commit `ee894ca` (Performance Optimization + Smart Coupon Discovery + migration `022_performance_indexes.sql`) is not pushed to `origin/main`, Android `.env.local` points to `http://localhost:4000`, and the APK file in `releases/Paradise-Car-Rental.apk` was shared locally via `:8080`.

---

## 1. Supabase Project URL & Connection Architecture

| Property | Value | Source |
|---|---|---|
| **Project Name / Ref** | `paradise-car-rental` / `zrhgiodmzyteqvfwmtii` | [`linked-project.json`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/supabase/.temp/linked-project.json), `supabase projects list` |
| **Organization** | `Paradise Car Rental` (`uxmoaudragdgyzmjjbqq`) | `supabase orgs list` |
| **Supabase Project URL** | `https://zrhgiodmzyteqvfwmtii.supabase.co` | [`SUPABASE.md`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PROJECT-DOCUMENTATION/guides/SUPABASE.md) |
| **Region & Engine** | `ap-south-1` (Mumbai) · PostgreSQL `17.12` (`ga`) · Status: **`ACTIVE_HEALTHY`** | `supabase projects list` |
| **Connection Endpoint** | **IPv4 Session Pooler:** `aws-0-ap-south-1.pooler.supabase.com:5432` (user `postgres.zrhgiodmzyteqvfwmtii`, DB `postgres`) | `backend/.env.supabase` *(git-ignored; credentials redacted)* |
| **TLS Verification** | `DATABASE_SSL=true` + pinned Supabase Root CA [`backend/certs/supabase-ca.crt`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/certs/supabase-ca.crt) | [`backend/src/db/ssl.ts`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/db/ssl.ts) |
| **Connection Driver** | Node `pg.Pool` (`max: 15`, `idleTimeoutMillis: 30_000`, `statement_timeout: 15_000`) | [`backend/src/db/pool.ts`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/db/pool.ts) |

### How the application connects
- **PostgreSQL-only architecture (`D-040`):** Only [`backend/`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/db/pool.ts) connects to Supabase via raw `pg.Pool` using `DATABASE_URL` stored in Render's dashboard secrets (and locally in git-ignored `backend/.env.supabase`).
- **Session mode (`:5432`), not transaction mode (`:6543`):** Required because [`migrate.ts`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/db/migrate.ts) and [`jobs.ts`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/jobs.ts) hold PostgreSQL session-level advisory locks (`pg_advisory_lock`).
- **No frontend/mobile Supabase SDK:** Zero occurrences of `@supabase/supabase-js`, Supabase Auth, Supabase Storage, or Supabase Realtime exist in `PARADISE-WEB` or `PARADISE-ANDROID`.
- **Data API lockdown:** [`012_supabase_lockdown.sql`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/db/migrations/012_supabase_lockdown.sql) revoked all `public` table/sequence/function grants from Supabase's `anon` and `authenticated` roles (verified live: **`PUBLIC_ANON_GRANTS: []`**, though `has_schema_privilege('anon', 'public', 'USAGE')` remains `true` while tables themselves are locked down).

---

## 2. Database Hosting: Cloud vs Local

| Environment | Database Used | Current State | Evidence |
|---|---|---|---|
| **Render Cloud (`paradise-api`)** | **Cloud Supabase PostgreSQL** (`ap-south-1`, `zrhgiodmzyteqvfwmtii`) | Migrations `001`–`021` applied (`022_performance_indexes.sql` pending push). `25.8 MB` total, `14` vehicles, `14` units, `13` bookings, `5` users (`1` ADMIN, `4` CUSTOMER), `3` coupons, `7` active sessions, `8` encrypted `document_blobs`, `13` `SIMULATED` GPS trackers. | Live query via `backend/.env.supabase`, [`render.yaml`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/render.yaml) |
| **MacBook Dev Server (`:4000`)** | **Local PostgreSQL (`localhost:5432/paradise_dev`)** | **Active right now:** `postgres` PID `35463` listening on `127.0.0.1:5432`, used by local `node` daemon on `:4000` (`task-1173`). | `backend/.env`, `lsof` |
| **Automated Test Suite** | **Local PostgreSQL (`localhost:5432/paradise_test`)** | Intentional — `npm test` drops & recreates `public` schema (`JOBS_ENABLED=false`). Never run against Supabase. | `backend/.env.test`, [`ci.yml`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/.github/workflows/ci.yml) |
| **Legacy Browser Storage** | Browser `IndexedDB` (`ParadiseRentalDB`) | Retired dead code in [`PARADISE-WEB/src/services/api.ts`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PARADISE-WEB/src/services/api.ts); unimported by [`App.tsx`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PARADISE-WEB/src/App.tsx). | Import scan |

---

## 3. Backend Deployment Status (Local vs Cloud)

| Component | Cloud Deployment | Live Status (Verified 2026-12-24) | Local MacBook Processes Running |
|---|---|---|---|
| **API (`backend/`)** | **Render Free Web Service:** `paradise-api` (`https://paradise-api-d9st.onrender.com`), Singapore region, Node 24, defined in [`render.yaml`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/render.yaml) | **Deployed at `581a91e`** (`ee894ca` not pushed; `POST /v1/coupons/discover` returns `404`). First cold request returned **`HTTP 429` (`x-render-routing: hibernate-rate-limited`)**, then woke and returned `200 {"ok":true}`. Running in **test mode** (`demoPayments: true`, `devSignIn` active, `paymentsEnabled: false`, `assistantEnabled: false`, `google: null`). | `node` PID `4511` on `*:4000` (`task-1173`, `paradise_dev`) |
| **Website & Admin Web (`PARADISE-WEB`)** | **Render Static Site:** `paradise-web` (`https://paradise-web-wy5u.onrender.com`) with `/v1/*` rewrite to `paradise-api-d9st.onrender.com` | **Live (`HTTP 200` on `/` and `/admin/`), last modified `2026-12-23 09:14:11 UTC`**. | `node` PID `51717` on `*:3000` (`task-1174`) |
| **Pricing ML Service (`services/pricing`)** | **Not deployed** | Disabled (`PRICING_SERVICE_URL` unset; pricing engine uses published rules fallback). | Stopped |
| **Local APK Server** | None (temporary Python HTTP server on Mac) | Serves `releases/Paradise-Car-Rental.apk` on Mac LAN only. | `python3` PID `51787` on `*:8080` (`task-1187`) |

---

## 4. Exhaustive Inventory of `localhost`, `127.0.0.1`, & Dev IP References

### A. Active Build / Environment Hazards
1. **[`PARADISE-ANDROID/.env.local`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PARADISE-ANDROID/.env.local) line 2:** `EXPO_PUBLIC_API_URL=http://localhost:4000`.
   - **Risk:** If `npx eas-cli` or `npx expo` is run without overriding `EXPO_PUBLIC_API_URL=https://paradise-api-d9st.onrender.com` in the shell (or using [`eas.json`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PARADISE-ANDROID/eas.json) / [`package.json`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PARADISE-ANDROID/package.json) scripts), `.env.local` overrides `app.config.ts`'s Render URL fallback.
   - *(Note: Checked inside compiled [`releases/Paradise-Car-Rental.apk`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/releases/Paradise-Car-Rental.apk) `assets/app.config`: it correctly has `apiUrl: "https://paradise-api-d9st.onrender.com"`, `updateChannel: "staging"`.)*
2. **`backend/.env`:** Uses `DATABASE_URL=...localhost:5432/paradise_dev` and `CORS_ORIGINS=http://localhost:3000,http://192.168.29.78:3000,http://10.128.133.13:3000` (for local MacBook dev only; not used by Render).

### B. Development-Only Fallbacks in Application Code (Inactive in Cloud/Staging/Prod)
| File | Reference | Behavior in Cloud / Staging / Production |
|---|---|---|
| [`PARADISE-WEB/src/services/auth.ts:15`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PARADISE-WEB/src/services/auth.ts#L15) & [`PARADISE-WEB/src/admin/api.ts:14`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PARADISE-WEB/src/admin/api.ts#L14) | Fallback `${protocol}//${hostname}:4000` | Overridden at build time on Render by `VITE_API_URL=https://paradise-web-wy5u.onrender.com` and `VITE_WS_URL=https://paradise-api-d9st.onrender.com` (verified inside live Render JS bundles `main-uZVaUIEH.js` & `admin-qUUuiPF6.js`). |
| [`PARADISE-ANDROID/app.config.ts:18`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PARADISE-ANDROID/app.config.ts#L18) & [`client.ts:4`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PARADISE-ANDROID/src/api/client.ts#L4) | Fallback `http://10.0.2.2:4000` | Used only when `APP_ENV` / `EXPO_PUBLIC_UPDATE_CHANNEL` is `development`; `staging`/`production` default to `https://paradise-api-d9st.onrender.com`, and [`withNetworkSecurity.js`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PARADISE-ANDROID/plugins/withNetworkSecurity.js) disables all cleartext traffic. |
| [`backend/src/config.ts:13`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/config.ts#L13) | Default `HOST=127.0.0.1` | Overridden on Render by `HOST=0.0.0.0` in `render.yaml`. |
| [`backend/src/lib/origins.ts:16`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/lib/origins.ts#L16) | Allows `localhost`, `127.0.0.1`, `::1`, LAN IPs | Disabled automatically when `NODE_ENV=production` (`corsOwnHost = false`). |
| [`services/pricing/app.py:4`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/services/pricing/app.py#L4) | `uvicorn --host 127.0.0.1 --port 8100` | Optional service; currently unused (`PRICING_SERVICE_URL` unset). |

### C. Retired / Test-Only References (No Runtime Impact)
- [`PARADISE-WEB/src/services/socket.ts:8`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PARADISE-WEB/src/services/socket.ts#L8) (`http://localhost:5000`): retired legacy client, never imported.
- `PARADISE-WEB/e2e/*.mjs` (`localhost:3000`/`4000`), `backend/.env.test` (`localhost:5432/paradise_test`), `backend/test/*` (`127.0.0.1` mock servers): automated test suite only.

---

## 5. Socket.IO, Background Jobs, Payment Webhooks & Scheduled Tasks

All four run inside the **single Node.js/Express process** (`paradise-api` on Render, [`backend/src/server.ts`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/server.ts)):

| Subsystem | Implementation | How Clients Connect | Current 24/7 Risk / Status |
|---|---|---|---|
| **Socket.IO Hub** | [`backend/src/lib/realtime.ts`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/lib/realtime.ts) attached to Express HTTP server (`path: '/socket.io'`), JWT verified against DB per handshake, rooms `user:<id>` & `staff:*`. | Web Admin: direct to `VITE_WS_URL` (`https://paradise-api-d9st.onrender.com`, bypassing `/v1/*` static rewrite). Android: direct to `API_URL` (`https://paradise-api-d9st.onrender.com`). Customer web uses notification polling (`20s`) + REST, not Socket.IO. | **Drops on Render Free sleep;** single-process memory adapter (cannot scale >1 instance without Redis adapter). |
| **Scheduled Jobs** | [`backend/src/jobs.ts`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/jobs.ts) (`setInterval` every `60s`, Postgres advisory lock `727275`, active when `JOBS_ENABLED=true`). Expires overdue review/payment holds, triggers `24h`/`2h` pickup reminders, retries `processRefunds()`, purges old `rate_limits`/`otp_challenges`/`sessions`. | Internal to Express process. | **Halts whenever Render Free sleeps** after 15m idle, delaying booking expiry & pickup reminders until next HTTP wake. |
| **GPS Poller** | [`backend/src/modules/tracking/poller.ts`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/modules/tracking/poller.ts) (`setInterval` every `GPS_POLL_SECONDS=30`, hourly prune). | Internal to Express process. | **Running with `GPS_PROVIDER=simulated`** on Render when awake, writing synthetic rows to Supabase (`gps_positions` is already the largest table at `5.46 MB`). Stops on sleep. |
| **Payment Webhooks** | [`app.ts:89-99`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/app.ts#L89-L99) & [`payments/service.ts:186`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/modules/payments/service.ts#L186): `POST /v1/payments/webhook` (HMAC-SHA256 verified, idempotent `webhook_events` table, verifies payment state directly with Razorpay API). | Razorpay → `https://paradise-api-d9st.onrender.com/v1/payments/webhook` | **Inactive** (`DEMO_PAYMENTS=true`, no Razorpay keys). Once enabled, Render Free hibernation risks webhook `429` or timeout on cold start. |

---

## 6. Supabase Edge Functions

**Not used.**
- Zero `supabase/functions` directories exist in the workspace (`backend/supabase/` holds only `.temp/` CLI link metadata).
- Verified directly via CLI: `supabase functions list --project-ref zrhgiodmzyteqvfwmtii` returned `{"functions": []}`.
- All AI assistant calls, notifications, webhooks, and scheduled jobs run in `backend/` (Express on Render), not Edge Functions.

---

## 7. Dependencies on MacBook / Terminal / VS Code / Antigravity

- **Runtime customer & admin traffic:** **Zero dependency on your MacBook** when using https://paradise-web-wy5u.onrender.com or the staging Android APK (`releases/Paradise-Car-Rental.apk` + EAS `staging` OTA channel), because both talk directly to `paradise-api-d9st.onrender.com` and cloud Supabase.
- **Hidden operational dependencies on your laptop today:**
  1. **Unpushed `ee894ca` commit** sits only on your MacBook; live Render & Supabase do not yet have performance indexes (`022`) or Smart Coupon Discovery (`POST /v1/coupons/discover`).
  2. **Local APK HTTP download server (`task-1187`, `:8080`)** stops whenever the Mac sleeps or leaves home Wi-Fi; testers/new phones need a cloud build link (EAS / cloud storage) to download APKs without the Mac.
  3. **Android Release Keystore & secrets** (`~/.gradle/gradle.properties` + upload keystore referenced by [`withReleaseSigning.js`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PARADISE-ANDROID/plugins/withReleaseSigning.js)) live locally on the Mac unless uploaded to EAS Credentials / backed up securely off-laptop.
  4. **CLI-only admin recovery & DB maintenance:** Render Free does not include interactive SSH shell access, so `npm run admin -- create | reset-password | unlock`, manual migrations against `.env.supabase`, and `npx eas-cli update` currently run from your MacBook terminal.
  5. **Local MacBook dev processes still active (`:4000`, `:3000`, `:5432`, `:8080`):** consuming Mac battery/RAM unnecessarily once you work remotely.

---

## 8. Cross-Platform Alignment (Web, Android, Future iOS)

| Platform | Shared Backend? | Shared Supabase DB? | Current Configuration & Readiness |
|---|---|---|---|
| **Website & Web Admin (`PARADISE-WEB`)** | **Yes** (`https://paradise-api-d9st.onrender.com` via `/v1/*` rewrite & direct `VITE_WS_URL`) | **Yes** (`zrhgiodmzyteqvfwmtii` via backend) | **Live in test mode.** Currently customer site (`/`) and web admin (`/admin/`) share one origin (`paradise-web-wy5u.onrender.com`). Note: [`backend/src/config.ts:203`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/config.ts#L203) enforces setting `ADMIN_ORIGINS` before `NODE_ENV=production` boots. |
| **Android App (`PARADISE-ANDROID`)** | **Yes** (`https://paradise-api-d9st.onrender.com`) | **Yes** (via backend) | **Staging APK + EAS OTA (`staging` channel, `runtimeVersion: 1.0.0`) live.** Missing `google-services.json` (FCM push disabled; in-app inbox active). No `production` EAS Update branch created yet. |
| **Future iOS App (`PARADISE-ANDROID`)** | **Yes** (shared `src/api/client.ts` & `realtime.ts` → `paradise-api-d9st.onrender.com`) | **Yes** (via backend) | **Codebase prepared, not yet built/configured:** `eas.json` has no `ios` build profile, missing `GoogleService-Info.plist` / APNs key, no Xcode/CocoaPods on Mac (requires EAS cloud build + Apple Developer Program). |

---

## 9. Supabase Plan, Sleep/Pause Behavior & Usage Limitations

*(Plan tier confirmed from [`SUPABASE.md`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PROJECT-DOCUMENTATION/guides/SUPABASE.md) and [`DECISION_LOG.md`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PROJECT-DOCUMENTATION/DECISION_LOG.md#L476-L494) (`D-040`); live quota behavior verified against Supabase docs and live PostgreSQL inspection on `zrhgiodmzyteqvfwmtii`.)*

- **Plan:** **Supabase Free Plan** (verify org billing status directly in Supabase Dashboard → Organization → Billing, as Supabase CLI does not output billing tier).
- **Live DB Usage Right Now (`2026-12-24`):**
  - **Total DB Size:** **25.8 MB** / **500 MB** limit (~5.2%)
  - **Top Tables:** `gps_positions` (**5.46 MB**), `document_blobs` (**3.15 MB** for 8 encrypted KYC files ≈ 400 KB/file), `audit_log` (**197 KB**), `bookings` (**188 KB**), `sessions` (**180 KB**)
  - **Connections (`SHOW max_connections`):** **60** max connections (`11` open, `1` active at audit time; backend pool `max: 15`)
- **Free-Tier Limitations Blocking 24/7 Production:**
  1. **7-Day Inactivity Pause:** Supabase Free automatically pauses projects after **7 days** of insufficient database activity, taking the entire platform offline until manually restored from the dashboard. *(Pro plan does not pause.)*
  2. **500 MB Database Limit (`document_blobs` growth):** Keeping encrypted Aadhaar/DL blobs inside PostgreSQL (`DOCUMENT_STORAGE=database`) consumes ~400 KB per file; ~1,250 documents + GPS history will push Postgres near 95% disk/size limits and trigger **read-only lockouts**.
  3. **Bandwidth Limit:** **5 GB standard egress + 5 GB cached egress / month** (free org limit); streaming encrypted KYC blobs via Postgres queries consumes egress quickly.
  4. **No Automated Backups / PITR:** Free plan lacks daily physical backups and Point-in-Time Recovery (Pro provides daily backups, PITR add-on available).
- **Render Hosting Paired Limits (`render.yaml`):**
  - **Render Free Web Service** spins down after **15 min** idle, can answer **`HTTP 429 hibernate-rate-limited`** during wake bursts (observed live), and limits workspaces to **750 free instance hours/month** (~31 days for a single 24/7 service — no headroom for background/pricing/staging services).
  - **Geographic Latency:** Render API runs in **`singapore`** while Supabase runs in **`ap-south-1` (Mumbai)**, adding cross-region round-trip latency on every DB query.

---

## Minimum Recommended Plan for 24/7 Operation (Independent of Laptop)

> Ordered by minimum changes required. **Nothing below has been executed yet — awaiting your approval.**

### Phase A — Sync Current Verified Work (No Spend, 5 mins)
1. **Commit & push `ee894ca` to `origin/main`** (excluding `PARADISE-ANDROID/.eas/` if unused) so Render automatically deploys migration `022_performance_indexes.sql`, gzip compression, `fleetSnapshotQuick`, and `POST /v1/coupons/discover` to `paradise-api` & `paradise-web`.
2. **Stop laptop dependency for local work:** Shut down the unnecessary local Mac dev daemons (`:4000`, `:3000`, `:8080`) once verified on Render, and install the latest **EAS staging build** directly from EAS (so APK downloads don't rely on `python3 -m http.server 8080` on the Mac). Never run `eas update` without `EXPO_PUBLIC_API_URL=https://paradise-api-d9st.onrender.com` while `PARADISE-ANDROID/.env.local` exists (or delete/rename `.env.local` when unused).

### Phase B — True 24/7 Uptime & Always-On Jobs (Minimum Paid Upgrade)
1. **Upgrade Render `paradise-api` from `free` → `starter` (always-on, ideally Mumbai/India or closest region to Supabase `ap-south-1` — Singapore if India unavailable on Render):**
   - Eliminates 15-minute sleep, `429 hibernate-rate-limited` errors, WebSocket drops, missed `jobs.ts` expiries/reminders, and missed Razorpay webhooks.
2. **Upgrade Supabase (`zrhgiodmzyteqvfwmtii`) from Free → Pro:**
   - Eliminates the **7-day inactivity pause**, unlocks **8 GB+ DB storage** + **automated daily backups / PITR**, and raises egress/connection headroom.

### Phase C — Production Launch Hardening (`NODE_ENV=production` Gate in `config.ts`)
Only after obtaining real external credentials (per [`OPERATIONS.md`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/PROJECT-DOCUMENTATION/guides/OPERATIONS.md)):
1. **Switch off test flags on Render:** Set `NODE_ENV=production`, `DEV_SIGN_IN=false`, `DEMO_PAYMENTS=false`.
2. **Configure real providers:**
   - `SMS_PROVIDER=msg91` (`MSG91_AUTH_KEY`, `MSG91_OTP_TEMPLATE_ID`) + `EMAIL_PROVIDER=resend` (`RESEND_API_KEY`, `EMAIL_FROM`).
   - Razorpay live keys (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` pointing webhook to `https://<api-domain>/v1/payments/webhook`).
   - Disable fake GPS (`GPS_PROVIDER=none` until Pinpoint credentials exist — stops `gps_positions` bloat).
   - Set `ADMIN_ORIGINS` (ideally a dedicated admin subdomain like `https://admin.<domain>`, or `PARADISE-WEB` origin during transition) and custom HTTPS domain so `paradise-api` & `paradise-web` share first-party cookies cleanly.
3. **Move KYC documents off PostgreSQL before volume grows:** Extend [`backend/src/integrations/storage.ts`](file:///Users/shreyanshchoudhary1234gmail.com/PARADISEEEE/paradise-car-rental-ai/backend/src/integrations/storage.ts) to S3 / Cloudflare R2 / Supabase Private Storage bucket (still encrypted with AES-256-GCM by backend) so `document_blobs` doesn't bloat Postgres backups or disk.
4. **Add Firebase FCM + EAS Production Channel:** Add `FCM_SERVICE_ACCOUNT_JSON`, Android `google-services.json`, back up Android upload keystore + `DOCUMENT_ENCRYPTION_KEY` off-laptop, and initialize the EAS `production` OTA branch before sharing with real customers.

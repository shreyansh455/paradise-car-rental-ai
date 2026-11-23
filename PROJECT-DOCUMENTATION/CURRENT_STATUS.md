# Current status

> **Updated:** 23 Nov 2026, 19:45 IST, session S-17 (Supabase database D-040, lighter Live page BUG-066, staff link BUG-065, any-network development CORS BUG-064; not committed yet)

## Right now

| | |
|---|---|
| **Active project** | **AI + BACKEND + WEB + ANDROID:** Paradise Assistant on Claude (AI-03) |
| **Last modification** | BUG-064 to BUG-066 (uncommitted, after `90562d9`). Port 3000 serves the production build (`vite preview`) |
| **Tests** | T-89: Supabase set up and locked down, API 160/160 · T-86 to T-88: Live page idle work 910 → 16 ms per 10 s, staff link seen on the Pixel · earlier T-75 to T-82: API 158/158 · browser: two-step 13/13, refunds 13/13, OTP step 6/6 · app tsc, lint, jest 32/32 · APK installed |
| **Next task** | Owner approves the commit of BUG-064 to BUG-066. Then the owner adds `ANTHROPIC_API_KEY` to `backend/.env`, then a live assistant check on the phone. SEC-06 decisions, MAP-01 (Mappls token), GPS-02 (Pinpoint) |
| **Waiting on the owner** | Anthropic API key (`ANTHROPIC_API_KEY`) · two-step set-up · SEC-06 decisions · Mappls web token (`MAPPLS_WEB_TOKEN`) · Pinpoint API (GPS-02) · Render account (DEPLOY-01) · back up the release key · Firebase files · Razorpay keys · VPS/domain for SEC-02 |

**Earlier status (21 Nov):** the secure admin system, fleet finance, the web admin panel and the admin assistant (D-023); walk-in booking ADMIN-09 (T-38). The Super Admin `owner@paradise.local` has a simple development password (told to the owner directly) that **must be replaced before launch**.

## Done and verified

- **Central API:** 104/104 integration tests (T-38; earlier 96/96, T-25) on real PostgreSQL (T-25), including the secure admin sign-in, money rules, km integrity and the assistant.
- **Admin setup:**
  - Super Admin `owner@paradise.local` created in the dev database with the setup command (must change password at first sign-in).
  - Credentials file: `~/paradise-admin-login.txt` (mode 600). It was opened for the owner and never printed. The file's temporary password no longer works.
  - At the owner's request the password was then changed through the normal API flow to a simple development password (it still meets the staff rules). It must be replaced before launch.
- **Web admin panel** `/admin/`: 38/38 headless-browser checks (T-28).
- **Android app:** tsc, lint and 17/17 unit tests; the production bundle compiles (T-27). The admin dashboard renders on the phone.
- **Earlier:** sign-in (T-13, T-14, T-23), glass UI (T-19, T-20), fleet basics (T-24), the pricing pipeline, and the repository restructure.

## Built but not yet verified

- **Android admin screens other than Today** on the phone. Voice (needs the new native build).
- **Voice:** in the app and in a real browser with a microphone.
- **AI customer assistant:** never run against real Gemini (AI-02).
- **SMS, email, Razorpay, push:** need real credentials.

## Most important pending work

1. **ADMIN-07/08:** finish the phone check of every admin screen, plus voice on the new build.
2. **Commit:** S-08 to S-16 work is uncommitted (owner approval needed).
3. **WEB-03: stop shipping the Gemini key in the public website bundle** (security).
4. **WEB-02:** public website bookings on the central API (they still use the browser's IndexedDB).
5. **BE-06:** production hosting with HTTPS. Then run `npm run admin -- create` on the production server for the real Super Admin.

Full list: [TASK_TRACKER.md](TASK_TRACKER.md) · Last session: [../DEVELOPMENT-LOGS/SESSION_LOG.md](../DEVELOPMENT-LOGS/SESSION_LOG.md)

## Running locally right now

Only one heavy task runs at a time (owner's laptop overheats). At 12:40 IST the API and the website dev servers are running (both light).

| Service | State | Start it with (only when the step needs it) |
|---|---|---|
| APK build (Gradle) | finished 21:39 | `cd PARADISE-ANDROID/android && ./gradlew assembleRelease --max-workers=2` |
| Central API (:4000) | **running** | `cd backend && npm run dev` (needed for AND-03) |
| Website (:3000) | **running** (owner viewing it) | `cd PARADISE-WEB && npm run dev` |
| Legacy prototype server (:5000) | stopped | `cd legacy/prototype-server && npm start` |
| Android emulator | stopped | start only when the APK is ready |
| PostgreSQL 17 | running (idle, light) | Homebrew service |

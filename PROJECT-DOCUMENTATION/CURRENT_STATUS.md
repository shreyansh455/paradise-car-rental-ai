# Current status

> **Updated:** 20 Dec 2026, 18:05 IST. **Paradise Intelligence 2.0 + Hinglish Conversational Memory + Universal Vehicle Profiles** implemented and tested locally (T-91; uncommitted on `main`). Earlier online test version (DEPLOY-01, 23 Nov 2026): website/admin https://paradise-web-wy5u.onrender.com, API https://paradise-api-d9st.onrender.com, Supabase DB (D-040).

## Right now

| | |
|---|---|
| **Active project** | **AI + BACKEND + WEB + ANDROID:** Paradise Intelligence 2.0 (Hinglish-first AI, capability registry, change-request queue, persistent memory, universal vehicle profiles) |
| **Last modification** | Migrations `013`–`016`, `intelligence/capabilities.ts`, `memory.ts`, `eval-dataset.ts` (70/20/10), `settings.alerts`, Web & Android language selector & change-request cards (uncommitted) |
| **Tests** | T-91: backend typecheck ✅, migrations up to date ✅, 36/36 intelligence/memory/vehicle tests ✅ (`assistant-claude` 7/7, `conversational-memory` 6/6, `intelligence-eval` 7/7, `vehicle-profile` 8/8, `intelligence-2` 8/8), web `vite build` ✅, Android `tsc` ✅, `expo lint` ✅, Jest 32/32 ✅, live `:4000/health` & `:3000/admin/` 200 ✅ |
| **Next task** | Owner approves commit of uncommitted Intelligence/Vehicle Profile work. Optionally rebuild Android APK with the new screens/hooks, add `ANTHROPIC_API_KEY` to `backend/.env` for live Claude testing, and redeploy if desired. |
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

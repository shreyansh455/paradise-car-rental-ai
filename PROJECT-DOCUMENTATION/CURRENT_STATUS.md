# Current status

> **Updated:** 25 Dec 2026, 16:15 IST. **Phase 6 complete (local E2E validation + WEB-03 verified clean).** Local `paradise_dev` backed up (`/tmp/paradise_dev_backup_pre024.sql`, 6.7 MB) and migrated through **`024_assistant_proposal_hardening.sql`** (existing `assistant_proposals` rows preserved). **99/99** backend tests passed across 15 suites on `paradise_test`, backend `typecheck` **0 errors**, Web production build clean with **0 secrets** (`WEB-03` verified), Android `tsc` + Jest **8/8 suites (35/35)**. Production Supabase (`001`–`019`), Render, and Git remain untouched pending owner approval.

## Right now

| | |
|---|---|
| **Active project** | **BACKEND + WEB + ANDROID:** Document Viewer + Flexible Handover (`T-96`) & Cross-Platform Sync (`BUG-073`, `T-95`) |
| **Last modification** | `020_handover_details.sql`, `staff/routes.ts`, `shared/api-types.ts`, Web `DocumentViewer.tsx` & `Bookings.tsx`, Android `DocumentLightbox.tsx` & `staff/booking/[id].tsx`, `test/handover-documents.test.ts` (uncommitted) |
| **Tests** | T-96: backend `typecheck` ✅, `handover-documents.test.ts` **2/2** ✅, `bookings.test.ts` **18/18** ✅, `realtime-sync.test.ts` **2/2** ✅, web `vite build` ✅ (`6.18s`); earlier T-95: `coupons.test.ts` **4/4**, `payments.test.ts` **17/17**, `demo-payments.test.ts` **3/3** |
| **Next task** | Approve commit & push to `origin/main` so Render deploys Socket.IO + migration `020` + new document/handover endpoints, and optionally rebuild the Android APK so the phone gets the new lightbox and handover sheet. |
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

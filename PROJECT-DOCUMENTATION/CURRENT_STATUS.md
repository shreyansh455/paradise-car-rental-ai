# Current status

> **Updated:** 23 Nov 2026, 12:00 IST, session S-17 (website: smooth scrolling, phone fixes and the app-like phone and tablet layout, WEB-11 to WEB-13; short owner and staff sessions, SEC-03 / D-035; disk-full outage and Android SDK reinstall, BUG-057)

## Right now

| | |
|---|---|
| **Active project** | **WEB + BACKEND:** app-like website on phones and tablets (WEB-11 to WEB-13) and short owner and staff sessions (SEC-03) |
| **Last modification** | Website mobile kit (`AppTabBar.tsx`, `shared/mobile.tsx`, `shared/history.ts`, `fx.css`), admin sheets and tab pill, staff session lifetime (`backend/src/config.ts`, `sessions.ts`, `routes.ts`). Committed in the S-17 commit after `14bf539` |
| **Tests** | T-70 to T-74: API 135/135 · website e2e suites green (unified-signin 11/11, signin 20/20, signin-phone 2/2, otp-code 10/10, customer-booking 41/41, live-tracking 52/52) · phone walk-through 12/12 · slide-to-pay 41/41 |
| **Next task** | Rebuild the Android APK (contact number +91 90099 88534); the essential SDK parts are installed again (BUG-057). Then MAP-01 once the Mappls web token is in `backend/.env`; GPS-02 when the Pinpoint API arrives |
| **Waiting on the owner** | Mappls web token (`MAPPLS_WEB_TOKEN`) · Pinpoint API (GPS-02) · Render account (DEPLOY-01) · back up the release key · Firebase files · Razorpay keys · VPS/domain for SEC-02 |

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

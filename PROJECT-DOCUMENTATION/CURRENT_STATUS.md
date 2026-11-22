# Current status

> **Updated:** 22 Nov 2026, 22:45 IST, session S-17 (Live fleet tracking GPS-01: Live tab, map types, full-screen map, deep review on web and Android (T-68) and on-phone check (T-69, BUG-054 fixed); Mappls MAP-01 waits for a web token; Pinpoint GPS-02 waits for the vendor)

## Right now

| | |
|---|---|
| **Active project** | **WEB + ANDROID + BACKEND:** Live fleet tracking GPS-01 (test data until Pinpoint): Live tab, map types, full-screen map, deep review fixes BUG-049 to BUG-053 |
| **Last modification** | Live page on web (`Tracking.tsx`, `admin.css`) and Android (`LiveFleet.tsx`, `FleetMapView.tsx`, `map-src/`). Commits `d1218ef`, `bbf9a89`, `dbc0d34` are pushed; **the Live tab, map types and review fixes are not committed yet** |
| **Tests** | T-68/T-69: website e2e 52/52 · Android map page 9/9 · app tsc, lint, jest 32/32 · Live tab checked on the phone (Pixel 4a 5G) · API 135/135 (T-66) |
| **Next task** | Commit and push this round (needs the owner's OK). Then MAP-01 (Mappls) once the web token is in `backend/.env`; GPS-02 when the Pinpoint API arrives |
| **Waiting on the owner** | Commit approval · turn Wireless debugging on · Mappls web token (`MAPPLS_WEB_TOKEN`) · Pinpoint API (GPS-02) · Render account (DEPLOY-01) · back up the release key · Firebase files · Razorpay keys · VPS/domain for SEC-02 |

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

# Current status

> **Updated:** 21 Nov 2026, evening IST, session S-16

## Right now

| | |
|---|---|
| **Active project** | **BACKEND + ANDROID + WEB:** secure admin system, fleet finance, web admin panel and admin assistant (owner request S-16, D-023) |
| **Task in progress** | ADMIN-09 walk-in booking (bigger car picker, document photos, stepped layout) is built and tested (T-38). Still to do: one real create-and-upload on the phone |
| **Last modification** | S-17: smoothness, weekend offer, beams, assistant changes (D-026), foldables, walk-in documents (`POST /v1/staff/bookings/:id/documents`). **Nothing committed yet** |
| **Next task** | Owner uses the Super Admin `owner@paradise.local`. At the owner's request it has a simple development password (told to the owner directly, not written here); it **must be replaced before launch** (production: `npm run admin -- create` on the server). Decide whether to block the old dev admin `admin@paradise.local` |
| **Waiting on the owner** | Commit approval · blocking the old dev admin · Google OAuth client ids (AUTH-04) · D-015 · DOC-04 (GitHub sign-in) · MSG91/Resend · OPS-01/02 |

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

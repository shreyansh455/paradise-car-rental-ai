# Current status

> **Updated:** 21 Nov 2026, 12:40 IST, session S-07

## Right now

| | |
|---|---|
| **Active project** | **BACKEND + WEB: sign-in** (owner request: phone OTP, Google, email + password, email OTP). The UI redesign (U-01) is paused, waiting for the owner |
| **Task in progress** | None running. **AUTH-01 (API) and AUTH-02 (website sign-in) are finished and tested** |
| **Last modification** | Real website sign-in page connected to the API; Google sign-in, connect/disconnect and secure cookie sessions in the API; old backdoor sign-in code removed (BUG-021/022). Committed to local `main` (not on GitHub, DOC-04) |
| **Next task** | **AUTH-03**: add email one-time code and the Google button to the Android app sign-in. Then WEB-02 (website bookings on the API) |
| **Waiting on the owner** | **Google OAuth client ids (AUTH-04)**, steps in guides/OPERATIONS.md · U-01 (design v2 approval) · D-015 (invented figures) · DOC-04 (GitHub sign-in) · MSG91/Resend for real SMS and email · OPS-01/02 |

## Done and verified

- **Central API** (`backend/`): 50/50 integration tests on real PostgreSQL (T-09)
- **Pricing pipeline** (`services/pricing/`): 5/5 tests; correctly inactive until real history exists (T-09)
- **Android app code** passes type-check, lint, 12/12 unit tests and expo-doctor 20/20 (T-08)
- **Website** moved to `PARADISE-WEB/` with identical build output and browser results (T-05–T-07)
- **Sign-in:** API with Google, connect/disconnect and website cookie sessions (64/64 tests, T-13); website sign-in with every method, tested end to end in Chrome (22/22, T-14)
- **Repository restructure** and these docs (DOC-01), committed and merged into local `main`
- **Release APK built** and inspected (AND-02, T-11b)

## Built but not yet verified

- Every Android screen. Nothing has run on an emulator or phone yet (AND-01, AND-03)
- AI assistant: never called against real Gemini (AI-02)
- SMS, email, Razorpay, push: code complete but needs real credentials (BE-02 – BE-05)

## Most important pending work

1. AND-02 → AND-03: APK + emulator test (in progress)
2. **WEB-03: stop shipping the Gemini key in the website bundle** (security)
3. WEB-02: connect the website to the central API
4. DOC-04: push `main` to GitHub once the owner has signed in
5. BE-06: production hosting with HTTPS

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

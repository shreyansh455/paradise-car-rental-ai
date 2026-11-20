# Current status

> **Updated:** 20 Nov 2026, 21:45 IST, session S-05

## Right now

| | |
|---|---|
| **Active project** | **ANDROID** (`PARADISE-ANDROID/`) |
| **Task in progress** | None running. **AND-02 finished**: release APK built at 21:39 IST (`PARADISE-ANDROID/android/app/build/outputs/apk/release/app-release.apk`, 57 MB, points at `http://192.168.29.153:4000`) |
| **Last modification** | Repository restructure (DOC-01): website → `PARADISE-WEB/`, app → `PARADISE-ANDROID/`, prototype → `legacy/`, docs → `PROJECT-DOCUMENTATION/`, logs → `DEVELOPMENT-LOGS/`. **Committed and merged into local `main`** (`a6f615a`). **Not on GitHub yet**: the push needs the owner to sign in to GitHub on this Mac (DOC-04) |
| **Next task** | **AND-03**: start the API and the emulator (the one case where two things run together), install the APK on the emulator and smoke-test sign-in → browse → book against the local API. Record as T-12 in `DEVELOPMENT-LOGS/TESTING_LOG.md` |
| **Waiting on the owner** | DOC-04 (sign in to GitHub so `main` can be pushed) · credentials (Razorpay, MSG91 + DLT, Resend, Firebase, new Gemini key) · legal/tax answers (OPS-01, OPS-02) |

## Done and verified

- **Central API** (`backend/`): 50/50 integration tests on real PostgreSQL (T-09)
- **Pricing pipeline** (`services/pricing/`): 5/5 tests; correctly inactive until real history exists (T-09)
- **Android app code** passes type-check, lint, 12/12 unit tests and expo-doctor 20/20 (T-08)
- **Website** moved to `PARADISE-WEB/` with identical build output and browser results (T-05–T-07)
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

Only one heavy task runs at a time (owner's laptop overheats). At 21:45 IST nothing heavy is running.

| Service | State | Start it with (only when the step needs it) |
|---|---|---|
| APK build (Gradle) | finished 21:39 | `cd PARADISE-ANDROID/android && ./gradlew assembleRelease --max-workers=2` |
| Central API (:4000) | stopped | `cd backend && npm run dev` (needed for AND-03) |
| Website (:3000) | stopped | `cd PARADISE-WEB && npm run dev` |
| Legacy prototype server (:5000) | stopped | `cd legacy/prototype-server && npm start` |
| Android emulator | stopped | start only when the APK is ready |
| PostgreSQL 17 | running (idle, light) | Homebrew service |

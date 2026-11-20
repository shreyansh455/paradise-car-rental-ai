# Current status

> **Updated:** 20 Nov 2026, 22:30 IST, session S-06

## Right now

| | |
|---|---|
| **Active project** | **ALL: UI/UX redesign** (website + Android), plan in [UI_PLAN.md](UI_PLAN.md) |
| **Task in progress** | **U-01**: the owner reviews the design direction preview (`PROJECT-DOCUMENTATION/design-preview/index.html`). Website UI audited (7 pages, desktop + phone); the design system is drafted in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). No app or website code changed yet |
| **Last modification** | Added UI_PLAN.md and DESIGN_SYSTEM.md. Before that: release APK built (AND-02) and the restructure committed to local `main`, which is not on GitHub yet (DOC-04) |
| **Next task** | After approval: **U-02**, website design tokens + build-time Tailwind. Then U-03 to U-05 (website), then U-06 to U-08 (Android on the emulator, which also covers AND-03) |
| **Waiting on the owner** | **U-01** (approve the direction) · **D-015** (the website's invented rewards/tier/rating figures) · DOC-04 (GitHub sign-in) · car photos (U-09) · credentials · OPS-01/02 |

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

Only one heavy task runs at a time (owner's laptop overheats). At 22:30 IST only the website dev server (light) is running.

| Service | State | Start it with (only when the step needs it) |
|---|---|---|
| APK build (Gradle) | finished 21:39 | `cd PARADISE-ANDROID/android && ./gradlew assembleRelease --max-workers=2` |
| Central API (:4000) | stopped | `cd backend && npm run dev` (needed for AND-03) |
| Website (:3000) | **running** (owner viewing it) | `cd PARADISE-WEB && npm run dev` |
| Legacy prototype server (:5000) | stopped | `cd legacy/prototype-server && npm start` |
| Android emulator | stopped | start only when the APK is ready |
| PostgreSQL 17 | running (idle, light) | Homebrew service |

# Session log

One entry per development session, **newest at the bottom**. Before starting work, read the last entry here together with `PROJECT-DOCUMENTATION/CURRENT_STATUS.md` and `TASK_TRACKER.md`.

Entry template:

```
## S-NN · YYYY-MM-DD HH:MM–HH:MM IST · PROJECT(S)
Task / Files / Changes / Errors found and fixed / Tests and results / Pending / Next task
```

---

## S-01 to S-04 · 2026-11-20 (written afterwards, from the conversation record)

| Session | Project | Work |
|---|---|---|
| S-01 | WEB | Connected the GitHub repo; ran the website (Vite, port 3000) and prototype server (port 5000); fixed the prototype server's TypeScript import (BUG-011) |
| S-02 | ANDROID | Capacitor wrapper added; guided Android Studio SDK setup. Wrapper removed in S-03 (D-003) |
| S-03 | ALL | Audit and architecture blueprint; owner chose approval-first booking, PostgreSQL, Expo (D-001–D-003) |
| S-04 | BACKEND, ANDROID, AI | Built `backend/` (API, 50 tests), `mobile/` (Expo app, 28 screens), `services/pricing/`, `shared/`, `docs/`, CI. Bugs BUG-001–BUG-010 found and fixed. Tests T-01–T-04. Release APK build started but not finished |

---

## S-05 · 2026-11-20 19:50–20:30 IST · ALL (restructure) + ANDROID (APK)

**Task.** Split the repository into separate Web and Android projects, keep the backend and AI shared, create the project documentation and development logs, and verify the website in a browser.

**Files moved** (full mapping in `PROJECT-DOCUMENTATION/MIGRATION_PLAN.md`):
- website → `PARADISE-WEB/`
- `mobile/` → `PARADISE-ANDROID/`
- prototype server, `ai_service/` and the `ML` pointer → `legacy/`
- `docs/` → `PROJECT-DOCUMENTATION/guides/`

**Files created:**
- `PROJECT-DOCUMENTATION/`: README, PROJECT_STRUCTURE, WEB_STATUS, ANDROID_STATUS, ARCHITECTURE, TASK_TRACKER, CURRENT_STATUS, DECISION_LOG, CHANGELOG, MIGRATION_PLAN
- `DEVELOPMENT-LOGS/`: SESSION_LOG, DEVELOPMENT_HISTORY, BUG_LOG, TESTING_LOG
- `legacy/prototype-server/package.json`, `legacy/README.md`, `PARADISE-WEB/README.md`, `PARADISE-ANDROID/README.md`, root `CLAUDE.md`

**Files modified:**
- root `README.md`
- `.github/workflows/ci.yml` (new paths, added web build job, test time zone)
- `PARADISE-WEB/package.json` (removed the dangling `server` script)
- guides (paths, website section)
- `backend/src/lib/settings.ts` (comment)
- `PARADISE-ANDROID/src/__tests__/*.test.ts` (BUG-012)

**Changes completed:**
- Backup archive created beside the repository.
- Moves done with `git mv` / `mv`; nothing deleted, nothing committed.
- Dev servers restarted from the new folders.
- `android/` regenerated for the new path.

**Errors found and fixed:**
- BUG-012: Android test files failed type-checking under TS 6.
- BUG-018: my browser-test script left headless Chrome running.
- BUG-019: idle emulator. BUG-018 and BUG-019 together overheated the laptop; both processes stopped.
- BUG-020: the APK build failed when the internet/DNS dropped. Re-run with `--max-workers=2`.

**Errors found, still open:** BUG-013 (tablet overflow), BUG-014 (phone menu overlap) and BUG-015 (403 photo). All three already existed and were not changed (no unrelated work in this task).

**Tests:**
- T-05/T-06: browser before and after, identical, 9/10.
- T-07: build hash identical.
- T-08: Android checks pass.
- T-09: API 50/50, pricing 5/5.
- T-10: legacy server runs.
- The MCP Chrome tools were not available; headless Chrome over DevTools was used instead (DOC-03).

**Pending:**
- AND-02: done. APK built (T-11b) after the first attempt failed on a network drop (T-11).
- AND-03: emulator smoke test.
- DOC-02: done. The owner approved; committed `a6f615a` on branch `restructure-web-android-backend`.
- DOC-04: the owner approved. `main` fast-forwarded locally; push failed because GitHub authentication on this Mac is invalid. Needs the owner to sign in.

**Exact next task:** when the Gradle build ends, check `PARADISE-ANDROID/android/app/build/outputs/apk/release/app-release.apk`. Then:
1. Boot the emulator.
2. `adb install -r` the APK.
3. Sign in with an OTP from the API terminal.
4. Browse, open a car, submit a booking.
5. Record the result as T-12 and update AND-02 and AND-03.

---

## S-06 · 2026-11-20 21:50–22:30 IST · ALL (UI/UX redesign: inspection and plan)

**Task.** The owner's brief: a premium, iOS-inspired UI for the website and the Android app. The routine was followed: read CURRENT_STATUS, the last session and the tracker first. The active task AND-03 was paused and is now covered by U-06.

**Files created:**
- `PROJECT-DOCUMENTATION/UI_PLAN.md`
- `PROJECT-DOCUMENTATION/DESIGN_SYSTEM.md`
- the design preview canvas (private claude.ai artifact, 7 boards: system sheet, 2 web pages, 4 app screens)

**Files modified:** TASK_TRACKER (U-01 to U-09), CURRENT_STATUS, DECISION_LOG (D-015, D-016), TESTING_LOG (T-12), docs README, CHANGELOG, PROJECT_STRUCTURE.

**Code changes:** none. Approval of the direction comes first, because it changes the look of 36 screens.

**Also this session:**
- Gave the owner the APK. Copied to `~/Desktop/Paradise-1.0.0-test.apk`. Note: the Mac's address changed to 10.128.133.13, so that APK (built for 192.168.29.153) only works on the earlier Wi-Fi.
- Started the website for the owner at http://localhost:3000 (LAN http://10.128.133.13:3000).

**Errors found:** none new. The design problems are listed in UI_PLAN §1.

**Tests:** T-12, the UI tour of 7 pages × 2 widths. Everything renders, with no exceptions.

**Pending:**
- U-01: owner approval.
- D-015: the invented figures.
- DOC-04: GitHub sign-in.
- U-09: photos.

**Exact next task:** once U-01 is approved, start **U-02**:
1. Add `@tailwindcss/vite` to `PARADISE-WEB`.
2. Move the CDN Tailwind config and the `index.html` CSS variables into a stylesheet with the DESIGN_SYSTEM tokens.
3. Build, then run the browser test at 390, 820 and 1440 px.

**S-06 continued (22:30–23:10 IST).**
- The owner rejected the v1 preview ("very bad and very basic"). Rebuilt it as v2 in `PROJECT-DOCUMENTATION/design-preview/index.html`.
- The 14 fleet photos were checked: 12 load, while Scorpio S11 and Thar Roxx return 404. Ertiga could not be decoded and Hyryder is a showroom photo, so 10 studio shots are used.
- Free-licence Unsplash photos are used for the hero (night drive) and the app onboarding (open road). Luxury-brand car photos were rejected as misleading.
- Verified in headless Chrome in both themes. Fixes made: the dark-background XUV photo now uses cover, the spec line wrapped, the FAQ boxes stretched, the spotlight scale was adjusted, and the apostrophe was fixed.

**Exact next task:** unchanged. Wait for U-01 approval of v2, then U-02.

---

## S-07 · 2026-11-21 11:30–12:40 IST · BACKEND + WEB (sign-in options and backend)

**Task.** The owner asked (in Hindi): "Sign in options and backend banao achhe se". The owner chose all four methods: phone OTP, Google, email + password and email OTP. The routine was followed (status, last session and tracker read first).

**Files created:**
- `backend/src/integrations/google.ts`
- `backend/src/db/migrations/002_google_sign_in.sql`
- `backend/test/fake-google.ts`
- `backend/test/signin.test.ts`
- `PARADISE-WEB/src/services/auth.ts`
- `PARADISE-WEB/e2e/` (2 browser tests + README)

**Files modified:**
- Backend: `config.ts`, `app.ts` (CORS credentials), `modules/auth/routes.ts`, `modules/users/routes.ts`, `modules/users/repo.ts`, `modules/vehicles/routes.ts` (config sign-in options), `.env.example`, `.env` (CORS LAN origin)
- `shared/api-types.ts`
- Website: `PARADISE-WEB/src/pages/Auth.tsx` (rewritten), `App.tsx` (session restore and sign-out; assistant hidden on sign-in), `services/api.ts` (old sign-in removed)
- Android: `PARADISE-ANDROID/src/auth/session.ts` (optional refresh token)
- Docs: TASK_TRACKER, CURRENT_STATUS, DECISION_LOG (D-017 to D-019), CHANGELOG, BUG_LOG (BUG-021 to BUG-023), TESTING_LOG (T-13 to T-15), WEB_STATUS, guides SECURITY and OPERATIONS

**Changes completed:**
- Google sign-in: token verified with jose, safe linking, connect and disconnect.
- Website cookie sessions.
- Real website sign-in for every method.
- Dev DB migrated (002).

**Errors found and fixed:**
- Critical website backdoors (demo_pass, admin-by-email), BUG-021 and BUG-022.
- The assistant button overlapped the sign-in page on phones (BUG-023).
- Test typing issues.

**Tests:**
- API 64/64.
- Android tsc and Jest 12/12.
- Website sign-in E2E: 20/20 desktop flows and 2/2 phone layout.
- Website build OK. The only TS error is the old one in Admin.tsx.
- Google button not testable without real client ids.

**Pending:**
- AUTH-03 (Android: email OTP + Google)
- AUTH-04 (owner: Google client ids)
- U-01, D-015, DOC-04

**Exact next task:** AUTH-03.
1. In `PARADISE-ANDROID/src/app/(auth)/email.tsx`, add "Email me a code" using `/v1/auth/otp/request` with channel EMAIL and purpose LOGIN.
2. Add a Google button on `sign-in.tsx`, shown only when `/v1/config` `signIn.google.androidClientId` is set. This needs a Google sign-in library: decide between expo-auth-session and @react-native-google-signin before adding it.


## S-08 · 21 Nov 2026 (IST) · Design: footer in preview v2

**Project:** design (U-01, preview v2)

**Task:** the owner sent a screenshot of the live site footer and asked to add it to the new design.

**Files changed:**
- `PROJECT-DOCUMENTATION/design-preview/index.html`

**Done:**
- Replaced the one-line footer with a full footer in the v2 style:
  - brand and Instagram
  - Rent: browse cars, how booking works, cities, the app
  - Help: questions, rental rules, terms, privacy
  - Call or visit: both phone numbers (tap to call), the email, the Bhilai shop address and the Google Maps link
- The old jargon headings and links were rewritten in plain words ("Location Signal" → "Call or visit", "Browse Arsenal" → "Browse cars").
- Left out:
  - the Twitter and Facebook icons, which link to "#" on the live site
  - the "Signal Active" badge

**Tests:** T-16 (desktop and phone: renders, no sideways scroll, no exceptions).

**Open question for the owner:** is `mission@paradise.com` really the business email? `paradise.com` is probably not Paradise's domain.

**Pending:** U-01 approval of v2. Once it is approved, the live `PARADISE-WEB/src/components/Footer.tsx` is rebuilt to match. Also pending: AUTH-03, AUTH-04, D-015, DOC-04.

**Exact next task:** AUTH-03 (see S-07), unless the owner gives design feedback first.


## S-09 · 21 Nov 2026 12:20–12:55 (IST) · ANDROID: run the app on the emulator, update Android Studio

**Done:**
- `PARADISE-ANDROID/.env.local` (gitignored) sets `EXPO_PUBLIC_API_URL=http://localhost:4000`. The device or emulator reaches the Mac through `adb reverse`, so a Wi-Fi address change no longer matters.
- Debug build for arm64 only, installed on the Pixel_9_Pro emulator. Metro is running. The app opens and Home loads from the API (T-17).
- Android Studio updated from 2024.3 to 2026.2.2 (Homebrew cask `android-studio`, which replaced the old app). Settings, SDK and AVDs are kept in their own folders and are unaffected.

**Not changed:** no source code.

**Pending:** same as S-08 (U-01, AUTH-03, AUTH-04, D-015, DOC-04).

**Exact next task:** AUTH-03, unless the owner gives design feedback first.

**S-09 addendum (13:05 IST):**
- **Error:** Android Studio 2026.2 Gradle sync failed with "A problem occurred starting process 'command node'" / "Exec failed, error: 2".
- **Cause:** node comes from nvm, which only the terminal loads, so Android Studio opened from the Dock can't see it. `settings.gradle` and `app/build.gradle` call `node`.
- **Fix:** quit Android Studio, stop the Gradle daemons, and relaunch it from a terminal (`"/Applications/Android Studio.app/Contents/MacOS/studio" PARADISE-ANDROID/android`).
- **Result:** sync started at 12:57 and finished at 13:00 with no error (Android Studio log).
- A permanent fix (a login item that sets PATH for apps opened from the Dock) was not applied. It needs the owner's approval.


## S-10 · 21 Nov 2026 14:55–15:15 (IST) · ANDROID: UI and motion, phase 1 (U-07)

**Owner request:** "a very beautiful and very smooth UI; search the latest effects on the internet; implement the best UI and animations". Replies are in English from now on.

**Research findings:**
- Reanimated 4: CSS transitions for state changes, shared values for gesture- and scroll-driven motion.
- Shared element transitions are only stable from 4.8; the app has 4.7.1, so they were skipped.
- `expo-blur` on Android needs `BlurTargetView` and a native rebuild, and is slow on Android ≤ 11. So phase 1 uses solid glass without real blur.
- Material 3 Expressive favours physics springs.

**Files:**
- New:
  - `src/lib/motion.ts`
  - `src/components/PressableScale.tsx`
  - `src/components/FloatingTabBar.tsx`
  - `src/components/ParallaxCarousel.tsx`
- Changed:
  - `src/theme/tokens.ts`
  - `src/components/Button.tsx`
  - `src/components/Surface.tsx`
  - `src/components/Feedback.tsx`
  - `src/components/VehicleCard.tsx`
  - `src/app/(tabs)/_layout.tsx`
  - `src/app/(tabs)/index.tsx`
  - `src/app/vehicle/[id].tsx`
  - `src/app/onboarding.tsx`

**Tests:** T-19.

**Disk and devices:**
- Disk cleaned with the owner's approval, from 0 to 17 GB free.
- Emulator dropped: it was SIGKILLed on this 8 GB Mac. Testing is now on the owner's Pixel 4a over Wi-Fi; the phone had been in Safe mode and was restarted.

**Pending:**
- Verify the scroll and swipe animations once the phone has no picture-in-picture window.
- U-08: booking as a bottom sheet, trip timeline, booking pass, payment block.
- Optional: real blur (`expo-blur` + rebuild).
- Explore, Trips, Profile and sign-in screens: entering motion.
- No commit yet; the owner has not asked for one.

**Exact next task:** owner feedback on the new look on the phone, then U-08.


## S-11 · 21 Nov 2026 15:15–15:35 (IST) · ANDROID: iOS-style glass UI (U-07)

**Owner request:** "ios type Glass ui and refined smooth beautiful attractive ui".

**Done:**
- Added `expo-blur` (D-020).
- New components: `Glass`, `GlassTarget`, `SegmentedControl`.
- The tab bar now floats on real glass above the screens; the navigator hands its state to it through `TabBarBridge`.
- Car detail: the bars and buttons are glass, with a bottom fade.
- Bottom space reserved on all tab screens, including the Assistant composer.
- Design system updated with the glass material and motion tokens.
- One native rebuild, installed on the phone.

**Fixed along the way:** the first Prettier run used default settings (double quotes, 80 columns). Lightly edited files were restored from git and re-edited. Heavily reworked files are formatted with `--single-quote --print-width 200`, which matches the existing style.

**Tests:** T-20.

**Pending:**
- The owner's feedback on smoothness on the Pixel 4a.
- U-08: booking sheet, trip timeline, booking pass.
- No commit yet.

**Exact next task:** act on the owner's feedback, then U-08.


## S-12 · 21 Nov 2026 15:35–16:05 (IST) · BACKEND + ANDROID: temporary OTP sign-in (customer / admin)

**Owner request:** fix sign-in, and add a temporary OTP so the owner can sign in now, with options for admin and customer.

**Root cause:** no SMS provider is set up, so the API only prints codes to the Mac's log. The owner requested codes on the phone twice (14:57) and could never enter one.

**Done:**
- **API, development only** (`config.devSignIn` = not production and SMS printed to the console; production refuses to start with it):
  - `OtpChallenge.devCode` is returned with the code.
  - `PublicConfig.devSignIn` lists the test numbers.
  - Per-number code limit raised to 30 per hour in development.
  - `src/lib/dev-accounts.ts`; the seed creates the test customer and test admin.
- **App:**
  - "Test sign-in" panel (development builds only, and only when the API is a development API): Customer and Admin. Admin lands in the Staff console.
  - The Verify screen fills in the development code for any number.
- **Shared types:** `devCode`, `devSignIn`.

**Files:**
- `backend/src/config.ts`
- `backend/src/modules/auth/otp.ts`
- `backend/src/modules/vehicles/routes.ts`
- `backend/src/db/seed.ts`
- `backend/src/lib/dev-accounts.ts` (new)
- `backend/test/signin.test.ts`
- `shared/api-types.ts`
- `PARADISE-ANDROID/src/app/(auth)/sign-in.tsx`
- `PARADISE-ANDROID/src/app/(auth)/verify.tsx`

**Tests:** T-21.

**Security notes:**
- A development API hands out codes, including the test admin's, to anyone who can reach it. Keep it on the local network only.
- A production or release build never shows the panel: `__DEV__` is false there, and a production API sends `devSignIn: null` and no `devCode`.

**Pending:**
- The website could show `devCode` the same way (not done).
- Real SMS needs MSG91 + DLT (owner).
- U-08.
- No commit yet.


## S-13 · 21 Nov 2026 16:10–16:35 (IST) · ANDROID: document upload "offline" error (BUG-024)

- **Owner report:** uploading Aadhaar showed "you are offline".
- **Root cause:** Expo's replacement `fetch` rejects React Native `{ uri }` file parts.
- **Fix:** uploads now go through `XMLHttpRequest`. The error message is honest, and development builds log the real cause.
- **File:** `PARADISE-ANDROID/src/api/client.ts`
- **Test:** T-22. Verified on the phone.
- **Leftovers (dev database only):** Test Customer now has two pending sample documents (Aadhaar front and back).
- **Next:** owner feedback; U-08. No commit yet.


## S-14 · 21 Nov 2026 16:35–17:15 (IST) · BACKEND + ANDROID: separate staff sign-in (D-021)

**Done:**
- API: `POST /v1/auth/staff/login`, with staff accounts refused on the customer routes.
- The dev test admin (phone only, no password) is retired from `DEV_TEST_ACCOUNTS` and `/v1/config`. Its database row stays but can no longer sign in.
- App: new `(auth)/staff-sign-in.tsx`; the visible "Test sign-in" panel is removed; press and hold the wordmark to reach staff sign-in. The development code is still filled in automatically for customers.

**Tests:** T-23.

**Files:**
- `backend/src/modules/auth/routes.ts`
- `backend/src/lib/dev-accounts.ts`
- `backend/src/db/seed.ts`
- `backend/src/modules/vehicles/routes.ts`
- `backend/test/signin.test.ts`
- `shared/api-types.ts`
- `PARADISE-ANDROID/src/app/(auth)/sign-in.tsx`
- `PARADISE-ANDROID/src/app/(auth)/staff-sign-in.tsx` (new)

**Pending:**
- Staff sign-in for the website.
- A way for an admin to create staff accounts and passwords in the app (the API has user management; no UI yet).
- A real production admin password (set when deploying).
- No commit yet.


## S-15 · 21 Nov 2026 17:15–18:20 (IST) · BACKEND + ANDROID: admin app with fleet management (D-022)

**Backend:**
- Migration `003_fleet.sql` and the new `modules/staff/fleet.ts`.
- New routes: `GET /v1/staff/fleet`, `GET /v1/staff/units/:id`, `PATCH /v1/staff/units/:id`, `POST /v1/staff/units/:id/services`, `GET /v1/staff/reports/revenue`.
- Handover and return now require an odometer reading; handover also takes "driven by".
- `StaffBooking` gains `unitId` and `handover`.

**Shared types:** `BookingHandover`, `FleetUnit`, `FleetUnitDetail`, `UnitBookingHistory`, `UnitService`, `UnitMonth`, `RevenueReport`.

**App:**
- New admin area `src/app/admin/`:
  - `_layout` (staff-only guard);
  - tabs: Today, Bookings, Fleet, Revenue, More;
  - `car/[id]`: stats, service card, trips / by month / services, plus "Record a service" and "Edit car" sheets.
- New components: `Sheet`, `ServiceBar`; new helpers in `lib/fleet.ts`.
- Booking screen: handover sheet (odometer + driver), return sheet (odometer, live "km driven"), and a "Car & km" section linking to the car's history.
- `FloatingTabBar` takes `barId` and icons, so the customer and admin bars don't clash.
- Staff sign-in and the customer tabs now route staff to `/admin`.

**Tests:** T-24.

**Pending:**
- Visual check on the phone (wireless debugging dropped).
- Pickers instead of typed dates in the service sheet.
- Admin management of staff accounts.
- No commit yet.

**Exact next task:** reconnect the phone and screenshot every admin screen; fix anything that looks off.


## S-16 · 21 Nov 2026 17:20–17:50 (IST) · BACKEND + ANDROID + WEB: secure admin system, fleet finance, web admin, assistant (D-023)

**Owner request:**
- Secure separate admin login.
- Fleet finance dashboard and km tracking with photos.
- Profit analytics and service management.
- Premium iOS-inspired admin UI with a Siri-inspired assistant.
- Same data on web and Android.

**Backend:**
- **Migration** `004_admin_security_finance.sql`, additive:
  - lockout and must-change columns on users;
  - branch and next-due fields on cars;
  - full service records;
  - new tables `vehicle_expenses`, `odometer_readings` (permanent, backfilled) and `booking_photos`;
  - `refunds.purpose`;
  - protective triggers.
- **New code:**
  - `src/cli/admin.ts` (`npm run admin`);
  - `modules/staff/analytics.ts` and `assistant.ts`;
  - `fleet.ts` rewritten with the earned-revenue and costs rules.
- **Hardening:** Argon2id hashing, staff session lifetime, the `staffOnly` guard, and the web-admin cookie.
- **New routes:**
  - photos, odometer correction, services, expenses, receipts, void;
  - `GET /v1/staff/services` and `GET /v1/staff/analytics`;
  - `POST /v1/staff/assistant`.
- `@types/node` updated to 24; the engine now needs Node 24.7+.

**Android:**
- Admin theme, and a forced set-password screen.
- Today dashboard and Insights tab rewritten. Car profile with 5 history tabs and service, expense, maintenance, void and edit sheets.
- Services screen and assistant screen (orb, waveform, voice).
- Booking screen: condition photos, unusual-reading confirmation, admin corrections, reading history.
- **Packages and native config:**
  - New: `expo-speech` and `expo-speech-recognition`.
  - Microphone permission enabled.
  - `android/` regenerated with prebuild, and a new debug APK installed on the Pixel 4a.

**Web:** new `PARADISE-WEB/admin/` panel, built by a parallel agent. Only `vite.config.ts` was changed in the existing site.

**Super Admin:**
- `owner@paradise.local`, created with the setup command (one-time file `~/paradise-admin-login.txt`).
- At the owner's request, then changed through the API to a simple development password (told to the owner directly). It must be replaced before launch.
- The old dev admin `admin@paradise.local` is still active. Blocking it was refused by the safety check without explicit owner approval.

**Tests:**
- T-25: API 96/96.
- T-26: dev e2e 16/17; the one miss was an OTP cooldown in the test.
- T-27: app checks and the dashboard on the phone.
- T-28: web 38/38.

**Bugs:** BUG-025 (fixed). The assistant's "1 bookings" plural (fixed).

**Pending:**
- Phone check of every admin screen, plus voice on the new build. The phone went to sleep during the check.
- Owner decision on blocking `admin@paradise.local`.
- Commit (owner approval).

**Exact next task:** unlock the phone, open Paradise, sign in as `owner@paradise.local`, screenshot every admin screen, and test the mic in the assistant.

## S-17 · 21 Nov 2026 18:00–21:58 (IST) · BACKEND + ANDROID + WEB: smoothness, weekend offer, beams, assistant changes, foldables, walk-in booking

**Tasks:**
- Smoother UI and sign-in/sign-up fixes (BUG-026..028).
- Weekend offer (D-024).
- Border beam on web and Android (D-025).
- Gesture trial (T-34).
- Admin sign-in on the phone (BUG-029).
- Assistant changes by voice or text (D-026).
- Foldables (T-37).
- **Walk-in booking (ADMIN-09, BUG-030):** done last.

**Files (last task):**
- `backend/src/modules/staff/routes.ts`: `POST /v1/staff/bookings/:id/documents`.
- `backend/test/admin-fleet.test.ts`: new test.
- `PARADISE-ANDROID/src/api/hooks.ts`: `useUploadBookingDocument`, `useTripQuote`.
- `PARADISE-ANDROID/src/app/staff/new.tsx`: rewritten.
- `PARADISE-ANDROID/src/app/staff/booking/[id].tsx`: `AddDocuments`.

**Changes (walk-in):**
- **Cars:** every car loads (it was 12 of 14). Large car cards, search, availability per date and city, collapse after choosing.
- **Layout:** numbered step cards (Car, Trip, Customer, Documents, Payment) with ticks, and large channel buttons.
- **Documents:** 4 photo slots (camera or gallery, Remove/Retake), uploaded after create. For walk-ins they are recorded as verified by the staff member, and every upload is audited. Missing required photos prompt "Create anyway?". The booking page can add missing documents later.
- **Footer:** live total via `/v1/quotes`.

**Tests:**
- API 104/104.
- App: tsc, lint and jest 17/17.
- Phone screenshots (T-38).

**Pending:**
- A real walk-in create and upload on the phone; the owner was using the phone at the time.
- The new hint text needs an app reload to show.
- Owner decision on blocking `admin@paradise.local`.
- Commit, with owner approval.
- Older backlog: WEB-03, DOC-04, AUTH-03/04, real SMS, production admin via the CLI, removing BOOTSTRAP_ADMIN_PASSWORD.

**Exact next task:** reload the app and create one walk-in booking with licence photos. Confirm the photos appear on the booking page, then cancel that booking.

### S-17 addendum · 21 Nov 2026 22:10 (IST) · BACKEND + ANDROID: payment options

**Request:** "enable payment option upi/cards/bank".

**Done:**
- `BANK_TRANSFER` counter payment method:
  - `shared/api-types.ts`: `OfflinePaymentMethod`;
  - `staff/routes.ts`: enum;
  - `lib/format.ts`: `offlineMethodLabel`, used in `bookings/view.ts` and `invoice.ts`;
  - app `staff/new.tsx`: "Bank transfer" chip with a UTR field.
- Test added; API 105/105 (T-39).

**Found:** online UPI/cards/net banking is already built (Razorpay Checkout, native module in the APK). It is off only because no Razorpay keys are set.

**Exact next task:** the owner puts Razorpay test keys in `backend/.env` and restarts the API. Then pay a test booking in the app with a Razorpay test UPI ID or card.

### S-17 addendum 2 · 21 Nov 2026 22:40 (IST) · BACKEND + ANDROID: temporary test checkout (D-027)

**Request:** "just give me temporary option for payment and fake qr for upi".

**Files:**
- **Backend:**
  - `backend/src/db/migrations/006_demo_payments.sql`;
  - `config.ts`: `DEMO_PAYMENTS`, `demoPayments`, production refusal;
  - `payments/service.ts`: `payDemo`, DEMO refunds;
  - `bookings/routes.ts`: `POST /v1/bookings/:id/demo-payment`;
  - `bookings/view.ts`: `canPay` and label; `invoice.ts`; `lib/format.ts`: `demoMethodLabel`;
  - `vehicles/routes.ts`: config.
- **Shared:** `shared/api-types.ts`: `PublicConfig.demoPayments`.
- **Android:** `PARADISE-ANDROID/src/components/TestCheckout.tsx` (new); `api/hooks.ts`: `useDemoPayment`; `app/booking/[id].tsx`.
- **Tests:** `backend/test/demo-payments.test.ts` (new).
- **Env:** `backend/.env` gains `DEMO_PAYMENTS=true` (local only); `.env.example` has `DEMO_PAYMENTS=false`.

**Tests:** T-40. API 108/108; app tsc, lint and jest 17/17; bundle builds. The API was restarted (new background task).

**Exact next task:** the owner signs in as a customer, books a car, approves it as admin, then pays with the test UPI QR (and tries a simulated failure).

### S-17 addendum 3 · 21 Nov 2026 23:05 (IST) · ANDROID + WEB: logo, glass tab bar, booking pass

**Requests:**
- Use the logo as the app icon and wherever suitable.
- Make the tab bar glassmorphic with better switches and transitions.
- Add the "Parallax ticket" component where suitable.

**Files:**
- **Brand:** `brand/` (source artwork, `make_brand.py`, README).
- **Android assets:** `PARADISE-ANDROID/assets/*` (icon, adaptive icon, splash, favicon, `brand/logo-mark.png`, `brand/glare.png`).
- **App config:** `app.config.ts` (splash `imageWidth`; the RECORD_AUDIO block removed).
- **Android code:**
  - new: `components/BrandLogo.tsx`, `components/BookingPass.tsx`;
  - changed: `FloatingTabBar.tsx`, `Glass.tsx`, `lib/motion.ts` (`tabTransition`), both tab layouts, `booking/[id].tsx`, `sign-in.tsx`, `staff-sign-in.tsx`, `LockScreen.tsx`.
- **Web:**
  - assets: `PARADISE-WEB/public/brand/*`;
  - pages: `index.html`, `admin/index.html`, `manifest.json`;
  - components: `Navbar.tsx`, `Footer.tsx`, admin `App.tsx`, `SignIn.tsx`, `admin.css`.

**Native:** `expo prebuild` (clean) and a new debug APK, installed.

**Tests:** T-41. BUG-031 found and fixed.

**Pending:**
- One more native build so the new splash crop shows.
- An on-phone check of the booking-pass flip and drag on a real confirmed booking (book, approve, then pay in test mode).

**Exact next task:** the owner makes a test booking and pays in test mode, then opens the booking to see the pass.

### S-17 addendum 4 · 21 Nov 2026 23:30 (IST) · ANDROID + WEB: OTP code component

**Request:** add the "OTP code" motion component where suitable.

**Files:**
- **App:** `PARADISE-ANDROID/src/components/OtpInput.tsx` (rewritten, same props plus `status`); `app/(auth)/verify.tsx` (checking/verified/error states, 0.75 s "Verified" before continuing).
- **Website:**
  - `PARADISE-WEB/src/components/OtpCode.tsx` (new);
  - `src/pages/Auth.tsx`: the old `CodeInput` replaced, and a full code now submits on its own for sign-in and sign-up;
  - tests: `e2e/otp-code.e2e.mjs` (new), and `e2e/signin*.e2e.mjs` (code helper updated).

**Tests:** T-42. Web 10/10 and 20/20; app checks pass.

**Pending:** a phone check of the app code screen (sign out, then sign in with a phone number).

### S-17 addendum 5 · 21 Nov 2026 23:45 (IST) · ANDROID: slide to pay

**Request:** "Slide to confirm" (Kokonut UI), used for payment.

**Files:**
- `PARADISE-ANDROID/src/components/SlideToConfirm.tsx` (new; MIT credit in the file);
- `components/TestCheckout.tsx`: `payBySlide`;
- `app/booking/[id].tsx`: `pay()` now rejects on cancel or failure; the NextStep pay button became the slide.

**Note:** the project is React Native, not Tailwind, so the shadcn install doesn't apply. It was rebuilt with Reanimated and Gesture Handler. The website has no payment step yet (WEB-02).

**Tests:** T-43. Three bugs were found on the phone and fixed.

**Pending:** a real payment run with an approved booking: book, approve, then slide to pay in test mode.

### S-17 addendum 6 · 21 Nov 2026 23:58 (IST) · ANDROID: springy sign-in field, "+91" alignment, land on Home, contact card, loading → success

**Requests:**
- The springy input on the login page, and fix the phone number alignment.
- Add the footer details to the home page, and land on Home after sign-in or sign-up.
- The "Loading to success" animation on the booking request.

**Files:**
- **New components:** `components/SpringyInput.tsx`, `components/LoadingSuccessButton.tsx`, `components/ContactCard.tsx`.
- **Shared field:** `components/Input.tsx` (prefix alignment).
- **Auth:** `auth/flow.ts` (`leaveSignIn`); `app/(auth)/sign-in.tsx`, `complete-profile.tsx`.
- **Screens:** `app/(tabs)/index.tsx`, `app/book/[vehicleId].tsx`.

**Tests:** T-44; bug BUG-032.

**Pending:**
- A real booking request from the phone.
- Redeploying the website on the owner's server (it runs an old build).
- The springy field on the website, if wanted.

### S-17 addendum 7 · 22 Nov 2026 01:20 (IST) · ANDROID: app opening fixed, pull to refresh

**Requests:**
- "app open nhii hora" and "website also not working".
- The "Pull to refresh" motion study. The owner chose all 15 refreshing screens.

**Fixes:**
- **App:** the installed debug build needed Metro. Built a release APK and installed it on the phone (T-45).
- **Servers:** restarted the API (4000) and the website (3000).

**Files:**
- **New:** `PARADISE-ANDROID/src/components/PullToRefresh.tsx`.
- **Changed:** `components/Screen.tsx`, `app/(tabs)/trips.tsx`, `app/(tabs)/explore.tsx`, `app/admin/(tabs)/bookings.tsx`.

**Tests:** T-45 and T-46. The first build's gesture didn't activate; this was fixed and re-tested on the phone.

**Pending:**
- Check pull to refresh on the admin screens with an admin account.
- Move the API to the VPS so the app works away from the laptop, and redeploy the website there.

### S-17 addendum 8 · 22 Nov 2026 02:00 (IST) · ANDROID: fleet film background, payment result, step progress, notifications

**Requests:**
- The owner's GIF as the background of login/sign-up, Home and Profile.
- A big success/failure payment animation, with success going to Trips plus vibration.
- The "Step progress" component (the owner chose the booking steps).
- Notifications: banners inside and outside the app.

**Files:**
- **New:**
  - components: `DriveBackdrop.tsx`, `PaymentResult.tsx`, `StepProgress.tsx`, `NotificationBanner.tsx`;
  - assets: `assets/brand/drive-loop.mp4` and `drive-still.jpg`;
  - script: `brand/backdrop/make_backdrop.sh`.
- **Changed:**
  - components: `Screen.tsx`, `PullToRefresh.tsx` (transparent), `SlideToConfirm.tsx` (`feedback` prop), `TestCheckout.tsx`;
  - screens: `app/booking/[id].tsx`, `app/book/[vehicleId].tsx`, `app/_layout.tsx`, auth and tab screens (`backdrop`);
  - `lib/push.ts`, `api/hooks.ts`;
  - `package.json` (expo-video).

**Tests:** T-47 to T-50.

**Pending:**
- The owner sets up Firebase, then rebuild and test notifications with the app closed.
- Re-test the payment success screen going to Trips, and the failure screen.
- Two test notifications ("Test: pickup tomorrow") are in the owner's local inbox.

### S-17 addendum 9 · 22 Nov 2026 03:10 (IST) · ANDROID + WEB: rental pass, admin film, website parity, jank fix, shareable APK

**Requests:**
- Vibration that scales with the slide; less blur; Full motion by default; useful changes in the admin panel; the film in the admin panel.
- The Kokonut "Boarding pass", made for a car booking, after confirmation.
- The same changes on the website, and the video behind the website.
- Fix the admin flicker and jank on the phone and the website.
- An APK that runs on another phone, placed in the project.

**Files:**
- **App:**
  - New: `components/RentalPass.tsx`.
  - Changed: `DriveBackdrop` (shared film, `active`, fade-in), `Screen` (`backdrop="shared"`), both tab layouts, `SlideToConfirm`, `haptics.ts`, `prefs.ts`, `settings.tsx`, `PaymentResult` (title, detail, next), `staff/new.tsx`, the admin tab screens, `staff-sign-in`, `booking/[id].tsx`, and `assets/brand/drive-loop.mp4` (now 30 fps).
- **Website:**
  - New: `src/shared/{DriveBackdrop,StepProgress,PaymentResult,RentalPass,spring}.ts(x)`, `src/admin/NotificationBanner.tsx`, `public/brand/drive-*`, `e2e/backdrop-pass-payment.e2e.mjs`.
  - Changed: `App.tsx`, `Home`, `Auth`, `Dashboard`, `Booking`, `Listings`, `Footer`, `index.html`, `admin/App.tsx`, `admin.css`, `admin/pages/SignIn.tsx`.
- **Repo:** `.gitignore` (`releases/`), `brand/backdrop/make_backdrop.sh`.

**Tests:** T-51 (website e2e 16/16) and T-52 (APK on Wi-Fi; jank measurements); bug BUG-036.

**Pending:**
- The owner checks the rental pass on the phone (it was signed out when I tried).
- The admin tabs measured with an admin sign-in.
- Firebase files from the owner.
- Deploy the API and website to the VPS so the APK works off this Wi-Fi.
- The customer website's bookings still live in the browser (WEB-02).

### S-17 addendum 10 · 22 Nov 2026 10:15 (IST) · ALL: one sign-in page, website on the real API (WEB-02), security audit and fixes

**Requests:**
- Same sign-in concept on the website for the owner and customers; keep the temporary code system.
- Everything the app has on the website too; the background video in the website admin panel, less blur, 60 fps.
- Check everything, very strictly, including security ("no chance of exploitation, especially the website").

**Done:**
- **D-030:** one sign-in page. Customers use a code (shown in test mode). Owner and staff go through "Owner or staff? Sign in here", which opens the admin panel's own sign-in (changed from in-page staff sign-in after BUG-040).
- **WEB-02** (helper agent; reviewed and re-tested by me): cars, the 4-step booking with a server quote and documents, my bookings with the rental pass, test checkout, the payment result, cancel and the customer notification banner, all on the API.
- **Security:** three read-only reviews (API + Android; website part 1; new website code). All findings were verified and fixed: BUG-039 to BUG-044. Production setup guide: `PROJECT-DOCUMENTATION/guides/web-security-headers.md`.
- **Website film:** less blur, 60 fps, and visible in the admin panel (BUG-038).

**Tests:** T-54 to T-58. API 118/118; website sign-in 11/11 and booking flow 41/41; app tsc, lint and jest 25/25. The Android device check is pending the phone unlock.

**Pending:**
- Owner unlocks the phone, then: Wi-Fi data load, malicious-link redirect, staff screenshot block.
- Owner backs up `~/.paradise/paradise-upload.jks` and `~/.gradle/gradle.properties`.
- Owner OK to delete the RETIRED legacy web files (`src/services/api.ts`, `src/services/socket.ts`, `src/pages/Admin.tsx`, `service-worker.js`) and the outdated `e2e/backdrop-pass-payment.e2e.mjs`.
- Deploy the API and website to the VPS with the guide (separate admin host, `ADMIN_ORIGINS`, HTTPS, headers), and build the APK with `APP_ENV=production` and an https API.
- Firebase files; Razorpay keys; decision on the dev admin `admin@paradise.local`.

### S-17 addendum 11 · 22 Nov 2026 12:30 (IST) · WEB + ANDROID: smoothness and card effects, sign-in animations, "Code sent" / "Verified", light mode
**Tasks:** owner requests: optimise smoothness and polish cards (T-60); better sign-in opening animation (T-61); premium, slower "Code sent" and "Verified" moments with haptics (T-62); light mode looks poor (T-63, BUG-045).

**Files (Android):** `src/components/{PressableScale,Surface,VehicleCard,BookingCard,BeamBorder,Glass,AuthHero,DrawnCheck (new),SpringyInput,OtpInput,DriveBackdrop}.tsx`, `src/lib/haptics.ts`, `src/theme/tokens.ts`, `src/app/(auth)/{sign-in,register,verify}.tsx`, `src/app/_layout.tsx`, `assets/brand/soft-glow.png` (new). **Website:** smoothness pass (T-60).

**Done:**
- Touch glow on cards, soft lift shadow in light mode; beam steps at 30 fps; no forced software blur on Android 11.
- Sign-in opens with fade-from-bottom, the logo pops with a one-time gold bloom, content enters in steps.
- "Code sent": a white disc draws its tick, a sheen, a confirm tap; held 1.9 s. "Verified": merge, green, self-drawn tick, ring ripple, a success double pulse; held 1.5 s.
- Light mode: warm palette, lighter film wash, round header glow (no strip), warmer tab bar, solid badges on car photos.

**Tests:** T-60 to T-63 (all pass). APK rebuilt and copied to `releases/`.

**Pending:** the owner checks the Verified moment (needs a sign-out/in), the staff screenshot block and the rental pass on a confirmed booking. Waiting on the owner: commit approval, Firebase files, key backup, legacy deletion OK, VPS for SEC-02, Razorpay keys.

**Next task:** SEC-02 (production on the VPS) once the owner provides the server/domain.

### S-17 addendum 12 · 22 Nov 2026 12:50 (IST) · BACKEND + ANDROID: free test deployment on Render prepared (DEPLOY-01, D-031)
**Task:** owner: deploy free so the app can be sent to others for testing.

**Files:** `render.yaml` (new), `backend/src/integrations/storage.ts`, `backend/src/config.ts`, `backend/src/db/migrations/007_document_blobs.sql` (new), `backend/test/storage-database.test.ts` (new), `PARADISE-ANDROID/src/api/client.ts`, `PARADISE-ANDROID/src/__tests__/client.test.ts`.

**Done:** database document storage for wiped disks; base64 document key; the app waits for a sleeping server; Render blueprint in test mode. Tests: T-64 (API 121/121, app jest 26/26).

**Pending (owner):** approve committing and pushing to GitHub (`shreyansh455/paradise-car-rental-ai`); create a Render account and apply the Blueprint; send the API address.

**Next task:** after the deploy: check `/health`, sign in with the test number, then build the APK with `EXPO_PUBLIC_API_URL=https://<render address>` and `APP_ENV=production`, and copy it to `releases/`.

**Update 13:05 (IST):** the owner noticed GitHub wasn't updating. Cause: this Mac has no GitHub sign-in, so every push failed ("could not read Username"); 13 commits were local only. Scanned the unpushed commits and the pending work for keys, `.env` files and large files (clean), then committed the remaining work as `d1218ef` (with the owner's go-ahead). `main` is 14 commits ahead of GitHub. Waiting for the owner to push (VS Code → Source Control → Sync Changes, which signs in to GitHub).

### S-17 addendum 13 · 22 Nov 2026 (IST) · BACKEND + WEB + ANDROID: Pinpoint GPS fleet tracking, step 1 (GPS-01)
**Task:** owner's spec: live fleet tracking from the Pinpoint GPS trackers in every car, in the web admin and the Android admin, through one backend service. Step 1 is identifying the provider and its official API before building anything.

**Found (web search):** no public Pinpoint API documentation. Two Indian companies use the name: **Pinpoint GPS** by Viaberry Networks Pvt Ltd (fleet app on the App Store, no API mentioned) and **Pin Points**, Ranchi (hardware trackers on IndiaMART; one listing says "API integration", no details). The codebase has no GPS code yet; `vehicle_units.registration_number` exists for the mapping.

**Nothing built** (the spec says to stop and ask when docs/credentials are missing). No private dashboard scraping.

**Next task:** owner identifies the vendor (app/website name, a screenshot of the tracking app, the device label/IMEI) and asks the vendor for API docs and credentials.

### S-17 addendum 14 · 22 Nov 2026 14:40 (IST) · BACKEND + WEB + ANDROID: Live fleet tracking (GPS-01)
**Task:** the owner's Pinpoint GPS spec. The owner said to skip the API part (they have requested it from the vendor) and build the integration.

**Files:**
- Backend: `backend/src/modules/tracking/{normalize,trips,providers,service,routes,poller}.ts`, migration `008_fleet_tracking.sql`, `config.ts` (GPS_* and PINPOINT_*), `app.ts`, `server.ts`, `users/repo.ts` (permissions), `test/tracking.test.ts`, `.env.example`.
- Shared: `shared/api-types.ts`.
- Web: `PARADISE-WEB/src/admin/pages/Tracking.tsx`, `admin.css`, `App.tsx`, `vite.config.ts`, `e2e/live-tracking.e2e.mjs`; `maplibre-gl` 6.16.0.
- Android: `map-src/`, `scripts/build-fleet-map.mjs`, `src/components/fleet-map/`, `src/app/admin/tracking.tsx`, `src/lib/tracking.ts`, `src/api/hooks.ts`, the admin More and Fleet screens, `src/__tests__/tracking.test.ts`; `react-native-webview`, plus `maplibre-gl` and `esbuild` as dev dependencies.
- Other: `render.yaml` (GPS_PROVIDER=simulated); docs `guides/FLEET_TRACKING.md`, `web-security-headers.md`.

**Local:** `backend/.env` now has `GPS_PROVIDER=simulated`; the API was restarted (task bw2yu213m).

**Tests:** T-66 (API 135/135, web e2e 27/27, app 31/31). BUG-047 found and fixed.

**Pending:**
- On-phone check of the Android Live screen: the phone was not reachable over adb. The APK is in `releases/`.
- GPS-02: waiting for the vendor's API.
- Commit approval for this work.

**Next task:** reconnect the phone (wireless debugging), install, sign in as staff, open More → Live fleet tracking, capture screens; then GPS-02 once the vendor replies.

### S-17 addendum 15 · 22 Nov 2026 22:20 (IST) · WEB + ANDROID: Live tab, map types, full-screen map, deep review (GPS-01)
**Tasks (owner):**
1. Put tracking in the bottom bar in place of Insights.
2. Use Mappls with satellite and other types, and improve the page.
3. "Map full screen isn't working."
4. Afterwards, check the maps and location page on the app and the website "extremely and intensely", and improve the UI.

**Files:**
- Web: `PARADISE-WEB/src/admin/pages/Tracking.tsx`, `src/admin/admin.css`, `e2e/live-tracking.e2e.mjs`.
- Android:
  - `src/components/fleet-map/LiveFleet.tsx` (moved from `src/app/admin/tracking.tsx`), `FleetMapView.tsx`, `mapHtml.generated.ts`;
  - `map-src/fleet-map.ts`, `map-src/fleet-map.css`;
  - `src/components/FloatingTabBar.tsx` (`setTabBarHidden`);
  - `src/app/admin/(tabs)/{_layout,live,index,fleet,more}.tsx`, `src/app/admin/insights.tsx` (moved from `(tabs)/revenue.tsx`);
  - `src/store/prefs.ts` (map type), `src/lib/tracking.ts`, `src/api/hooks.ts`, `src/__tests__/tracking.test.ts`, `src/components/Surface.tsx`.
- Docs: TESTING_LOG T-67 and T-68, BUG_LOG BUG-048 to BUG-053, DECISION_LOG D-033, TASK_TRACKER (GPS-01, MAP-01), CHANGELOG, `guides/FLEET_TRACKING.md`.

**Done:**
- Live tab; map types Auto / Dark / Light / Streets.
- **Full-screen map:** there was none. The Android "fit all" frame icon looked like one, so it now has a car icon.
- **Mappls:** the files the owner downloaded (`.a.conf`/`.a.olf`) are for the native SDK only, and are left in Downloads (not in the public repo). The owner chose a web token (D-033, MAP-01).
- **Deep review:** two independent code reviews (web; Android) plus screenshot review. 5 bug groups fixed (BUG-049 to BUG-053) and many UI improvements on both platforms (see CHANGELOG).
- A formatter run with default settings reformatted two Android files. `FloatingTabBar.tsx` was restored from git and the change re-applied; `LiveFleet.tsx` was formatted to the project's style.

**Tests:** T-68: web e2e 52/52; Android map page 9/9; app tsc, lint, jest 32/32; web build.

**Pending:**
- On-phone check: the phone was not reachable over wireless adb. A release APK is being built (`--max-workers=2`).
- MAP-01: the owner's Mappls web token.
- GPS-02: the Pinpoint API.
- Commit approval for GPS-01 rounds 2 and 3, which are uncommitted.

**Next task:** when the phone is back, install the new APK, sign in as staff, and check the Live tab: sheet heights, map buttons, full screen and the car card, back steps, map types, history. Then MAP-01 once the token is in `backend/.env`.

**Update 22:45 (IST):**
- The phone was reconnected and the new APK installed. The Live tab was tested on the phone with a temporary staff account (owner's choice), which was deleted afterwards.
- **BUG-054:** 6 small issues found and fixed; rebuilt and re-checked on the phone (T-69). `releases/Paradise-Car-Rental.apk` is the 22:39 build.
- The owner's customer account is signed out on the phone and needs signing back in.

**Next task:** commit approval; then MAP-01 once the Mappls web token is in `backend/.env`.

**Update 22:55 (IST):** owner approved ("ok dono karo"). Committed and pushed `14bf539` (secret scan clean); GitHub CI green (api, web, android, pricing). MAP-01 still needs the Mappls web token: `backend/.env` has no `MAPPLS_*` entry yet.

**Update 23:15 (IST) · WEB:**
- The owner restarted using the site after I had stopped the dev server (restarted; I'll leave it running).
- The owner reported scroll stutter on the phone, BUG-055. Measured on desktop and on the real phone, causes isolated, fixed (T-70).
- Files: `PARADISE-WEB/src/pages/Home.tsx`, `src/components/Navbar.tsx`, `src/shared/{GoldBeam.tsx,fx.css,motion.ts}`.
- Not committed (waiting for the owner's OK).

**Update 12:10 (IST, 23 Nov) · WEB:**
- Phone audit of the website and admin panel as staff and as admin, BUG-056: the menu could not be closed, Back left the site, many overlaps. Fixed and verified (T-71), including on the Pixel. All website browser suites pass.
- **Files:**
  - `src/shared/history.ts` (new), `src/App.tsx`, `src/components/{Navbar,Footer,NeuralAssistant}.tsx`, `src/pages/{Auth,Listings,CarDetails}.tsx`;
  - `src/admin/{App,ui}.tsx`, `src/admin/assistant/Assistant.tsx`, `src/admin/pages/SignIn.tsx`, `src/admin/admin.css`.
- **Questions for the owner:** the referral section, the "fully insured" claim, the correct second phone number, Studio in the menu.
- **Next:** the owner's new request, an app-like website on phones and tablets (glass bottom bar, sliding animations, slide-to-pay), for both the customer site and the admin panel.
- Not committed.

**Update 19:10 (IST, 23 Nov) · WEB (+ ANDROID one line):**
- The owner answered the content questions (D-034). The owner's request "make the website like the mobile app on phones and tablets, customer and admin" is built and tested (T-72).
- **New files:** `src/shared/mobile.tsx`, `src/components/AppTabBar.tsx`.
- **Changed files:**
  - website: `App.tsx`, `Navbar.tsx`, `Footer.tsx`, `NeuralAssistant.tsx`, `TestCheckout.tsx`, `pages/{Home,Listings,CarDetails,Booking}.tsx`, `shared/fx.css`;
  - admin: `{App,ui}.tsx`, `admin.css`;
  - Android: `ContactCard.tsx`;
  - `design-preview/index.html`.
- Not committed.

**Next:**
- Commit approval (BUG-055, BUG-056, T-72).
- Rebuild the APK for the contact number.
- MAP-01 (Mappls token); GPS-02 (Pinpoint).

### Update 11:25 (IST, 23 Nov) · ENV · BUG-057
- **Problem:** the app said "Couldn't connect to Paradise".
- **Causes:**
  - The disk was full, which crashed PostgreSQL and then the API.
  - CleanMyMac Space Lens deleted `~/Library/Android` (the Android SDK, including adb), which cut the phone's link to the API.
- **Done:**
  - Freed my scratchpad test leftovers; the disk now has 21 GB free.
  - Restarted PostgreSQL (clean recovery) and the API.
  - Installed Google's adb only (the owner's choice).
  - Reconnected the phone (192.168.29.15:38767) and restored `adb reverse`.
  - App verified (T-73).
- **Files:** BUG_LOG, TESTING_LOG, SESSION_LOG. No code changed.

**Next:**
- Reinstall the full Android SDK before the next APK build.
- Commit approval for BUG-055, BUG-056, BUG-057 and T-72.


### Update 11:55 (IST, 23 Nov) · BACKEND · BUG-058 / D-035, and the Android SDK
- **SDK:** the owner asked for "only what is essential". I installed the four parts the last build used: platform android-37.0, build-tools 37.0.0, NDK 27.1.12297006, CMake 3.22.1, plus Google's cmdline-tools to install them. That is 3.1 GB, against about 12 GB before. No emulator or system images. The licences were accepted (the same Google SDK licences).
- **Admin sign-in:** the owner reported that the admin panel opened with no ID or password. The cause was a remembered session (BUG-058). Owner's choices:
  - short sessions: 12 h, and closing the browser signs out (D-035);
  - sign the owner out everywhere: done, 7 sessions.
- **Files:** `backend/src/config.ts`, `backend/src/modules/auth/sessions.ts`, `backend/src/modules/auth/routes.ts`, `backend/test/admin-auth.test.ts`, `PROJECT-DOCUMENTATION/guides/SECURITY.md`, DECISION_LOG, BUG_LOG, TESTING_LOG, CHANGELOG.
- **Tests:** T-74 (135/135, plus the live Chrome check).

**Next:**
- Commit approval for BUG-055 to BUG-058, T-72 and D-035.
- Rebuild the APK for the contact number now that the SDK is back.


### Update 13:50 (IST, 23 Nov) · WEB + BACKEND + ANDROID · BUG-059 to BUG-061, D-036
- **Owner's requests:**
  1. The phone top bar loses its glass.
  2. An extreme security check of the website.
  3. Then: "make the admin/owner sign-in so nobody can hack it". The owner chose two-step sign-in for the owner and all staff.
- **Done:**
  - **BUG-059:** the top bar is frosted glass in both states. Eight more broken colour classes were fixed. Checked in a phone simulation; scrolling is unchanged at 98.5–99.4% smooth (T-75).
  - **T-76:** three parallel reviews (website code, API code, live attacks). No critical issues and no IDOR.
  - **BUG-060:** the customer form leaked whether a staff password was right, and anyone could lock the owner out. Wrong passwords now lock per account and network.
  - **BUG-061:** IPv6 /64 limits, daily caps on sign-in codes, a limit on email changes, no raw errors from the admin assistant, Secure cookies on HTTPS, Vite 6.4.6.
  - **D-036:** two-step sign-in (authenticator code or backup code) on the API, the website admin panel and the Android app.
    - New: migration 009, `lib/totp.ts`, `auth/staff-two-factor.ts`, the CLI command `reset-2fa`.
    - Website: `qrcode` 1.5.4 added.
  - **APK** rebuilt and installed (T-78), which also carries the contact number fix.
- **Tests:**
  - API: 145/145;
  - browser, two-step: 13/13;
  - Android: tsc, lint, jest 32/32;
  - APK build ✅.
- **Files:**
  - backend: `config` unchanged, `lib/http.ts`, `lib/rate-limit.ts`, `lib/totp.ts`, `auth/otp.ts`, `auth/routes.ts`, `auth/staff-two-factor.ts`, `users/repo.ts`, `users/routes.ts`, `assistant/routes.ts`, `staff/assistant.ts`, `cli/admin.ts`, migration 009, and tests;
  - `shared/api-types.ts`;
  - website: `admin/api.ts`, `admin/pages/SignIn.tsx`, `admin/admin.css`, `Navbar.tsx`, `fx.css`, 5 pages, `package.json`/lock;
  - Android: `(auth)/staff-sign-in.tsx`;
  - docs.
- **Not committed** (needs the owner's OK).

**Next:**
- The owner sets up two-step at their next admin sign-in (website or app) and saves the backup codes.
- Commit approval.
- Owner decisions on the open review items: email verification at registration (Medium), refund permission, Popular-list abuse, first-password step-up, SEC-02 headers, the Render test site.


### Update 14:35 (IST, 23 Nov) · BACKEND + WEB + ANDROID · D-037 refund approval
- **Owner's request:** refunds need an admin's approval, with an amount field. The owner chose "Every refund".
- **Done:**
  - Migration 010 `refund_requests`.
  - `requestRefund` replaces direct refunds in four places: customer cancel, staff cancel, car return and payment errors.
  - New module `refunds/service.ts`: list, approve, reject. Routes `GET /v1/staff/refund-requests`, `POST …/:id/approve`, `POST …/:id/reject`. `notifyAdmins` and `announceRefundRequest`.
  - Bookings carry `refundRequests`.
  - Website: admin Refunds page, sidebar badge, Overview card, refunds in the booking detail; the customer site shows "under review" and the decision.
  - Android: More → Refunds screen; staff cancel takes an optional suggested amount; the wording changed from "refund started" to "sent for admin approval"; the customer booking shows the review.
- **Tests:** T-79 (API 149/149; browser 13/13; app checks). APK: T-80.
- **Not committed.**


### Update 13:50 (IST, 23 Nov) · BACKEND + WEB + ANDROID · D-038
- **Owner's request:** for now the admin code should work like customer OTP. The owner chose "Code like customer OTP".
- **Done:**
  - Setting `STAFF_SECOND_STEP` (default `otp`; `authenticator` keeps D-036).
  - Migration 011 (mode `OTP`, `code_hash`); `startOtpChallenge` in `auth/staff-two-factor.ts` (SMS or email, 6 sends an hour).
  - Shared types `mode: 'otp'`, `sentTo`, `devCode`.
  - The web admin and Android staff sign-in show "Enter the code we sent" (and the test-mode code).
  - APK rebuilt and installed.
- **Tests:** T-81 (API 151/151, browser 6/6, app checks).
- **Note:** until SMS (MSG91, BE-02) is set up, the code is shown on screen in test mode, so it is not real protection yet.
- **Not committed.**


### Update 15:35 (IST, 23 Nov) · BACKEND + WEB + ANDROID · D-039 Paradise Assistant on Claude
- **Owner's request:** a top-level Paradise Assistant on the Claude API that changes the fleet and inventory by voice or text, with minimal manual work.
- **Done:**
  - `@anthropic-ai/sdk` 1.12.0 (backend).
  - New `backend/src/modules/staff/assistant-claude.ts`: tool runner, 4 read tools and `propose_changes` with full validation.
  - The change engine gains 4 inventory kinds (ADD_VEHICLE, ADD_UNIT, UPDATE_VEHICLE, UPDATE_UNIT).
  - Settings `ANTHROPIC_API_KEY`, `ASSISTANT_MODEL`, `ASSISTANT_EFFORT`.
  - The route accepts `history` and has a daily limit of 400.
  - The web and Android chats send the last turns.
  - `.env.example` documents the key.
- **Tests:** T-82 (API 158/158 against a scripted Claude stand-in; app and web checks; APK installed).
- **Waiting:** the owner's Anthropic API key in `backend/.env`, then a live check on the phone.
- **Not committed.**

### Update 16:40 (IST, 23 Nov) · WEB · BUG-062
- **Admin page transitions:**
  - View Transitions: the old page fades back with a light blur; the new page rises in with a spring; the sidebar highlight glides.
  - Page data is kept per session; Fleet and Service data and the car photos are pre-loaded after sign-in.
  - Fixed the double transition my first version caused.
  - Before: worst frames of 933/417/233 ms on the first Fleet, Service and Analytics visits. After: 50–83 ms at the click and none during the animation (T-83).
- **The owner still saw lag on the development server,** so port 3000 now serves the production build (`vite preview`): 4–6× less script per switch (T-84). Changes need `npm run build`.
- **Not committed.**

### Update 17:00 (IST, 23 Nov) · commit
- **The owner approved the commit ("ok").** Committed and pushed:
  - two-step sign-in, now with the OTP step (D-036, D-038);
  - security fixes BUG-059 to BUG-061;
  - refund approval (D-037);
  - Paradise Assistant on Claude (D-039);
  - admin page transitions (BUG-062);
  - the plain My Trips page (BUG-063).
- **Next:** the owner's `ANTHROPIC_API_KEY`, then a live assistant check; SEC-06 decisions; MAP-01; GPS-02.

### Update 19:45 (IST, 23 Nov) · BACKEND + WEB + ANDROID · BUG-064 to BUG-066
- **Owner's requests:** run the website and app on other networks (mobile hotspot) and wirelessly on the phone; the owner's password looked "incorrect" in the app; then make the Live (location) page faster, lighter and simpler.
- **Files:**
  - backend: new `src/lib/origins.ts` and `test/origins.test.ts`; `src/app.ts`, `src/config.ts`;
  - web: `src/admin/pages/Tracking.tsx`, `src/admin/admin.css`;
  - app: `src/app/(auth)/sign-in.tsx`, `src/app/(auth)/email.tsx`, `src/lib/tracking.ts`, `src/__tests__/tracking.test.ts`, `src/components/fleet-map/LiveFleet.tsx`, `src/api/hooks.ts`, `map-src/fleet-map.css`, regenerated `mapHtml.generated.ts`.
- **Done:**
  - **BUG-064:** in development the API also allows pages served by this computer at its current addresses, so the website works on any network. Production is unchanged.
  - **BUG-065:** visible "Owner or staff? Sign in here" links in the app. The owner had been typing into the customer form.
  - **BUG-066, web Live page:**
    - one row of filters with counts (All, Moving, Parked, Offline, On trip, Workshop);
    - compact rows and a small "Test GPS" tag;
    - no endless animations; data fetched after each GPS sync, paused while the tab is hidden.
  - **BUG-066, app Live tab:** the same filters, smart refresh timing, the pulse only on the selected car.
- **Errors found and fixed:**
  - adb couldn't reach the phone ("No route to host", the macOS Local Network permission), so a local TCP relay was used.
  - The Samsung hotspot can't do wireless debugging (it pairs over IPv6 only).
  - The quick internet tunnels died when the Mac changed network.
  - The log dates were wrong (24 → 23 Nov).
- **Tests:** T-86 (web idle work 910 → 16 ms per 10 s, endless animations 12 → 0); T-87 (API 159/159, APK built and installed on the Pixel, staff link seen on the screen). App: tsc, lint, jest 32/32.
- **Pending:** the app Live tab checked as staff on the phone; owner's commit approval. Not committed.
- **Next task:** owner's approval to commit BUG-064 to BUG-066; then `ANTHROPIC_API_KEY`, SEC-06, MAP-01, GPS-02.

### Update 20:05 (IST, 23 Nov) · BACKEND · DB-SUPABASE (started)
- **Owner's request:** use Supabase (through the Supabase CLI) as the hosted PostgreSQL. Only the database: our API keeps all business rules; no Supabase Auth and no direct database access from the website or app.
- **Done:**
  - Supabase CLI 3.3.0 installed (Homebrew).
  - New setting `DATABASE_SSL_CA` (a PEM file path or the PEM text): `src/db/ssl.ts`, `src/config.ts`, `src/db/pool.ts`, `.env.example`. It's needed because Supabase signs with its own certificate authority, and we keep full certificate checks.
  - New `test/db-ssl.test.ts`: 1/1 ✅, typecheck ✅.
- **Waiting:** the owner runs `supabase login` in their own terminal (browser sign-in; the key stays on the Mac).
- **Next:** create the project (Mumbai region) with the CLI and a password generated on the Mac and never printed; write the session-pooler address into a git-ignored file; run our migrations; run the tests against it.

### Update 20:10 (IST, 23 Nov) · ANDROID · BUG-067
- **Owner's report:** the Samsung said "incorrect", then "something went wrong" at admin sign-in.
- **Found:** the password is correct (accepted 3 times), and the server's code step is correct. The Samsung most likely has an app older than the two-step sign-in.
- **Done:** built a fresh home-Wi-Fi APK (`./gradlew assembleRelease --max-workers=2`, Gradle stopped after; `apiUrl` checked; "Test GPS" present; same signer SHA-256 `5e01…5b71`) and put it at `http://192.168.29.78:3000/paradise.apk`.
- **Next:** the owner installs it on the Samsung and signs in through "Owner or staff? Sign in here"; then Supabase after `supabase login`.

### Update 20:13 (IST, 23 Nov) · ANDROID · BUG-066 follow-up (Pixel only, owner's choice)
- **Owner:** focus on the Pixel for now, not the Samsung. BUG-067 is on hold.
- **Done:**
  - Checked the app Live tab on the Pixel as admin (T-88).
  - `LiveFleet.tsx` rows: "Available" hidden, and "Parked · ago" / "Offline · ago" wording, as on the web.
  - Rebuilt the app and installed it on the Pixel.
- **Next:** the owner unlocks the Pixel, then a screenshot check of the new rows; Supabase after `supabase login`; commit approval.

### Update 20:40 (IST, 23 Nov) · BACKEND · D-040 Supabase database
- **Owner's request:** "set up supabase" with the Supabase CLI.
- **Files:**
  - new: `backend/src/db/ssl.ts`, `backend/test/db-ssl.test.ts`, `backend/src/db/migrations/012_supabase_lockdown.sql`, `backend/certs/supabase-ca.crt` (public CA), `PROJECT-DOCUMENTATION/guides/SUPABASE.md`, git-ignored `backend/.env.supabase`;
  - modified: `backend/src/config.ts`, `backend/src/db/pool.ts`, `backend/.env.example`, DECISION_LOG (D-040).
- **Done:**
  - Organisation and project created in Mumbai.
  - Password generated privately; session pooler with verified TLS.
  - Migrations 001–012 and starter data on Supabase.
  - Closed Supabase's public Data API access to our tables.
  - Live API check on Supabase passed.
- **Errors found and fixed:** the public anon key could read and write all tables (fixed by migration 012). A check printed a test session token (session revoked).
- **Tests:** T-89; API 160/160.
- **Pending:**
  - an admin account on Supabase when the test site goes live;
  - pointing DEPLOY-01 (Render) at Supabase;
  - whether to copy the local fleet data;
  - commit approval (BUG-064 to BUG-066 and D-040 are uncommitted).

### Update 20:50 (IST, 23 Nov) · TOOLING · Supabase MCP server
- **Owner pasted Supabase's MCP set-up.** The `claude` CLI isn't on this shell's PATH, so the project-scope config was written directly to `.mcp.json` with the same server and URL as `claude mcp add --scope project`. JSON is valid; documented in `guides/SUPABASE.md`.
- **Waiting:** the owner signs in to the MCP server from a regular terminal (`claude` → `/mcp` → supabase → Authenticate). Agent Skills (`npx skills add supabase/agent-skills`) not installed (optional).

### Update 21:05 (IST, 23 Nov) · DEPLOY-01 · online test deploy (in progress)
- **Owner's request:** deploy safely so other people can use the app without home Wi-Fi.
- **Done:**
  - Render CLI 2.38 installed.
  - `render.yaml`: API on Supabase (`DATABASE_URL` secret, `DATABASE_SSL`, `DATABASE_SSL_CA`, `CORS_ORIGINS`) and the website as a static site. `/v1/*` will be rewritten to the API, so the website's sign-in cookie stays first-party.
  - Web build checked with an online API address.
  - All changes staged; secret scan clean.
- **Blocked:** the commit and push needs the owner's explicit OK (the safety check refused it); `render login` not done yet.
- **Plan after that:**
  1. Create the API and website on Render (free, Singapore), with a strong generated admin password saved to a private file on the Mac.
  2. Build the APK against the https API.
  3. Publish it at a public download link (the code repo is private).

### Update 21:45 (IST, 23 Nov) · DEPLOY-01 done · private online test version
- **Owner's choice:** not public; only a few testers. The owner approved the push ("ok"), and `4bf982c` was pushed to the private repo.
- **Done:**
  - Owner signed in to Render (device login). Created the API and website services through the Render API.
  - Secrets generated on the Mac (`~/paradise-online-secrets.json`, mode 600, never printed).
  - Owner sign-in saved to `~/paradise-online-login.txt` (mode 600).
  - APK on the Desktop for WhatsApp sharing.
  - `render.yaml` updated with the rewrite (uncommitted).
- **Tests:** T-90 all ✅.
- **Next:**
  - the owner signs in once and sets a new password;
  - send the APK to testers;
  - later SEC-02 (real launch: production mode, SMS, payments, own domain).


### Update 17:25 (IST, 20 Dec 2026) · BACKEND + WEB + ANDROID · Paradise Intelligence Universal Vehicle Profile & AI Operations Engine
- **Scope:** Extended Paradise Intelligence with universal vehicle profile management and autonomous fleet operations across DB, shared contract, backend API/AI, Web Admin, and Android Admin.
- **Migrations added (additive, non-destructive):**
  - `013_vehicle_profiles.sql`: new nullable profile columns on `vehicles` & `vehicle_units`, optimistic concurrency `version`, and permanent trigger-protected `vehicle_field_changes` table.
  - `014_intelligence_engine.sql`: temporary pricing columns on `pricing_events` (`vehicle_id`, `category`, `override_price_paise`, `created_by`, `reason`), `assistant_sessions`, `assistant_operations` (idempotency ledger), and `assistant_eval_failures` (anonymized).
- **New backend modules:**
  - `backend/src/modules/staff/vehicle-registry.ts` (allowlisted field registry, multilingual aliases, configurable Indian reg / VIN / chassis validation, natural date parsing, expiry alerts).
  - `backend/src/modules/staff/vehicle-profile.ts` (universal search, details, history, expiry alerts, fleet intelligence, validated transactional `updateVehicleFields` with optimistic concurrency & post-write DB verification, `undoVehicleChange`).
  - `backend/src/modules/staff/intelligence/temporal.ts`, `tool-registry.ts`, `session.ts`, `eval-dataset.ts`.
- **Extended:** `pricing/service.ts` (temporary vehicle/category overrides), `staff/fleet.ts` (client-safe sequential queries inside tx), `staff/assistant-actions.ts` (`UPDATE_VEHICLE_FIELDS`, `CORRECT_ODOMETER`, `CREATE_TEMP_PRICING`, multi-intent clause handling), `staff/assistant-claude.ts` (expanded business tools + session context), `staff/assistant.ts` (session memory, follow-ups, corrections, multi-intent orchestration, idempotency, fleet-wide intelligence), `staff/routes.ts` (new REST endpoints + RC document upload/view + authorized tools list), `shared/api-types.ts`, Web Admin (`Fleet.tsx`, `Car.tsx`, `forms.tsx`, `Assistant.tsx`), Android Admin (`hooks.ts`, `fleet.tsx`, `car/[id].tsx`, `assistant.tsx`).
- **Verification:**
  - Backend: `tsc --noEmit` pass; `test/vehicle-profile.test.ts` 8/8 pass; `test/assistant-claude.test.ts` 7/7 pass; `test/intelligence-eval.test.ts` 7/7 pass (all 14 eval cases pass); earlier full run 167/168 before fixing 1 new-test booking doc setup.
  - Web: `PARADISE-WEB` `npm run build` pass.
  - Android: awaiting final result of `tsc --noEmit && expo lint && jest` (previous run passed 32/32).
- **Pending:** Rebuild Android APK if installing on phone; add `ANTHROPIC_API_KEY` to `backend/.env` for live Claude testing.


### Update 18:05 (IST, 20 Dec 2026) · BACKEND + WEB + ANDROID · Hinglish Conversational Memory Engine & Paradise Intelligence 2.0
- **Scope:** Extended Paradise Intelligence with persistent Hinglish conversational memory (`015_conversational_memory.sql`) and Paradise Intelligence 2.0 (`016_intelligence_2.sql`) across shared contract, backend, Web Admin, and Android Admin without rebuilding existing modules or compromising RBAC/audit guarantees.
- **Migrations added (additive, non-destructive):**
  - `015_conversational_memory.sql`: `assistant_conversations`, `assistant_messages`, `assistant_memories`, `assistant_preferences`.
  - `016_intelligence_2.sql`: `assistant_change_requests`, `assistant_learning_examples`.
- **Key changes:**
  - `backend/src/modules/staff/intelligence/memory.ts`: PII/secret scrubbing, Hinglish spoken number parser, persistent admin-isolated conversations, memory CRUD, preferences CRUD (`preferredLanguage` defaults to `'hinglish'`).
  - `backend/src/modules/staff/intelligence/capabilities.ts`: dynamic Application Capability Registry (truthful integration status for WhatsApp, Razorpay, FCM, SMS, Email, Pinpoint/simulated GPS, Claude), 10-category universal request classifier (fixed English mutation verbs so `"Increase the rental price of Creta by 500."` classifies as `DATABASE_UPDATE`), DB-backed Development Change Request workflow (never runs shell/SQL or silently edits source code; `HIGH` risk requires `ADMIN`), PII-scrubbed learning store & correction endpoint.
  - `backend/src/modules/staff/intelligence/eval-dataset.ts`: expanded to 20 cases with exact 70% Hinglish (14) / 20% English (4) / 10% Hindi (2) target distribution.
  - `backend/src/lib/settings.ts`, `vehicle-registry.ts`, `fleet.ts`, `assistant-actions.ts`: added `alerts` settings block (`insuranceAlertDays`, `pucAlertDays`, etc.) and `UPDATE_SETTING` proposal action with transactional update, read-back verification, cache clear, and audit log.
  - `backend/src/modules/staff/assistant.ts`, `assistant-claude.ts`, `routes.ts`: Hinglish-first preference resolution, capability discovery, undo shortcut, runtime configuration update proposals, dev change-request queue, 3 new Claude tools (21 total), REST routes for capabilities, change requests, learning, conversations, memories, and preferences.
  - `shared/api-types.ts`, `PARADISE-WEB/src/admin/assistant/Assistant.tsx`, `PARADISE-ANDROID/src/app/admin/assistant.tsx`, `PARADISE-ANDROID/src/api/hooks.ts`: `Hinglish`/`English`/`Hindi` selector persisted via `/v1/staff/assistant/preferences`, New Chat button, inline change-request Approve/Cancel card (with error handling), Web Settings/Memory/Capabilities/Change Requests drawer, Android query/mutation hooks (`useAssistantPreferences`, `useUpdateAssistantLanguage`, `useDecideChangeRequest`).
  - Fixed `PlannedAction` narrowing for `UPDATE_SETTING` in `assistant.ts`, fixed relative import path in `eval-dataset.ts`, updated tool list assertion in `test/assistant-claude.test.ts` (21 tools), added `test/intelligence-2.test.ts`.
- **Verification (T-91):**
  - `npm --prefix backend run migrate`: `Database is up to date.` (applied `016_intelligence_2.sql`).
  - `npm --prefix backend run typecheck`: exit 0.
  - Backend Intelligence suites (5 suites, 36 tests): `assistant-claude.test.ts` 7/7, `conversational-memory.test.ts` 6/6, `intelligence-eval.test.ts` 7/7, `vehicle-profile.test.ts` 8/8, `intelligence-2.test.ts` 8/8 (fixed `FleetAlertItem.alerts` assertion and `DATABASE_UPDATE` classifier verbs before re-running `intelligence-2.test.ts` to 8/8 pass).
  - `npm --prefix PARADISE-WEB run build`: exit 0 (`built in 6.70s`).
  - Android: `tsc --noEmit` exit 0; `npx expo lint` exit 0; `TZ=America/Los_Angeles npx jest` 6 suites / 32 tests pass.
  - Live dev servers verified: `http://localhost:4000/health` `200 {"ok":true}`, `http://localhost:3000/admin/` `200`.
- **Pending:** Rebuild Android APK (`releases/Paradise-Car-Rental.apk` predates these edits); add `ANTHROPIC_API_KEY` to `backend/.env` for live Claude testing; connect real external providers (WhatsApp, Razorpay, Pinpoint GPS, FCM) when credentials are ready; uncommitted changes on `main` await owner approval to commit.


### Update 18:28 (IST, 20 Dec 2026) · BACKEND + WEB + ANDROID · Autonomous Self-Learning & Self-Improvement Engine
- **Scope:** Extended Paradise Intelligence 2.0 with a hybrid, evidence-based self-learning and self-improvement engine (`017_self_learning_engine.sql`) and live **Learning Center** dashboard on both Web Admin and Android Admin (no foundation model retraining claimed; zero hardcoded metrics).
- **Migration added (additive, non-destructive):**
  - `backend/src/db/migrations/017_self_learning_engine.sql`: extended `assistant_preferences` (`learning_enabled_categories`, `preferred_workflows`, `learning_reset_at`); added `assistant_learned_preferences`, `assistant_interactions`, `assistant_corrections`, `assistant_patterns`, `assistant_learning_versions` (seeded `v1.0.0` ACTIVE), `assistant_improvement_suggestions`, `assistant_eval_runs`, and `assistant_dynamic_eval_cases`.
- **Key files created / updated:**
  - `backend/src/modules/staff/intelligence/self-learning.ts`: hybrid learning engine (`observeInteraction`, `recordCorrectionFeedback`, `runPatternDiscovery` requiring `>= 2` observations, `runEvaluationSuite`, `proposeCandidateVersion`, `rollbackLearningVersion`, `decideImprovementSuggestion`, `getLearningCenterDashboard`, `validateSafeLearningPatch`, `matchLearnedAvailabilityIntent`, `updateLearningEnabledCategories`, `deleteLearnedPreference`, `resetPersonalizedLearning`).
  - `backend/src/modules/staff/assistant.ts`: logs scrubbed interactions with latency/channel/config version/verified flag; added Hinglish availability phrase handling (`"Car ko available krdo"`, `"Isko active karna"`, `"Booking ke liye open kro"`, `"Gaadi ab rent pe deni hai"`) checking live maintenance/booking/retired state; added context correction learning (`"Nahi, maine weekend rent bola tha."`) without silently mutating business records.
  - `backend/src/modules/staff/routes.ts`: added `channel` (`web` | `android` | `voice` | `api`) on `POST /v1/staff/assistant` and full `/v1/staff/assistant/learning/*` endpoints (uses `.passthrough()` on version patches so `validateSafeLearningPatch` explicitly rejects forbidden keys like `permissions`/`sql` with `400 UNSAFE_LEARNING_PATCH`).
  - `shared/api-types.ts`: added Learning Center, learned preference, correction, pattern, version, improvement suggestion, and eval report types.
  - Web Admin: `PARADISE-WEB/src/admin/pages/LearningCenter.tsx`, linked from `PARADISE-WEB/src/admin/App.tsx` (`/learning`, sidebar `reports:view`) and `Assistant.tsx` (also sends `channel: 'web'`).
  - Android Admin: `PARADISE-ANDROID/src/app/admin/learning.tsx`, `hooks.ts` (`useLearningCenter`, `useLearningActions`), and `assistant.tsx` (links to Learning Center, sends `channel: 'android'` or `'voice'`).
  - Tests: added `backend/test/self-learning.test.ts` (7 tests covering scrubbing, confidence scaling, admin isolation & category toggles, Hinglish availability + maintenance block guard, context correction without silent mutation, pattern discovery & honest Learning Center metrics, unsafe patch rejection, LOW-risk auto-approve, and Admin-only rollback).
- **Verification (T-92):**
  - `npm --prefix backend run migrate`: `Database is up to date.` (applied `017_self_learning_engine.sql`).
  - `npm --prefix backend run typecheck`: exit 0.
  - Backend suites: `self-learning.test.ts` **7/7**, `intelligence-2.test.ts` **8/8**, `conversational-memory.test.ts` **6/6**, `intelligence-eval.test.ts` **7/7**, `assistant-claude.test.ts` **7/7**, `vehicle-profile.test.ts` **8/8** (**43/43 pass**).
  - `npm --prefix PARADISE-WEB run build`: exit 0 (`built in 6.34s`).
  - Android: `tsc --noEmit` exit 0 · `npx expo lint` exit 0 · `TZ=America/Los_Angeles npx jest` **6 suites / 32 tests pass**.
  - Live dev servers: `http://localhost:4000/health` `{"ok":true}`, `http://localhost:3000/admin/` `200`.
- **Pending:** Fresh Android APK rebuild, live `ANTHROPIC_API_KEY` test, and owner approval to commit uncommitted changes on `main`.


### Update 18:38 (IST, 20 Dec 2026) · AI + BACKEND + WEB + ANDROID · Assistant Data Side (AIDATA-01 to AIDATA-05)
- **Context:** `paradise-assistant-kit/` does not exist in this repo; owner approved building against the real 21 tools in `backend/src/modules/staff/assistant-claude.ts`, leaving `eval-dataset.ts` untouched as handwritten baseline, using `018_assistant_feedback.sql` alongside existing `017`, and enforcing ADMIN-only API export.
- **Files created:**
  - `assistant-data/DATASETS.md`, `assistant-data/scripts/download_reference.py`, `assistant-data/scripts/generate_eval.py`, `assistant-data/scripts/export_feedback_to_eval.py`, `assistant-data/eval/synthetic.jsonl` (276 cases, `reviewed: false`).
  - `backend/src/db/migrations/018_assistant_feedback.sql`.
  - `backend/src/modules/staff/intelligence/feedback.ts`, `backend/src/modules/staff/intelligence/stt-vocabulary.ts`.
  - `backend/scripts/run-evals.ts`, `backend/test/assistant-feedback.test.ts`.
- **Files modified:** `.gitignore` (`assistant-data/raw/`, `.env`, `.env.*`), `backend/.env.example` (`EVAL_MIN_PASS=0.90`), `backend/package.json` (`eval` script), `backend/src/modules/staff/assistant-actions.ts`, `backend/src/modules/staff/assistant.ts`, `backend/src/modules/staff/intelligence/capabilities.ts` (BUG-068), `backend/src/modules/staff/routes.ts`, `shared/api-types.ts`, `PARADISE-WEB/src/admin/assistant/Assistant.tsx`, `PARADISE-ANDROID/src/api/hooks.ts`, `PARADISE-ANDROID/src/app/admin/assistant.tsx`, `PARADISE-ANDROID/src/lib/voice.ts`.
- **Bugs found and fixed:** BUG-068 (classifier regex word-boundary & Hinglish lookup fixes: dry-run `243/296` → `296/296`), BUG-069 (`.passthrough()` on learning version patch), BUG-070 (`expired` feedback write outside rolled-back tx), BUG-071 (`"Swift"` base model hotword).
- **Tests (T-93):** `download_reference.py` ✅ (Hinglish-TOP Apache-2.0 only, gitignored), `generate_eval.py` ✅ (276 cases, verified `2026-12-23` Wednesday), `npm run eval` official **20/20 (100.0%)**, dry-run **296/296 (100.0%)**, `EVAL_MIN_PASS=1.01` exit 1 ✅, backend **46/46** across 7 suites ✅, Web build ✅, Android `tsc` + `expo lint` + Jest **32/32** ✅.
- **Pending:** Owner review of the 20-case synthetic sample (marking approved rows `reviewed: true`), `AIDATA-05` live Claude few-shot comparison once `ANTHROPIC_API_KEY` is set, optional Android APK rebuild, and commit approval (nothing committed).


### Update 19:10 (IST, 20 Dec 2026) · BACKEND + WEB + ANDROID · Smart Coupon & Discount Management (COUPON-01 to COUPON-05)
- **Scope:** Added a single-source-of-truth Coupon & Discount Management system across PostgreSQL, shared API types, Express backend, customer checkout (Web & Android), Admin Panel (`Marketing → Coupons & Discounts` on Web & Android), and Paradise Intelligence (Hinglish voice & text control with preview, confirmation, and DB verification).
- **Migration added (additive, non-destructive):** `backend/src/db/migrations/019_coupons.sql` (`coupons`, `coupon_redemptions`, `coupon_events`, plus nullable snapshot columns `coupon_id`, `coupon_code`, `discount_paise`, `original_rental_paise` on `price_quotes` and `bookings`).
- **Backend files:** `modules/coupons/service.ts` (Zod schema, auto-code generator, effective statuses, advisory-lock reservation/redeem/release/expiry lifecycle, server-side eligibility & pricing excluding refundable deposit & GST by default, analytics separating redeemed vs applied/abandoned/failed), `modules/coupons/routes.ts` (`/v1/staff/coupons`), mounted in `modules/staff/routes.ts`; integrated in `modules/vehicles/routes.ts` (`POST /v1/quotes`), `modules/bookings/routes.ts` (`POST /v1/bookings`), `modules/bookings/service.ts` (`transition()`), `modules/staff/intelligence/stt-vocabulary.ts` (active coupon codes in hotwords), `modules/staff/intelligence/memory.ts` (`coupon` topic & active entity), `modules/staff/assistant-actions.ts` (`CREATE_COUPON`/`UPDATE_COUPON`/`TOGGLE_COUPON`), and `modules/staff/assistant.ts` (Hinglish coupon control + BUG-072 fix).
- **Shared types:** `shared/api-types.ts` (`COUPON` factor code, `PriceBreakdown.coupon`, `QuoteRequest.couponCode`, coupon DTOs, assistant action kinds).
- **Web:** `PARADISE-WEB/src/admin/pages/Coupons.tsx`, `src/admin/App.tsx` (`/coupons`), `src/pages/Booking.tsx` (Apply/Remove coupon & breakdown).
- **Android:** `PARADISE-ANDROID/src/api/hooks.ts`, `src/app/admin/coupons.tsx`, `src/app/admin/(tabs)/more.tsx`, `src/components/PriceBreakdown.tsx`, `src/app/book/[vehicleId].tsx`.
- **Tests (T-94):** `backend/test/coupons.test.ts` **4/4** (fixed test harness `otpLogin` phone format, hoisted `DEMO_PAYMENTS` import, and `api.del(path, undefined, { token })` argument order); 8 backend suites **50/50 pass**; `typecheck` exit 0; `npm run eval -- --include-unreviewed` **20/20** official & **296/296** dry-run; Web `vite build` exit 0; Android `tsc` / `expo lint` / Jest **32/32** pass.
- **Bugs fixed:** BUG-072 (uppercase coupon-code regex `/i` flag matched lowercase `"weekend"`).
- **Pending:** Interactive browser E2E on `/admin/#/coupons` and checkout, live Razorpay capture/refund with coupons, fresh Android APK rebuild, live `ANTHROPIC_API_KEY`, and owner approval before committing anything on `main`.


### Update 19:20 (IST, 22 Dec 2026) · BACKEND + WEB + ANDROID · Cross-Platform Real-Time Sync Fix (BUG-073)
- **Root cause:** MacBook browser (`http://localhost:3000/admin/`) lacked `PARADISE-WEB/.env`, falling back to `localhost:4000` (local PG `paradise_dev`, 45 bookings, latest `2026-11-23`), while iPhone (`https://paradise-web-wy5u.onrender.com`) and Android APK (`https://paradise-api-d9st.onrender.com`) used Supabase `zrhgiodmzyteqvfwmtii` (8 bookings, latest `2026-12-22 13:32 UTC`; 5 refunds, latest `2026-12-22 13:33 UTC`). Compounded by zero Socket.IO backend, permanent session `loadCache` without polling/focus refetch on Web, and inconsistent Bookings/Refunds filters + refund payout status.
- **Note:** This repo uses **PostgreSQL/Supabase**, not MongoDB (only legacy prototype used Mongoose). No second DB was created.
- **Files added/changed:**
  - Backend: `src/lib/realtime.ts` (new), `src/modules/auth/sessions.ts` (`verifyAccessToken`), `src/server.ts` (`http.createServer` + `attachRealtime`), `src/modules/notifications/service.ts`, `src/modules/bookings/service.ts` (idempotent `requestRefund`), `src/modules/bookings/routes.ts`, `src/modules/payments/service.ts`, `src/modules/refunds/service.ts` (unified filters + `gatewayStatus`), `src/modules/staff/routes.ts` (city/date/sort filters + post-commit events), `test/realtime-sync.test.ts` (new), `render.yaml` (`VITE_WS_URL`), `package.json` (`socket.io`).
  - Shared: `shared/api-types.ts` (`RealtimeEvent`, `RealtimeEventPayload`, `RefundGatewayStatus`, optional fields on `StaffRefundRequest`).
  - Web: `PARADISE-WEB/.env.example` (new), `src/admin/api.ts` (`WS_URL`, `getAccessToken`), `src/admin/realtime.ts` (new), `src/admin/lib.ts` (`useLoad` events/pollMs/focus), `src/admin/App.tsx` (`ConnectionBadge` + live waiting badge), `src/admin/NotificationBanner.tsx`, `src/admin/pages/Dashboard.tsx`, `src/admin/pages/Bookings.tsx`, `src/admin/pages/Refunds.tsx`, `package.json` (`socket.io-client`).
  - Android: `src/api/realtime.ts` (new), `src/components/ConnectionPill.tsx` (new), `src/app/_layout.tsx`, `src/api/hooks.ts`, `src/app/admin/(tabs)/bookings.tsx`, `src/app/admin/refunds.tsx`, `package.json` (`socket.io-client`).
- **Tests (T-95):** `realtime-sync.test.ts` **2/2**, `coupons.test.ts` **4/4**, `bookings.test.ts` **18/18**, `payments.test.ts` **17/17**, `demo-payments.test.ts` **3/3**, `typecheck` exit 0, Web `vite build` exit 0, Android `tsc` / `expo lint` / Jest **32/32** pass. Unrelated pre-existing failure noted: `admin-fleet.test.ts:482`.
- **Pending:** Commit & push to `origin/main` (owner approval) so Render deploys Socket.IO + unified filters, rebuild/install updated Render APK on Android, and run live Android + iPhone + Mac browser walkthrough.


### Update 19:50 (IST, 22 Dec 2026) · BACKEND + WEB + ANDROID · Driving Licence Document Viewer & Flexible Handover
- **Scope:** Replaced tiny document chips/cropped thumbnails with a spacious full-resolution authenticated document viewer & verification workflow, and removed the fixed 3-hour vehicle handover restriction (`TOO_EARLY`) while preserving booking status, document verification, payment, and audit rules.
- **Migration added:** `backend/src/db/migrations/020_handover_details.sql` (adds `fuel_level_out`, `handover_checklist`, `handover_notes` on `bookings`; reuses existing `pickup_at`, `handed_over_at`, `handed_over_by`).
- **Backend files changed:** `shared/api-types.ts` (`FuelLevel`, `HandoverStatus`, `HandoverChecklist`, `DocumentReviewBody`, enriched `BookingHandover`), `backend/src/modules/bookings/service.ts` (`BookingRow`), `backend/src/modules/staff/routes.ts` (removed `3 * 3_600_000` `TOO_EARLY` check, added APP document-verification check on `/start`, added early/late timing audit note, persisted fuel/checklist/notes, added `?download=1` on `/documents/:id/file` and `POST /documents/:id/review`), `backend/test/handover-documents.test.ts` (new).
- **Web Admin:** `PARADISE-WEB/src/admin/components/DocumentViewer.tsx` (new spacious DL Front/Back & Aadhaar gallery + full-screen lightbox with zoom/wheel/pinch/drag/rotate/prev-next/download original/inline Approve, Re-upload, Reject), `PARADISE-WEB/src/admin/pages/Bookings.tsx` (replaced chip list with `DocumentGallery`, upgraded `HandoverForm` with readiness pills, scheduled vs actual handover display, fuel selector, checklist, notes, `"Complete Vehicle Handover"`).
- **Android Admin:** `PARADISE-ANDROID/src/components/DocumentLightbox.tsx` (new full-screen viewer using Gesture Handler v3 `usePinchGesture`/`usePanGesture`/`useSimultaneousGestures` + rotate/prev-next/inline review), `PARADISE-ANDROID/src/api/hooks.ts` (`useReviewDocument`), `PARADISE-ANDROID/src/app/staff/booking/[id].tsx` (full-width `contentFit="contain"` DL/Aadhaar cards + inline Approve/Inspect + upgraded Handover sheet with fuel/checklist/notes & `"Complete Vehicle Handover"`).
- **Tests (T-96):** backend `typecheck` exit 0, `handover-documents.test.ts` **2/2**, `bookings.test.ts` **18/18**, `realtime-sync.test.ts` **2/2** (**22/22 pass**), Web `vite build` exit 0 (`6.18s`); Android `tsc`/lint/Jest running final check after removing `setState` in effect.
- **Pending:** Commit & push to `origin/main` (owner approval) so Render deploys Socket.IO + migration `020` + document/handover APIs, rebuild Render APK to include the new Android viewer/handover UI, and interactive browser/device QA.


### Update 20:00 (IST, 22 Dec 2026) · ANDROID + BACKEND · Automatic OTA App Updates (Expo Updates / EAS Update)
- **Architecture:** Confirmed `PARADISE-ANDROID/` uses Expo SDK 58 (`~58.0.26`) + prebuilt `android/` (no prior `expo-updates` or `eas.json`).
- **Installed:** `expo-updates@58.0.24` (native dependency → requires one bootstrap APK rebuild after `eas init`).
- **Files created/modified:**
  - Android: `eas.json` (`development`, `staging`, `production`, `production-apk` channels), `app.config.ts` (`runtimeVersion: { policy: 'appVersion' }`, conditional `updates` block safely disabled until `EAS_PROJECT_ID`/`EXPO_UPDATES_URL` is provided), `src/lib/updates.tsx` (background checker, throttle, AsyncStorage meta, sensitive-flow defer guard, non-blocking banner), `src/app/_layout.tsx` (`UpdateManagerHost`), `src/app/admin/updates.tsx` (Super Admin App Updates screen), `src/app/admin/(tabs)/more.tsx` (ADMIN-only link), `src/api/hooks.ts`, `src/__tests__/updates.test.ts`.
  - Backend/Shared: `backend/src/db/migrations/021_app_updates.sql` (`app_update_releases` — zero credentials stored), `shared/api-types.ts`, `backend/src/modules/staff/routes.ts` (ADMIN-only `GET/POST /v1/staff/app-updates`, `POST /:id/rollback`), `backend/test/app-updates.test.ts`.
  - Docs: `PROJECT-DOCUMENTATION/guides/OTA_UPDATES.md`.
- **Tests (T-97):** backend `typecheck` exit 0, `app-updates.test.ts` **1/1**; Android final verification running.
- **Pending:** Owner runs `npx eas-cli login && npx eas-cli init`, sets `EAS_PROJECT_ID`, runs `expo prebuild --platform android`, builds/installs bootstrap APK, and tests live staging → production OTA update + rollback on device. Commit/push awaits owner approval.


### Update 16:10 (IST, 25 Dec 2026) · BACKEND + WEB + ANDROID · Paradise AI Admin Agent (Phases 1–5)
- **Scope:** Audited existing assistant stack (Phase 1), hardened `assistant_proposals` with migration `024_assistant_proposal_hardening.sql` (Phase 2), added RBAC-gated booking/document/refund/void proposal actions through existing services (Phase 3), added Hinglish/Hindi/English reference commands + Web/Android risk-tier badges and explicit `ui_tap` confirmation (Phase 4), and completed pre-deployment hardening (Phase 5).
- **Files created:** `backend/src/db/migrations/024_assistant_proposal_hardening.sql`, `backend/test/assistant-proposals.test.ts`, `backend/test/assistant-admin-ops.test.ts`.
- **Files modified:** `shared/api-types.ts`, `backend/src/modules/staff/assistant-actions.ts`, `backend/src/modules/staff/assistant.ts`, `backend/src/modules/staff/routes.ts`, `backend/test/assistant-claude.test.ts`, `backend/test/admin-badges.test.ts` (fixed 3 pre-existing `unknown` TS errors on `webBk`), `PARADISE-WEB/src/admin/assistant/Assistant.tsx`, `PARADISE-ANDROID/src/api/hooks.ts`, `PARADISE-ANDROID/src/app/admin/assistant.tsx`, `PROJECT-DOCUMENTATION/CURRENT_STATUS.md`, `PROJECT-DOCUMENTATION/TASK_TRACKER.md`.
- **Bugs caught & fixed:** (1) PostgreSQL `jsonb` reorders object keys, so `computePayloadHash()` now uses recursive sorted-key `canonicalJson()`. (2) Coarse `vehicles:manage` check in `executeProposalDetailed()` replaced by per-action `assertPermissionsForActions()`. (3) `WRITE_REFUSED` intent used instead of non-existent `REFUSED`. (4) Fixed 3 pre-existing TS errors in `backend/test/admin-badges.test.ts`.
- **Verification (`paradise_test` PG, zero production DB changes):**
  - `npm --prefix backend run typecheck`: **0 errors**.
  - `assistant-proposals.test.ts`: **4/4 passed** (create, preview, `voice_confirm` blocked on `CRITICAL`, `ui_tap` executes, `LOW` allows `voice_confirm`, tamper hash, expiry, `STALE_ABORTED`, `REJECTED`, append-only trigger).
  - `assistant-admin-ops.test.ts`: **4/4 passed** (RBAC non-ADMIN refused refund/void, `REVIEW_DOCUMENT`, `APPROVE_BOOKING`, `APPROVE_REFUND`, `VOID_SERVICE`, `VOID_EXPENSE`, Hinglish parsing).
  - `assistant-claude.test.ts`: **7/7 passed**.
  - `assistant-feedback.test.ts`: **3/3 passed**.
  - `admin-badges.test.ts`: **2/2 passed**.
  - `bookings.test.ts`: **18/18 passed** (without `DEMO_PAYMENTS=true`).
  - `payments.test.ts`: **16/16 passed**.
  - Web `vite build`: **passed** (`15.19s`). Android `tsc` + Jest: **8/8 suites, 35/35 tests passed**.
- **Pending:** Owner approval before committing/pushing and before applying migration `024` to production Supabase (plus earlier pending `020`–`023` migrations). Live Claude test waits for `ANTHROPIC_API_KEY`.


### Update 16:15 (IST, 25 Dec 2026) · BACKEND + WEB + ANDROID · Phase 6 Local E2E Validation & WEB-03 Verification
- **WEB-03:** Verified `PARADISE-WEB/vite.config.ts` already contains zero `define` / API key injection; full grep scan across `PARADISE-WEB/` (excluding `node_modules`) and rebuilt `PARADISE-WEB/dist/` found **0 matches** for `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `AIza...`, `sk-ant-...`, or `generativelanguage.googleapis.com`.
- **Local migration safety:** Verified `backend/.env` targets `localhost:5432/paradise_dev`. Backed up with `pg_dump` to `/tmp/paradise_dev_backup_pre024.sql` (`6.7M`). Confirmed `001`–`023` already applied; ran `npm run migrate` which applied `024_assistant_proposal_hardening.sql` only. Existing 5 `assistant_proposals` rows preserved; `assistant_proposal_events` created (`0` rows).
- **Tests updated for hardened `ui_tap` policy:** Updated `backend/test/coupons.test.ts` and `backend/test/conversational-memory.test.ts` so `HIGH`/`CRITICAL` proposals explicitly verify conversational `"Haan"` (`voice_confirm`) is refused (`intent: 'PROPOSAL'`) before applying via `approvalChannel: 'ui_tap'`.
- **Verification:**
  - `npm --prefix backend run typecheck`: **0 errors**.
  - **15 backend suites on `paradise_test`: 99/99 passed** (`assistant-proposals` 4/4, `assistant-claude` 7/7, `assistant-feedback` 3/3, `admin-badges` 2/2, `bookings` 18/18, `payments` 16/16, `handover-documents` 2/2, `coupons` 5/5, `realtime-sync` 2/2, `vehicle-profile` 8/8, `intelligence-eval` 7/7, `conversational-memory` 6/6, `intelligence-2` 8/8, `self-learning` 7/7, `assistant-admin-ops` 4/4).
  - `npm --prefix PARADISE-WEB run build`: **passed** (`12.68s`).
  - `npm --prefix PARADISE-ANDROID run typecheck && npm --prefix PARADISE-ANDROID test`: **passed** (`8/8 suites, 35/35 tests`).
- **Untouched:** Production Supabase, Render, and Git (nothing committed or pushed).
- **Not run interactively in this pass:** Live physical Android device mic/touch check and live Claude API (`ANTHROPIC_API_KEY` not configured locally).

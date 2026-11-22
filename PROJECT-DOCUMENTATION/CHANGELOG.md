# Changelog

Notable changes to the repository, newest first. Everything below up to S-05 is in commit `a6f615a` on branch `restructure-web-android-backend` (not yet merged into `main`).

## 2026-11-21 · S-17: smoother app, sign-in/sign-up fixes, weekend offer

### Added
- **Foldables and large screens:** live size classes. Centred, width-capped content; two-column lists; a centred tab bar and sheets. The fold/unfold change is handled without a restart.
- **Assistant makes changes after you confirm (D-026):**
  - By voice or text, in English, Hindi or Hinglish: prices, deposits, service interval, service records, expenses, maintenance, active/inactive, registration number.
  - Several changes per sentence; each is shown before → after, and all are applied together or none.
- **Beam everywhere on the web:**
  - Always on: the website search card, booking summary and reward card; the admin dashboard, car profile, analytics net tile and sign-in.
  - On hover: car cards and fleet cards.
  - While it listens or thinks: the assistant box.
- **Android animations:**
  - Native gold `BeamBorder` on the home search card, weekend offer and admin net-earnings cards.
  - Count-up money figures.
  - iOS-style screen transitions.
- **Border beam (border-beam 1.4.1, Libraries.dev):** a gold light travels around the website's search card and the web admin's net-earnings card. When the device asks for reduced motion it shows as a still glow instead. The Android app can't use it (web-only library).
- **Weekend offer (D-024):** pick up Fri–Sun, book 3+ days, and up to 12 extra hours are free, for pickups until 31 Dec 2026. It appears in app home offers, price breakdowns and the website banner.

- **Slide to pay:** Kokonut UI "Slide to Confirm" (MIT) rebuilt for the app, keeping its timing: spring 520/42, commit at 90 % or on a fast flick, 0.36 s ink flood, 0.8 s minimum spinner, 28 px tap nudge.
  - Replaces the pay buttons: "Slide to pay ₹X" on an approved booking (Razorpay), and in the test checkout.
  - The thumb leaves a gold trail, then shows "Paying…" with a spinner and finally "Paid · booking confirmed" in green.
  - A cancelled or failed payment springs it back.
- **Animated code boxes ("OTP code" motion study, same springs: 520/16, 400/28, 300/26, 260/24, 220/28):**
  - Where: the app's phone sign-in code screen and forgot password; the website's sign-in, sign-up and password-reset code steps.
  - Digits drop in with a bounce and the active box lights up gold.
  - A full code is checked at once: the boxes join into one pill that turns green with "Verified", then you are signed in.
  - A wrong code pulls the pill apart, shakes it red and clears it.
  - SMS/email autofill and paste still work (one hidden input).
- **Glass tab bar:**
  - Real blur on every Android version: a small strip, measured cheap.
  - A gold "liquid" highlight that stretches as it moves (transform-only springs).
  - Icons and labels cross-fade from outline to filled gold with a small lift and pop.
  - A slide-and-fade screen change between tabs.
- **Booking pass:** the "Parallax ticket" motion study rebuilt for the app, with the same spring values (tilt 220/18, flip 170/15, glare 300/26, lift 300/18, 14° tilt, 12 px depth).
  - Shown on confirmed and on-trip bookings: car photo, name, date, time and city on the front.
  - It floats gently and tilts with your finger, and the layers move by depth with a glare.
  - Tap to flip to the pickup code, days, pickup time and return date.
- **New Paradise Car Rental logo (owner's artwork):**
  - **App:** launcher icon (adaptive, safe-zone fitted), splash screen, and the sign-in, staff sign-in and unlock screens (`BrandLogo`).
  - **Website:** favicon, home-screen icon and manifest (the hot-linked flaticon is gone), header and footer.
  - **Web admin:** favicon, sidebar/top bar tile, and sign-in.
  - **Assets:** made by `brand/make_brand.py` from `brand/paradise-logo-source.png`. The glass frame is cropped away because launchers add their own shape.
- **Temporary test checkout (D-027, development only):**
  - "Pay ₹X · test mode" opens UPI (with a test QR that can't be paid), card or net banking.
  - "Simulate a failed payment" tests the failure path.
  - No money moves; payments are stored as provider `DEMO` and labelled everywhere.
  - Switched on with `DEMO_PAYMENTS=true`; it can't run in production.
- **Counter payments:** "Bank transfer" (NEFT/IMPS/RTGS, with UTR reference) alongside cash, UPI and card. Methods read in words on bookings and invoices, for example "Paid at counter (bank transfer)".
- **Walk-in booking:**
  - Document photos: driving licence and Aadhaar, front and back, from the camera or gallery. They are uploaded encrypted when the booking is created and recorded as verified for walk-ins.
  - New `POST /v1/staff/bookings/:id/documents`. The booking page can add missing documents later.
  - The screen is laid out as numbered steps (Car, Trip, Customer, Documents, Payment) that tick off as they are completed, with large Walk-in/Phone/WhatsApp buttons and a live total in the footer.

### Changed
- **Glass:** real blur only on Android 12+ and iOS; Android 11 uses a frosted tint.
- **Motion and testing:** lighter entrance animations and a steadier tab bar. Phone tests run on production-mode JS.
- **Sign-in and sign-up screens:** new header, "or" cards, and a "Sign in" link on sign-up.

### Fixed
- BUG-026: sign-up couldn't finish in development.
- BUG-027: the keyboard hid the bottom button.
- BUG-030: the walk-in car picker showed 12 of 14 cars, in small chips. It now shows large car cards.
- BUG-028: lag and stutter (measured: Home 1.5% janky frames, Explore 4%).

## 2026-11-21 · S-16: secure admin system, fleet finance, web admin, assistant (D-023)

### Added
- **Secure admin sign-in:**
  - Server-side setup command `npm run admin -- create | reset-password | unlock | list`, with one-time temporary passwords delivered in a private file.
  - A forced password change on first sign-in.
  - Account lockout, short staff sessions (24 h idle, 7 days maximum), a staff-only guard on every admin API, and a separate web-admin cookie.
- **Vehicle finance:**
  - Earned rental revenue: paid bookings only, refunds taken off, no GST or deposits.
  - Service costs and other vehicle expenses (insurance, tax, permits, fuel, …), net earnings per car, maintenance cost per km, rental days, completed bookings.
- **Analytics API:** day, week, month, year or custom ranges; car and branch filters; utilization; most profitable and highest maintenance car.
- **km tracking:**
  - Pickup and return times, condition photos, and confirmation for unusual readings.
  - Admin-only corrections with a reason, and a permanent odometer history.
- **Service management:** full service records (type, parts, centre, extra cost, next due km and date, receipt), alerts, maintenance blocks, and voiding wrong entries.
- **Paradise Assistant:** English, Hindi and Hinglish; read-only; database figures only. Animated orb and voice in the app (new native modules) and on the web (browser speech).
- **Android admin:** champagne-gold theme, executive dashboard, Insights tab, car profile with 5 history tabs, Service & maintenance screen, photo capture at handover and return, set-password screen.
- **Web admin panel** at `/admin/`: dashboard, fleet, car profile, bookings with handover and return, services, analytics, assistant. Responsive for desktop, tablet and phone, in dark and light themes.

### Changed
- **Passwords:** hashed with Argon2id. Old hashes are upgraded on sign-in. The API needs Node 24.7+.
- **Revenue figures:** everywhere they now follow the earned-revenue rule.
- **Fleet statuses:** Available, Booked, Rented, Overdue, Under maintenance, Inactive.
- **Database:**
  - Completed bookings, odometer history and the audit log are protected by triggers.
  - Bookings can't be deleted.
  - Migration 004 (additive).

### Fixed
- BUG-025: the reset command could change a password before it was sure it could show the new one.

## 2026-11-21 · S-15: admin app with fleet management

### Added
- **Admin app** for staff and admins, with its own glass tab bar:
  - **Today:** revenue this month, cars on trip, requests to review, service due, overdue returns, today's pickups and returns.
  - **Bookings:** the staff queue, plus walk-ins.
  - **Fleet:** every car's live state, registration, odometer, service bar and monthly revenue.
  - **Revenue:** 3/6/12-month chart and per-car breakdown.
  - **More:** profile and sign-out.
- **Car detail:** odometer, trips, km driven, all-time revenue, current or next booking, service status and history, a full trip list with km out/in and driver, and 12 months by month. Record a service; edit the registration, colour, interval, notes and odometer; retire a car.
- **Handover and return:** the odometer is required, the driver's name is recorded, and km driven is calculated.
- API: fleet, unit detail, unit edit, service log, revenue report; migration 003.

## 2026-11-21 · S-12 to S-14: sign-in fixes, document upload, separate staff sign-in

### Added
- Development-only temporary OTP: the API returns `devCode` while SMS is printed instead of sent, and the app fills it in. There is a test customer +91 90000 00001.
- `POST /v1/auth/staff/login` and a hidden staff sign-in screen in the app (press and hold the wordmark).

### Changed
- Staff and admin accounts can no longer use the customer sign-in (codes, customer password login, Google).

### Fixed
- BUG-024: document uploads on Android failed with "You appear to be offline".

## 2026-11-21 · S-11: glass UI (real blur)

### Added
- `expo-blur` 58.0.6. This is a native module, so the app had to be rebuilt.
- `Glass` component: real blur of the content underneath, a tint, a top sheen and a highlighted rim, with a `clear` variant for buttons over photos. `GlassTarget` marks the content to blur.
- `SegmentedControl` with a spring-animated thumb (Trips: Upcoming / Past / Cancelled).

### Changed
- The tab bar is now real glass. It floats over the screens, which scroll underneath it, and hides while the keyboard is open. Tab screens reserve bottom space with `useTabBarSpace()`.
- Car detail: the price bar, the title bar and the back and favourite buttons are glass. A soft fade at the bottom hides content below the price bar.

## 2026-11-21 · S-10: app UI and motion, phase 1

### Added
- `src/lib/motion.ts`: spring presets (press, snappy, gentle, pop), staggered `enter()`, and `fade()`. All of them follow the phone's "Remove animations" setting.
- `PressableScale`: press-and-release spring on the UI thread. Used by Button, IconButton, Card, Chip, VehicleCard and VehicleTile.
- `FloatingTabBar`: a floating rounded bar with an amber highlight that springs to the active tab. The active icon pops, with haptics.
- `ParallaxCarousel`: car carousels that snap card by card. Cards scale as they reach the centre, and photos drift against the swipe.

### Changed
- Design tokens moved to the design-system v2 palette: warmer amber `#F2B544` / `#E9A332`, dark text on amber, glass and shadow colours, larger radii.
- Primary button: amber gradient and a soft glow.
- Skeletons: a shimmer sweep instead of pulsing.
- Home: content enters in sequence; offer cards have a gradient.
- Car detail: parallax hero photo, a title bar that fades in on scroll, gallery dots that follow the swipe, a floating glass price bar that slides in.
- Onboarding: slides, badge and dots move with the finger.

## 2026-11-21 · S-08: design preview footer

### Changed
- Design preview v2 has a full footer: contact numbers, email, the Bhilai address with a Maps link, Instagram, and Rent and Help links.

## 2026-11-21 · S-07: sign-in options and backend

### Added
- API:
  - Sign in with Google (`POST /v1/auth/google`), and connect/disconnect Google (`POST`/`DELETE /v1/me/google`).
  - `signIn` options in `/v1/config`, and `googleLinked` on the user.
  - Migration 002 (`users.google_sub`).
- Website sign-in page in the new design, connected to the API:
  - Google, phone OTP, email + password, email one-time code
  - create account, forgot password, new-user profile step
- `PARADISE-WEB/src/services/auth.ts` (session handling) and `PARADISE-WEB/e2e/` (browser tests).

### Changed
- Website sessions survive reloads through an HttpOnly cookie. The API allows credentialed CORS for listed origins.
- `AuthTokens.refreshToken` is optional: website responses carry it only as a cookie.

### Removed
- Old browser-only sign-in functions in `PARADISE-WEB/src/services/api.ts`, which contained a `demo_pass` backdoor and admin-by-email (BUG-021, BUG-022).

## 2026-11-20 · S-06: UI redesign planning

### Added
- `UI_PLAN.md` (audit of the current UI and the redesign steps) and `DESIGN_SYSTEM.md` (draft v1, waiting for approval).
- Private design-direction preview canvas.

## 2026-11-20 · S-05: repository restructure

### Changed
- Website moved from the repository root to `PARADISE-WEB/` (git renames; code unchanged, same build output).
- Expo app moved from `mobile/` to `PARADISE-ANDROID/`.
- Prototype server (`server.ts`, `aiRoutes.ts`, `db.ts`, `Booking.ts`), `ai_service/` and the `ML` sub-module pointer moved to `legacy/`. The server now has its own `package.json`.
- `docs/` moved to `PROJECT-DOCUMENTATION/guides/`, with paths updated.
- CI: new `web` build job; Android job uses `PARADISE-ANDROID/`; Jest runs with a non-Indian time zone to prove IST handling.
- Root README rewritten for the new layout.

### Added
- `PROJECT-DOCUMENTATION/`: README, PROJECT_STRUCTURE, WEB_STATUS, ANDROID_STATUS, ARCHITECTURE, TASK_TRACKER, CURRENT_STATUS, DECISION_LOG, CHANGELOG, MIGRATION_PLAN.
- `DEVELOPMENT-LOGS/`: SESSION_LOG, DEVELOPMENT_HISTORY, BUG_LOG, TESTING_LOG.
- Root `CLAUDE.md` with the work-continuity routine (read status first, update logs after).

### Fixed
- Android unit-test files now pass TypeScript checks (BUG-012).

### Removed
- `"server"` script from the website's `package.json`. It pointed at `server.ts`, which now lives in `legacy/prototype-server` (`npm start` there).

## 2026-11-20 · S-04: platform build

### Added
- `backend/`: central API. Covers auth, catalogue, availability, pricing, bookings, documents, payments, notifications, staff tools, assistant and audit. PostgreSQL schema with an overlap-proof constraint; 50 tests.
- `mobile/` (now `PARADISE-ANDROID/`): Expo app with 28 screens; 12 unit tests.
- `services/pricing/`: demand model with an evaluation gate; 5 tests.
- `shared/api-types.ts`, `docs/` guides, `.github/workflows/ci.yml`.

## 2026-11-20 · S-01 to S-03

- Prototype server import fixed so it starts on Node 24 (BUG-011). `"server"` script added to the root `package.json`, then removed again in S-05.
- Capacitor wrapper added (S-02) and removed (S-03).

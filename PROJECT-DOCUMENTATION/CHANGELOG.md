# Changelog

Notable changes to the repository, newest first. Everything below up to S-05 is in commit `a6f615a` on branch `restructure-web-android-backend` (not yet merged into `main`).

## 2026-12-22 · Automatic OTA App Updates (Expo Updates / EAS Update)

### Added
- **Expo Updates & EAS Update config:** installed `expo-updates@58.0.24`, added `PARADISE-ANDROID/eas.json` (`development`, `staging`, `production`, `production-apk` channels), and configured `runtimeVersion: { policy: 'appVersion' }` + conditional `updates` in `app.config.ts` (safely disabled until `EAS_PROJECT_ID` is linked).
- **Safe background updater (`src/lib/updates.tsx`):** checks on startup, foreground resume (throttled), and every 30 min; downloads silently; defers restart banner during booking/payment/handover flows; preserves `SecureStore` sessions and cached data.
- **Super Admin App Updates screen & audit registry:** `src/app/admin/updates.tsx` (ADMIN-only), migration `021_app_updates.sql`, and ADMIN-only `/v1/staff/app-updates` endpoints (zero EAS/signing tokens stored).
- **Deployment guide:** `PROJECT-DOCUMENTATION/guides/OTA_UPDATES.md` (one-time bootstrap, OTA vs APK matrix, staging-first workflow, rollback, limitations).

## 2026-12-22 · Driving Licence Document Viewer & Flexible Vehicle Handover

### Added
- **Spacious Document Verification Viewer (Web & Android):** large full-aspect Driving Licence Front/Back & Aadhaar cards (`object-fit: contain` / `contentFit="contain"`, zero cropping), full-screen lightbox with zoom/pinch-to-zoom/pan/rotate/prev-next, protected original-quality download (`?download=1`), and inline **Approve / Re-upload / Reject (mandatory reason)** via `POST /v1/staff/documents/:id/review`.
- **Handover details (migration `020_handover_details.sql`):** `fuel_level_out`, `handover_checklist`, `handover_notes` alongside reused `pickup_at`, `handed_over_at`, `handed_over_by`.

### Changed
- **Removed fixed 3-hour handover restriction (`TOO_EARLY`):** authorized admins/staff can now complete vehicle handover at any time for confirmed bookings while preserving `scheduledPickupAt` separately from `actualHandoverAt`, recording early/late timing notes in the audit history, and keeping mandatory document verification (APP bookings), payment, booking status, and RBAC checks intact.

## 2026-12-22 · Cross-Platform Real-Time Synchronization (BUG-073)

### Added
- **Authenticated Socket.IO hub (`backend/src/lib/realtime.ts`):** JWT handshake via `verifyAccessToken()` checking live PostgreSQL session status, Express-matched CORS, role/permission rooms, non-sensitive invalidation payloads, and all 10 events (`booking:created`, `booking:updated`, `booking:cancelled`, `refund:requested`, `refund:updated`, `refund:approved`, `refund:rejected`, `payment:updated`, `inventory:updated`, `notification:created`).
- **Web Admin & Android real-time clients:** `PARADISE-WEB/src/admin/realtime.ts` (with `VITE_WS_URL` / Render direct-origin support) and `PARADISE-ANDROID/src/api/realtime.ts` (with `NetInfo` + `AppState` recovery), live `Live` / `Reconnecting` / `Offline` status badges, tab-focus refetch, and polling fallback when disconnected.
- **Unified Bookings & Refunds dashboards:** consistent status filters (`IN_REVIEW`..`EXPIRED`, `PENDING`/`APPROVED`/`COMPLETED`/`REJECTED`/`DECIDED`), branch/city filters, `"Mark counter refund paid"`, and truthful `gatewayStatus` so approved refunds are never marked completed until verified as `PROCESSED`.
- **Docs & config:** `PARADISE-WEB/.env.example` and `VITE_WS_URL` in `render.yaml`.

### Fixed
- **BUG-073:** diagnosed split-database setup (MacBook `localhost:3000/admin/` on local PG vs iPhone & Android APK on Render/Supabase) and added idempotency guard inside `requestRefund()`.

## 2026-12-20 · Smart Coupon & Discount Management (COUPON-01..05)

### Added
- **Migration `019_coupons.sql`:** `coupons`, `coupon_redemptions`, `coupon_events`, and immutable booking/quote snapshot columns (`coupon_id`, `coupon_code`, `discount_paise`, `original_rental_paise`).
- **Backend coupon engine (`modules/coupons/`):** `PERCENTAGE`, `FIXED`, and `FREE_ADDON` coupons; scope `ALL` / `VEHICLES` / `CATEGORIES`, city filters, caps, min booking amount, min/max days, new/existing customers, unlimited vs capped total/per-customer usage, auto-generated unique codes, effective statuses (`ACTIVE`, `SCHEDULED`, `EXPIRED`, `EXHAUSTED`, `PAUSED`, `INACTIVE`, `ARCHIVED`), advisory-lock reservation on booking create, redemption on confirm/capture, release on cancel/reject/expiry, immutable historical snapshots, refunds based on actual discounted paid amount, and analytics separating redeemed vs applied/abandoned/failed.
- **Admin UI:** Web **Marketing → Coupons & Discounts** (`/admin/#/coupons`) and Android **More → Coupons & discounts** (`/admin/coupons`) with analytics KPIs, search/filters, coupon cards, usage history, create/edit/pause/activate/archive controls.
- **Customer Checkout:** Web (`Booking.tsx`) and Android (`book/[vehicleId].tsx`, `PriceBreakdown.tsx`) coupon Apply/Remove calling server-side `POST /v1/quotes`; refundable deposit and GST excluded from discount by default.
- **Paradise Intelligence Hinglish control:** create (auto-code, named, specific cars, categories, cities, weekend), list active, update expiry/max-uses/discount cap, deactivate/reactivate with confirmation preview and DB read-back verification; active coupon codes added to STT hotwords.

### Fixed
- **BUG-072:** removed `/i` flag on uppercase coupon-code regex in `backend/src/modules/staff/assistant.ts` so lowercase `"weekend"` no longer collides with temporary pricing.

## 2026-12-20 · Paradise Intelligence Data Side (AIDATA-01..05) + Self-Learning Engine

### Added
- **Reference datasets (`assistant-data/`):** `DATASETS.md` with licenses verified directly against GitHub & Hugging Face APIs (`Hinglish-TOP` Apache-2.0 allowed; `COMI-LINGUA` marked UNVERIFIED due to `CC-BY-SA-4.0`/`CC-BY-4.0` conflict; `DSTC8 SGD RentalCars_*` `CC-BY-SA-4.0` opt-in only; `xLAM` & `IndicVoices` gated/not downloaded), plus `scripts/download_reference.py` downloading only into gitignored `assistant-data/raw/`.
- **Eval growth:** `assistant-data/scripts/generate_eval.py` generates **276** synthetic cases across all 21 tools + 24 edge/adversarial cases (`today = 2026-12-23` Wednesday verified in code; `reviewed: false`); `backend/scripts/run-evals.ts` (`npm run eval`) reports pass-rate per source, language, and tool and exits non-zero below `EVAL_MIN_PASS`.
- **Feedback loop (migration `018_assistant_feedback.sql`):** records `confirmed` / `rejected` / `expired` outcomes on assistant proposals; PII & live customer-name scrubbing; **"Galat hai"** button with optional short correction text on Web & Android preview cards; ADMIN-only `GET /v1/staff/assistant/feedback/export` and `assistant-data/scripts/export_feedback_to_eval.py` (`reviewed: false`).
- **STT vocabulary:** `GET /v1/staff/assistant/stt-vocabulary` serves live DB hotwords (fleet names/models/brands, cities, active pricing events, announcement titles) + Hinglish post-correction map (`swif` → `Swift`, `dhai hazaar` → `2500`, `das pratishat` → `10%`, `bada do` → `badha do`); Android passes `contextualStrings` to `expo-speech-recognition`.
- **Self-Learning Engine (migration `017_self_learning_engine.sql`):** hybrid learning engine & live **Learning Center** on Web (`/learning`) and Android (`admin/learning.tsx`).

### Fixed
- **BUG-068:** word-bounded `classifyRequest()` regexes & Hinglish lookup guard (`run-evals` dry-run `243/296` → `296/296`).
- **BUG-069:** `.passthrough()` on learning version patches so forbidden keys return `400 UNSAFE_LEARNING_PATCH`.
- **BUG-070:** write `expired` feedback outside the rolled-back transaction.
- **BUG-071:** include base model names (e.g. `"Swift"`) in STT hotwords.

### Security
- `.gitignore` now excludes `.env`, `.env.*` (keeping `!.env.example` / `!.env.test.example`), and `assistant-data/raw/`.

## 2026-11-23 · S-17 (night, later): Supabase database

### Added
- **Supabase hosts the test database (D-040).** The project is in Mumbai, the connection is verified over TLS (new `DATABASE_SSL_CA` setting), and the tables and starter data are in place. The API stays the only client. See `guides/SUPABASE.md`.

### Security
- **Migration 012:** Supabase's public key gets no access to our tables. Before the fix it could read and write them.

## 2026-11-23 · S-17 (night): lighter Live page, staff link in the app, any network in development

### Changed
- **Live page (web admin and app) is lighter and simpler (BUG-066).**
  - **Filters:** one row with counts: All, Moving, Parked, Offline, On trip, Workshop.
  - **Layout:** compact rows and a small "Test GPS" tag.
  - **Lighter:** no endless animations, and data refreshes after each GPS sync. The web page's idle work fell from 910 to 16 ms per 10 s.
- **App sign-in shows "Owner or staff? Sign in here" (BUG-065).**

### Fixed
- **Development only:** the website keeps working when the laptop changes network, for example a phone hotspot (BUG-064). Production still allows only `CORS_ORIGINS`.

## 2026-11-23 · S-17 (evening, last): smooth admin page changes, plain customer "My Trips"

### Changed
- **Admin panel:** page changes animate with View Transitions (the old page fades back, the new one rises in, the sidebar highlight glides). Pages keep their data and show it at once; the Fleet and Service data and car photos load after sign-in (BUG-062).
- **Customer "My Trips" page:** plain words and real counts. Removed the made-up figures and the empty Identity, Systems and Rewards tabs (BUG-063).
- **Local testing:** port 3000 now serves the production build (`vite preview`) instead of the development server.

## 2026-11-23 · S-17 (evening): Paradise Assistant on Claude

### Added
- **The admin Paradise Assistant can run on Claude (D-039).** It understands voice and text in English, Hindi and Hinglish, answers from live data, and prepares fleet and inventory changes for one-tap confirmation.
  - Changes it can make: prices, deposits, services, expenses, maintenance, status, registration, new car models, more cars of a model, and model and car details.
  - It switches on when `ANTHROPIC_API_KEY` is set; otherwise the built-in assistant answers.

## 2026-11-23 · S-17 (afternoon, last): staff sign-in code sent like customer OTP

### Changed
- **The staff second step is now a one-time code sent by SMS (or email), like customer sign-in (D-038), for now.**
  - The authenticator app (D-036) stays available with `STAFF_SECOND_STEP=authenticator`.
  - Until SMS is set up, the code is shown on screen in test mode.

## 2026-11-23 · S-17 (afternoon, later): every refund needs an admin's approval

### Changed
- **Refunds no longer go out automatically (D-037).** Each one waits as a request with a suggested amount: customer cancellations, staff cancellations, deposit returns and payment errors. Only an admin approves it, typing the amount (up to what was paid), or rejects it with a note for the customer.
- **Where to find it:**
  - the web admin: a Refunds page, a sidebar badge, an Overview card and the booking detail;
  - the Android admin: More → Refunds.
- **Customers** see "refund under review" and are told the decision.

## 2026-11-23 · S-17 (afternoon): two-step sign-in for the owner and staff, security fixes, glass top bar

### Added
- **Two-step sign-in for every owner and staff account (D-036):** the password, then a 6-digit code from an authenticator app, or a one-time backup code.
  - The first sign-in sets it up: a QR code on the website, or "Open in authenticator app" in the Android app.
  - `npm run admin -- reset-2fa` handles a lost phone.

### Security
- **BUG-060:**
  - Wrong staff passwords lock only the network they come from, so nobody can lock the owner out.
  - The customer sign-in form no longer reveals whether a staff password is right.
- **BUG-061:**
  - IPv6 addresses are grouped by /64 for every limit.
  - Daily caps on sign-in codes per number.
  - A limit on email changes.
  - The admin assistant no longer shows raw errors.
  - Secure cookies on HTTPS.
  - The website dev tools are updated (Vite 6.4.6; `npm audit` clean).

### Fixed
- **BUG-059:** the phone top bar stays frosted glass when scrolling. Eight other colour classes that produced no CSS now work.

## 2026-11-23 · S-17 (late morning): shorter owner and staff sessions

### Changed
- Owner and staff sessions now end 12 hours after the password sign-in. They used to last 24 hours without use, up to 7 days.
- The web admin's sign-in cookie ends when the browser is closed, so the next visit asks for the ID and password (D-035, BUG-058).

### Fixed
- The server was down because the disk was full; Android tools removed by CleanMyMac were reinstalled (only the parts the build needs) (BUG-057).

## 2026-11-23 · S-17 (evening): the website feels like the app on phones and tablets

### Added
- **Customer site:**
  - a floating glass tab bar with a sliding gold pill (Home · Cars · Trips · Ask · Account), with an account sheet;
  - pages slide in and out like the app;
  - deeper pages have their own top bar with Back;
  - the car page has a sticky price and Book now bar;
  - filters in a bottom sheet you drag down to close;
  - Slide to pay on touch screens.
- **Admin panel on phones:** a glass tab bar with the sliding pill; pop-ups are bottom sheets you drag down to close.
- Haptic taps on Android phones.

### Changed
- Referral section marked "coming soon" (no amounts).
- Insurance card: "Fully insured".
- Second phone number corrected to +91 90099 88534.
- Studio removed from the menus (D-034).

### Fixed
- Car-list filters were unreachable between 1024 and 1279 px wide.

## 2026-11-23 · S-17: phone fixes on the website and admin panel (BUG-056)

### Fixed
- **Website menu:** it can be closed again (✕, a tap outside, Back, Esc) and sits under the header.
- **Back button:** moves between the site's pages instead of leaving the site.
- **Website chat:** fills the phone screen and opens from the header; no floating button over cars and prices.
- **Footer:** only working links (tap-to-call, Instagram, directions, cars, sign-in); the wrong email address is removed.
- **Staff or admin signing in on the website:** taken to the staff sign-in with their ID filled in.
- **Admin panel on phones:**
  - the Analytics tab only for those allowed;
  - the assistant opens from the top bar (no floating orb), and Back closes it;
  - pop-ups sit above the tab bar;
  - thumb-sized buttons; service rows no longer squeezed;
  - sign out asks first.
- Plain wording replaces "Mission control", "Terminate signal", "Search unit", "Neural gateway" and others.

## 2026-11-22 · S-17 (late night): smoother website scrolling on phones (BUG-055)

### Changed
- Phones and touch screens:
  - the gold border beam keeps its moving line but drops its blurred glow, and pauses while a finger scrolls;
  - Home sections appear at once instead of fading in mid-scroll;
  - glass blurs are 16 px; the navbar drops its blur once scrolled.
- The search card's section pauses its animation when off screen.
- Measured: 87.5% → 98–99% smooth frames in the phone-sized test; 94% → 95–97% on the real phone (T-70).

## 2026-11-22 · S-17 (night): Live page — full-screen map, deep review fixes, Live tab (GPS-01)

### Added
- **Full-screen map:**
  - **web:** a button on the map; Esc leaves.
  - **Android:** an expand button; the sheet, title, counts and tab bar slide away. Tapping a car shows a small card with Details and Navigate.
- **Android admin bottom bar:** Today · Bookings · Fleet · **Live** · More. Insights moved to More (T-67).
- **Map types** Auto / Dark / Light / Streets on both, remembered per device. Satellite, hybrid and Mappls types wait for a Mappls web token.
- **Web:** zoom buttons with the map tools; keyboard-reachable car markers; Esc steps back (map types, full screen, history, panel); a click on empty map closes the panel.
- **Android:**
  - map buttons ride on top of the sheet;
  - a tap on the map tucks the list away;
  - the handle resizes on tap and with TalkBack;
  - "Loading map…" and "map tiles aren't loading" notices;
  - today's history refreshes every minute.

### Fixed
- BUG-049 to BUG-053:
  - "Fit all" no longer keeps snapping the map back;
  - the history route is drawn reliably and kept across map types, and the newest request wins;
  - car labels no longer overlap;
  - the phone panel no longer squashes its rows;
  - the tools stay visible at laptop widths;
  - Android: the sheet's bottom content can be reached; no sheet jump on tap; the map state is restored after a renderer restart; back steps out one level at a time;
  - the Online and Moving chips filter;
  - heading arrows turn smoothly.
- BUG-054, found on the phone (T-69): status bar readable over light maps; clearer selected chips; map credits no longer cut off; routes framed below the header; the map-type picker stays on screen.

## 2026-11-22 · S-17 (evening): Live fleet tracking (GPS-01, test data until Pinpoint)

### Added
- **Backend GPS service** (`/v1/staff/tracking/*`):
  - provider interface; an empty Pinpoint connector (waiting for the vendor's docs); a labelled simulated provider for development;
  - fix validation; trips and stops from recorded fixes only;
  - polling with back-off; tracker-to-car linking;
  - `tracking:view` / `tracking:history` permissions; audit logs; migration 008.
- **Web admin → Live:** map with gliding markers, sidebar search and filters, detail panel (Navigate, History & trips, Vehicle details), history with trips and stops, tracker linking, light and dark map, phone layout.
- **Android admin → Live fleet tracking:** full-screen map (MapLibre bundled into the app, WebView), draggable bottom sheet with list, filters, details, Google Maps navigation, history and tracker linking.
- Docs: `guides/FLEET_TRACKING.md`; CSP additions in `web-security-headers.md`.

## 2026-11-22 · S-17 (afternoon): free test deployment prepared (Render)

### Added
- `render.yaml`: the API and PostgreSQL on Render's free plan, in test mode (codes shown, test checkout), for sharing the app with testers (D-031).
- API: `DOCUMENT_STORAGE=database` keeps encrypted documents in PostgreSQL for hosts whose disk is wiped on restart (migration 007).

### Changed
- App: after a quiet spell the app waits for a sleeping server to wake (one `/health` call, up to 75 s) instead of timing out.
- API: `DOCUMENT_ENCRYPTION_KEY` may also be base64 of 32 bytes.

## 2026-11-22 · S-17 (noon): smoother cards, sign-in animations, "Code sent" / "Verified", light mode

### Added
- **Card effects:** a soft touch glow that follows the finger on cards; a soft lift shadow in light mode.
- **Sign-in:** the screen rises in; the logo pops with a one-time gold bloom; content arrives in steps.
- **"Code sent" and "Verified":** slower, premium moments: a self-drawing tick in a white disc, a sheen, a ring ripple on Verified, and matching haptics (a tap on Code sent, a success double pulse on Verified).

### Changed
- **Light mode (BUG-045):** a warm cream palette, a lighter film wash, a round glow in the sign-in header (no strip), a warmer frosted tab bar, and badges on car photos with a solid backing so "Available" is readable.
- **Smoothness:** the border beam steps at 30 fps; no forced software blur on Android 11.

## 2026-11-22 · S-17 (morning): website on the real API, one sign-in page, security hardening

### Added
- **Website on the real API (WEB-02):** cars, availability, a 4-step booking (Trip with the server quote, Driver, Documents, Review), my bookings with the rental pass, test checkout with the success/failure screen, cancellation with the refund preview, and the customer notification banner.
- **One sign-in page (D-030):** customers use a code (shown and filled in while SMS isn't set up); owner and staff use "Owner or staff? Sign in here", which opens the admin panel's own sign-in.

### Security (BUG-039 to BUG-044)
- **API:**
  - reset codes are never returned in responses;
  - staff and owner accounts can't be reset with a code;
  - dev sign-in needs an explicit `DEV_SIGN_IN`;
  - the API listens on `HOST` (localhost by default);
  - staff web sessions only from `ADMIN_ORIGINS`;
  - at most 2 open unpaid requests (race-safe);
  - approving needs `documents:view`;
  - sign-in is checked before uploads are read;
  - verified documents are locked during a live booking;
  - logout can't be undone by a concurrent refresh;
  - a refunded Razorpay payment never confirms a booking;
  - the assistant's odometer limits.
- **Website:**
  - no AI key in the bundle (the assistant goes through the API);
  - Tailwind built at build time (no third-party script);
  - frame and other security headers;
  - no service worker or import map;
  - retired legacy code removed from the bundle;
  - unused server packages removed (npm audit: 0);
  - document blob URLs revoked;
  - sign-out race fixed.
- **Android:**
  - sign-in codes never come from links;
  - cleartext only for the dev API host, and a production build needs https;
  - release builds signed with a private key (no debug key);
  - no screenshots on the staff document screen.

## 2026-11-22 · S-17 (night): rental pass, website parity, smoother film, shareable APK

### Added
- **Rental pass:**
  - The app's booking page (`RentalPass`) and the customer website's Dashboard show Kokonut UI's "Boarding Pass", made for a car booking.
  - Only changed characters roll over (0.32 s, 0.06 s apart). A changed value turns orange, with the old one struck through.
  - Notched tear line, barcode, driver and pickup code.
  - It replaces the tilting ticket on the app's booking page (`BookingPass` is kept).
- **Website:**
  - The fleet film behind every customer page (wide and portrait cuts, 30 fps) and the admin panel.
  - Step progress on the booking form.
  - The payment success and failure screens on Pay now.
  - The rental pass on confirmed bookings.
  - An in-panel notification banner in the website admin panel.
- **Admin (app):**
  - The film behind every admin tab and staff sign-in.
  - Step progress and a "Payment received" moment on walk-in bookings.
  - The Settings link mentions haptics and motion.
- **Slide to pay:** detent vibrations get firmer along the track (light, medium, heavy), with a firm confirm at the release point.
- **Motion:** "Full motion" is the default (existing phones migrate from "Follow phone").
- **APK to share:** `releases/Paradise-Car-Rental.apk`, which talks to the laptop's API over Wi-Fi.

### Changed
- The film is a little less blurred (sigma 9). It's 30 fps on the phone, and each tab group shares one film (no reload on tab switches).

### Fixed
- BUG-036: black flash and stutter when switching admin tabs (app and website).

## 2026-11-22 · S-17 (later): fleet film background, payment result, step progress, in-app notifications

### Added
- **Fleet film background:**
  - Built from the owner's 87 MB Thar GIF: 8 s, 720p, 60 fps, about 1.9 MB.
  - The blur (sigma 12) and grade are baked in when it's made (`brand/backdrop/make_backdrop.sh`), plus a theme-coloured wash in the app.
  - Shown behind Sign in, Sign up, the OTP and email sign-in steps, Home and Profile (`DriveBackdrop`, `Screen backdrop`).
  - It plays only on the screen in front, is muted and doesn't interrupt other audio. Reduce motion shows a still frame.
  - Adds `expo-video`.
- **Payment result (`PaymentResult`):** a full-screen moment, shown only after the server's answer.
  - **Success:** a green disc springs in (260/14), the tick draws itself, rings ripple out, sparks burst, and the success vibration plays. Then it goes to Trips after 2.6 s, or at once with "View my trips" or Back.
  - **Failure:** a red cross, a shake, the failed vibration and what happens to the money, with Try again or Close.
  - A cancelled checkout only shows a note.
- **Step progress (`StepProgress`)** on the 4-step booking form ("Step Progress" motion study).
  - Springs: line 160/22, fill 260/24, tick 140/20, pop 500/14, current step 300/26.
  - Gold line and finished steps; the current step in the text colour.
  - Earlier steps can be tapped; all four turn gold when the request is sent.
- **In-app notification banner (`NotificationBanner`):** new inbox items appear as a card dropping from the top.
  - Coloured icon per type; stays 5 s (holding keeps it).
  - Tap opens the booking and marks it read; flick up to dismiss.
  - The inbox is polled every 20 s while the app is open.
  - Pushes that arrive while the app is open use this banner instead of the system one.
  - The notification channel now uses heads-up vibration and lights.

### Fixed
- After a successful payment the app landed on Home instead of Trips. It now does a single `dismissTo('/trips')`.

## 2026-11-22 · S-17: pull to refresh, app opens without the laptop

### Added
- **Android pull to refresh** ("Pull to Refresh" motion study, same springs: list follow 900/50, return 260/18, drop 380/20, drop size 420/18, spinner 400/26; threshold 88 px).
  - A gold drop stretches out of a small handle, pops at the threshold (one haptic tick), snaps off and becomes the spinner while the list waits.
  - The words change as you pull: "Pull to refresh" → "Release to refresh" → "Updating…" → "Up to date".
  - Replaces Android's standard spinner on all 15 screens that refresh (`components/PullToRefresh.tsx`, used by `Screen` and by Trips, Explore and admin Bookings).
  - The spinner shows only when you pull, not during background updates.
  - Reduce motion makes every spring settle without overshoot.

### Fixed
- **The app would not open:** the debug build needed the laptop's Metro server. A release build with the code embedded is now on the phone.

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

- **Springy mobile field on sign-in** ("Springy input" motion study, same springs: caret 700/32, label 420/26, shake 700/10, morph 300/20):
  - Digits bounce in and the caret stretches as it moves; the number is grouped "98765 43210".
  - A wrong number shakes red; sending turns the field into a green "Code sent to +91 …" pill.
- **"Submit booking request" loading → success button** ("Loading to success", springs 300/22, 400/30, 300/28, 220/20, 200/30, 120/20): the button closes into a spinner, then opens into a green "Request sent" pill with a check before the booking opens. A failure brings the button back.
- **Home: "Visit or call us" card** with the website footer's phones, email, address (Maps) and Instagram.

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
- BUG-032: after signing in, the app went back to the login page; it now lands on Home.
- "+91" and the typed number weren't on one line in phone fields; fixed in the shared field.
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

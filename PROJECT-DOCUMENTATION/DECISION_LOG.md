# Decision log

Newest last. "Owner" = decided by the project owner; "Engineering" = technical choice made during development, open to review.

| ID | Date | Decision | By | Why | Consequence |
|---|---|---|---|---|---|
| D-001 | 2026-11-20 | **Staff approve a booking before the customer pays.** Booking → car held for a review window → approved → payment window → confirmed | Owner | Documents (DL, Aadhaar) must be checked before taking money | Rejections cost the customer nothing. Review and payment windows are admin settings (120 min each by default) |
| D-002 | 2026-11-20 | **PostgreSQL replaces MongoDB** | Owner | Overlapping bookings must be impossible at database level, and transactions are needed for payments | Exclusion constraint on `allocations`. The MongoDB prototype is now in `legacy/` |
| D-003 | 2026-11-20 | **React Native + Expo for the mobile app; the Capacitor wrapper was removed** | Owner | A real native app, not a wrapped website; one codebase for Android and later iOS | `PARADISE-ANDROID/` |
| D-004 | 2026-11-20 | One central API (`backend/`) for website, Android, iOS and admin | Owner brief | Single source of truth for prices, availability, bookings | Apps contain no business rules |
| D-005 | 2026-11-20 | API on Node 24 running TypeScript directly (no build step), Express 5, raw SQL migrations, zod validation | Engineering | Fewer moving parts and dependencies; SQL needed for exclusion constraints | `npm start` runs `src/server.ts` |
| D-006 | 2026-11-20 | Money in paise (integers); times stored in UTC, shown in IST | Engineering | No rounding errors; same dates whatever the phone's time zone | Covered by unit tests |
| D-007 | 2026-11-20 | Razorpay orders, capture and refunds happen only on the server; the app never sees the secret | Engineering / brief | Prevents fake or altered payments | Payment confirms only after server-side signature and amount checks |
| D-008 | 2026-11-20 | Pricing model switches itself on only after it beats a seasonal baseline on 180+ days and 300+ bookings of real history; no synthetic training data in production | Engineering / brief | Avoid charging prices from an unproven model | Until then prices come from published rules |
| D-009 | 2026-11-20 | ID documents encrypted (AES-256-GCM) at rest, viewable only with `documents:view`, every view audited | Engineering | Personal data protection (DPDP Act) | Local encrypted disk now; cloud storage before scaling (BE-07) |
| D-010 | 2026-11-20 | Repository split into `PARADISE-WEB/`, `PARADISE-ANDROID/`, shared `backend/` + `services/pricing/` + `shared/`, and `legacy/` | Owner request | Keep web and mobile code apart; one backend | MIGRATION_PLAN.md. **This replaces the `apps/*` layout proposed in the earlier blueprint** |
| D-011 | 2026-11-20 | Old prototype server and AI code kept in `legacy/`, not deleted | Engineering | The website's socket still connects to it, and nothing may be removed without approval | Can be deleted once WEB-02 is done and the owner agrees |
| D-012 | 2026-11-20 | Website left exactly as it was during the move (dependencies included) | Engineering | Rule: don't change or remove website functionality during restructuring | Clean-up tracked as WEB-08 |
| D-013 | 2026-11-20 | Browser testing used headless Chrome over the DevTools protocol because the Claude-in-Chrome MCP tools were not connected | Engineering | The brief requires real browser checks and honesty when MCP is missing | Results in TESTING_LOG; switch to MCP Chrome when connected (DOC-03) |
| D-015 | 2026-11-20 | **Open, waiting for the owner.** The website shows invented figures as if real: "Security rating level 5", "1,240 P reward credits", "Security tier T-Prime", "8 units ready". Proposal: remove them, or show only real data (trip count, documents status), until a real rewards programme exists | — | Rule: no dummy data presented as real | Blocks U-05 |
| D-016 | 2026-11-20 | **Proposed, waiting for the owner (U-01).** Design direction "quiet luxury": one amber accent (#F2B544), Plus Jakarta Sans only, sentence case, surfaces instead of borders, glass only on floating bars, plain wording | Engineering proposal | Brief asks for a premium, iOS-inspired, original identity. Keeps the existing black and amber brand and fonts, so no new font dependencies | DESIGN_SYSTEM.md |
| D-017 | 2026-11-21 | Website sessions: access token in memory only; refresh token in an HttpOnly, SameSite=Strict cookie scoped to /v1/auth, honoured only with the `X-Paradise-Client: web` header | Engineering | Page scripts (and any XSS) can never read the long-lived token; cross-site requests cannot use the cookie | Apps unchanged (token in secure storage). Production needs the API and website on the same site (e.g. api.paradise.in + paradise.in) |
| D-018 | 2026-11-21 | Google sign-in links to an existing account only if that account's email was already verified; otherwise the owner signs in another way and connects Google from the profile | Engineering | Blocks "pre-registration" account takeover | Error code ACCOUNT_LINK_REQUIRED explains what to do |
| D-019 | 2026-11-21 | New accounts are created by phone OTP or Google. Email one-time codes sign in existing accounts only | Engineering (existing behaviour kept) | Every customer has a verified phone or a Google-verified email | Email + password registration still verifies the phone once |
| D-014 | 2026-11-20 | Open questions, **waiting for the owner**: Aadhaar approach (masked upload vs DigiLocker); book a specific car or a model; future of Creative Studio; whether the old site is live with the exposed Gemini key; hosting and budget; where the missing `ML` sub-module code is | — | — | Tracked in TASK_TRACKER (OPS-02, WEB-03) |


## D-020 · 21 Nov 2026 · Add `expo-blur` for the glass UI

**Context:** the owner asked for an "iOS type glass UI". A frosted look needs real background blur, and React Native has no built-in blur.

**Decision:** add `expo-blur` (the Expo SDK 58 package; uses the Dimezis BlurView library on Android). The blurred content is wrapped in `BlurTargetView`, and the glass sits outside it.

**Trade-offs:**
- **Android 11 and older:** blur runs on RenderScript, which costs more CPU. The owner's test phone is a Pixel 4a on Android 11.
- **Android 12 and newer:** blur uses the faster RenderNode path.
- **Rebuild:** adding a native module meant one native rebuild.
- **Without a blur target:** the glass falls back to a solid tint.


## D-021 · 21 Nov 2026 · Separate staff sign-in

**Owner request:** separate ID and password for admins and customers, without showing an "admin / customer" choice on the login screen.

**Decision:**
- **Customers** sign in as before: phone code, email code, email + password, or Google.
- **Staff and admins** sign in only at `POST /v1/auth/staff/login`, with a staff ID (work email or mobile) and a password.
- **Enforced by the API:** the customer sign-in routes (`/otp/verify`, `/login`, `/google`) refuse staff accounts with `403 USE_STAFF_SIGN_IN`. The staff route gives customers, unknown IDs and wrong passwords the same 401 answer, so it never reveals who is staff.
- **Staff limits are stricter:** 5 attempts per ID per 15 minutes and 20 per network. Every staff sign-in is audited (`auth.staff_login`).

**App:** the staff sign-in screen is unlinked. It opens by pressing and holding the PARADISE wordmark on the sign-in screen for about 1 second, or through `paradise://staff-sign-in`. A customer session on the phone is ended on the server when staff sign in.

**Trade-offs:**
- Hiding the entry point is convenience, not security. Security comes from the staff password, the rate limits and the audit log.
- The website's customer sign-in now refuses staff accounts. The website needs its own staff sign-in before its Admin page is wired to the API (WEB-02).


## D-022 · 21 Nov 2026 · Admin app: fleet, odometer, service and revenue

**Owner request:**
- A separate admin UI with full inventory management and details for every car.
- At handover and return: km out, km in, and who took the car.
- Service due by km.
- Revenue per car per month, with full history.

**Decisions:**
- **Unit of tracking:** each physical car (`vehicle_units`), not the listing. Migration 003 adds:
  - the odometer, the service interval (default 10,000 km), and the last service km and date;
  - handover fields on `bookings` (km out/in, driven by, who handed over and took back, and when);
  - a `unit_services` log.
- **Odometer is required** at handover and return. It can never go below the car's last reading, and the return reading can't be below the handover reading. Admins can correct a meter reading; every change is audited.
- **Service due** = last recorded service km + interval. With no service recorded, the app asks staff to record the last one.
- **Revenue** = rental income excluding GST and the refundable deposit, from bookings that are confirmed, on rent or completed, counted in the India-time month of pickup. Deposit deductions and retained late-cancellation charges are not counted yet.
- **Permissions:** staff with `bookings:review` see the fleet; editing needs `vehicles:manage`; money needs `reports:view` (otherwise the amounts come back as null).
- **App:** staff and admins open a separate app area `/admin`, with its own glass tab bar (Today, Bookings, Fleet, Revenue, More). The customer tabs redirect staff there, and the old `/staff` link redirects to `/admin/bookings`.


## D-023 · 21 Nov 2026 · Secure admin system, vehicle finance, service management, admin assistant

**Owner request (S-16):**
- A separate secure admin login.
- Fleet dashboard with per-car finances and service management.
- km tracking with condition photos.
- Profit analytics.
- A premium iOS-inspired admin UI with a Siri-inspired assistant.
- Web and Android must share the same data.

**What already existed, and was kept:**
- **Auth:** JWT access tokens (15 min, HS256) with rotating refresh tokens and theft detection.
- **RBAC:** CUSTOMER / STAFF with permissions / ADMIN.
- Separate staff sign-in (D-021), odometer readings at handover and return (D-022).
- Maintenance blocks that already make a car unbookable, through the database exclusion constraint.

**Security decisions:**
- **Password hashing: Argon2id**, using Node.js's built-in `crypto.argon2`.
  - No new dependency.
  - The API now needs Node 24.7+ and refuses to start without it.
  - Old scrypt hashes still verify and are re-hashed on the next successful sign-in.
- **"Super Admin" = role `ADMIN`** (every permission). No new role was added.
  - Admin-only actions: odometer corrections, lowering a car's odometer, voiding service and expense entries.
- **Admin creation is server-side only:** `npm run admin -- create|reset-password|unlock|list`.
  - A 20-character random temporary password is delivered once: a new mode-600 file, or an interactive terminal.
  - The command refuses pipes and logs, and checks it can deliver before it changes anything (see BUG-025).
- **`must_change_password`:**
  - Every `/v1/staff/*` call returns 403 until it is changed.
  - Staff password rule: 12+ characters, upper and lower case, a digit, and not the old password.
- **Lockout:**
  - 5 consecutive wrong passwords → 15 min; 10 → 1 h; 15 → 24 h. Audited.
  - The answer is identical to a rate-limited unknown ID, so it doesn't reveal which IDs exist.
- **Staff sessions:** 24 h sliding idle timeout and a 7-day maximum. Customers keep 30 days.
- **Guard on the whole `/v1/staff` router:** refuses customers and anonymous callers before any route runs, as well as the per-route permission checks.
- **Web admin cookie:** its own HttpOnly cookie (`paradise_admin_rt`, `X-Paradise-Client: web-admin`), so an admin session and a customer session in one browser never overwrite each other.

**Money rules (all computed in PostgreSQL, see `backend/src/modules/staff/fleet.ts`):**
- **Earned rental revenue:**
  - Only bookings with a captured payment count.
  - Gross = rental excluding GST and the deposit.
  - Earned = gross minus the rental part of cancellation and adjustment refunds (taken net of GST).
  - Deposit refunds and deductions are never revenue.
  - Refunding a duplicate payment does not reduce revenue.
  - A cancelled booking earns only what was kept. Unpaid, rejected and expired bookings earn nothing.
- **Refund purpose:** refunds now record `purpose` (DEPOSIT / CANCELLATION / ADJUSTMENT). Existing rows were backfilled from their reason text.
- **Dating:** revenue by India-time pickup date; expenses by service or spend date.
- **Expenses:**
  - Service records: cost plus additional costs. Routine = routine, inspection, other; repairs = repair, tyres, battery, accident.
  - Other vehicle expenses: insurance, road tax, permit, PUC and fitness, fuel, cleaning, parking and toll, fines, accessories, other.
- **Net vehicle earnings** = earned rental revenue − total vehicle expenses.
- **Utilization** = time cars were actually out (handover → return) ÷ time active cars existed in the period, up to now.
- **Branch filter:** uses each car's home branch (`vehicle_units.home_city`, set in Edit car). It is empty until set.

**Record integrity:**
- **Permanent odometer log:** `odometer_readings` keeps every pickup, return, service, manual and correction reading. It is backfilled from existing data, and a trigger forbids UPDATE and DELETE.
- **Unusual readings need confirmation:**
  - at pickup, more than 3,000 km above the last reading;
  - at return, more than 1,000 km per rental day.
- **Corrections:** admin-only, with a reason (≥10 characters) and `confirm: true`. The old value stays in the history, plus an audit entry and a booking event.
- **Completed bookings are frozen by a trigger:** money, dates, car, customer and readings. A reading can change only inside the correction endpoint's transaction (`SET LOCAL paradise.correction = 'on'`).
- **No deletion:** bookings can't be deleted; `audit_log` can't be updated or deleted; wrong service and expense entries are voided (kept, not counted), never deleted.
- **Files:** condition photos and receipts are stored encrypted like ID documents.
  - Photos: JPEG/PNG/WebP, up to 16 per stage.
  - Receipts: image or PDF, one per entry, never replaced.

**Fleet status:**
- AVAILABLE · BOOKED (a confirmed or approved booking starts within 24 h) · ON_RENT · OVERDUE · MAINTENANCE · RETIRED (shown as "Inactive").
- **Service alerts:** due soon within 1,000 km or 14 days; overdue past the due km or date. A service can set its own next-due km and date; otherwise last service + interval.

**Admin assistant:**
- Deliberately **rule-based, not an LLM:** it parses English, Hindi (Devanagari) and Hinglish into fixed intents and answers with the same analytics functions the dashboards use, so it can't invent figures. There's also no Gemini key yet (AI-02).
- **Read-only:** requests to add, change, cancel or delete are refused and pointed at the screen where a person confirms.
- **Permissions:** money answers need `reports:view`.
- **Voice on Android:** `expo-speech-recognition` (listening, en-IN / hi-IN) and `expo-speech` (reading replies aloud). Both are native modules, loaded only if present, so older builds fall back to typing.
- **Voice on the web:** the browser's Web Speech API.
- **The orb is original:** gradients and transforms; no Apple assets, names or iOS-only APIs.

**UI:**
- The admin area (`/admin`, `/staff`) gets its own palette: charcoal with champagne gold (`adminDark`), or a warm light alternative (`adminLight`), following the theme setting.
- **Web admin:** a separate Vite entry `PARADISE-WEB/admin/` on the same API (WEB-09). The public site and its old browser-storage Admin page are untouched.

**Not done / limits:**
- City/branch for revenue uses the car's home branch, not the booking's pickup city.
- Revenue isn't split pro rata across months for trips that span a month end: it counts in the pickup month.
- PDF receipts show as a link (no preview) in the app.


## D-024 · 21 Nov 2026 · Weekend offer: 12 hours free on 3+ day trips

**Owner request:** add the "Special Weekend Offer" from a poster: book any car for 3 days and get 12 hours of extension free.

**Owner's choices** (asked, 21 Nov 2026):
- **Eligibility:** only pickups on Friday, Saturday or Sunday.
- **Branding:** Paradise only. The poster's "Bamleshwari Car Rental" name and phone numbers are not used.
- **Duration:** pickups up to 31 Dec 2026.

**Rule (backend only):**
- Pickup on Fri, Sat or Sun (India time), on or before `weekendExtensionEndsOn`, with at least 3 full days.
- Up to 12 extra hours are not charged. Example: 3 days 12 hours is charged as 3 days.
- More than 12 extra hours: the extra day is charged as before.
- The car is still blocked for the real period.
- **Settings:** `pricing.weekendExtensionEnabled`, `weekendExtensionHours` (12), `weekendExtensionMinDays` (3), `weekendExtensionEndsOn` ('2026-12-31'). An admin can change or switch it off with `PUT /v1/staff/settings`.
- **Stacking:** the price breakdown shows a "Weekend offer: 12 hours free" factor. The existing weekend surcharge and the 3+ day discount still apply as before.

**Where it shows:**
- The home feed offers (app home cards), generated from the rule, so what is advertised is what is charged.
- The app's price breakdown, with a "1 day free" badge.
- The website's top banner. Note: the public website's own booking flow is still not on the API (WEB-02), so the website only advertises the offer.


## D-025 · 21 Nov 2026 · Border beam animates even with "reduce motion"

**Owner request:** add the Beam effect (border-beam by Libraries.dev, web only). It is on the website search card and the web admin's net-earnings card, in gold.

**Choice:** after being told their Mac has Reduce Motion on (which stopped the beam), the owner chose **"Always animate the beam"** for all visitors.

**Trade-off:** this ignores the visitor's reduced-motion setting for one decorative, slow, thin edge light. The rest of the site's motion is unchanged.

**How to reverse:** delete the `ALWAYS_MOVE` CSS in `PARADISE-WEB/src/shared/GoldBeam.tsx`, which returns the beam to the library's default behaviour.


## D-026 · 21 Nov 2026 · The admin assistant can change fleet and service records, after confirmation

**Owner request:** change fleet or service records through the assistant by voice or text, for example "Thar Roxx ka price kam kardo ya zyada kardo", including several changes in one sentence.

**Decision:** propose first, apply only after explicit confirmation. This keeps D-023's rule that the assistant never changes money or inventory without the admin confirming.

**What it understands** (rule-based; English, Hindi and Hinglish; Devanagari car names map to fleet names):
- daily price and deposit, up or down by ₹ or %, or set to a value;
- the service interval;
- recording a service (type, km, cost) and adding an expense (insurance, tax, permit, PUC, fuel, cleaning, parking/toll, fine, accessories);
- putting a car under maintenance for N days or until tomorrow, and taking it out again;
- marking a car inactive or active;
- setting a registration number.

**Safety:**
- **Nothing is ever guessed.** An ambiguous car (two Scorpio models), a missing amount or a missing end date makes the assistant ask back.
- **Proposals are stored on the server** (`assistant_proposals`, migration 005). The client only sends the id back, so a proposal can't be changed on the way.
- **Expiry and replacement:** a proposal expires after 10 minutes, and a new request replaces an earlier one still waiting.
- **Confirm:** the Confirm button (`POST /v1/staff/assistant/proposals/:id/confirm`), or a short "haan / yes / confirm" message, which applies the latest pending proposal. "Nahi / cancel" cancels it.
- **All or nothing.** Changes apply in one transaction with the same limits as the screens: price ₹100–₹1,00,000, the car's price range, no making a car inactive with open bookings, no maintenance over bookings, unique registration.
  - If a value changed after the proposal was made, nothing is applied, and the proposal is marked FAILED so it can't be retried by accident.
- **Audit:** every change is logged with `via: 'assistant'` and the proposal id.
- **Permission:** changes need `vehicles:manage`; a proposal can only be confirmed by the person who made it.
- **Still refused:** booking actions (approve, cancel, refund) and deleting records.

## D-027 · 21 Nov 2026 · Temporary test checkout (UPI / card / net banking) until Razorpay is connected

**Owner request:** "just give me temporary option for payment and fake qr for upi".

**Context:**
- Real online payment (Razorpay Checkout) is built but has no keys yet.
- The original spec says "Do not simulate successful payments". The owner has now asked for a temporary simulated one, so it is built in a way that can never be mistaken for, or turn into, real money handling.

**Decision:** a test checkout behind `DEMO_PAYMENTS=true`.

**Safety:**
- **Development only:**
  - the API refuses to start in production with the flag on;
  - it switches itself off as soon as Razorpay keys are set;
  - the flag defaults to `false`.
- **Payments stored apart:** provider `'DEMO'` (migration 006), so test payments are always told apart from real Razorpay and counter payments. They read "Test payment (UPI) · no money received" in the app, the admin and invoices.
- **Same path as a real payment:** a test payment goes through the same rules as a real capture (approved booking, open payment window, booking owner only) and confirms through the same code. Refunds of test payments are settled at once with no gateway call.
- **The "UPI QR" is a decorative pattern** with a TEST badge. It encodes nothing, so no UPI app can send money anywhere with it. A made-up UPI ID could belong to a real stranger, so none is shown.
- **The card form never leaves the phone:** only the method (`upi` / `card` / `netbanking`) is sent.
- **"Simulate a failed payment"** tests the failure path.

**Removal:** set `DEMO_PAYMENTS=false` (or add the Razorpay keys). To clean up test data later, run `SELECT * FROM payments WHERE provider = 'DEMO'`.

**Caveat:** confirmed test bookings count as paid bookings in revenue figures on this development database.

## D-028 · 22 Nov 2026 · Launch film "Cinematic Approach" (replaces the side-drive idea)

**Owner request:** a premium, about 4 s launch animation in five scenes: horizon light, distant headlights, a sedan approaching, a stop with a halo, then the P emblem, PARADISE and CAR RENTAL. Later added:
- no logo on the start screen ("sidhe animation start karo app open karte hi");
- more premium;
- smooth at 120 fps.

**Decision:** an in-app film (`src/components/CinematicIntro.tsx`) built with Reanimated, expo-image and expo-linear-gradient. **No Rive or Skia**:
- Rive needs a hand-authored `.riv` animation, which can't be produced here.
- Skia would add a large native dependency for lighting that glow images and gradients already achieve.

**The car:** the one from the owner's logo artwork, cut out by `brand/intro/make_intro.py`.

**Motion:**
- **Approach:** a pinhole-camera projection. Width and height below the horizon both scale with 1/distance, so the car comes down the road towards you. Distance eases in log space: accelerate, then brake.
- **Camera and lighting:** a slow camera push-in, a vignette, a restrained anamorphic flare, thin gold road reflections, a nose dip on braking, a headlight "breath" and a gold halo.
- **Mark:** PARADISE settles letter by letter (transforms only), and the CAR RENTAL rules draw outwards.

**Start-up behaviour:**
- **Splash:** the native splash is just the film's charcoal (blank image), so the film starts the moment the app opens.
- **Once per cold start:** it doesn't play on resume or when returning to Home (a module-level flag).
- **No extra waiting:** the session restores during the film. The first screen mounts only once the car has stopped (t = 2.9 s), so building it never steals motion frames. The film leaves when that screen has had 0.7 s to draw.
- **Skip and reduced motion:** tap to skip. With Android "Remove animations" on, only the logo shows.

**Frame rate:**
- The whole film runs on the UI thread (no JS work per frame), so it follows the display's rate.
- A config plugin (`plugins/withHighRefreshRate.js`) asks for the display's highest refresh mode, e.g. 120 Hz on Galaxy foldables.
- The Pixel 4a screen is 60 Hz, so 120 fps can't be shown on it.

## D-029 · 22 Nov 2026 · Haptics and micro-interactions system

**Owner request:** a consistent, premium tactile system across the app: a central manager; contextual cues for customer, admin and assistant; payment feedback; and user control.

**Decision:** four small modules. Screens never call the vibrator directly.

**`lib/haptics.ts` (HapticManager):** 12 named cues (tick, select, press, toggleOn/Off, transition, success, warning, error, booking, paymentSuccess, paymentFailure).
- **Android:**
  - Frequent and light cues use the system's own haptic constants (`performHapticFeedback`). They follow the user's Android Touch-feedback / Vibration settings and need no VIBRATE permission.
  - Android 14 constants (SEGMENT_TICK, TOGGLE_*) fall back on older phones.
  - Rare, important cues (payment success, warnings) use short waveforms, so they feel distinct.
- **iOS:** UIKit generators.
- **Guards:**
  - off when the user disables haptics;
  - the same cue isn't repeated within 90 ms, and nothing plays within 40 ms;
  - a stronger cue always plays, while a trivial one right after an important one is dropped;
  - calls are fire-and-forget and silent without a vibrator.

**`lib/feedback.ts` (InteractionFeedback):** one table from about 35 interactions to cues: tabSwitch, citySelect, dateSet, wishlistAdd, formInvalid, documentUploaded, bookingSubmitted, bookingApproved/Rejected, paymentSuccess/Failed, pullToRefresh, notificationArrived, adminApprove/Reject, pickup/returnConfirmed, odometerUnusual, service/expenseSaved, adminDanger, and assistantListen/Done/Failed.
- Anything not in the table never vibrates: renders, API calls and background updates.

**`lib/accessibility.ts` (AccessibilityPreferences):**
- `useReduceMotion()` combines the user's choice (Follow phone / Reduce / Full) with the system setting. `<ReducedMotionConfig>` at the root applies it to every `ReduceMotion.System` animation.
- The haptics switch is stored in prefs.

**`lib/motion.ts` (AnimationManager, existing):** springs, entrances, tab transition. New visual partners:
- a chip pop on selection;
- a field shake on validation errors;
- a slider shake on failed payments;
- payment and booking checkmarks (existing).

**Payment rule:** the payment-success cue plays only after `onConfirm` resolves, which for Razorpay is after server verification and for the test checkout after the server confirms.

**Sound:** Paradise has no sound effects of its own. Tap sounds follow Android's "Touch sounds" setting, which the Settings screen explains, so there is no switch that would do nothing.

## D-030 · 22 Nov 2026 · One sign-in page on the website for customers and the owner/staff
**Decision:** the website's sign-in page works like the app's.
- Customers use a phone code, email or Google.
- The owner and staff use "Owner or staff? Sign in here" (or press and hold PARADISE), which takes a staff ID and password. That signs in through `POST /v1/auth/staff/login` as the web admin client and opens `/admin/`.
- If a staff account tries a customer method, the API answers `USE_STAFF_SIGN_IN` and the page switches to the staff form.

**Why:**
- It's one entry point, as the owner asked.
- It keeps the API rule that staff accounts never sign in with codes or customer passwords.
- Staff and customer sessions keep separate cookies.

**Temporary codes:** while no SMS/email provider is configured (development, `console` delivery), the API returns `devCode` and the website shows and pre-fills it, as the app already did. It is never returned when a real provider is set, nor in production.

## D-031 · 22 Nov 2026 · Free test deployment on Render
**Decision:** for sharing the app with testers, the API and PostgreSQL run on Render's free plan (`render.yaml`, region Singapore), in **test mode**: `NODE_ENV=development`, `DEV_SIGN_IN=true` (codes shown in the app), `DEMO_PAYMENTS=true` (labelled test checkout). The APK points at the Render https address. Not a launch setup: launch stays SEC-02 (paid hosting, `NODE_ENV=production`, SMS/email, Razorpay, own domain).

**Consequences and safeguards:**
- Anyone with the app can sign in to any *customer* phone number (codes are shown). Testers must use test data only and upload sample photos, never real licences or IDs. Staff and the owner still need a staff ID and password; codes never work for them.
- Free web services sleep after about 15 minutes; the app now waits for one wake-up call (`/health`, up to 75 s) after a quiet spell instead of timing out.
- Free disks are wiped on restart, so documents are stored encrypted in PostgreSQL (`DOCUMENT_STORAGE=database`, migration 007). Disk storage stays the default.
- Render generates secrets in base64, so `DOCUMENT_ENCRYPTION_KEY` now also accepts base64 of 32 bytes (normalised to hex).
- The free database expires after Render's free period; test data is disposable.

## D-032 · 22 Nov 2026 · Live fleet tracking: one backend GPS service, MapLibre + OpenFreeMap, test data until Pinpoint
**Decision:**
- All GPS data goes through one backend service (`backend/src/modules/tracking/`). The vendor is called only from there, with credentials in env; the web and Android admins read `/v1/staff/tracking/*`.
- Controlled polling (default 30 s) with back-off. Webhooks only if Pinpoint documents them.
- Maps: **MapLibre GL** with **OpenFreeMap** tiles (dark and positron styles): free, no API key or billing, commercial use allowed, attribution shown. Google Maps is used only for "Navigate" (directions link / app).
- Android: the same MapLibre map in a WebView, **bundled into the app** (`npm run build:map`), not loaded from a CDN. The WebView has no session, no navigation and no file access.
- New permissions `tracking:view` and `tracking:history` (history is more sensitive). History views are always audited; live views are throttled to one audit entry per 10 minutes.
- Until Pinpoint is connected, `GPS_PROVIDER=simulated` shows deterministic test cars, labelled on every screen and refused in production. The Pinpoint connector is left empty rather than guessing endpoints.

**Why:** the owner asked for both platforms on one centralized backend, with no vendor integration in the frontends and no fabricated data. The vendor has no public API documentation (owner has asked them).

## D-033 · 22 Nov 2026 · Mappls maps through a web token, not the native SDK files
**Context:** the owner asked for Mappls maps with satellite and other types, and downloaded `<appId>.a.conf` / `.a.olf` from the Mappls console.

**Decision:**
- Those files only work with Mappls' **native** Android SDK and are tied to one package name and signing key (Mappls' docs: "associated with Package Name and Signing Certificate SHA-256").
- The website and the app both draw the map with MapLibre (the app in a WebView), so they cannot use those files.
- Mappls will be added with a **web token** (Web/Map SDK key):
  - kept in `backend/.env` as `MAPPLS_WEB_TOKEN`, handed to signed-in staff only;
  - satellite, hybrid and Mappls street types are switched on only once they actually load with the owner's account.
- The `.conf`/`.olf` files stay out of the project: the GitHub repository is public, and they are account credentials.

**Why:** one map engine for both platforms, no app rewrite (the Mappls React Native SDK does not state support for this React Native version or Expo), and the website needs a web token in any case.

**Owner's choice:** "Get a web token (Recommended)".

## D-034 · 23 Nov 2026 · Website content: referral, insurance, phone number, Studio
**Owner's answers (BUG-056 audit):**
- **Referral section on Home:** shown as "coming soon", with no promised amounts. No referral system exists yet; the old tiers promised 10% off, ₹1,500 credit and free days.
- **Car page insurance card:** "Fully insured · Every car is covered" (owner: every car is fully insured for renters). The made-up "Security rating LEVEL 5" is removed.
- **Second phone number:** **+91 90099 88534** is correct. It was 98534 in the website footer, the Android contact card and the design preview; all fixed. The Android fix ships with the next APK.
- **Studio (AI image page):** removed from the customer menus. Its code stays in the project, unused, until the owner decides.


## D-035 · 23 Nov 2026 · Owner and staff sessions: 12 hours, and closing the browser signs out
**Question:** the owner saw the admin panel open without asking for the ID and password. The cause was a remembered session: staff sessions lasted 24 h without use, up to 7 days, and a browser that signed in at midnight was let straight in at 11:33. Sign-out itself worked.

**Owner's choice:** "Short sessions (Recommended)":
- every owner and staff session ends **12 hours after the password sign-in**, even while in use (`STAFF_SESSION_MAX_HOURS=12`, `STAFF_SESSION_IDLE_HOURS=12`). This applies to the web admin and the Android app;
- the web admin's cookie has no expiry date, so **closing the browser ends it**. The next visit asks for the ID and password.
- One caveat: Chrome's "Continue where you left off" can restore such cookies, but the 12 hour limit still applies.
- Customers keep 30 days.

The owner also asked to sign the owner account out everywhere. 7 open sessions were revoked (`logout_all`) on 23 Nov at about 11:45 IST.


## D-036 · 23 Nov 2026 · Two-step sign-in for the owner and all staff
**Owner's request:** "make the admin/owner sign-in so nobody can hack it: no brute force, nothing works".

**Owner's choice:** "Owner and all staff (Recommended)".

**What it does:**
- **Two steps.** After a correct password, the server answers only with a short-lived challenge (5 minutes, 10 for set-up). A session needs a 6-digit code from an authenticator app (RFC 6238 TOTP: Google Authenticator, Microsoft Authenticator or similar) or a one-time backup code.
- **Set-up.** At the first sign-in after this change, every staff account sets up the app:
  - on the website, by scanning a QR code (drawn in the browser) or typing the key;
  - on the Android app, with "Open in authenticator app" or the key.
  - The first correct code turns it on and shows 10 backup codes once.
- **Limits:**
  - 5 codes per challenge;
  - 10 codes an hour per account;
  - each code works only once (replay guard);
  - ±30 s of clock drift allowed.
- **Storage:**
  - The secret is stored encrypted (AES-256-GCM with `DOCUMENT_ENCRYPTION_KEY`).
  - Backup codes are stored only as HMACs.
  - Every staff session opened before this change was revoked by migration 009.
- **Lost phone:**
  - a backup code;
  - or `npm run admin -- reset-2fa --id <staff ID>` on the server, which signs the account out everywhere so the next sign-in sets up the app again;
  - `POST /v1/auth/staff/2fa/backup-codes` (with a current code) issues 10 new backup codes.
- **Wrong passwords** now lock per account and network (BUG-060), so nobody can lock the owner out from elsewhere.

**Not chosen:**
- SMS codes for staff: SMS is not set up, and SIM-swap risk.
- Password-only with tighter limits: a leaked password would still be enough.


## D-037 · 23 Nov 2026 · Every refund needs an admin's approval, and the admin sets the amount
**Owner's request:** "refunds should need the admin's approval, with an option to enter how much to refund".

**Owner's choice:** "Every refund", with no exceptions, payment errors included.

**What it does:**
- **Requests, not refunds.** These no longer send money; each creates a **refund request** with a suggested amount (new table `refund_requests`, migration 010):
  - a customer cancellation (suggestion: the policy amount);
  - a staff cancellation (suggestion: the amount staff type, the full amount, or the policy amount);
  - a car return (suggestion: deposit minus the deduction);
  - a payment error, i.e. a double or late payment (suggestion: the full payment).
- **Only an admin decides** (role ADMIN). The admin either:
  - **approves an amount**: ₹1 up to what is still refundable now, pre-filled with the suggestion, with an optional note to the customer;
  - or **rejects** with a note, which is required and shown to the customer.
  - Approval creates the `refunds` rows, which go to Razorpay (or the counter for cash) as before.
  - Approving twice is refused; amounts above what is refundable are refused; the booking is locked while approving.
- **Who sees what:**
  - Staff with `payments:refund` or `bookings:manage` can see the list, but cannot decide.
  - Every admin is notified of each new request.
  - The customer sees "refund under review", then the decision.
- **Where:** a Refunds page in the web admin (sidebar badge, and a card on the Overview, which is the phone route) and in the Android admin (More → Refunds). Bookings show their refund requests.
- **Audit:** `refund.requested`, `refund.approved` (with suggested and approved amounts), `refund.rejected`.

**Trade-off:** customers wait for the admin even for automatic policy refunds and payment errors. The owner chose this for full control.


## D-038 · 23 Nov 2026 · For now, the staff second step is a one-time code like customer sign-in
**Owner's request:** "for now, make the code the admin sign-in asks for temporary, otherwise like an OTP".

**Owner's choice:** "Code like customer OTP", instead of the authenticator app (D-036).

**What it does:**
- After a correct password, a 6-digit code is sent to the staff member's phone by SMS, or by email when there is no phone.
- The code lasts 5 minutes, allows 5 tries, works once, and is stored only as an HMAC. A new code cancels the old one.
- At most 6 codes an hour per account, so a known password cannot be used to flood a phone with SMS.
- Everything else from D-036 stays: no session from the password alone, 10 codes an hour per account, lockout per network (BUG-060), the 12-hour session.
- **Test mode:** while SMS is the console provider (development, the Render test site), the code is also shown on screen and filled in, exactly as for customers (`devCodeVisible`). **This gives no real protection until SMS is set up** (BE-02: MSG91). Production refuses console SMS and dev sign-in, so there the code always goes only to the phone.
- **Switching back:** `STAFF_SECOND_STEP=authenticator` in `backend/.env` brings back the authenticator app with backup codes (D-036). The default is `otp`.


## D-039 · 23 Nov 2026 · Paradise Assistant (admin) on Claude: voice and text changes to the fleet and inventory
**Owner's request:** "make Paradise Assistant top level with the Claude API, so fleet and inventory can be changed by voice command or prompt, with as little manual work as possible".

**What it does:**
- **Model and surface:** Claude Opus 5.5 (`claude-opus-5-5`, effort `medium`; both can be changed in `backend/.env`). The official Anthropic TypeScript SDK 1.12.0 runs the tool loop inside our API request. Refusals fall back to another model server-side (`fallbacks: "default"`). The system prompt and tools are cached.
- **Read tools:** the fleet (models, prices, deposits, ranges, every car's state, service and earnings); one car's history; business figures for any period; bookings (today, overdue, upcoming, longest trips). Every number comes from the database.
- **One write tool, `propose_changes`.** It covers price, deposit, service interval, record a service, add an expense, maintenance on/off, active/inactive and registration. New in D-039: **add a car model** (with its first car), **add another car** of a model, **change model details** (name, seats, fuel, transmission, category, price range, features, description, shown on the website, featured) and **change a car's details** (colour, home branch, notes).
  - The server validates everything with the screens' rules.
  - It stores a proposal; **nothing changes until the admin confirms with one tap or by saying "haan"**.
  - It is applied in one transaction, audited with `via: assistant`.
- **Permissions:** the admin's own permissions apply. Changes need `vehicles:manage`; money figures need `reports:view`.
- **Follow-ups:** the last 5 exchanges are sent with each message.
- **Limits:** at most 400 assistant messages a day per account, and 25 changes per proposal.
- **Fallback:** without `ANTHROPIC_API_KEY`, or if Claude cannot be reached, the existing rule-based assistant answers.

**Why the Messages API and not Managed Agents:** the tools are our database, run with the admin's permissions inside database transactions, and voice needs quick answers. Hosted sessions and containers would add nothing here.

**Data:** fleet, booking and money figures (customer names, no phone numbers) are sent to Anthropic's API to answer.

**Still needed from the owner:** an Anthropic API key in `backend/.env` (`ANTHROPIC_API_KEY=…`). It is billed per use by Anthropic.

**The customer chat assistant** on the website still uses Google Gemini (not changed).

## D-040 · 23 Nov 2026 · Supabase hosts the test PostgreSQL database (database only)
**Decision (owner: "use Supabase", "use Supabase CLI"):** the hosted database for the tester deployment is a Supabase project, `paradise-car-rental` (ref `zrhgiodmzyteqvfwmtii`, organisation "Paradise Car Rental", region `ap-south-1` Mumbai, free plan, PostgreSQL 17). It replaces Render's free database in DEPLOY-01, which expires; Supabase's free database doesn't expire, though it pauses after about a week without use.

**What stays the same:**
- Our API (`backend/`) remains the only client and keeps every business rule.
- No Supabase Auth, Storage or Data API, and the website and app never talk to Supabase directly.
- Schema changes still go through our own migrations (`src/db/migrations`, `npm run migrate`), not `supabase db push`.

**How it connects:**
- Session pooler, `aws-0-ap-south-1.pooler.supabase.com:5432`, user `postgres.<ref>`. Session mode is needed because the migration runner holds an advisory lock; it is also reachable over IPv4.
- TLS is fully verified: `DATABASE_SSL=true`, `DATABASE_SSL_CA=./certs/supabase-ca.crt` (Supabase Root 2021 CA, public, checked against the live server).
- The settings live in the git-ignored `backend/.env.supabase` (mode 600). The password was generated on the Mac and never shown.

**Security:**
- Supabase publishes the `public` schema to its public `anon` key. Before the fix, the tables answered HTTP 200 to that key.
- Migration `012_supabase_lockdown.sql` removes all access for `anon` and `authenticated`, for today's tables and future ones. It does nothing where those roles don't exist (local, Render).

**Not done (on purpose):**
- The full test suite is not run against Supabase, because it drops and recreates the `public` schema.
- No admin account yet: the `.env` bootstrap password is outdated. Create the admin with the setup command when the test site goes live.

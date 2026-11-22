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

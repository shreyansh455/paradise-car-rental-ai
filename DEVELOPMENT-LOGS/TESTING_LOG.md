# Testing log

Every test run, newest last. What each suite covers is described in `PROJECT-DOCUMENTATION/guides/TESTING.md`.

**Browser testing method.** The task asks for the Claude-in-Chrome MCP tools. They were **not available** in session S-05: a tool search for Chrome/browser tools returned none, so the extension is not connected to this Claude Code session. Instead, website checks ran in real Google Chrome 156 (headless), driven through the Chrome DevTools protocol by a dependency-free Node script. It does what MCP Chrome would do:
- opens the page
- clicks the real navigation and forms
- resizes to phone and tablet widths
- records console errors, uncaught exceptions and failed or 4xx/5xx network requests
- takes screenshots

It is **not** a substitute for Android emulator testing.

| ID | When (IST) | Project | What | Result |
|---|---|---|---|---|
| T-01 | 2026-11-20 S-04 | BACKEND | API integration + unit tests on real PostgreSQL (`backend`, `npm test`) | ✅ 50/50 pass |
| T-02 | 2026-11-20 S-04 | ANDROID | `tsc`, `expo lint`, Jest, `expo-doctor` | ✅ lint 0, Jest 12/12, doctor 20/20. ⚠️ `tsc` "pass" did not cover the test files (see BUG-012, re-run in T-08) |
| T-03 | 2026-11-20 S-04 | ANDROID | Hermes JS bundle for Android | ✅ 4.7 MB |
| T-04 | 2026-11-20 S-04 | AI | Pricing pipeline tests; `train.py` on the real dev DB | ✅ 5/5. Model stays inactive (no history), as designed |
| T-05 | 2026-11-20 19:55 | WEB | **Browser baseline before the move** (`http://localhost:3000`, headless Chrome) | 9/10 ✅, 1 ❌ (below) |
| T-06 | 2026-11-20 20:00 | WEB | **Same browser test after moving to `PARADISE-WEB/`** | 9/10 ✅, 1 ❌, identical to T-05 |
| T-07 | 2026-11-20 19:57 / 20:00 | WEB | `vite build` before and after the move | ✅ both built; same output file `index-ChGn6Jfe.js` (698 kB). Shipped code unchanged |
| T-08 | 2026-11-20 20:05 | ANDROID | After the move: `tsc --noEmit` (with typed routes regenerated), `expo lint`, Jest, `expo-doctor` | ✅ tsc 0 errors (after BUG-012 fix), lint 0, Jest 12/12, doctor 20/20 |
| T-09 | 2026-11-20 20:10 | BACKEND / AI | After the move: API `tsc`, API tests, pricing tests, `/health` | ✅ tsc clean, 50/50 (148 s), pricing 5/5, `{"ok":true}` |
| T-10 | 2026-11-20 20:00 | legacy | Prototype server started from `legacy/prototype-server` | ✅ "Operational on Port 5000"; Socket.IO handshake HTTP 200 |
| T-11 | 2026-11-20 20:05–20:26 | ANDROID | Release APK build from `PARADISE-ANDROID/android` | ❌ BUILD FAILED after 21 min: the internet dropped mid-build, DNS lookups for `dl.google.com` / `repo.maven.apache.org` timed out (BUG-020). Not a code error |
| T-11b | 2026-11-20 21:15–21:39 | ANDROID | Same build re-run once the connection was back (`--max-workers=2` to limit heat) | ✅ BUILD SUCCESSFUL in 24 min. `app-release.apk`, 57 MB. Checked: package `com.paradise.carrental` 1.0.0 (code 1), target SDK 36, native code arm64-v8a + x86_64, APK Signature v2 valid (debug key), embedded API URL `http://192.168.29.153:4000` (read from `assets/app.config`, as `src/api/client.ts` expects). **Not yet run on a device** |
| T-12 | 2026-11-20 22:05 | WEB | UI audit tour, headless Chrome (MCP Chrome still not connected): full-page screenshots of Home, Fleet, Car detail, Sign in, Booking, Studio, Dashboard at 1440 px and 390 px, using a throwaway local account | ✅ All 7 pages render on both widths, 0 JavaScript exceptions. Findings are in UI_PLAN.md §1 (design problems, not functional failures) |
| T-13 | 2026-11-21 12:00 | BACKEND | API tests after adding Google sign-in and website cookie sessions (`test/signin.test.ts`, 14 new: Google new/returning user, Android audience, forged/expired/wrong-audience/wrong-issuer tokens, unverified Google email, safe linking, takeover protection, connect/disconnect, deletion releases the link, HttpOnly SameSite=Strict cookie, rotation, cookie ignored without the website header, logout clears it, CORS preflight) | ✅ 64/64 (50 existing + 14 new). API `tsc` clean. Android `tsc` clean, Jest 12/12 |
| T-14 | 2026-11-21 12:20 | WEB | **Sign-in end to end in headless Chrome** (MCP Chrome not connected) against the real API, codes read from the API dev log (`PARADISE-WEB/e2e/`) | ✅ 20/20 desktop flows + 2/2 phone layout, 0 JS exceptions, 0 API failures. Covered: phone OTP new user (wrong code refused, profile step); reload keeps the session; no token readable by scripts; sign-out; email registration with phone verification; wrong password refused; password sign-in; forgot password by email; email one-time code; 390 px layout. **Not covered: the Google button** (needs real Google client ids, AUTH-04; the API side is covered by T-13) |
| T-15 | 2026-11-21 12:25 | WEB | Old general site test (T-05 script) re-run | Home, Fleet, Studio, phone menu ✅. Its two old sign-in checks fail **by design**: they targeted the removed fake form; T-14 replaces them. Tablet overflow (BUG-013) unchanged |

## T-05 / T-06 browser checks in detail

| Check | Before move | After move |
|---|---|---|
| Home renders (desktop 1440×900) | ✅ | ✅ |
| Desktop: no sideways scroll | ✅ 0 px | ✅ 0 px |
| Nav "FLEET" opens the car list (car names present) | ✅ | ✅ |
| Nav "STUDIO" opens | ✅ | ✅ |
| "SIGN IN" opens the form | ✅ | ✅ |
| Form: unknown account refused ("USER NOT FOUND") | ✅ | ✅ |
| Form: register a test account → signed in (stored in that headless browser only; profile deleted afterwards) | ✅ | ✅ |
| Phone 390×844: no sideways scroll | ✅ | ✅ |
| Phone: menu opens | ✅ (overlaps header, BUG-014) | ✅ (same) |
| Tablet 820×1180: no sideways scroll | ❌ 39 px (BUG-013) | ❌ 39 px (same) |
| Uncaught JavaScript exceptions | none | none |
| Failed / error requests | 1 photo, HTTP 403 (BUG-015) | same |
| Console warnings | Tailwind CDN "not for production"; 403 above | same |

Screenshots were taken at each step (stored in the session scratch folder, not kept in the repository).


## T-16 · 21 Nov 2026 · Design preview v2: new full footer

Tool: headless Chrome over the DevTools protocol (MCP Chrome is not connected, DOC-03). Page: `PROJECT-DOCUMENTATION/design-preview/index.html`, opened as a local file.

| Check | Desktop 1440×900 | Phone 390×844 |
|---|---|---|
| Footer renders with brand, Rent, Help and "Call or visit" columns | ✅ | ✅ (Rent and Help side by side; brand and contact full width) |
| Sideways scroll | ✅ 0 px | ✅ 0 px |
| Uncaught JavaScript exceptions | none | none |

The footer links were not clicked in this test. Phone numbers use `tel:`, the email uses `mailto:`, and the address uses the existing Google Maps link.


## T-17 · 21 Nov 2026 · Android app on the emulator (debug build + Metro)

Tool: Android emulator Pixel_9_Pro (Android 16, API 36, arm64), driven with adb; screenshots with `adb exec-out screencap`.

**Setup:**
- Debug build: `./gradlew app:assembleDebug --max-workers=2 -PreactNativeArchitectures=arm64-v8a`, with `EXPO_PUBLIC_API_URL=http://localhost:4000`.
- Built in 9 min 43 s.
- `adb reverse` set for ports 8081 and 4000.
- Metro started with `npx expo start`.

| Check | Result |
|---|---|
| App installs and launches | ✅ |
| JS bundle loads from Metro | ✅ after setting the dev server host to `localhost:8081` (see note) |
| Splash → onboarding ("Self-drive, the premium way") | ✅ |
| Skip → Home renders | ✅ |
| Home loads from the API | ✅ `GET /v1/config` 200 and `GET /v1/home` 200 in the API log; city chips, offers, featured cars (Scorpio N ₹5,500/day, XUV 700 ₹7,000/day) |
| Sign-in, booking and other screens | not tested in this run |

**Notes:**
- **Metro address.** On this emulator the app could not reach Metro at the default `10.0.2.2:8081` ("Failed to connect"), so it showed a black screen. Fix: the app's dev setting `debug_http_host` is set to `localhost:8081` (written into the app's shared preferences with `run-as`), and the connection goes through `adb reverse`.
- **Missing system image.** The `Pixel_3a_API_34` emulator can't start because its system image (android-34) is not installed.
- **CPU load.** The C++ (ninja) step of the build runs about 10 compilers at once and ignores `--max-workers`. Load average reached about 70 on 8 cores.

## T-18 · 21 Nov 2026 · Android app on a real phone (wireless debugging)

**Device:** Pixel 4a (5G), Android 11, arm64. Connected with `adb pair` and `adb connect` over Wi-Fi; the address was found with mDNS (`dns-sd`). Same debug APK as T-17. `adb reverse` set for ports 8081 and 4000, and the app's dev host set to `localhost:8081`.

| Check | Result |
|---|---|
| Install | ✅ |
| App launches (after the phone left Safe mode, see note) | ✅ |
| JS bundle from Metro over Wi-Fi | ✅ |
| Trips tab renders the signed-out state | ✅ (screenshot) |
| API calls from the phone | ✅ `GET /v1/vehicles` 200 (×3) and `POST /v1/auth/otp/request` 201, made by the owner using the app |
| Full sign-in on the phone | not confirmed in this run |

**Notes:**
- **Safe mode.** The phone was first in Safe mode, which disables all user-installed apps. `am start` then failed with "Activity class does not exist" and the launcher showed no Paradise icon. A normal restart fixed it.
- **Emulator.** The emulator was killed twice (SIGKILL, exit 137) on this 8 GB Mac: swap was 6.2 of 7.2 GB, and earlier the disk was full. Testing on a real phone is the practical option on this machine.
- **Disk cleanup, with the owner's approval:**
  - Homebrew cache (1.8 GB)
  - npm cache (about 1.8 GB)
  - AVDs `Pixel_3a_API_34` and `Pixel_9_Pro_XL`
  - installer DMGs moved to the Trash
  - the old test APK on the Desktop
  
  Free space went from 0 to 17 GB.


## T-19 · 21 Nov 2026 · App UI and motion, phase 1 (U-07)

**Checks:**
- `npx tsc --noEmit`: clean.
- `npx expo lint`: clean. Shared values are written with `.set()` in event handlers, for the React Compiler rule.
- `TZ=America/Los_Angeles npx jest`: 12/12.

**Device:** Pixel 4a (5G), Android 11, over wireless adb. Code was delivered by Metro hot reload; no native rebuild was needed.

| Check | Result |
|---|---|
| Floating tab bar renders; the highlight moves to the tapped tab (Trips → Home) | ✅ (screenshots) |
| Primary button gradient and glow | ✅ |
| Home: offer gradient cards, carousel neighbour card scaled and dimmed | ✅ |
| Car detail: hero, spec tiles, floating price bar with gradient "Book now" | ✅. The price bar was too see-through ("Availability" showed through), so glass opacity was raised to 0.985 |
| Scroll parallax, title-bar fade, swipe-driven dots, onboarding swipe | ⚠️ **not verified.** A YouTube picture-in-picture window on the phone made Android reject injected swipes (`INJECT_EVENTS`). Taps still worked |
| JS errors in Metro or logcat | none seen |

**Note:** Metro had been started with `CI=1`, which turns off file watching, so the phone kept the old bundle. Metro was restarted without CI mode.


## T-20 · 21 Nov 2026 · Glass UI with real blur (U-07)

**Build:**
- `./gradlew app:assembleDebug --max-workers=2 -PreactNativeArchitectures=arm64-v8a` succeeded in 6 min 33 s.
- Installed over wireless adb on the Pixel 4a (Android 11).

**Checks:** `tsc` clean · `expo lint` clean · jest 12/12.

| Check | Result |
|---|---|
| App starts with the new native module | ✅ (before the reinstall, the old APK showed a black screen, because the JS needed `ExpoBlur`) |
| Android blur engine active | ✅ logcat shows RenderScript initialised (CPU driver fallback; no Adreno RS driver on this phone) |
| Tab bar blurs the content underneath | ✅ screenshot: a white car photo under the bar shows as a soft frosted glow |
| Car detail glass price bar, gradient "Book now", bottom fade | ✅ screenshots |
| Trips segmented control | type-checked; not yet screenshotted |
| Scroll smoothness while blurring on Android 11 | ⚠️ not measured. The owner should judge by hand; injected swipes were blocked while a YouTube picture-in-picture window was open |


## T-21 · 21 Nov 2026 · Temporary (development) OTP sign-in, customer and admin

**Checks:**
- **API:** `npm run typecheck` clean; `npm test` 67/67. Three new tests: the code is returned with console delivery and signs in; no code when nothing was sent; the seeded admin signs in with role ADMIN.
- **App:** `tsc` clean, `expo lint` clean, jest 12/12.

**Dev database:** `npm run seed` created Test Customer +919000000001 and Test Admin +919000000002.

**Device:** Pixel 4a (Android 11), over wireless adb, using the tap coordinates from `uiautomator dump`.

| Check | Result |
|---|---|
| Sign-in screen shows the "Test sign-in" panel (development build + development API) | ✅ (first placed below the field and hidden by the keyboard; moved above it) |
| **Admin:** one tap → `otp/request` 201 → `otp/verify` 200 → Staff console opens (`GET /v1/staff/bookings` 200) | ✅ |
| Profile shows the "Admin" badge and the Staff console link | ✅ |
| Sign out (confirmation dialog) | ✅ |
| **Customer:** one tap → signed in as "Test Customer +91 90000 00001", no Staff console | ✅ |
| Own number: code filled in on the Verify screen with a "Development code … filled in" note | type-checked only; not run on the device |


## T-22 · 21 Nov 2026 · Document upload on the phone (BUG-024)

**Tool:** Pixel 4a (Android 11) over wireless adb, driven with `uiautomator dump`. The test used a generated image ("PARADISE TEST DOCUMENT – NOT A REAL ID"), pushed to the phone and deleted afterwards; none of the owner's photos were used. Signed in as Test Customer.

| Step | Result |
|---|---|
| API directly (Node `fetch` with a multipart Blob, as Test Customer) | ✅ 201. The server was fine |
| Phone before the fix: Documents → Aadhaar back → Choose photo → crop | ❌ Metro: `[network] POST /v1/me/documents failed: Error: Unsupported FormDataPart implementation`. No request reached the API |
| Phone after the fix: same steps | ✅ `POST /v1/me/documents 201`; the tile shows "Uploaded · awaiting review" with a thumbnail |
| tsc / expo lint / jest | ✅ clean / clean / 12 of 12 |

**Not tested:** the "Take photo" (camera) path. It uses the same upload code.


## T-23 · 21 Nov 2026 · Separate customer and staff sign-in (D-021)

**Checks:**
- **API:** typecheck clean; `npm test` 70/70. Three new tests: staff sign in by email or phone with an audit row; wrong password, unknown ID and customer all get the same 401; a staff account is refused on customer `/login` and on phone code with `USE_STAFF_SIGN_IN`.
- **App:** tsc and expo lint clean.

**Device:** Pixel 4a, wireless adb.

| Check | Result |
|---|---|
| Customer sign-in screen shows no admin/customer choice | ✅ (uiautomator dump: only "Sign in with your mobile" and the field) |
| Press and hold the PARADISE wordmark (1.3 s) opens "Staff sign-in" | ✅ |
| Bootstrap admin signs in with staff ID + password; previous customer session logged out first; Staff console opens | ✅ `POST /v1/auth/staff/login 200` → `POST /v1/auth/logout 204` → `GET /v1/staff/bookings` |


## T-24 · 21 Nov 2026 · Admin fleet management (D-022)

**API:**
- typecheck clean; `npm test` 73/73.
- New tests:
  - handover and return record km and the driver, and refuse readings that go down;
  - a service resets the due counter, and edits work;
  - the revenue report works, and staff without `reports:view` get null money and 403.
- The existing return test was updated to send odometer readings.

**Migration:** `003_fleet.sql` applied to the dev database. It only adds columns and a table.

**App:** tsc clean, expo lint clean, jest 12/12.

**End to end against the running dev API** (Node script as the bootstrap admin, staff sign-in): **11/11 PASS**.

| Step | Result |
|---|---|
| Fleet list | 14 cars |
| Edit car | Scorpio set to CG 07 TS 0001, 18,240 km |
| Walk-in cash booking | PCR100001 CONFIRMED |
| Lower odometer refused | ✅ |
| Handover | 18,245 km, "TEST Driver Rahul" |
| Fleet during the trip | shows the car on trip with the driver |
| Return | 386 km driven |
| Service recorded | next due 28,640 km |
| Car history | the trip with km, driver and ₹13,068 rental |
| Revenue report | includes this month |

**TEST data left in the dev database:** booking PCR100001, one service entry, and the Scorpio's registration "CG 07 TS 0001". All are labelled TEST.

**Not yet seen on the phone:** wireless adb dropped before the visual check. To do: screenshots of the Today, Fleet, car detail, Revenue, and handover sheets.


## T-25 · 21 Nov 2026 · S-16 · API: secure admin, finance, km tracking, services, analytics, assistant

**Command:** `cd backend && npm run typecheck && npm test` (real PostgreSQL `paradise_test`).

**Result:** **96/96 pass**. That is the 73 existing tests (2 updated for intended changes) plus 23 new ones.

**Updated tests:**
- `auth.test.ts` now expects an Argon2id hash instead of scrypt.
- The fleet service test now reads `{ serviceId, unit }`.

**New in `admin-auth.test.ts` (11):**
- **The real setup command:**
  - `create` writes the credentials to a mode-600 file and prints no password.
  - It refuses to overwrite a file, create a duplicate, print into a pipe, or reset a customer.
- **Forced password change:** with the temporary password, every admin API returns `PASSWORD_CHANGE_REQUIRED`. Weak, same-as-old and missing-case passwords are refused; after the change the temporary password stops working.
- **reset-password:** issues a new temporary password, revokes sessions, and forces a change; both actions are audited.
- **Lockout:** 5 wrong passwords lock the account, and even the correct password is refused. The 429 message is identical for an unknown, rate-limited ID. `unlock` clears it.
- **Staff session:** the refresh token lasts ≤ 24 h; a session started 8 days ago can't refresh; customers keep 30 days.
- **Web admin cookie:** `paradise_admin_rt` is HttpOnly and SameSite=Strict. The customer site doesn't accept it, and the refresh token never appears in the response body.
- **Customer exclusion:** customers get 403 and anonymous callers 401 on 7 admin routes. There is no way to register as staff.
- **Hash upgrade:** a scrypt hash is re-hashed to Argon2id on sign-in.

**New in `admin-fleet.test.ts` (12):**
- **Pickup and return:**
  - Readings, times, who handed over, and photos (JPEG accepted, text refused). A future return time is refused.
  - 5,000 km in a day needs confirmation. km driven = 412.
  - Readings are listed. A customer can't view photos.
- **Pickup jump:** a reading far above the car's last one needs confirmation, and the confirmation is stored with the reading.
- **Corrections:**
  - Staff get 403; unconfirmed requests 400; an inverted distance is refused.
  - An admin correction keeps the old value, and the car's odometer follows.
  - Lowering a car's odometer needs a reason and an admin.
- **Tamper-proof records (direct SQL):** changing a completed booking's money or readings, deleting a booking, and updating or deleting odometer readings or the audit log all fail. Notes can still be edited.
- **Money:**
  - Earned revenue = the paid booking's rental. The deposit refund doesn't reduce it; the unpaid booking and the fully refunded cancelled booking add nothing.
  - Gross minus refunds reconciles with earned revenue.
  - Repairs ₹3,500, insurance ₹12,000, net = revenue − ₹15,500, maintenance per km = ₹3,500 ÷ 300 km.
- **Car profile:** lifetime totals match the analytics.
- **Views and filters:**
  - The day, week, month and year series all add up to the same total.
  - The branch filter includes and excludes the right cars.
  - Too many daily points is refused.
- **Void:** an admin void removes an expense from totals; the record stays; staff get 403.
- **No money without `reports:view`:** analytics returns 403, money fields are null, and the assistant shows no ₹.
- **Services:**
  - A service sets the next due km and date, and DUE_SOON shows.
  - A PDF receipt is stored and served; a second receipt is refused.
  - Overdue appears in the overview. Voiding resets the due counter.
  - A maintenance block makes the car MAINTENANCE, refuses an overlapping booking (409 NOT_AVAILABLE), and can be released.
- **Assistant parser:** the 5 owner examples plus 7 more, in English, Hindi and Hinglish, give the right intent and language.
- **Assistant answers:** they contain exactly the analytics figures; a change request is refused and nothing changes.

**Bug found and fixed:** BUG-025 (the reset command could change a password it then refused to show).

**Also:** `npm run typecheck` is clean, including the tests.

## T-26 · 21 Nov 2026 · S-16 · Dev API end-to-end (read-only), Node script

**Script:** `scratchpad/admin-e2e.mjs`, run against the running dev API, signed in as the dev admin. It creates no data.

**Result:** **16/17 pass**. The one miss was the test's own customer OTP request, which hit the 60-second resend cooldown because the web test had just used the same test customer. It isn't an app failure; customer exclusion is covered in T-25.

**What passed:**
- Staff refresh lifetime is 24.0 h.
- **Fleet:** 14 cars with the new fields.
- **Scorpio odometer history** (backfilled by migration 004): PICKUP 18,245 → RETURN 18,631 → SERVICE 18,640.
- **Scorpio money:** revenue ₹13,068 − expenses ₹3,850 = net ₹9,218.
- **Analytics this month:** the series adds up to the totals. The year-by-month view gives 11 months, with the Scorpio as top car.
- **Service overview** loads.
- **Assistant:** answers the 5 owner examples correctly in English, Hindi and Hinglish, answers "this car" maintenance cost, and refuses "Delete all bookings".

## T-27 · 21 Nov 2026 · S-16 · Android app checks

| Check | Result |
|---|---|
| Type-check (`npx tsc --noEmit`) | Clean |
| Lint (`npx expo lint`) | Clean. The one conditional `require` is intentional and annotated |
| Unit tests (`TZ=America/Los_Angeles npx jest`) | **17/17**. New: admin date ranges in India time, compact and signed money, service status by km and date, staff password rules |
| `npx expo export --platform android` | Every route compiles, including `/admin/assistant`, `/admin/services` and `/admin/set-password` |

**On the phone** (Pixel 4a over wireless adb, existing dev build plus Metro):
- The new admin dashboard renders in the champagne theme.
- It shows net ₹9.2K, revenue ₹13.1K, expenses ₹3.9K, 1 booking and 386 km, matching the API.
- The fleet tiles show 14 available.
- The tab bar reads Today · Bookings · Fleet · Insights · More.
- Screenshot: `scratchpad/phone1.png`.

**Not yet checked on the phone:**
- The remaining new screens.
- Voice, which needs the new native build (T-29).

## T-28 · 21 Nov 2026 · S-16 · Web admin panel, headless Chrome (DevTools protocol)

**Tool:** the Claude-in-Chrome extension wasn't connected, so the checks ran in headless Chrome over the DevTools protocol, driven by `scratchpad/web-admin-e2e.mjs`.

**Result:** **38/38 pass**. `npm run build` and `tsc` are clean.

**Sign-in and access:**
- A customer token gets 403.
- A wrong password shows the error. A customer ID is refused on staff sign-in.
- The admin signs in and lands on the dashboard.

**Figures:**
- Dashboard net ₹9,218 and fleet of 14 match the API.
- The assistant's answer to "Show today's revenue" contains the API's ₹13,068.

**Layout:** no horizontal scroll on any of the 7 screens at 1440, 820 and 390 px.

**Screens and forms:**
- All car tabs and dialogs open.
- The booking drawer shows the km readings.
- The correction requires a confirmation tick.
- The handover form renders, and the return form shows live km driven. These were rendered with an in-browser response override; nothing was submitted.

**Analytics:** the presets, car and branch filters each change the request.

**Theme and session:**
- Light mode works.
- A reload restores the session from the cookie. No token is in storage, and scripts can't read the cookie.
- Sign-out holds across a reload.

**Console:** no console errors or unexpected failed requests.

**Known and not tested:**
- Six seed car photos are hot-linked and fail (BUG-015).
- Voice: headless Chrome has no microphone.

## T-29 · 21 Nov 2026 · S-17 · Android smoothness and sign-in / sign-up on the Pixel 4a (Android 11)

**Setup:**
- New debug build: voice modules installed, microphone permission declared.
- Metro serves **production-mode, minified JS** (`npx expo start --no-dev --minify`), and the app's dev setting is set to production (`js_dev_mode_debug=false`).
- Driven over wireless adb. Frame timing from `dumpsys gfxinfo` after 6 automated swipes per pass.

**Frame timing:**

| Screen | Pass | Janky frames | 99th percentile |
|---|---|---|---|
| Customer Home | 1st (car photos loading for the first time) | 10.8% | 44 ms |
| Customer Home | 2nd | **1.5%** | **17 ms** |
| Explore (car list) | 1st | 5.7% | 19 ms |
| Explore (car list) | 2nd | **4.0%** | 18 ms |

A frame every 16.7 ms is 60 fps. No measurement was taken before the fix (the phone was asleep), so there is no before/after comparison.

**Sign-in:**
- The keyboard no longer hides "Send code": the footer sits right above the keyboard.
- The new header (soft amber light, no edges) and the "or" cards render.
- Screenshots: `scratchpad/u4.png`, `u5.png`.

**Sign-up (test details "TEST UI Signup", +91 75473 76871):**
- The form follows the keyboard.
- "Verify mobile number" opens the code screen with the development code filled in and "Create account" visible above the keyboard.
- I stopped before tapping it, so no account was created.
- Screenshots: `scratchpad/r3.png`, `r4.png`.

**App checks:** type-check, lint and jest 17/17 pass.

**Not measured:**
- The admin screens (they need the owner's sign-in on the phone).
- Release-build timing.

## T-30 · 21 Nov 2026 · S-17 · Weekend offer (D-024)

**Backend:** **97/97** (new pricing test).
- **Qualifies:** Friday 3 days 12 hours → 3 days with the offer factor. Sunday qualifies. Friday 23:30 IST still counts as Friday.
- **No offer:** Monday → 4 days; 3 days 13 hours → 4 days; 2 days 12 hours → no offer; exactly 3 days → nothing extra.
- **End date and switch:** pickups after 31 Dec 2026 → 4 days; switched off → 4 days.

**Dev API:**
- `/v1/home` lists "Weekend offer: 12 hours free" first.
- **Quotes for swift-01:**

| Pickup | Charged | Rental |
|---|---|---|
| Friday, 3 days 12 hours | 3 days | ₹6,897 (offer factor shown) |
| Monday, 3 days 12 hours | 4 days | ₹8,360 |

**Website:** banner updated; `npm run build` passes.

**App:** tsc is clean. Phone screenshot not taken (the phone was locked).

## T-31 · 21 Nov 2026 · S-17 · Border beam (Libraries.dev) on the website and web admin

**Package checks before install:** border-beam 1.4.1 (MIT).
- No dependencies and no install scripts; the tarball holds compiled code only.
- No network calls, `eval`, or storage/cookie access in its code.
- Repository matches libraries.dev. The latest version is 2 months old.

**Where it's used:** `src/shared/GoldBeam.tsx` wraps it as a gold variant that follows the page's dark/light theme. It's applied to:
- the website home "Find cars" search card;
- the web admin dashboard's net-earnings card.

**Headless Chrome (DevTools protocol), 1440 and 390 px:** both reduced motion on and motion allowed. No console errors, no horizontal overflow, `npm run build` and `tsc` clean.

**Found during testing:**
1. **This Mac has Reduce Motion turned on.** Under reduced motion the library stops all animation, including its fade-in, so the beam never appeared. GoldBeam now shows a still gold glow in that case.
2. **On Paradise's solid cards the beam was nearly invisible.** Its glow is painted underneath the card, and its edge line is drawn at about 26% opacity. GoldBeam lifts the glow above the card (screen blend, so it never covers text), brightens the edge line, and keeps the colour gold (hue drift 8°).

**Screenshots:** `scratchpad/beam-*-motion.png`, `beam-*-reduce.png`.

**Not applicable:** the Android app. border-beam is a web (DOM/CSS) library and can't run in React Native.

## T-32 · 21 Nov 2026 · S-17 · Border beam follow-up: "not working on web"

**Owner report:** the beam didn't work on the web.

**Two causes, reproduced in headless Chrome with Reduce Motion on (as on the owner's Mac):**
1. **Reduce Motion stopped it.** The library stops its rotation under reduced motion, so the owner saw only a faint, still glow.
2. **Even with motion allowed it was too subtle:** a 1 px near-white line. The library's own hue/brightness animation on that layer washed the gold out to white.

**Fix (`PARADISE-WEB/src/shared/GoldBeam.tsx`):**
- **Line:** 3 px champagne-gold with a bright head and a fading tail, drawn above the card edge, with a soft gold shadow. The library's colour animation is off on that layer.
- **Reduce Motion:** per the owner's choice (asked 21 Nov 2026) the beam animates for everyone. Under reduced motion a CSS keyframe rotates the beam angle, a 4 s loop.

**Result:** headless Chrome at 1440 px, reduced motion both on and off.
- **Website search card:** the gold line moves around the edge between frames.
- **Admin net-earnings card:** the same.
- No console errors; `npm run build` and `tsc` clean.

**Screenshots:** `scratchpad/zoom-reduce-*.png`, `zoom-motion-*.png`, `beam-admin-*-reduce.png`.

## T-33 · 21 Nov 2026 · S-17 · Beam everywhere on the web; Android animations

### Web

**Website:**
- **Gold beam always on:** the home search card, the booking price summary (still sticky) and the customer dashboard's reward card.
- **Gold beam on hover or keyboard focus:** featured car cards, every car card on the Fleet page, and the reward tier cards.

**Web admin:**
- **Always on:** the dashboard net earnings, the car profile header, the analytics "Net earnings" tile and the staff sign-in card.
- **On hover:** fleet cards.
- **While listening or thinking:** the assistant's question box.

**Headless Chrome (DevTools protocol), reduced motion on:**
- Hover activates the beam (`data-active`) on the featured card, the listing card and the admin fleet card.
- The sign-in beam is active.
- Screenshots of the sign-in, fleet hover, listing hover and analytics tile show the gold edge light.
- No console errors. `tsc` and `npm run build` clean.

### Android

- **New `BeamBorder`:** a gold light rotating around a card's edge on the UI thread. It stops while its screen is hidden, and the light layer is cached as a GPU texture (`renderToHardwareTextureAndroid`).
  - Customer: the home search card and the weekend-offer card.
  - Admin: the Today net-earnings card and the Insights net-earnings card.
- **New `CountUp`:** the net-earnings figures count up (0.7 s ease-out). It's skipped when the phone's "remove animations" setting is on.
- **Screen transitions:** iOS-style push (`ios_from_right`) on every stack.
- **Checks:** tsc and lint clean, jest 17/17, the bundle loads on the Pixel 4a, and the home screen renders with the beam visible on the offer card.

**Not verified:**
- **Frame timing with the beams:** idle runs gave 2.4% and 10.5% janky frames and 14% just after a reload. They aren't comparable, because a YouTube picture-in-picture window was on top and the owner was using the phone during the runs.
- **Automated swipes:** blocked by the picture-in-picture window (INJECT_EVENTS).
- **Admin beam screens on the phone:** not seen.

## T-34 · 21 Nov 2026 · S-17 · Gesture trial (owner may cancel)

**Context:** the owner asked whether an android/snippets commit was useful. It was 2023 Jetpack Compose animation samples in Kotlin, so it can't be used in this React Native app. Its one transferable idea, gesture-driven animation, was offered and the owner said "try; cancel if I don't like it".

**What's in the trial:**
- **`Sheet`:** springs open with the backdrop fading in. Dragging the top (handle and title) follows the finger. It closes past 30% of its height or on a fast flick, otherwise springs back; dragging upwards rubber-bands. Closing by button, backdrop or the back key slides it out. Built on Gesture Handler v3 `usePanGesture` and Reanimated, on the UI thread.
- **Admin car profile:** the photo scrolls at half speed, zooms slightly and fades (parallax). A pull-down stretch isn't possible on Android 11 (lists don't overscroll), so it wasn't built.
- **Admin booking list:** swipe left on a booking to reveal "Call" and "Open". They scale in one after the other. Nothing runs unless a button is tapped. Built on `ReanimatedSwipeable`.

**Checks:**
- tsc, lint and jest 17/17 pass.
- The production bundle builds; the app restarts on the Pixel 4a with no JS errors in logcat.

**Not verified:** the gestures by hand, because automated swipes are blocked while a picture-in-picture window is open. The owner will try them.

**How to cancel:** revert `Sheet.tsx`, delete `SwipeRow.tsx`, and remove its use in `admin/(tabs)/bookings.tsx` and the parallax block in `admin/car/[id].tsx`.

## T-36 · 21 Nov 2026 · S-17 · Assistant changes by voice or text (D-026)

**Backend:** **103/103** pass. `admin-fleet.test.ts` has 6 new tests:
- **Propose, then confirm:** a proposal changes nothing; "haan" applies it, and the audit entry has `via: assistant`. A second "haan" has nothing left to confirm.
- **Several changes in one sentence:** price +10% and a deposit, confirmed with the button.
- **Hindi:** "थार रॉक्स का किराया 200 कम करो" gives a proposal, and "नहीं" cancels it.
- **Asking back:** an ambiguous Scorpio, a missing amount, a missing end date, below the ₹100 minimum; a question is not taken as a change.
- **Records:** a service at 42,000 km for ₹3,500 and insurance of ₹12,000 are applied. Creta goes into maintenance (state MAINTENANCE) and back out.
- **Stale proposal:** a value changed after the proposal, so nothing is applied; the deposit change is rolled back too.
- **Permission:** staff without `vehicles:manage` are refused and can't confirm someone else's proposal (403).
- The Hinglish example "Thar Roxx ka price 500 kam kardo" is detected as Hinglish.

**Web admin, headless Chrome:** "Thar Roxx ka price 500 kam kardo aur Swift ka deposit 3000 kar do" showed a card with Thar Roxx ₹6,000 → ₹5,500 and Swift deposit ₹2,000 → ₹3,000. Cancel replied "Cancel kar diya. Kuch nahi badla." No console errors; the build is clean.

**Phone (Pixel 4a):** the assistant suggestion "Thar Roxx ka price 500 kam kardo" showed the proposal card (₹6,000 → ₹5,500) with Cancel and Confirm. Cancel left the price at ₹6,000 in the dev database. tsc, lint and jest 17/17 pass.

**Not tested on the phone:** confirming by voice. It needs a person speaking; the same path is covered by the API test using the text "haan".

## T-37 · 21 Nov 2026 · S-17 · Foldable phones (Galaxy Z Fold) and large screens

**Owner request:** optimise for the Samsung Fold. No Fold device was available, and the model's exact specs were not verified.

**Approach:** Android window size classes, read live so folding and unfolding re-lay out without a restart. The activity already handles `screenSize|smallestScreenSize|screenLayout` itself.

| Size class | Width | Fold screen |
|---|---|---|
| Compact | < 600 dp | Cover screen; unchanged |
| Medium | 600–839 dp | Inner screen, portrait |
| Expanded | ≥ 840 dp | Inner screen, landscape |

**Changes:**
- `useLayout()` hook (`src/lib/layout.ts`).
- **`Screen`:** centred content, capped at 1000 dp, and 560 dp for forms via `narrow` (sign-in, sign-up, verify, forgot, staff sign-in, profile, passwords).
- **Tab bar:** a centred pill, at most about 560 dp wide.
- **`Sheet`:** live window size (it had a fixed start-up height), capped at 640 dp and centred.
- **Lists:** two columns on wide screens for Explore cars, Trips and admin Bookings (FlashList `numColumns`, re-created on fold), and for admin Fleet cards.
- **Grids:** four stats per row on the admin car profile and the Insights tiles.
- **Content caps:** the assistant at 760 dp; the admin car and customer car pages at 1000 dp.
- On fleet cards, "Net (lifetime)" is now "Net" so it fits on one line.

**Orientation:** the app stays portrait-locked on phones. On screens ≥ 600 dp, Android 16 ignores portrait locks, so a Fold's inner screen can rotate and the layouts above apply.

**Tests:**
- tsc, lint and jest 17/17 pass.
- **On the Pixel 4a, simulated wide screen** (`wm density 220`, about 785 dp, like a Fold inner screen in portrait), then restored with `wm density reset` (420):
  - Today fits through the leaders, with every 12-month chart label readable and a centred tab pill.
  - The Fleet tab shows two columns of 14 cars.
  - The car profile shows four stats per row.
  - Bookings is fine.
  - Screenshots: `scratchpad/fold-*.png`.

**Not tested:**
- A real Fold, including the fold/unfold moment and the cover screen's exact size.
- The expanded landscape class (≥ 840 dp).

## T-38 · 21 Nov 2026 · S-17 · Walk-in booking: bigger car picker, document photos, new layout

**Tool:** node:test (API), tsc, expo lint and jest (app), and the Pixel 4a over wireless adb (screenshots; production-mode JS).

**Automated:**
- API `npm test`: **104/104**. The new test `counter staff can add the customer licence / Aadhaar photos to a walk-in booking` (`admin-fleet.test.ts`) covers:
  - upload; verified for a walk-in;
  - a re-take replaces the previous photo;
  - the photo appears on the booking and is served to staff as `image/jpeg`;
  - a wrong type gives 400 and a non-image is rejected;
  - a customer gets 403;
  - 3 audit entries.
- App: tsc clean, lint clean, jest 17/17.

**On the phone:**
- **Car list:** big car cards (photo, name, specs, price), "14 of 14 free for these dates" (the old screen showed 12 of 14).
- **Choosing a car:** the list collapses to the chosen car with "Change". Steps 1 and 2 turn into ticks.
- **Live total:** the footer shows "Swift VXI (Manual) · 1 day · ₹5,084.05, incl. ₹2,000 refundable deposit".
- **Documents:**
  - 4 dashed card-shaped slots marked required.
  - Tapping one asks "Choose photo / Take photo"; a gallery photo fills the slot with a tick and label, and the count updates (2 of 4, 3 of 4).
  - Tapping a filled slot offers Remove / Retake.

**Not tested on the phone:**
- Creating a booking and uploading the photos for real. That was avoided to keep test bookings out of the owner's database; the API test covers the upload.
- The "Add document" buttons on the booking page.
- The corrected documents hint text, which was fixed after the screenshots.

## T-39 · 21 Nov 2026 · S-17 · Payment options: bank transfer at the counter; online UPI/cards/net banking status

**Tool:** node:test (API), tsc and expo lint (app).

**Automated:**
- API `npm test`: **105/105**.
- The new test `a walk-in paid by bank transfer is confirmed and shows the method in words` checks three things:
  - a `BANK_TRANSFER` payment is captured and the booking is confirmed;
  - the payment reads "Paid at counter (bank transfer)";
  - an unknown method (`CHEQUE`) gets 400.
- App: tsc and lint clean.

**Online payments (customer app):** Razorpay Checkout (UPI, cards, net banking, wallets) is built.
- `react-native-razorpay` is autolinked into the installed debug APK (`PackageList.java`).
- It is switched off because `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` are empty in `backend/.env`.
- **Not tested end to end:** this needs the owner's Razorpay keys.

**Not tested on the phone:** the "Bank transfer" chip, which needs an app reload.

## T-40 · 21 Nov 2026 · S-17 · Temporary test checkout (D-027)

**Tool:** node:test (API), tsc, expo lint and jest (app), and a Metro production bundle request.

**Automated:**
- **API `npm test`: 108/108.** The new `test/demo-payments.test.ts` (3 tests) covers:
  - the config flag, and that payment is refused before approval;
  - a simulated failure leaves the booking APPROVED;
  - a success makes it CONFIRMED, with provider `DEMO`, the label "Test payment (UPI) · no money received", and an invoice "TEST payment" line;
  - paying twice gets 409;
  - another customer gets 404, and an unknown method gets 400;
  - net banking works;
  - a cancellation refund is settled at once (`demo_rfnd_…`).
- **App:** tsc and lint clean; jest 17/17.
- **Bundle:** the Metro production bundle (`platform=android, dev=false`) builds (200, 7.9 MB) and contains the test checkout.

**Local API:** restarted with `DEMO_PAYMENTS=true`. `/v1/config` shows `demoPayments: true` and `paymentsEnabled: false`; migration 006 is applied.

**Not tested on the phone:** the checkout sheet itself (QR, card, net banking). It needs a customer account with an approved booking; the owner was signed in as admin and using the phone.

## T-41 · 21 Nov 2026 · S-17 · Logo, glass tab bar, booking pass (Parallax ticket)

**Tools:** the Pixel 4a (Android 11) over wireless adb (screenshots, `dumpsys gfxinfo`, logcat), headless Chrome (website), and tsc, expo lint, jest and `vite build`.

**Logo:**
- New debug APK built (`gradlew assembleDebug --max-workers=2`) and installed.
- The launcher shows the new round icon. The splash shows the logo, but Android 11 cropped the ends of "PARADISE". Fixed in the asset (logo at 78% of the splash image); **this takes effect only in the next native build.**
- Website header and web admin sign-in checked in headless Chrome. The favicon is served (200). `vite build` is clean.

**Bug found and fixed:** the tab transition used Reanimated's `Easing.bezier`, which isn't a plain function. React Navigation's tab view (RN Animated) crashed with "TypeError: Object is not a function" and the app showed a black screen. It now uses React Native's `Easing`.

**Tab bar, measured on the Pixel 4a** (YouTube PiP playing during all runs, so the absolute numbers are noisy):

| Run | Janky frames |
|---|---|
| Scrolling Home, bar blur on | 9.9% |
| Scrolling Home, bar blur off | 9.3% (no difference) |
| Switching tabs: old default `shift` transition | 34.3% |
| Switching tabs: first version (layout-animated pill, scale transition), blur off | 41.7% |
| Switching tabs: first version, blur on | 63.7% |
| Switching tabs: final version (transform-only pill, translate and fade 220 ms), blur off | 20.3% |
| Switching tabs: final version, blur on | 34.5% (same as before the change, now with real blur) |

**Glass:** a white card behind the bar now shows through as a blurred glow. The bar used to be almost opaque because the blur tint and our tint stacked.

**Booking pass:**
- To check it without creating bookings in the owner's database, the pass was shown on a cancelled booking for one run, then reverted.
- It renders: car photo, brand, name, date, time and city, "No. 100004", and the idle float tilt.
- **Not verified on the phone:** the flip and drag. The owner started using the phone mid-test, so testing stopped.
- tsc, lint and jest 17/17 pass after the revert.

## T-42 · 21 Nov 2026 · S-17 · OTP code component (website and app)

**Tools:** headless Google Chrome through the DevTools protocol (website, real API), and tsc, expo lint, jest and the Metro production bundle (app).

**Website:**
- **New test `PARADISE-WEB/e2e/otp-code.e2e.mjs`: 10/10 on the 3rd run.**
  - It signs in as the development test account and records the boxes every 30 ms inside the page.
  - It checks: six empty boxes with gaps; typed digits appear; a wrong code shows the error, tints the boxes red, shakes the row and clears the digits; the right code closes the gaps into one pill (min gap 0), turns green with "Verified", then signs in.
  - **Runs 1–2:**
    - Run 1: 5/10. The test checked too late, and the merged pill showed seams where the see-through boxes overlapped.
    - Fix: the boxes now meet edge to edge on whole pixels, and their outlines fade out as they join. The test now samples inside the page.
    - Run 2: 10/10, though a screenshot still showed faint lines from sub-pixel overlap. That was fixed before run 3, and the screenshot is now clean.
- **Existing `signin.e2e.mjs`: 20/20.** Its code helper was updated for the single code input. It covers phone sign-up with a wrong code, register, forgot password and the email code.
- `vite build` is clean.

**App:**
- tsc and lint are clean, jest 17/17, and the production bundle builds (200, 7.9 MB).
- **Not checked on the phone:** that needs signing the owner out, and the owner was using the phone.

## T-43 · 21 Nov 2026 · S-17 · Slide to pay (Kokonut UI "Slide to Confirm", rebuilt for React Native)

**Tools:** the Pixel 4a over wireless adb (`input swipe`/`tap`, screenshots, logcat), plus tsc, expo lint and jest.

**Setup:** a demo copy of the control was shown on a cancelled booking for the test, then removed. Its first confirm failed on purpose and its second succeeded, and it reset after 2.6 s.

**Found and fixed:**
1. **Drag cancelled itself.** Starting a drag set the phase to "dragging", which turned the gesture's `enabled` off and cancelled the drag (seen in logcat: activate, then finalize canceled). Gestures now stay enabled while dragging.
2. **Clipped checkmark.** The done checkmark was cut off inside an entering-animation wrapper. Arrow, spinner and check now share one spot and cross-fade (200 ms; the check scales 0.5 → 1), as in the original.
3. **Ink started inset.** On Android 11 the ink began at the end of the track's round cap, because the clipped window wasn't moved while its content was. The ink is now a left-anchored window whose width follows the thumb.

**Verified on the phone, after the fixes:**
- A tap nudges the thumb.
- A half drag springs back.
- A full drag gives the gold flood, "Paying…" and a spinner.
- A failed confirm springs back to the start.
- The next full drag gives "Paid · booking confirmed" in green with a check.
- It rewinds after the reset time.
- Mid-drag, the gold ink follows the thumb and the grey label fades.

**Checks:** tsc and lint are clean; jest 17/17.

**Not verified:** the two real payment uses (Razorpay "Slide to pay", and the test checkout sheet) with a real approved booking. Code paths: `pay()` and `payBySlide()` now reject on cancel or failure, so the thumb returns.

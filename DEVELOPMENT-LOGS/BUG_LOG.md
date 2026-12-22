# Bug log

Every bug found, whether fixed or open. **Open bugs are also tracked as tasks in `PROJECT-DOCUMENTATION/TASK_TRACKER.md`.**

Status: 🔴 open · 🟢 fixed (with the test that proves it) · ⚪ not a product bug (tooling/process)

| ID | Found | Project | Severity | Bug | Status / fix |
|---|---|---|---|---|---|
| BUG-001 | 2026-11-20 S-04 | BACKEND | **High (security)** | Re-using an old refresh token was meant to revoke the whole session, but the revocation was rolled back together with the error, so a stolen token kept working | 🟢 `rotateSession` now commits the revocation, then raises the error. Test: "re-use of an old refresh token revokes the whole session" |
| BUG-002 | 2026-11-20 S-04 | BACKEND | High (security) | Wrong OTP attempts were not counted, because the counter update was rolled back with the error, allowing unlimited guessing | 🟢 OTP check runs in its own transaction. Test: "lock after five wrong codes" |
| BUG-003 | 2026-11-20 S-04 | BACKEND | Low | Migration log hid the migration file name (logger redacted the field `file`) | 🟢 Field renamed |
| BUG-004 | 2026-11-20 S-04 | BACKEND | Low (tests) | Rate limits blocked the test suite | 🟢 Limits configurable; test env raises them; production defaults unchanged |
| BUG-005 | 2026-11-20 S-04 | AI | Low (tests) | Pricing activation test expected the model to switch on, but the test data's pattern was already captured by the baseline. The gate was right | 🟢 Test data now includes festival-day demand. 5/5 tests |
| BUG-006 | 2026-11-20 S-04 | ANDROID | Medium | 16 TypeScript errors (component refs, tab icon colours, list footer, sign-out listener, Razorpay types, config file Node types) | 🟢 Fixed; `tsc` clean |
| BUG-007 | 2026-11-20 S-04 | ANDROID | Medium | 8 React Compiler lint errors (`Date.now()` during render, state set inside effects) | 🟢 Fixed; lint clean |
| BUG-008 | 2026-11-20 S-04 | ANDROID | Low | Install conflict: `react-dom` 19.3.1 vs React 19.3.0 | 🟢 Pinned with `npx expo install react-dom` |
| BUG-009 | 2026-11-20 S-04 | ANDROID | Low | Prebuild warning: `expo-system-ui` missing (needed for the theme setting) | 🟢 Installed |
| BUG-010 | 2026-11-20 S-04 | BACKEND | Medium | Payment webhook refund update had a mismatched SQL parameter list | 🟢 Rewritten. Test: "signed webhooks applied once" |
| BUG-011 | 2026-11-20 S-01 | WEB (legacy server) | Low | `server.ts` would not start under Node's TypeScript support (type imported as a value) | 🟢 Changed to `import { type … }`; server starts |
| BUG-012 | 2026-11-20 S-05 | ANDROID | Medium | Android unit-test files failed `tsc`. TypeScript 6 no longer loads `@types/jest` automatically, and four caught errors were typed `unknown`. **The earlier TESTING.md entry "typecheck passed" predated these files**, so it was wrong for them. Not caused by the restructure | 🟢 `/// <reference types="jest" />` in each test file plus a typed `rejection()` helper. `tsc` clean, 12/12 tests (T-08) |
| BUG-013 | 2026-11-20 S-05 | WEB | Low | 39 px horizontal scroll at tablet width (820 px). Overflowing elements: the full-screen overlay `div.fixed.inset-0.z-[200]`, its image, and decorative `-right-10 -top-10` blobs. Already present before the move (T-05) | 🔴 WEB-04 |
| BUG-014 | 2026-11-20 S-05 | WEB | Medium | Phone menu panel (390 px) overlaps the header and its top items sit under the announcement bar. Already present before the move (screenshots T-05/T-06) | 🔴 WEB-05 |
| BUG-015 | 2026-11-20 S-05 | WEB | Low | A hot-linked car photo (`lh3.googleusercontent.com/gps-cs/…`) returns 403 and is blocked by the browser | 🔴 WEB-06 |
| BUG-016 | 2026-11-20 S-03 audit | WEB | **High (security)** | `vite.config.ts` writes `GEMINI_API_KEY` into the public JavaScript bundle (used by the assistant and Creative Studio). The local build contains no key (checked: no `AIza` string in `dist`), but any build made with a key publishes it | 🔴 WEB-03 |
| BUG-017 | 2026-11-20 S-03 audit | WEB | High (business) | Accounts and bookings are stored in each visitor's browser (IndexedDB): staff never see them, and the same car can be "booked" by everyone | 🔴 WEB-02 (central API already built) |
| BUG-018 | 2026-11-20 S-05 | tooling | — | The browser-test script left headless Chrome running after failed runs (8 processes, ~70% CPU), contributing to the laptop overheating | ⚪ Killed; the script now always closes Chrome |
| BUG-020 | 2026-11-20 S-05 | environment | — | APK build failed: the Mac's internet/DNS dropped for several minutes, so Gradle could not download Android libraries | ⚪ Connection came back; build re-run (T-11b). If it recurs, check Wi-Fi/DNS before rebuilding |
| BUG-021 | 2026-11-21 S-07 | WEB | **Critical (security)** | Old website sign-in accepted the password `demo_pass` for **any** account | 🟢 Sign-in now goes through the API. The old functions were deleted from `services/api.ts`. Verified by T-14 (a wrong password is refused) |
| BUG-022 | 2026-11-21 S-07 | WEB | **Critical (security)** | Old website registration made any email containing "admin" an **administrator** | 🟢 Roles now come only from the API (set by staff). The old code was deleted |
| BUG-023 | 2026-11-21 S-07 | WEB | Low | The floating assistant button covered "Create one" on the phone-sized sign-in page | 🟢 Hidden on the sign-in page. T-14 phone layout passes |
| BUG-019 | 2026-11-20 S-05 | process | — | Android emulator left idling for 28 minutes in software graphics mode (~150% CPU) while waiting for the APK | ⚪ Stopped. Start it only when an APK is ready to install |


## BUG-024 · Android: document upload fails with "You appear to be offline" · ✅ Fixed 21 Nov 2026 (S-13)

**Reported by:** owner, while uploading an Aadhaar photo on the Pixel 4a.

**Cause:** Expo SDK 58 replaces the global `fetch` with its own standards-based implementation, which rejects React Native file parts (`{ uri, name, type }`) with `Error: Unsupported FormDataPart implementation`. The request never left the phone; the API log has no upload. The app mapped every thrown error to "offline", which hid the real cause.

**Fix:** `PARADISE-ANDROID/src/api/client.ts`.
- Multipart uploads go through React Native's `XMLHttpRequest`, which Expo does not replace and which streams `{ uri }` parts from disk natively. Token refresh and error handling are unchanged.
- "Offline" is shown only for real connection errors; other failures get an honest message.
- Development builds log the real cause to Metro (`[network] …`).

No new dependency and no native rebuild.

**Verified:** T-22.

## BUG-025 · Admin setup command could reset a password it then refused to show · ✅ Fixed 21 Nov 2026 (S-16, before release)

**Found by:** the new `admin-auth.test.ts` (T-25), before the command was ever used for real.

**Cause:** `npm run admin -- reset-password` without `--out`, run into a pipe or log, changed the password hash first. Only then did it refuse to print the new temporary password. The account was left with a password nobody knew.

**Fix:** `backend/src/cli/admin.ts`.
- The delivery channel is opened before any database change: the `--out` file is created (new, mode 600), or the command checks it's an interactive terminal.
- If the database step then fails, the empty file is removed.
- `create` works the same way.

**Verified:** T-25 ("the command refuses to overwrite a file, to create a duplicate, or to print into a pipe"), followed by a successful sign-in with the original password.

## BUG-026 · Android: sign-up could not finish in development (no code) · ✅ Fixed 21 Nov 2026 (S-17), verified on the phone (T-29)

**Reported by:** owner ("fix login sign up page").

**Cause:**
- SMS isn't set up, so the API returns the code (`devCode`) for development.
- Sign-in passed it to the code screen; **sign-up did not**. The code screen therefore stayed empty, and there was no way to finish creating an account.
- The API itself works: a VERIFY_CONTACT request followed by register returns 201. Checked against the dev API, which left a test customer "TEST Signup Check".

**Fix:**
- `register.tsx` passes `devCode`.
- `verify.tsx` shows it whenever the server sends one. The server only sends it in development (`config.devSignIn`, which production refuses to start with).

## BUG-027 · Android: keyboard covers the bottom button on sign-in / forms · ✅ Fixed (S-17), verified on the phone (T-29)

**Cause:**
- Expo SDK 58 draws edge to edge, so Android no longer resizes the window for the keyboard.
- `Screen` used `KeyboardAvoidingView` with no behaviour on Android, so it did nothing.
- The sign-in screen focuses the number field straight away, so the keyboard hid "Send code".

**Fix:**
- `Screen` and the assistant screen follow the keyboard frame by frame with Reanimated's `useAnimatedKeyboard` (UI thread). The footer rises with the keyboard and the scroll area shrinks.
- This applies only on the focused screen.

## BUG-028 · Android: lag and stutter while scrolling and opening screens · ✅ Fixed (S-17), measured on the phone (T-29)

**Causes found:**
1. **Glass blur on Android 11.** The blur library falls back to RenderScript on the CPU and re-blurs the whole screen behind the tab bar on every frame while scrolling. This happens on every tab screen.
2. **The floating tab bar re-rendered on every navigator render**, because the bridge published new props each time.
3. **Entrance animations** were springs on every block of a screen, running while the screen laid out.
4. **Every screen listened to keyboard events**, even screens without inputs.
5. **The small assistant orb** on Today animated continuously.
6. **Development-mode JavaScript:** the phone ran a debug JS bundle, which is several times slower than a real build.

**Fixes:**
1. Real blur only on iOS and Android 12+ (GPU). Android 11 gets a frosted tint (`Glass.tsx`, `REAL_BLUR`).
2. The tab bar updates only when the tab, titles or badges change.
3. Entrances use a 260 ms eased rise with a shorter stagger.
4. Only tab screens listen for the keyboard.
5. The orb is still on Today.
6. Metro now serves production-mode, minified JS (`expo start --no-dev --minify`), and the app's dev setting is set to production.

## BUG-029 · Owner could not sign in as admin on the phone · ✅ Fixed 21 Nov 2026 (S-17), verified on the phone

**Reported by:** owner, "unable to log in as admin in my phone".

**Cause:**
- The owner used the customer "Email & password" screen. The API correctly refused staff accounts there ("This is a staff account. Please use staff sign-in.").
- The staff screen opens only by pressing and holding the wordmark, which nobody found, not even the owner.
- The API log showed no staff sign-in attempt from the phone. The account was not locked: 0 failed attempts.

**Fix:** `PARADISE-ANDROID/src/app/(auth)/email.tsx`.
- When the API answers `USE_STAFF_SIGN_IN`, the screen passes the same ID and password to `POST /v1/auth/staff/login` and opens the admin app.
- The API only returns that code after checking the password, so this reveals nothing to anyone without it.
- Staff sign-in still applies its own rate limits, lockout and audit. Any existing customer session on the phone is signed out first.

**Verified (T-35):** on the Pixel 4a, typing `owner@paradise.local` and the password on the customer email screen. The API log shows the staff login with status 200, and the app opens the admin Today dashboard.

## BUG-030 · Walk-in booking showed only 12 of 14 cars, in small chips · ✅ Fixed 21 Nov 2026 (S-17), verified on the phone

**Reported by:** owner, "walk in option mein Cars select karne mein difficulty".

**Cause:**
- `staff/new.tsx` read only the first page of `GET /v1/vehicles` (12 cars), so 2 cars could never be chosen.
- The cars were small horizontal chips with names only: hard to hit and hard to tell apart.

**Fix:**
- The screen loads every page.
- Each car is a large card (photo, name, specs, price/day, check), with search, availability for the chosen dates and city, and collapse-to-selected.

**Verified (T-38):** "14 of 14 free for these dates" on the Pixel 4a.

## BUG-031 · App opened to a black screen after the new tab transition · ✅ Fixed 21 Nov 2026 (S-17), verified on the phone

**Cause:**
- `tabTransition.transitionSpec` used `Easing.bezier` from Reanimated, which returns an easing object, not a function.
- The tab view animates with React Native's Animated, which threw "TypeError: Object is not a function" while rendering `BottomTabView`.

**Fix:** `src/lib/motion.ts` uses React Native's `Easing.bezier` for that spec.

**Verified (T-41):** the app opens, and the tabs switch.

## BUG-032 · After signing in, the app went back to the login page · ✅ Fixed 21 Nov 2026 (S-17), verified on the phone

**Reported by:** owner, "login confirm hone ke baad home page mein land karao, abhi login page mein stuck rehta hai".

**Cause:**
- The sign-in screens are their own modal stack. `finishSignIn` (and complete-profile) called `router.dismissAll()`, which only returns to the first screen of the closest stack: the sign-in page itself.
- So after verifying, the customer was signed in but still looking at the login page.

**Fix:** a new `leaveSignIn()` in `src/auth/flow.ts` does `router.dismissTo('/(tabs)')`, then opens Home (or the page the customer was heading to). It is used by the code, email and new-profile paths.

**Verified (T-44):** sign-in from the Profile tab landed on Home.

**Note:** the owner's screenshot of the website footer still showed the old logo, so the copy on their server is an older build. That copy needs redeploying.

## BUG-033 · Launch film handed over to an empty dark screen with "Remove animations" on · ✅ Fixed 22 Nov 2026

**Cause:** with reduced motion the film is very short, so it left before the first screen had drawn, showing about 1.3 s of empty charcoal.

**Fix:** the film leaves only once the app underneath has been mounted for 0.7 s.

**Verified:** on the phone with all three animation scales at 0, the logo held, then Home appeared with one dark sample at most. The scales were restored afterwards (1.0, unset, 1.0).

## BUG-034 · Pull to refresh did nothing on the phone (first version) · ✅ Fixed 22 Nov 2026
- **Cause:** the pan used manual activation from raw touch events (`onTouchesMove` plus `GestureStateManager`), and on the device it never activated.
- **Fix:** the pan is `enabled` only while the list is at its top (a shared value set from `onScroll`). It activates after a 5 px downward drag and fails on an upward drag (−5 px) or a sideways one (±12 px).
- **Test:** T-46.

## BUG-035 · After a successful payment the app landed on Home, not Trips · ✅ Fixed 22 Nov 2026 (re-test pending)
- **Cause:** `dismissTo('/(tabs)')` followed by `navigate('/trips')` in a `setTimeout` never switched the tab.
- **Fix:** one `router.dismissTo('/trips')`.
- **Found:** from the owner's real test payment, PCR100012.
- **Test:** T-49.

## BUG-036 · Admin tabs flashed black and stuttered when switching (app and website) · ✅ Fixed 22 Nov 2026
- **App, cause:** every admin tab had its own film. Leaving a tab emptied its player, and the new tab loaded the clip again during the transition. Until the first frame arrived, the TextureView showed black.
- **App, fix:**
  - One shared film per tab group, drawn in the tabs layout behind see-through screens (`Screen backdrop="shared"`). It sits inside the tab bar's blur target; outside it, the bar re-blurred every video frame (measured 100 % janky).
  - The still frame stays underneath and the video fades in on its first frame.
  - The app clip is now 30 fps.
- **App, tests:** tab switching on the Pixel 4a went from 82 % to 15.8 % janky frames (median 11 ms, no frame over 33 ms), with no black frame (lowest mean brightness 47/255). Profile idle with the film: 0 % janky.
- **Website, cause:** admin cards and stat tiles live-blurred the moving film (`backdrop-filter`), which is redrawn every frame, and the page fade passed through transparent.
- **Website, fix:**
  - With the film on (`.has-film`), cards are near-solid.
  - The page slides in without fading.
  - The web clips are 30 fps.
- **Website, test:** the Dashboard with the film had 0 of 181 frames over 25 ms (e2e).

## BUG-037 · Customer website couldn't sign in when opened at the laptop's Wi-Fi address · ✅ Fixed 22 Nov 2026
- **Cause:** the website calls the API on the same host it was opened from (`http://192.168.29.78:4000`). The API's `CORS_ORIGINS` (`backend/.env`) only listed `http://localhost:3000` and an old Wi-Fi address, so every browser preflight (`OPTIONS /v1/auth/refresh`, `/v1/config`) got 403.
- **Fix:** added `http://192.168.29.78:3000` to `CORS_ORIGINS` (local `.env`, not committed) and restarted the API.
- **Note:** if the laptop's Wi-Fi address changes, add the new one too. Production must list the real https site.
- **Test:** T-53.

## BUG-038 · Website admin panel: the background film never showed after signing in · ✅ Fixed 22 Nov 2026
- **Cause:** `admin.css` paints `background: var(--bg)` on both `html` and `body`. With its own background on `html`, the body's background is no longer moved to the canvas, so it is painted above anything at `z-index: -1`, where the film lives.
- **Fix:** `html.has-film body { background: transparent }` (DriveBackdrop sets `.has-film`). The admin film's wash is lighter (strength 0.85).
- **Also:** the website's film cuts were re-made with a little less blur (wide sigma 11 → 8, portrait 9 → 7), still 30 fps.
- **Test:** the admin sign-in screenshot shows the film clearly. The signed-in panel was not rendered (no staff credentials used); the same rule applies there.

## BUG-039 · SECURITY (High) · On the LAN-exposed development API, anyone on the Wi-Fi could take over the owner account · ✅ Fixed 22 Nov 2026
- **Cause:**
  - The dev API returned `devCode` for every code purpose, including password resets.
  - `/v1/auth/password/reset` did not check the role, and the API listened on all interfaces.
  - A reset code request for the owner's email therefore returned the code, the password could be reset, and the attacker could then sign in at staff login.
- **Fix:**
  - `devCode` is never returned for `RESET_PASSWORD`, and dev sign-in needs an explicit `DEV_SIGN_IN=true` (refused in production).
  - Staff and admin accounts never get reset codes, and `/password/reset` refuses them with the same answer as a stale code.
  - The API listens on `HOST` (default 127.0.0.1). The owner's local `.env` sets `HOST=0.0.0.0` on purpose, for the Wi-Fi APK and website.
- **Tests:** `backend/test/security-hardening.test.ts`, and a live check that the owner reset response has no devCode (T-56).

## BUG-040 · SECURITY (High) · A script on the customer website could obtain a staff web session (same origin as `/admin/`) · ✅ Fixed 22 Nov 2026
- **Cause:** the API chose the staff cookie from a header that the page itself sets (`X-Paradise-Client: web-admin`). Both sites share an origin, and the customer site loads third-party scripts (Tailwind CDN, Google).
- **Fix:**
  - The API refuses `web-admin` from any origin other than `ADMIN_ORIGINS` (required in production; test `admin-origin.test.ts`).
  - The website no longer signs staff in: "Owner or staff? Sign in here" and press-and-hold on PARADISE open the admin panel's own sign-in.
  - `staffSignIn` was removed.
  - The production setup (separate admin host, headers, CSP) is in `PROJECT-DOCUMENTATION/guides/web-security-headers.md`.

## BUG-041 · SECURITY (Medium) · Website: a Gemini key would have been bundled into the browser (BUG-016); clickjacking; leftovers · ✅ Fixed 22 Nov 2026
- **Gemini key:** removed the `define` that copied `GEMINI_API_KEY` into the bundle. The chat bubble now uses the API's `/v1/assistant/chat` (key on the server), and Studio says "not available yet".
- **Clickjacking and headers:** the dev and preview servers send `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy` and `Permissions-Policy`.
- **Removed:**
  - the esm.sh import map;
  - the service worker (it served pages cache-first forever; browsers that installed it now unregister it and clear its caches);
  - the legacy browser-only data layer, socket client and admin page from the bundle, which also takes the demo credentials and `localhost:5000` out of it. The files are kept, marked RETIRED and excluded from tsconfig, pending the owner's OK to delete;
  - unused server packages: `npm audit --omit=dev` now reports 0 vulnerabilities.
- **Admin panel:** document blob URLs are revoked after 60 s, and booking photos are `no-store`.

## BUG-042 · SECURITY (Medium) · API: smaller authorization and integrity gaps · ✅ Fixed 22 Nov 2026
- A customer could hold many cars without paying. Now at most 2 unpaid requests are open per customer (`TOO_MANY_OPEN`).
- Approving a booking (which verifies documents) now also needs `documents:view`.
- The admin assistant's service odometer now has the form's limits (≤ 20,00,000 km and ≤ 3,000 km jump).
- A payment already refunded at Razorpay no longer confirms a booking.

## BUG-043 · SECURITY (Medium) · Android: link pre-fill, cleartext, debug signing, screenshots · ✅ Fixed 22 Nov 2026 (device test pending)
- **Link pre-fill:** `paradise://verify?challengeId=…&devCode=…` could pre-fill someone else's sign-in, signing the victim into the sender's account. The pending code now lives only in memory (`useAuthFlow.code`), and `/verify` opened without it redirects to sign-in.
- **Cleartext:** no longer app-wide. A network security config allows it only for the dev API host. A build with `APP_ENV=production` refuses an `http://` API.
- **Signing:** release builds are signed with a private upload key (`~/.paradise/paradise-upload.jks`, settings in `~/.gradle/gradle.properties`; outside the repo, back it up). A release build without the key fails instead of using the public debug key.
- **Screenshots:** blocked on the staff booking screen, which shows ID documents (`expo-screen-capture`).

## BUG-044 · SECURITY (Medium/Low) · Review of the new API-connected website code (round 2) · ✅ Fixed 22 Nov 2026
- **Tailwind Play CDN:** the site loaded `cdn.tailwindcss.com` unpinned on the page that holds the session. Tailwind 3.4.17 is now built at build time (PostCSS); the CDN script is gone, and screenshots before and after are identical.
- **Sign-out racing a token refresh could leave the session alive:**
  - API: logout locks the presented session, then revokes the family in a new statement.
  - Website: a generation counter, and sign-out waits for an in-flight refresh.
- **The open-request cap could be bypassed by parallel requests:** the count now runs inside the booking transaction under a per-customer advisory lock.
- **Anonymous uploads were buffered before the sign-in check:** `requireAuth` now runs before multer.
- **A verified document could be swapped during a live booking:** this now returns 409 `DOCUMENT_IN_USE` for customers (staff at the counter still may).
- **The chat bubble kept the previous user's messages after sign-out:** it is now keyed by user, and goes through the session when signed in.
- **Small fixes:** preview object URLs are no longer created inside a state updater, and the made-up referral code is gone.

## BUG-045 · UI (Low) · Light mode looked muddy; "Available" badge unreadable on car photos · ✅ Fixed 22 Nov 2026
- **Seen:** in light mode the film behind Home/Profile looked like a grey-beige wash; a hard light strip showed under the close button on sign-in; white cards barely separated from the grey background. On every car photo the "Available" badge (green text on a see-through green pill) disappeared into the grey studio background, in both themes.
- **Cause:** the light palette was a cool grey that fought the warm film; the sign-in header light was two straight linear gradients (they draw an edge); cards had no shadow in light mode; `Pill` was always tinted and see-through.
- **Fix:** a warm light palette (`tokens.ts`), a soft `lift()` shadow on cards in light mode, a lighter film wash, a round soft-glow image for the sign-in header, a warmer frosted tab bar, and `Pill onPhoto` (solid card-coloured backing) for the badges on car photos.
- **Test:** T-63.

## BUG-046 · CI (Medium) · GitHub API tests failed at start and the job hung · ✅ Fixed 22 Nov 2026
- **Seen:** first GitHub Actions run (pushes had never reached GitHub before): web, pricing and android passed; the api job failed every test file with "Invalid configuration: DOCUMENT_ENCRYPTION_KEY …" and then hung until cancelled (11+ min).
- **Cause:** in `ci.yml` the all-digit test key was unquoted, so YAML read it as the number 1. Also, CI lacked `DEV_SIGN_IN=true`, which the sign-in tests need (the local `.env.test` has it).
- **Fix:** key quoted, `DEV_SIGN_IN: 'true'` added, `timeout-minutes: 15` on the api job.
- **Test:** T-65.

## BUG-047 · WEB (High, caught before release) · Live map: no street tiles, half-height map, misplaced phone sheet · ✅ Fixed 22 Nov 2026
- **Seen** in the GPS-01 browser test: markers on a blank background; the canvas only 408 px tall; on phones, the detail sheet far down the page and drawn under the list.
- **Cause:**
  - MapLibre 6 finds its worker by a relative path that Vite neither pre-bundles nor emits ("Worker failed to load"; the production build had no worker file).
  - MapLibre's `.maplibregl-map { position: relative }` overrode the container's absolute fill.
  - `.main`'s finished transform animation still made it the containing block for `position: fixed`, and the map stage's `isolation` trapped the sheet's z-index.
- **Fix:**
  - the worker is imported with `?worker&url` and passed to `setWorkerUrl`, with `worker.format: 'es'`;
  - a more specific `.trk-stage > .trk-map` rule;
  - no page animation on the map page, and `isolation: auto` on phones.
- **Test:** T-66.

## BUG-048 · WEB + ANDROID (Medium) · Changing the map type dropped the history route · ✅ Fixed 22 Nov 2026
- **Seen:** the new map-type check. After switching style and back, the style had 47 layers instead of 50; the route, trip ends and stops were gone until the history reloaded.
- **Cause:** the `style.load` handler re-adds the route layers, but bailed out because `isStyleLoaded()` is still false at that moment (tiles pending).
- **Fix:** on `style.load` the layers are added without that check (web `Tracking.tsx`, Android `map-src/fleet-map.ts`).
- **Test:** T-67.

## BUG-049 · WEB (Medium) · After "Fit all", the map kept snapping back to the whole fleet · ✅ Fixed 22 Nov 2026
- **Seen:** deep review of the Live page (owner's request). After pressing "Fit all" once, every 10-second refresh, search keystroke and filter change re-fitted the map, undoing panning, the fly-to a car and the history view.
- **Cause:** the fit effect only skipped re-fitting while the fit counter was 0.
- **Fix:** the map remembers which "Fit all" press it last handled and fits only on a new one (`Tracking.tsx`). Fit also keeps cars clear of an open panel.
- **Test:** T-68 ("After Fit all, refreshes no longer move the map back").

## BUG-050 · WEB + ANDROID (Medium) · History route could be missing, stale or left behind · ✅ Fixed 22 Nov 2026
- **Seen:** deep review.
  - Opening history while tiles were still loading drew nothing (`isStyleLoaded()` is false while any tile loads), with no retry.
  - Switching the map type could drop the route: MapLibre's style diff can skip `style.load`.
  - Web: a slow "7 days" answer could replace a newer "Today" one; a chosen trip survived a range change.
  - Android: picking another car during history left the old route drawn; changing the range kept the old route while loading, or for good if loading failed.
- **Fix:**
  - the route is drawn as soon as the style allows, otherwise when the map is idle;
  - `setStyle(…, { diff: false })`;
  - web history requests are numbered and only the newest is shown; the chosen trip is cleared on a range change;
  - Android clears the route on a car change, range change or error.
- **Test:** T-68.

## BUG-051 · WEB + ANDROID (Medium) · Live page layout: overlapping labels, squashed or hidden content · ✅ Fixed 22 Nov 2026
- **Seen:** deep review screenshots.
  - Car labels piled on top of each other where cars stand together.
  - On phones, the panel squeezed the location and GPS-time rows to nothing.
  - At laptop widths, the map tools and the map-type picker were cut off by the panel.
  - The test-data banner ran under the panel.
  - The assistant button covered the map credits and the phone sheet.
  - Android: the bottom part of the sheet's content could not be reached at half height; the sheet covered the map buttons; at full height it covered the counts.
- **Fix:**
  - labels that would overlap are hidden (the chosen car first, then moving cars) and come back on zoom or hover;
  - panel sections no longer shrink;
  - on narrow maps the tools move to the bottom-left;
  - banners stop at the panel; credits are bottom-left; the assistant button is hidden while the phone sheet is open;
  - Android: the content is padded by the hidden part; the map buttons ride on top of the sheet; full height stops under the counts.
- **Test:** T-68.

## BUG-052 · ANDROID (Medium) · Live screen: sheet jumps, lost map state, back button · ✅ Fixed 22 Nov 2026
- **Seen:** deep review of `LiveFleet.tsx`, `FleetMapView.tsx`, `map-src/fleet-map.ts`.
  - A tap on the sheet handle reused the last fling's speed and could throw the sheet to full height.
  - After Android restarted the map's renderer, the map came back with the first-render theme and type, no route and no cars until the next poll.
  - Selecting a car flew the camera with the old sheet height, leaving the car near the top.
  - Back left the tab instead of closing the car or leaving full screen.
- **Fix:**
  - the handle tracks whether a drag really started; a tap steps through the heights;
  - the bridge keeps the latest cars, route, trip and selection and replays them with the current settings;
  - the new sheet height is sent before the fly;
  - back steps out one level at a time: map types, full screen, history, car.
- **Test:** T-68.

## BUG-053 · WEB + ANDROID (Low) · Count chips did not filter; heading arrows snapped · ✅ Fixed 22 Nov 2026
- **Seen:** deep review. "Online" and "Moving" both showed every car, and "Online" looked active whenever the filter was All. The heading arrow jumped to a new direction (its HTML was rebuilt) instead of turning.
- **Fix:** `online` and `moving` filters (web and `src/lib/tracking.ts`); the arrow is rotated in place, the short way round.
- **Test:** T-68 (web e2e chip checks; app jest; map page arrow check).

## BUG-054 · ANDROID (Low) · Live tab details found on the phone · ✅ Fixed 22 Nov 2026
- **Seen** in the on-phone check (T-69, Pixel 4a 5G):
  - the status-bar clock and icons were unreadable over light maps;
  - the count chips' enlarged touch area reached past the chip onto the map, so one tap both filtered and tucked the list away;
  - the selected chip only had a thin border;
  - with four map buttons the map credits were cut off ("© OpenFreeMap © OpenMapTiles ©…");
  - routes and the chosen trip were framed under the header;
  - the map-type picker could open under the status bar;
  - a car card photo still loading left a black box.
- **Fix:**
  - a theme-aware fade behind the status bar;
  - no enlarged touch area; chips 40 dp with a colour wash when selected;
  - credits wrap onto two lines;
  - the app tells the map how tall its header is, and the map frames below it;
  - the picker opens from the top when it would not fit above the buttons;
  - the car icon shows under every thumbnail until the photo loads.
- **Test:** T-69.

## BUG-055 · WEB (Medium) · Website home page stuttered while scrolling on phones · 🟡 Improved 22 Nov 2026
- **Seen:** the owner, on the phone (http://192.168.29.78:3000/): "scroll karo to jitters hai, frame lag".
- **Measured (T-70):** headless Chrome at phone size with the CPU slowed 4×: 12.5% slow frames, a worst stall of 467 ms, 4.3 s of style recalculation (one per frame). On the real Pixel 4a 5G: 94% smooth, 26 slow frames, worst 116 ms.
- **Causes, found by switching things off one at a time on the phone:**
  1. The search card's gold border beam ran for the whole visit: its section was not marked to pause off screen. Its glow layer, a blurred copy of the card with an animated hue filter, was repainted on every frame.
  2. Whole Home sections faded and rose in mid-scroll (`.reveal-on-scroll`), so each was drawn for the first time while animating.
  3. Smaller: 64 px backdrop blurs on phones; the navbar's blur after scrolling, behind a 95%-solid background.
  - Not causes (measured): the background video, the noise overlay, shadows, the navbar transition, the small pulse loops.
- **Fix:**
  - the search section pauses off screen (`data-pause-offscreen`);
  - phones and touch screens: no beam glow (the gold line stays), and the beam pauses while a finger scrolls (`startScrollQuiet` in `motion.ts`);
  - phones: sections appear at once, 16 px glass blurs, and no navbar blur once scrolled.
  - Desktop is unchanged; it measured smooth.
- **Result (T-70):**
  - desktop test at phone size: 87.5% → 98–99% smooth, worst stall 467 → 67 ms;
  - real phone: 94% → 95–97% smooth, worst frame (after the first run) 116 → 50–66 ms.
  - The rest are mostly single dropped frames on this 2020 mid-range phone (glass panels over a playing video).

## BUG-056 · WEB (High) · Phone problems on the website and admin panel: menu could not be closed, Back left the site, overlaps · ✅ Fixed 23 Nov 2026
- **Seen:** the owner, on the phone ("upar three dots pe click karo to vo vapas nahi hota, bahut saari chizen overlap kar rahi hai"). Audit T-71: phone-sized headless Chrome, signed out, as a temporary STAFF account and as a temporary ADMIN account, every page; then checked on the Pixel.
- **Website:**
  1. **The menu could not be closed:**
     - its panel sat inside the navbar, whose transform made it the panel's frame, so the panel covered the navbar and its own ✕;
     - `top` was given a class name (`top-40`) as a CSS value;
     - a tap outside and Back did nothing; the first items were off the top of the screen.
  2. **Back left the site** (pages had no history entries) and went to about:blank.
  3. **The chat panel** was a fixed 450×650 px box, wider than the phone.
  4. **The floating chat button covered car names, prices and Book now.**
  5. **Footer:** 7 of 8 links did nothing, Twitter/Facebook pointed to `#`, an email address that is not the business's (MISSION@PARADISE.COM), and links 20 px tall.
  6. **Staff or admin signing in on the website** got an error and had to find a small link.
  7. **Odd wording:** "MISSION CONTROL", "TERMINATE SIGNAL", "Search unit…", "Neural Gateway Sync…", "System identification", "ready for your deployment".
- **Admin panel:**
  1. Staff saw an **Analytics tab** they could not open ("Admins only").
  2. The **floating assistant orb** covered list rows, totals and buttons on every page, including the Assistant page.
  3. **Pop-ups** (the booking detail) sat under the tab bar and moved with the page. `.main` kept its entrance transform (`animation-fill-mode: both`), which made it the frame for every fixed element inside it.
  4. **Service list on phones:** the Record button squeezed the car name onto three lines; "Service" and "40,000 km overdue" ran together.
  5. **Small targets:** close buttons 31–36 px, back and text links about 20 px.
  6. **Sign out** had no confirmation, right next to the theme button.
- **Fix:**
  - Website: the menu is rendered outside the navbar, under it, with a backdrop. It closes on ✕, an outside tap, Esc and Back (`useBackToClose` in the new `src/shared/history.ts`); its labels are plain (Home, Cars, Sign in, My bookings / Admin panel, Sign out).
  - Website: every page change is a history entry (`App.tsx`), so Back moves between pages and stays on the site.
  - Website: the chat opens from the header on phones, fills the screen, and Back closes it. The floating chat button is hidden on phones (shown on desktop and on pages without the header).
  - Website: the footer is rebuilt with only working items: tap-to-call numbers, Instagram, address with directions, All cars, Search, Sign in; 44 px rows.
  - Website: staff/admin signing in on the website go straight to the staff sign-in with their ID filled in (URL fragment, never sent to a server) and the cursor in the password box.
  - Admin: tabs follow permissions (Analytics needs `reports:view`); the assistant opens from a top-bar button on phones and the floating orb is hidden there; Back closes the assistant; Modal renders in a portal and `.main` uses `animation-fill-mode: backwards`; 44 px controls on phones; service rows wrap; sign out asks first.
- **Open questions for the owner (not changed):**
  - the Home "Referral" section advertises rewards, but no referral programme exists (Dashboard says "coming soon");
  - the car page claims "Security rating LEVEL 5 · Fully insured & verified";
  - the second phone number is 90099 88534 on Home and 90099 98534 in the footer;
  - should "Studio" (an AI image page) be in the customer menu?
- **Test:** T-71.

## BUG-057 · "Couldn't connect to Paradise" in the app (environment, not code) · 23 Nov 2026, 11:25 IST · ✅ Fixed
- **Seen by:** the owner, in the Android app on the phone.
- **Cause 1:** the Mac's disk was full (2.9 GB free). At 08:57 IST PostgreSQL panicked ("No space left on device"), could not recover, and shut down; the API then crashed on its next database call (ECONNREFUSED 5432).
- **Cause 2:** CleanMyMac X **Space Lens** removed `~/Library/Android` at 11:20:04 IST (shown in CleanMyMac's own log). That folder was the whole Android SDK, including adb, so the phone's `adb reverse tcp:4000` link to the API was gone.
- **Fix:**
  - Freed about 4.5 GB of this session's own test leftovers (temporary Chrome profiles and screenshots in the Claude scratchpad; the test scripts were kept). Disk is now 21 GB free.
  - `brew services start postgresql@17`: it recovered cleanly from its log ("redo done", ready); the API was restarted (GPS test data on).
  - Owner chose "Download only adb": Google's platform-tools (37.0.3, signed by Google, team EQHXZ8M8AV) installed into `~/Library/Android/sdk/platform-tools`; phone reconnected over wireless debugging (new port 38767) and `adb reverse tcp:4000` restored.
- **Still open:** the rest of the SDK (build-tools, platforms, NDK) is gone. It must be reinstalled before the next APK build. Keep `~/Library/Android` out of CleanMyMac clean-ups.
- **Test:** T-73.


## BUG-058 · Admin panel opened without asking for the ID and password · 23 Nov 2026, 11:50 IST · ✅ Fixed (by decision D-035)
- **Seen by:** the owner: "owner and staff sign in go straight to the admin panel; it asks for no ID or password".
- **Cause:** not a broken sign-out. Staff sessions slid for 24 h without use (up to 7 days), and the browser kept the cookie across restarts. The database showed the owner signed in on several browsers last night. One of them, idle since 00:30, was reopened at 11:33 and let straight in.
- **Checked first:** in a clean Chrome profile the panel asked for the password before sign-in, after sign-out, after a reload and when coming back from the website.
- **Fix (D-035):**
  - Owner and staff sessions now end 12 h after the password sign-in (`backend/src/config.ts`, `sessions.ts`).
  - The web admin's refresh cookie is session-only (no Max-Age), so it ends when the browser closes (`backend/src/modules/auth/routes.ts`).
  - Sign-out still sends Max-Age=0.
  - All 7 open owner sessions were revoked at the owner's request.
  - 7 leftover sessions of my disabled `E2E Approver` test accounts were also revoked.
- **Test:** T-74.

## BUG-059 · Phone top bar turns fully see-through (no glass) · 23 Nov 2026, 12:10 IST · ✅ Fixed
- **Seen by:** the owner on the phone. Once the page scrolls, the top bar loses its glass and becomes fully transparent.
- **Cause (mine, from BUG-055):**
  - The scrolled navbar used `bg-[var(--bg-deep)]/95`. Tailwind 3 cannot put an opacity on a CSS variable, so the class generated **no CSS** and the bar had no background.
  - The blur was limited to `md:` and up for scroll speed, so on phones nothing was left.
  - The unscrolled state used `bg-[var(--glass-bg)]`, a gradient given as a background *colour*, which is also invalid; only its blur made it look like glass.
  - The same broken pattern was in 8 more places that rendered nothing: the loading overlay, the car page sub-header tint, the booking image overlay, Home divider lines, a ring border and an admin-page hover border.
- **Fix:**
  - New `.nav-glass` style in `src/shared/fx.css`: frosted in both states. On phones and tablets it uses the same glass as the bottom tab bar (`--mk-glass`, blur 22 px).
  - The other 8 classes use Tailwind's explicit colour form `bg-[color:color-mix(in_srgb,var(--x)_N%,transparent)]`, checked in the built CSS.
  - The Home hero's darkening gradient never rendered. It is left out so the hero keeps the look the owner approved, with the car film visible.
- **Test:** T-75.


## BUG-060 · Owner and staff password could be guessed past the lockout, and the owner could be locked out by anyone · 23 Nov 2026, 13:30 IST · ✅ Fixed
- **Found by:** the security review (T-76): two code reviews independently, then confirmed in the code.
- **1. Password oracle on the customer form.**
  - `POST /v1/auth/login` checked the password *before* refusing staff accounts. A correct owner password answered 403 `USE_STAFF_SIGN_IN`; a wrong one answered 401.
  - That route has its own, softer limit (8 per 15 min per ID, about 768 guesses a day). It never touched the staff lockout or the audit log.
- **2. Lock-out attack.**
  - The staff lock was per account. Anyone could type 5 wrong passwords a day for the owner's ID and keep the owner locked out for 24 h.
  - Only the command line could unlock it.
- **Fix:**
  - The customer form now gives staff accounts exactly the same 401 as a wrong password; the password is still checked, so the timing is the same.
  - Wrong staff passwords are counted per account **and network** (an IPv4 address or IPv6 /64; new table `staff_login_failures`), with the same 15 min / 1 h / 24 h steps. An attacker locks out only their own network.
  - Accounts that have not set up two-step sign-in yet also keep the account-wide lock, because for them the password is still the only secret.
  - The per-ID rate limit is also per network now.
  - Together with two-step sign-in (D-036), a guessed or leaked password alone no longer opens anything.
- **Test:** T-77.

## BUG-061 · Smaller security review findings · 23 Nov 2026, 13:30 IST · ✅ Fixed
- **IPv6:** every per-network limit (OTP, sign-in, refresh, Google, assistant, the general limiter) was keyed on the full address. One IPv6 connection has 2^64 addresses, so these limits could be bypassed. They now group IPv6 by /64 (`networkOf` in `lib/http.ts`).
- **Sign-in codes:** a targeted phone number allowed about 600 code guesses a day (5 codes an hour × 5 tries). Now:
  - at most 15 wrong codes per number per 24 h;
  - at most 10 codes per number per day (`otp.ts`).
- **Account discovery:** `PATCH /v1/me` answered "email already used", so a customer could test which emails (including staff IDs) have accounts. Email changes are now limited to 5 per account per day.
- **Admin assistant:** on a failed confirmation it showed raw error text (possibly database details) to staff. It now shows only its own messages and logs the rest.
- **Cookies:** sign-in cookies got `Secure` only in production. They now get it on any HTTPS request, which matters for the Render test site.
- **Website dev server:** Vite 6.4.1 had file-read advisories, and it listens on the Wi-Fi so phones can test. Upgraded to 6.4.6, and the other dev tools were updated with `npm audit fix`. `npm audit`: 0 vulnerabilities.
- **Test:** T-77.

## BUG-062 · Admin panel page switches jitter and lag; the transition is flat · 23 Nov 2026, 16:10 IST · ✅ Fixed
- **Seen by:** the owner on the Mac. Switching between Overview, Fleet and the other pages jitters and lags, and the transition looks flat.
- **Measured** (T-83, desktop Chrome 1440×900): the first visit to Fleet stalled up to **933 ms**, Service **417 ms** and Analytics **233 ms**.
- **Causes:**
  1. Every page change remounted the page and fetched its data again, so an empty skeleton popped into content halfway through the slide.
  2. The first visit to Fleet decoded about 14 full-size car photos hot-linked from other sites.
  3. The entrance was two stacked 8–10 px slides with no depth.
- **Fix** (`src/admin/lib.ts`, `App.tsx`, `admin.css`):
  - **Data:** `useLoad` keeps each page's last data for the session (cleared on sign-out). A page opens at once with it and refreshes quietly.
  - **Pre-loading:** after sign-in, during idle time, the Fleet and Service data and the car photos are loaded and decoded in the background (`warmLoad`).
  - **View Transitions:** the route is a synchronous store, and a page change runs inside `document.startViewTransition`. The old page fades back (scale 0.985, light 3 px blur, 0.2 s); the new page rises in (20 px, scale 0.99 → 1, 0.5 s, spring ease); the sidebar highlight (`.nav-pill`, now its own element with a gold edge) glides to the new item with a small spring; the window scrolls to the top inside the transition.
  - The sidebar, top bar, tab bar and car film stay live during it.
  - Links still have real hrefs (new tab works) and Back goes through the same transition.
  - Browsers without View Transitions, and people with Reduce Motion, switch instantly.
  - **A bug of my own, found and fixed while testing:** the hashchange caused by `navigate()` started a second transition that cancelled the first (`pendingRoute` guard).
- **Test:** T-83.

## BUG-063 · Customer "My Trips" page: jargon, fake figures and empty tabs · 23 Nov 2026, 16:55 IST · ✅ Fixed
- **Seen by:** the owner: "the layout is good but hard to understand; simplify the text, remove unnecessary things".
- **Found:**
  - **Jargon:** "Command Online", "Pilot Hub", "Deploy new unit", "Total missions", "Authorized pilot", "Control deck", "Mission logs", "Signal terminate".
  - **Made-up figures:** "Reward credits 1,240 P" and "Security tier T-Prime".
  - **Empty tabs:** "Identity" and "Systems" had nothing behind them.
  - **"Rewards" tab:** promised rewards that do not exist (10% off, ₹1,500, free days), against D-034.
- **Fix** (`PARADISE-WEB/src/pages/Dashboard.tsx`, same layout):
  - "Hi, {name}" / **My Trips** / **Book a car**.
  - Real counts: **Bookings**, **Upcoming**, **Completed trips**.
  - Sidebar: "Paradise customer", **All bookings**, **Past trips**, **Sign out**.
  - Removed the Rewards, Identity and Systems tabs and the unused imports. The booking cards were already in plain words.
- **Test:** website `tsc` ✅ and build ✅. Checked in headless Chrome at 1440×900 with a temporary customer (blocked after): none of the old words remain, and the screenshot shows the same layout.

## BUG-064 · The website stops working when the laptop changes network (hotspot, office) · 23 Nov 2026 · ✅ Fixed
- **Seen by:** the owner: "make it run on the mobile's hotspot also".
- **Cause:** the API's CORS allowed only three fixed origins (localhost, 192.168.29.78, 10.128.133.13). On a new network the pages loaded but every API call was refused.
- **Fix:**
  - New `backend/src/lib/origins.ts`. In development (`CORS_ALLOW_OWN_HOST`, on by default, refused in production), the API also allows any page served by this computer at its current addresses (IPv4, IPv6, `<name>.local`), re-read every 5 s.
  - Other sites are still refused, and production still uses only `CORS_ORIGINS`.
- **Test:** `test/origins.test.ts`. The live server answered 204 for `shreyanshs-MacBook-Air.local:3000` and 403 for evil.example. The macOS firewall is off.
- **Limitation:** devices that are both clients of the same hotspot cannot reach each other (client isolation). Use the phone that shares the hotspot. The Android app still needs adb (USB or wireless) for `localhost:4000`.

## BUG-065 · The owner could not find staff sign-in in the app ("incorrect password") · 23 Nov 2026 · ✅ Fixed
- **Seen by:** the owner. The correct owner password showed "incorrect".
- **Cause:** the password was typed into the app's customer "Email & password" sign-in (8 tries, seen in the rate-limit keys). Since BUG-060, customer forms answer staff accounts like a wrong password, and the app's staff sign-in was hidden behind a long press on the logo.
- **Fix:**
  - A visible **"Owner or staff? Sign in here"** button on the app's sign-in screen.
  - **"Owner or staff? Use staff sign-in"** on the email screen, highlighted after a failed try.
  - The website already had such a link.
  - Separately, the owner's dev password was set at their request, outside the repo.
- **Test:** tsc ✅, lint ✅, jest 32/32 ✅. In the APK, seen on the Pixel (T-87).

## BUG-066 · Live page heavy and cluttered (web admin and app) · 23 Nov 2026 · ✅ Fixed
- **Owner's request:** make the Location/Live page faster and more efficient, and its UI simpler and more effective.
- **Measured** (web, T-86): while just open, the page used **910 ms of main-thread work per 10 s**, from **12 endless animations**:
  - a pulse on every moving pin;
  - the live dot;
  - the assistant orb's layers.

  It also fetched every 10 s although the GPS syncs every 30 s.
- **UI before:**
  - the counts appeared twice ("11/14 online · 7 moving" and Online/Moving/Offline chips);
  - there were two filter rows and a city dropdown;
  - every row said "No registration" and "Available";
  - a full-width "Test data" banner;
  - two "fit all" buttons.
- **Fix, web** (`Tracking.tsx`, `admin.css`):
  - **Header:** "Live · 14 cars".
  - **One row of filters with counts:** All · Moving · Parked · Offline · On trip · Workshop (empty ones hidden); search and city on one line.
  - **Rows:**
    - the name or registration, with the city when there is no plate;
    - a state word only when it is not "Available";
    - the speed in gold while moving, otherwise "Parked · 3 min" or "Offline · 3 h".
  - The test-data banner is a small "Test GPS" tag beside "Synced …"; the duplicate fit button is removed.
  - Fetching right after each GPS sync, using the server's `pollSeconds` (10–60 s), and nothing while the tab is hidden.
  - **No endless animations:** only the chosen car's pin pulses; the live dot is still; the assistant orb moves only on hover.
- **Fix, app** (`LiveFleet.tsx`, `lib/tracking.ts`, `hooks.ts`, `map-src/fleet-map.css`):
  - The counts over the map are now **Moving / Parked / Offline**; the list chips are **All / On trip / Workshop**, so nothing repeats.
  - A "Test GPS" tag; the city instead of "No registration".
  - Fetching after each sync.
  - The map pulse is only on the chosen car; the live dot rings twice, then stays still.
  - The map rebuilt (1.70 → 1.63 MB).
- **Rule kept:** a car without a tracker is not counted as "Offline", on both web and app.
- **Test:** T-86.

## BUG-067 · "Something went wrong" after the staff password on the owner's Samsung (Galaxy A01) · 23 Nov 2026 · ⏸ On hold (owner: Pixel only for now); fix APK ready
- **Seen by:** the owner, first as "password incorrect", then as "something went wrong".
- **Found:**
  - At 19:56 there were two tries in the customer email form, which answers staff accounts like a wrong password (BUG-060, BUG-065).
  - At 19:57, 19:57 and 19:59 the server accepted the staff password (`auth.staff_password_ok`) and sent the code step. The code was never submitted (challenge attempts 0, no `staff-2fa` rate key).
  - The same request from the Mac returns a correct `{twoFactor:{mode:"otp",…}}` (HTTP 200). The current app handles it.
- **Likely cause:** the Samsung has an app from before the two-step sign-in (D-036). That app treats the reply as a finished sign-in, fails, and shows the generic "Something went wrong" (`errorMessage` for non-API errors).
- **Fix:** a fresh APK with every change so far (API `http://192.168.29.78:4000`, same signing key, so it installs as an update) at `http://192.168.29.78:3000/paradise.apk`.
- **Waiting:** the owner installs it and signs in. Not ✅ until confirmed.


## BUG-068 · BACKEND (Medium) · `classifyRequest` regexes missed word boundaries and misclassified Hinglish lookups · ✅ Fixed 20 Dec 2026
- **Seen:** `npm --prefix backend run eval -- --include-unreviewed` dry-run baseline (`243/296 = 82.1%` across 20 handwritten + 276 synthetic cases).
- **Causes:**
  - `ui` matched inside `h**ui**` (`"Kal ki kamai kitni hui?"` → `UI_UX_CHANGE`).
  - `kam` matched inside `**kam**ayi` (`"aj ki kamayi kitni huyi"` → `DATABASE_UPDATE`).
  - `^is\s+` matched Hinglish `"Is weekend..."` (`SYN-056`).
  - Lookup phrases (`change history`, `update log`, `search karo`, `check karo`, `settings dikhao`, `connected h kya`) triggered mutation/config/integration categories.
  - Missing STT/Devanagari write tokens (`bada do`, `बढ़ा दो`, `सर्विसिंग में डाल`).
- **Fix:** Word-bounded regexes + `isPureLookup` guard + explicit Hinglish `"is weekend"` exclusion + imperative multi-intent `FLEET_OPERATION` precedence in `backend/src/modules/staff/intelligence/capabilities.ts`.
- **Test:** T-93 (official `20/20 = 100.0%`, non-official dry run `243/296 (82.1%)` → **`296/296 (100.0%)`**, `intelligence-2.test.ts` **8/8**).

## BUG-069 · BACKEND (High) · Zod stripped forbidden keys instead of rejecting unsafe learning patches · ✅ Fixed 20 Dec 2026
- **Seen:** `test/self-learning.test.ts` sent `{ patch: { permissions: ['*'] } }` to `POST /v1/staff/assistant/learning/versions` and got `201` instead of `400`.
- **Cause:** `z.object(...)` strips unknown keys before `validateSafeLearningPatch()` ran.
- **Fix:** Added `.passthrough()` on the `patch` Zod object in `backend/src/modules/staff/routes.ts` so forbidden keys reach `validateSafeLearningPatch()` and return `400 UNSAFE_LEARNING_PATCH`.
- **Test:** T-92 / T-93 (`self-learning.test.ts` **7/7**).

## BUG-070 · BACKEND (Low) · Proposal `expired` feedback write ran inside a rolled-back transaction · ✅ Fixed 20 Dec 2026
- **Seen:** Code inspection while wiring `018_assistant_feedback.sql` into `executeProposalDetailed`.
- **Cause:** Throwing `AppError(410, 'EXPIRED')` inside `tx()` rolled back the `assistant_feedback` insert.
- **Fix:** Moved the `outcome = 'expired'` insert outside `tx()` in the `catch` block alongside the `assistant_proposals` expiry update (`backend/src/modules/staff/assistant-actions.ts`).
- **Test:** T-93 (`assistant-feedback.test.ts` **3/3**).

## BUG-071 · BACKEND (Low) · STT hotwords omitted base model names like `"Swift"` · ✅ Fixed 20 Dec 2026
- **Seen:** `test/assistant-feedback.test.ts` (`r.body.hotwords.includes('Swift')` failed because `"Swift VXI (Manual)"` trimmed to `"Swift VXI"`).
- **Fix:** Added the base model token (`first` word of length ≥ 3) alongside the full and trimmed names in `backend/src/modules/staff/intelligence/stt-vocabulary.ts`.
- **Test:** T-93 (`assistant-feedback.test.ts` **3/3**).

## BUG-072 · BACKEND (Medium) · Coupon-code regex `/i` flag matched lowercase `"weekend"` · ✅ Fixed 20 Dec 2026
- **Seen:** `test/intelligence-eval.test.ts` failed after adding Hinglish coupon parsing to `backend/src/modules/staff/assistant.ts` because `mentionsCoupon` matched lowercase `"weekend"` against an uppercase coupon-code pattern with `/i`.
- **Fix:** Removed the `/i` flag on the uppercase coupon-code extraction regex in `backend/src/modules/staff/assistant.ts` so ordinary lowercase Hinglish/English words like `"weekend"` route cleanly to temporary pricing instead of coupon handlers.
- **Test:** T-94 (`intelligence-eval.test.ts` **7/7**, `coupons.test.ts` **4/4**).

## BUG-073 · CROSS-PLATFORM (Critical) · Mac Web Admin, iPhone Web, and Android APK split across local PG vs Supabase + no real-time sync · ✅ Fixed 22 Dec 2026
- **Seen:** Customer booking and refund requests submitted from iPhone appeared on the Android APK Admin Panel, but never appeared or updated on the MacBook Web Admin Panel.
- **Exact Root Causes (measured):**
  1. **Mixed environments / split databases:** iPhone (`https://paradise-web-wy5u.onrender.com`) and Android APK (`https://paradise-api-d9st.onrender.com`) both wrote to **Supabase PostgreSQL (`zrhgiodmzyteqvfwmtii`)** (`8` bookings, latest `2026-12-22T13:32:27Z`; `5` refunds, latest `2026-12-22T13:33:59Z`). MacBook (`http://localhost:3000/admin/`) had no `PARADISE-WEB/.env`, so `PARADISE-WEB/src/admin/api.ts` fell back to `http://localhost:4000`, which pointed to **local PostgreSQL `paradise_dev`** (`45` bookings, latest `2026-11-23`; `3` refunds, latest `2026-11-23`).
  2. **No real-time layer on `backend/`:** Zero Socket.IO/WebSocket server (`PARADISE-WEB/src/services/socket.ts` was legacy unused code).
  3. **Stale Web Admin cache:** `useLoad()` in `PARADISE-WEB/src/admin/lib.ts` cached per-session with no polling, no `visibilitychange`/reconnect refetch, and no connection indicator; sidebar refund badge only refreshed on route changes.
  4. **Dashboard filter & refund status gaps:** Web lacked `REJECTED`/`CANCELLED`/`EXPIRED`; Android lacked `COMPLETED`/`REJECTED`/`CANCELLED`/`EXPIRED`; Refunds lacked `APPROVED`/`COMPLETED`/`REJECTED` tabs, city filters, and distinct gateway payout status (`APPROVED` looked like completed even for pending offline refunds); `requestRefund()` could insert duplicate `PENDING` rows on retries.
- **Fix:**
  - Added authenticated **Socket.IO** server (`backend/src/lib/realtime.ts`) sharing `verifyAccessToken()` (`auth/sessions.ts`) and `originAllowed()` CORS, role/permission rooms (`user:<id>`, `staff:bookings`, `staff:refunds`, `staff:fleet`, `staff:admin`), non-sensitive invalidation payloads, all 10 events emitted post-commit across bookings, staff actions, payments, refunds, and notifications.
  - Added idempotency guard in `requestRefund()`, unified `city`/`from`/`to`/`sort` filters on `GET /v1/staff/bookings`, and `PENDING`/`APPROVED`/`COMPLETED`/`REJECTED`/`DECIDED`/`ALL` + `gatewayStatus` / `pendingOfflineRefundId` on `GET /v1/staff/refund-requests`.
  - Added `PARADISE-WEB/src/admin/realtime.ts` (`WS_URL` supports Render static rewrite bypass, added to `render.yaml` & `PARADISE-WEB/.env.example`), upgraded `useLoad()` with event invalidation + tab-focus refetch + fallback polling, added `ConnectionBadge` (`Live` / `Reconnecting` / `Offline`), unified Bookings/Refunds filters + `"Mark counter refund paid"`, and handled `/admin/refunds` notification links.
  - Added `PARADISE-ANDROID/src/api/realtime.ts` (`RealtimeSyncHost` with NetInfo + AppState reconnect & React Query invalidation), `ConnectionPill`, and unified Bookings/Refunds filters + truthful payout status + `"Mark counter refund paid"`.
- **Test:** T-95 (`realtime-sync.test.ts` **2/2**, `coupons.test.ts` **4/4**, `bookings.test.ts` **18/18**, `payments.test.ts` **17/17**, `demo-payments.test.ts` **3/3**, Web `vite build` ✅, Android `tsc`/lint/Jest **32/32** ✅).
- **Pre-existing unrelated test noted:** `test/admin-fleet.test.ts:482` (`"Creta ko available kar do"`) failed due to earlier Self-Learning availability intent handler (not modified here).

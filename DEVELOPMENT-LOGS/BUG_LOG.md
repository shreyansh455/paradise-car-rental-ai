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

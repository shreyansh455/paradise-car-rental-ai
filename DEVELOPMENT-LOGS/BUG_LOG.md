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

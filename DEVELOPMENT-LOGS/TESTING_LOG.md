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

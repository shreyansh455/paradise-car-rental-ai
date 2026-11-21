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

# Session log

One entry per development session, **newest at the bottom**. Before starting work, read the last entry here together with `PROJECT-DOCUMENTATION/CURRENT_STATUS.md` and `TASK_TRACKER.md`.

Entry template:

```
## S-NN · YYYY-MM-DD HH:MM–HH:MM IST · PROJECT(S)
Task / Files / Changes / Errors found and fixed / Tests and results / Pending / Next task
```

---

## S-01 to S-04 · 2026-11-20 (written afterwards, from the conversation record)

| Session | Project | Work |
|---|---|---|
| S-01 | WEB | Connected the GitHub repo; ran the website (Vite, port 3000) and prototype server (port 5000); fixed the prototype server's TypeScript import (BUG-011) |
| S-02 | ANDROID | Capacitor wrapper added; guided Android Studio SDK setup. Wrapper removed in S-03 (D-003) |
| S-03 | ALL | Audit and architecture blueprint; owner chose approval-first booking, PostgreSQL, Expo (D-001–D-003) |
| S-04 | BACKEND, ANDROID, AI | Built `backend/` (API, 50 tests), `mobile/` (Expo app, 28 screens), `services/pricing/`, `shared/`, `docs/`, CI. Bugs BUG-001–BUG-010 found and fixed. Tests T-01–T-04. Release APK build started but not finished |

---

## S-05 · 2026-11-20 19:50–20:30 IST · ALL (restructure) + ANDROID (APK)

**Task.** Split the repository into separate Web and Android projects, keep the backend and AI shared, create the project documentation and development logs, and verify the website in a browser.

**Files moved** (full mapping in `PROJECT-DOCUMENTATION/MIGRATION_PLAN.md`):
- website → `PARADISE-WEB/`
- `mobile/` → `PARADISE-ANDROID/`
- prototype server, `ai_service/` and the `ML` pointer → `legacy/`
- `docs/` → `PROJECT-DOCUMENTATION/guides/`

**Files created:**
- `PROJECT-DOCUMENTATION/`: README, PROJECT_STRUCTURE, WEB_STATUS, ANDROID_STATUS, ARCHITECTURE, TASK_TRACKER, CURRENT_STATUS, DECISION_LOG, CHANGELOG, MIGRATION_PLAN
- `DEVELOPMENT-LOGS/`: SESSION_LOG, DEVELOPMENT_HISTORY, BUG_LOG, TESTING_LOG
- `legacy/prototype-server/package.json`, `legacy/README.md`, `PARADISE-WEB/README.md`, `PARADISE-ANDROID/README.md`, root `CLAUDE.md`

**Files modified:**
- root `README.md`
- `.github/workflows/ci.yml` (new paths, added web build job, test time zone)
- `PARADISE-WEB/package.json` (removed the dangling `server` script)
- guides (paths, website section)
- `backend/src/lib/settings.ts` (comment)
- `PARADISE-ANDROID/src/__tests__/*.test.ts` (BUG-012)

**Changes completed:**
- Backup archive created beside the repository.
- Moves done with `git mv` / `mv`; nothing deleted, nothing committed.
- Dev servers restarted from the new folders.
- `android/` regenerated for the new path.

**Errors found and fixed:**
- BUG-012: Android test files failed type-checking under TS 6.
- BUG-018: my browser-test script left headless Chrome running.
- BUG-019: idle emulator. BUG-018 and BUG-019 together overheated the laptop; both processes stopped.
- BUG-020: the APK build failed when the internet/DNS dropped. Re-run with `--max-workers=2`.

**Errors found, still open:** BUG-013 (tablet overflow), BUG-014 (phone menu overlap) and BUG-015 (403 photo). All three already existed and were not changed (no unrelated work in this task).

**Tests:**
- T-05/T-06: browser before and after, identical, 9/10.
- T-07: build hash identical.
- T-08: Android checks pass.
- T-09: API 50/50, pricing 5/5.
- T-10: legacy server runs.
- The MCP Chrome tools were not available; headless Chrome over DevTools was used instead (DOC-03).

**Pending:**
- AND-02: done. APK built (T-11b) after the first attempt failed on a network drop (T-11).
- AND-03: emulator smoke test.
- DOC-02: done. The owner approved; committed `a6f615a` on branch `restructure-web-android-backend`.
- DOC-04: the owner approved. `main` fast-forwarded locally; push failed because GitHub authentication on this Mac is invalid. Needs the owner to sign in.

**Exact next task:** when the Gradle build ends, check `PARADISE-ANDROID/android/app/build/outputs/apk/release/app-release.apk`. Then:
1. Boot the emulator.
2. `adb install -r` the APK.
3. Sign in with an OTP from the API terminal.
4. Browse, open a car, submit a booking.
5. Record the result as T-12 and update AND-02 and AND-03.

---

## S-06 · 2026-11-20 21:50–22:30 IST · ALL (UI/UX redesign: inspection and plan)

**Task.** The owner's brief: a premium, iOS-inspired UI for the website and the Android app. The routine was followed: read CURRENT_STATUS, the last session and the tracker first. The active task AND-03 was paused and is now covered by U-06.

**Files created:**
- `PROJECT-DOCUMENTATION/UI_PLAN.md`
- `PROJECT-DOCUMENTATION/DESIGN_SYSTEM.md`
- the design preview canvas (private claude.ai artifact, 7 boards: system sheet, 2 web pages, 4 app screens)

**Files modified:** TASK_TRACKER (U-01 to U-09), CURRENT_STATUS, DECISION_LOG (D-015, D-016), TESTING_LOG (T-12), docs README, CHANGELOG, PROJECT_STRUCTURE.

**Code changes:** none. Approval of the direction comes first, because it changes the look of 36 screens.

**Also this session:**
- Gave the owner the APK. Copied to `~/Desktop/Paradise-1.0.0-test.apk`. Note: the Mac's address changed to 10.128.133.13, so that APK (built for 192.168.29.153) only works on the earlier Wi-Fi.
- Started the website for the owner at http://localhost:3000 (LAN http://10.128.133.13:3000).

**Errors found:** none new. The design problems are listed in UI_PLAN §1.

**Tests:** T-12, the UI tour of 7 pages × 2 widths. Everything renders, with no exceptions.

**Pending:**
- U-01: owner approval.
- D-015: the invented figures.
- DOC-04: GitHub sign-in.
- U-09: photos.

**Exact next task:** once U-01 is approved, start **U-02**:
1. Add `@tailwindcss/vite` to `PARADISE-WEB`.
2. Move the CDN Tailwind config and the `index.html` CSS variables into a stylesheet with the DESIGN_SYSTEM tokens.
3. Build, then run the browser test at 390, 820 and 1440 px.

**S-06 continued (22:30–23:10 IST).**
- The owner rejected the v1 preview ("very bad and very basic"). Rebuilt it as v2 in `PROJECT-DOCUMENTATION/design-preview/index.html`.
- The 14 fleet photos were checked: 12 load, while Scorpio S11 and Thar Roxx return 404. Ertiga could not be decoded and Hyryder is a showroom photo, so 10 studio shots are used.
- Free-licence Unsplash photos are used for the hero (night drive) and the app onboarding (open road). Luxury-brand car photos were rejected as misleading.
- Verified in headless Chrome in both themes. Fixes made: the dark-background XUV photo now uses cover, the spec line wrapped, the FAQ boxes stretched, the spotlight scale was adjusted, and the apostrophe was fixed.

**Exact next task:** unchanged. Wait for U-01 approval of v2, then U-02.

---

## S-07 · 2026-11-21 11:30–12:40 IST · BACKEND + WEB (sign-in options and backend)

**Task.** The owner asked (in Hindi): "Sign in options and backend banao achhe se". The owner chose all four methods: phone OTP, Google, email + password and email OTP. The routine was followed (status, last session and tracker read first).

**Files created:**
- `backend/src/integrations/google.ts`
- `backend/src/db/migrations/002_google_sign_in.sql`
- `backend/test/fake-google.ts`
- `backend/test/signin.test.ts`
- `PARADISE-WEB/src/services/auth.ts`
- `PARADISE-WEB/e2e/` (2 browser tests + README)

**Files modified:**
- Backend: `config.ts`, `app.ts` (CORS credentials), `modules/auth/routes.ts`, `modules/users/routes.ts`, `modules/users/repo.ts`, `modules/vehicles/routes.ts` (config sign-in options), `.env.example`, `.env` (CORS LAN origin)
- `shared/api-types.ts`
- Website: `PARADISE-WEB/src/pages/Auth.tsx` (rewritten), `App.tsx` (session restore and sign-out; assistant hidden on sign-in), `services/api.ts` (old sign-in removed)
- Android: `PARADISE-ANDROID/src/auth/session.ts` (optional refresh token)
- Docs: TASK_TRACKER, CURRENT_STATUS, DECISION_LOG (D-017 to D-019), CHANGELOG, BUG_LOG (BUG-021 to BUG-023), TESTING_LOG (T-13 to T-15), WEB_STATUS, guides SECURITY and OPERATIONS

**Changes completed:**
- Google sign-in: token verified with jose, safe linking, connect and disconnect.
- Website cookie sessions.
- Real website sign-in for every method.
- Dev DB migrated (002).

**Errors found and fixed:**
- Critical website backdoors (demo_pass, admin-by-email), BUG-021 and BUG-022.
- The assistant button overlapped the sign-in page on phones (BUG-023).
- Test typing issues.

**Tests:**
- API 64/64.
- Android tsc and Jest 12/12.
- Website sign-in E2E: 20/20 desktop flows and 2/2 phone layout.
- Website build OK. The only TS error is the old one in Admin.tsx.
- Google button not testable without real client ids.

**Pending:**
- AUTH-03 (Android: email OTP + Google)
- AUTH-04 (owner: Google client ids)
- U-01, D-015, DOC-04

**Exact next task:** AUTH-03.
1. In `PARADISE-ANDROID/src/app/(auth)/email.tsx`, add "Email me a code" using `/v1/auth/otp/request` with channel EMAIL and purpose LOGIN.
2. Add a Google button on `sign-in.tsx`, shown only when `/v1/config` `signIn.google.androidClientId` is set. This needs a Google sign-in library: decide between expo-auth-session and @react-native-google-signin before adding it.

# Changelog

Notable changes to the repository, newest first. Everything below up to S-05 is in commit `a6f615a` on branch `restructure-web-android-backend` (not yet merged into `main`).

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

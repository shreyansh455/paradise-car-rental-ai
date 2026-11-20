# Working in this repository

## Before starting any task
1. Read `PROJECT-DOCUMENTATION/CURRENT_STATUS.md`.
2. Read the latest entry (bottom) of `DEVELOPMENT-LOGS/SESSION_LOG.md`.
3. Check `PROJECT-DOCUMENTATION/TASK_TRACKER.md`.
4. Identify the active project (WEB / ANDROID / BACKEND / AI) and task ID before changing anything.

## After finishing (or before stopping mid-task)
- Add a session entry to `DEVELOPMENT-LOGS/SESSION_LOG.md` with: date and time (IST), project, task, files created or modified, changes completed, errors found and fixed, tests and results, pending work, exact next task.
- Update `TASK_TRACKER.md` statuses, `CURRENT_STATUS.md`, `CHANGELOG.md`, and as relevant `WEB_STATUS.md`, `ANDROID_STATUS.md`, `DECISION_LOG.md`.
- Log bugs in `DEVELOPMENT-LOGS/BUG_LOG.md` and every test run in `DEVELOPMENT-LOGS/TESTING_LOG.md`. Record browser checks there too, and say which tool was used.
- Never mark anything ✅ Done without a recorded test result.

## Project boundaries
- `PARADISE-WEB/` and `PARADISE-ANDROID/` must not import each other. Both talk only to `backend/` over HTTP. Only `shared/api-types.ts` (types only) is shared.
- Business rules (prices, availability, booking states, refunds, permissions) live only in `backend/`.
- Each project has its own `package.json`; install dependencies inside that folder.
- `legacy/` is reference code. Don't build on it, and don't delete it without the owner's approval.
- Don't commit, delete files or make destructive database changes without the owner's approval. Never commit `.env` files or keys.

## Machine care
- The Android emulator and native builds are very CPU-heavy on this laptop. Start the emulator only when an APK is ready to install, stop it afterwards, and prefer `./gradlew … --max-workers=2`.

## Checks
- API: `cd backend && npm run typecheck && npm test` (needs PostgreSQL and `.env.test`)
- Android: `cd PARADISE-ANDROID && npx tsc --noEmit && npx expo lint && TZ=America/Los_Angeles npx jest && npx expo-doctor`
- Web: `cd PARADISE-WEB && npm run build`
- Pricing: `cd services/pricing && .venv/bin/python -m pytest -q`

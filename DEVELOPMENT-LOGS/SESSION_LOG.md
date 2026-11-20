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

# Repository restructure: plan, file mapping and risks

Carried out on 20 Nov 2026 (session S-05). Status: **done and verified**; committed on branch `restructure-web-android-backend` (merging into `main` waits for the owner, TASK_TRACKER `DOC-04`).

## Safety measures used

1. **Backup first.** A full copy of the repository was taken before anything moved. It excludes the re-installable folders: `node_modules`, `.venv`, build output and the generated `android/`. It is at `../paradise-backup-2026-11-20-before-restructure.tar.gz`, beside the repository folder. It contains `.env` secrets, so keep it private.
2. **Moves, not deletes.**
   - Files tracked by git were moved with `git mv`, so git records them as renames and their history follows.
   - The new, not-yet-committed folders (`mobile/`, `docs/`) were moved with `mv`.
   - No file was deleted, and no file contents were rewritten except path references and the items listed under "Edits" below.
3. **Before/after proof.**
   - The website was tested in a real browser before the move and again after it.
   - The production build was compared before and after. It produced the same bundle file (`index-ChGn6Jfe.js`, same content hash), which shows the move did not change the shipped code.
4. **Committed on a separate branch.** With the owner's approval, everything was committed as `a6f615a` on branch `restructure-web-android-backend`. `main` is unchanged until the owner decides to merge; to go back, switch to `main`.

## New layout

| Folder | Owner project | Contents |
|---|---|---|
| `PARADISE-WEB/` | WEB | The existing React + Vite website, unchanged |
| `PARADISE-ANDROID/` | ANDROID | React Native + Expo app (Android now, iOS-ready) |
| `backend/` | BACKEND (shared) | The single central API used by web, Android, iOS and admin |
| `services/pricing/` | AI (shared) | Demand-pricing model service |
| `shared/` | shared | API contract types (types only, no runtime code) |
| `legacy/` | none (reference) | Earlier prototype server and AI code, kept and runnable |
| `PROJECT-DOCUMENTATION/` | all | Status, tracking, architecture, decisions; `guides/` has setup, testing, security, operations, iOS |
| `DEVELOPMENT-LOGS/` | all | Session log, history, bug log, testing log |
| `.github/workflows/` | all | CI: web build, Android checks, API tests, pricing tests |

Web and mobile frontend code are not mixed. Neither app imports the other; both talk only to `backend/` over HTTP. Both type-check against `shared/`.

## File mapping

| Before | After | How |
|---|---|---|
| `index.html`, `src/`, `manifest.json`, `service-worker.js`, `metadata.json`, `vite.config.ts`, `tsconfig.json`, `package.json`, `package-lock.json` | `PARADISE-WEB/…` | `git mv` |
| `node_modules/`, `dist/` (ignored by git) | `PARADISE-WEB/…` | `mv` |
| `server.ts`, `aiRoutes.ts`, `db.ts`, `Booking.ts` | `legacy/prototype-server/…` | `git mv` |
| `ai_service/` | `legacy/ai_service/` | `git mv` |
| `Paradise-Car-Rental-AI/ML` (an empty git sub-module pointer whose code was never in this repository) | `legacy/Paradise-Car-Rental-AI/ML` | `git mv` |
| `mobile/` | `PARADISE-ANDROID/` | `mv` (not yet committed) |
| `docs/*.md` | `PROJECT-DOCUMENTATION/guides/` | `mv` (not yet committed) |
| `backend/`, `services/`, `shared/`, `.github/` | unchanged location | — |
| `.gitignore`, `.gitattributes`, `README.md` | stay at root (repository-wide) | README rewritten |

## Edits made during the move

- `PARADISE-WEB/package.json`: removed the `"server": "node server.ts"` script, which was added in an earlier session and pointed at a file that now lives in `legacy/`. No dependencies changed.
- `legacy/prototype-server/package.json` (new): the prototype server's own dependencies, at the exact versions it already used, so it still runs on its own.
- `PROJECT-DOCUMENTATION/guides/*.md`, `.github/workflows/ci.yml`, `backend/src/lib/settings.ts` (comment only): path references updated. CI gained a `web` build job.
- `PARADISE-ANDROID/src/__tests__/*.test.ts`: the test files did not type-check. That was a pre-existing problem, not caused by the move, and is logged as BUG-012.
- `PARADISE-ANDROID/android/` was regenerated with `expo prebuild --clean`, because its build caches held the old absolute path. The folder is generated from `app.config.ts` and is not committed.

## Risks and how each was handled

| Risk | Handling |
|---|---|
| Website breaks after moving (paths, build, assets) | Vite resolves everything relative to its own folder. The before/after browser test and build hash are identical |
| Website's live socket loses its server | The prototype server still runs from `legacy/prototype-server` on port 5000 (checked: its Socket.IO handshake returns 200) |
| `shared/` imports break | Both apps sit one level below the root, so `../shared` is unchanged. API and Android type-checks pass |
| Android native build uses stale absolute paths | `android/` regenerated; release build re-run from the new folder |
| Running dev servers point at old paths | Stopped and restarted from the new folders |
| Git history lost | `git mv` records renames. Run `git log --follow PARADISE-WEB/src/App.tsx` after the commit |
| CI breaks | Working directories updated, web job added |
| Deployment settings outside the repository (for example a hosting dashboard pointing at the repo root) | **Not visible from here.** If the website is deployed from this repository, set the deploy root to `PARADISE-WEB` |
| The empty `ML` sub-module pointer | Moved as is. Its code was never in this repository (open question in DECISION_LOG D-014) |

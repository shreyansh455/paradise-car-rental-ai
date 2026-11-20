# Paradise Car Rental: project documentation

Paradise Car Rental is a premium self-drive car rental business in Bhilai, Durg and Rajnandgaon. This repository holds its website, its Android app (iOS-ready) and the one central backend both use.

## Start here

1. **[CURRENT_STATUS.md](CURRENT_STATUS.md)**: what is being worked on, what's done, what's next.
2. [TASK_TRACKER.md](TASK_TRACKER.md): every task with its status and evidence.
3. [../DEVELOPMENT-LOGS/SESSION_LOG.md](../DEVELOPMENT-LOGS/SESSION_LOG.md): the latest session's notes and exact next step.

## Projects

| Project | Folder | Status page |
|---|---|---|
| WEB | `PARADISE-WEB/` | [WEB_STATUS.md](WEB_STATUS.md) |
| ANDROID (iOS later) | `PARADISE-ANDROID/` | [ANDROID_STATUS.md](ANDROID_STATUS.md) |
| BACKEND (shared) | `backend/` | [ARCHITECTURE.md](ARCHITECTURE.md), [TASK_TRACKER.md](TASK_TRACKER.md#backend-backend) |
| AI (shared) | `services/pricing/`, assistant in `backend/` | [TASK_TRACKER.md](TASK_TRACKER.md#ai-servicespricing-assistant-in-backend) |

## All documents

| Document | Purpose |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the apps, API, database and external services connect; booking lifecycle |
| [PROJECT_STRUCTURE.md](PROJECT_STRUCTURE.md) | Complete folder tree |
| [DECISION_LOG.md](DECISION_LOG.md) | Important decisions and why |
| [CHANGELOG.md](CHANGELOG.md) | What changed, by date |
| [MIGRATION_PLAN.md](MIGRATION_PLAN.md) | How the repository was split safely, and its risks |
| [UI_PLAN.md](UI_PLAN.md) | UI audit and step-by-step redesign plan |
| [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) | Colours, type, spacing, components, motion, icons, photography |
| [guides/SETUP.md](guides/SETUP.md) | Install and run everything |
| [guides/TESTING.md](guides/TESTING.md) | Test suites and what they cover |
| [guides/SECURITY.md](guides/SECURITY.md) | Security controls |
| [guides/OPERATIONS.md](guides/OPERATIONS.md) | Credentials needed, business settings, launch checklist |
| [guides/IOS.md](guides/IOS.md) | Plan for the iOS app |
| [../DEVELOPMENT-LOGS/](../DEVELOPMENT-LOGS/) | Session log, history, bug log, testing log |

## Status words used everywhere

- ✅ **Done**: built and tested.
- 🟡 **Built, not verified**: written but not tested where it matters.
- 🔵 **In progress**.
- ⛔ **Blocked**: needs credentials, approval or data.
- ⬜ **Not started**.

Nothing is marked done without a test result in the TESTING_LOG.

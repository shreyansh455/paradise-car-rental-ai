# paradise-car-rental-ai

Paradise Car Rental: premium self-drive car rental for Bhilai, Durg and Rajnandgaon.

| Folder | Project | What it is |
|---|---|---|
| [`PARADISE-WEB/`](PARADISE-WEB) | WEB | The existing React + Vite website |
| [`PARADISE-ANDROID/`](PARADISE-ANDROID) | ANDROID | Android app (iOS-ready): React Native + Expo SDK 58 |
| [`backend/`](backend) | BACKEND (shared) | Central API on Node.js + PostgreSQL: the one source of truth for every app |
| [`services/pricing/`](services/pricing) | AI (shared) | Optional demand-pricing model, switched on only after evaluation on real history |
| [`shared/`](shared) | shared | API contract types |
| [`legacy/`](legacy) | — | Earlier prototype server and AI code, kept for reference |
| [`PROJECT-DOCUMENTATION/`](PROJECT-DOCUMENTATION) | — | Status, task tracker, architecture, decisions, guides |
| [`DEVELOPMENT-LOGS/`](DEVELOPMENT-LOGS) | — | Session log, history, bug log, testing log |

**Where things stand:** [PROJECT-DOCUMENTATION/CURRENT_STATUS.md](PROJECT-DOCUMENTATION/CURRENT_STATUS.md)
**How to run everything:** [PROJECT-DOCUMENTATION/guides/SETUP.md](PROJECT-DOCUMENTATION/guides/SETUP.md)

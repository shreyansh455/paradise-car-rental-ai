# Project structure

Generated and ignored folders are not shown: `node_modules/`, `dist/`, `PARADISE-ANDROID/android/`, `.expo/`, `.venv/`, `backend/storage/`.

```
paradise-car-rental-ai/
├── README.md                    Repository overview and where to start
├── CLAUDE.md                    Working routine for AI-assisted sessions (read status first, log after)
├── .github/workflows/ci.yml     CI: web build · Android checks · API tests · pricing tests
│
├── PARADISE-WEB/                ── WEB project (React 19 + Vite 6) ──
│   ├── index.html               Page shell, Tailwind CDN, import map
│   ├── manifest.json            PWA manifest
│   ├── service-worker.js        PWA service worker
│   ├── metadata.json            Google AI Studio metadata
│   ├── vite.config.ts           Dev server :3000 (injects GEMINI_API_KEY into the bundle: BUG-016)
│   ├── package.json             Website dependencies (independent)
│   └── src/
│       ├── App.tsx              Page switching (state-based), theme, layout
│       ├── constants.tsx        14 cars, cities, car types (hard-coded)
│       ├── types.ts
│       ├── components/          Navbar, Footer, NeuralAssistant (Gemini chat)
│       ├── pages/               Home, Listings, CarDetails, Booking, Auth, Dashboard, Admin, CreativeStudio
│       └── services/            api.ts (IndexedDB storage), socket.ts (→ legacy server :5000)
│
├── PARADISE-ANDROID/            ── ANDROID project (Expo SDK 58, React Native 0.88, iOS-ready) ──
│   ├── app.config.ts            App id com.paradise.carrental, scheme paradise://, plugins, permissions
│   ├── package.json             App dependencies (independent)
│   ├── .env.example             EXPO_PUBLIC_API_URL
│   ├── assets/                  Icons, splash, notification icon
│   └── src/
│       ├── app/                 Screens (Expo Router, 28 screens)
│       │   ├── (auth)/          sign-in, verify, email, register, forgot, complete-profile
│       │   ├── (tabs)/          home, explore, trips, assistant, profile
│       │   ├── vehicle/[id]     book/[vehicleId]   booking/[id]
│       │   ├── documents, payments, notifications, favourites, support, settings, edit-profile, change-password, filters, onboarding
│       │   └── staff/           queue, booking review, new walk-in booking
│       ├── api/                 HTTP client (token refresh), React Query hooks, offline cache
│       ├── auth/                Secure session storage, sign-in flow
│       ├── components/          UI kit: Text, Button, Input, Surface, Feedback, VehicleCard, PriceBreakdown, calendar, OTP, documents…
│       ├── lib/                 India-time & rupee formatting, push, biometrics, Razorpay, haptics
│       ├── store/               Preferences, search state
│       ├── theme/               Dark/light design tokens
│       └── __tests__/           Unit tests
│
├── backend/                     ── SHARED central API (Node 24 + Express 5 + PostgreSQL) ──
│   ├── .env.example             Every setting, documented
│   ├── src/
│   │   ├── server.ts, app.ts, config.ts, jobs.ts
│   │   ├── db/                  Pool, migrations (001_init.sql), seed (cities, 14 cars, admin)
│   │   ├── lib/                 Security, errors, logging, rate limits, audit, settings, formatting
│   │   ├── integrations/        Razorpay, MSG91/Resend, FCM, encrypted file storage
│   │   └── modules/             auth, users, vehicles, pricing, bookings, payments, documents, notifications, staff, assistant
│   └── test/                    Integration tests (auth, bookings, payments, pricing) + test-only Razorpay stand-in
│
├── services/pricing/            ── SHARED AI service (Python, FastAPI, scikit-learn) ──
│   ├── pipeline.py              Features, model, evaluation gate
│   ├── train.py                 Train/evaluate on real booking history from PostgreSQL
│   ├── app.py                   /v1/demand-factor
│   ├── test_pipeline.py         Tests (synthetic data only here)
│   └── artifacts/model_card.json  Current model status (inactive)
│
├── shared/
│   └── api-types.ts             API contract types (types only) used by backend and Android
│
├── legacy/                      ── Earlier prototype, kept for reference (superseded) ──
│   ├── prototype-server/        server.ts (MongoDB + Socket.IO, :5000), aiRoutes.ts, db.ts, Booking.ts, own package.json
│   ├── ai_service/              Python price-prediction stub
│   └── Paradise-Car-Rental-AI/ML  Empty git sub-module pointer (code never in this repo)
│
├── PROJECT-DOCUMENTATION/
│   ├── README.md                Documentation index
│   ├── CURRENT_STATUS.md        ← open this first
│   ├── TASK_TRACKER.md          Every task and its status
│   ├── WEB_STATUS.md · ANDROID_STATUS.md
│   ├── ARCHITECTURE.md · PROJECT_STRUCTURE.md
│   ├── DECISION_LOG.md · CHANGELOG.md · MIGRATION_PLAN.md
│   ├── UI_PLAN.md · DESIGN_SYSTEM.md
│   └── guides/                  SETUP, TESTING, SECURITY, OPERATIONS, IOS
│
└── DEVELOPMENT-LOGS/
    ├── SESSION_LOG.md           One entry per session (newest at bottom)
    ├── DEVELOPMENT_HISTORY.md   Phases at a glance
    ├── BUG_LOG.md               All bugs, open and fixed
    └── TESTING_LOG.md           Every test run and result
```

# Development history

The project's story by phase. Session-by-session detail is in SESSION_LOG.md.

## Before 20 Nov 2026: original website

A React + Vite website, made in Google AI Studio and pushed to GitHub (`shreyansh455/paradise-car-rental-ai`). It covers three cities (Bhilai, Durg, Rajnandgaon), has 14 cars hard-coded in `constants.tsx`, and keeps accounts and bookings in browser storage. It also has:
- a Gemini assistant and a "Creative Studio" calling Gemini from the browser
- a MongoDB + Socket.IO prototype server (`server.ts`)
- a small Python price-prediction stub (`ai_service/`)
- an empty `ML` sub-module pointer

## 20 Nov 2026

| Phase | Sessions | Outcome |
|---|---|---|
| Run the existing project | S-01 | Website and prototype server running locally; one startup error fixed (BUG-011) |
| First Android attempt | S-02 | Capacitor wrapper added, then removed by owner decision D-003 |
| Audit and architecture | S-03 | Audit of the repository; "Paradise Platform Blueprint" (private claude.ai artifact). Owner decisions D-001–D-003 |
| Platform build | S-04 | Central API (`backend/`, 50 tests), Android app (`mobile/`, 28 screens), pricing service, security/operations/iOS guides, CI. Release APK build started |
| Restructure and tracking | S-05 | Repository split into `PARADISE-WEB/`, `PARADISE-ANDROID/`, shared backend, `legacy/`; `PROJECT-DOCUMENTATION/` and `DEVELOPMENT-LOGS/` created; website verified unchanged in a real browser |

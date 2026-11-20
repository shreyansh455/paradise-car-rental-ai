# Decision log

Newest last. "Owner" = decided by the project owner; "Engineering" = technical choice made during development, open to review.

| ID | Date | Decision | By | Why | Consequence |
|---|---|---|---|---|---|
| D-001 | 2026-11-20 | **Staff approve a booking before the customer pays.** Booking → car held for a review window → approved → payment window → confirmed | Owner | Documents (DL, Aadhaar) must be checked before taking money | Rejections cost the customer nothing. Review and payment windows are admin settings (120 min each by default) |
| D-002 | 2026-11-20 | **PostgreSQL replaces MongoDB** | Owner | Overlapping bookings must be impossible at database level, and transactions are needed for payments | Exclusion constraint on `allocations`. The MongoDB prototype is now in `legacy/` |
| D-003 | 2026-11-20 | **React Native + Expo for the mobile app; the Capacitor wrapper was removed** | Owner | A real native app, not a wrapped website; one codebase for Android and later iOS | `PARADISE-ANDROID/` |
| D-004 | 2026-11-20 | One central API (`backend/`) for website, Android, iOS and admin | Owner brief | Single source of truth for prices, availability, bookings | Apps contain no business rules |
| D-005 | 2026-11-20 | API on Node 24 running TypeScript directly (no build step), Express 5, raw SQL migrations, zod validation | Engineering | Fewer moving parts and dependencies; SQL needed for exclusion constraints | `npm start` runs `src/server.ts` |
| D-006 | 2026-11-20 | Money in paise (integers); times stored in UTC, shown in IST | Engineering | No rounding errors; same dates whatever the phone's time zone | Covered by unit tests |
| D-007 | 2026-11-20 | Razorpay orders, capture and refunds happen only on the server; the app never sees the secret | Engineering / brief | Prevents fake or altered payments | Payment confirms only after server-side signature and amount checks |
| D-008 | 2026-11-20 | Pricing model switches itself on only after it beats a seasonal baseline on 180+ days and 300+ bookings of real history; no synthetic training data in production | Engineering / brief | Avoid charging prices from an unproven model | Until then prices come from published rules |
| D-009 | 2026-11-20 | ID documents encrypted (AES-256-GCM) at rest, viewable only with `documents:view`, every view audited | Engineering | Personal data protection (DPDP Act) | Local encrypted disk now; cloud storage before scaling (BE-07) |
| D-010 | 2026-11-20 | Repository split into `PARADISE-WEB/`, `PARADISE-ANDROID/`, shared `backend/` + `services/pricing/` + `shared/`, and `legacy/` | Owner request | Keep web and mobile code apart; one backend | MIGRATION_PLAN.md. **This replaces the `apps/*` layout proposed in the earlier blueprint** |
| D-011 | 2026-11-20 | Old prototype server and AI code kept in `legacy/`, not deleted | Engineering | The website's socket still connects to it, and nothing may be removed without approval | Can be deleted once WEB-02 is done and the owner agrees |
| D-012 | 2026-11-20 | Website left exactly as it was during the move (dependencies included) | Engineering | Rule: don't change or remove website functionality during restructuring | Clean-up tracked as WEB-08 |
| D-013 | 2026-11-20 | Browser testing used headless Chrome over the DevTools protocol because the Claude-in-Chrome MCP tools were not connected | Engineering | The brief requires real browser checks and honesty when MCP is missing | Results in TESTING_LOG; switch to MCP Chrome when connected (DOC-03) |
| D-014 | 2026-11-20 | Open questions, **waiting for the owner**: Aadhaar approach (masked upload vs DigiLocker); book a specific car or a model; future of Creative Studio; whether the old site is live with the exposed Gemini key; hosting and budget; where the missing `ML` sub-module code is | — | — | Tracked in TASK_TRACKER (OPS-02, WEB-03) |

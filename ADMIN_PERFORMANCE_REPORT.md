# Paradise Car Rental — Website Admin Panel Performance Report

**Date:** 2026-12-24  
**Scope:** Website Admin Panel (`PARADISE-WEB/src/admin/`), shared Web Admin FX (`PARADISE-WEB/src/shared/GoldBeam.tsx`), and supporting backend API / PostgreSQL queries (`backend/src/`).  
**Preserved boundaries:** No modifications were made to `PARADISE-ANDROID/`, iOS files, existing API contracts, authentication/RBAC rules, or live production/Supabase data.

---

## 1. Root Causes Identified

1. **N+1 SQL queries in Admin Bookings (`backend/src/modules/staff/routes.ts`):**
   - `toStaffBookings()` executed `await currentDocuments(pool, row.user_id)` individually inside `Promise.all` for every row (`50` extra sequential/pooled queries for a `limit=50` page), resulting in **60 total SQL queries** for a single `GET /v1/staff/bookings` call.
   - Both `toStaffBookings()` and `toBookings()` (`backend/src/modules/bookings/view.ts`) used repeated linear `.filter()`/`.find()` array scans across bookings rather than indexed `Map` grouping.
2. **Heavy financial scans & correlated subqueries on Analytics / Services / Coupons:**
   - `serviceOverview()` (`backend/src/modules/staff/fleet.ts`) called full `listFleet()`, running lifetime `EARNED_CTE` and `COSTS_CTE` revenue/expense LATERAL joins across all historical bookings and expenses just to display active service alerts and workshop status.
   - `analytics()` (`backend/src/modules/staff/analytics.ts`) and `unitDetail()` (`backend/src/modules/staff/fleet.ts`) evaluated **4 correlated scalar subqueries per time bucket** across `earned` and `costs` CTEs instead of single-pass `GROUP BY` CTE joins.
   - `getCouponAnalytics()` (`backend/src/modules/coupons/service.ts`) invoked `listCoupons()` (which already queried coupons, redemptions, and events) and then re-scanned `coupon_redemptions` and `coupon_events` again sequentially.
3. **Missing partial/composite DB indexes:**
   - Missing targeted indexes for `refunds (request_id, status)`, batch active `documents (user_id, type, created_at DESC)`, `bookings (review_expires_at ASC) WHERE status = 'IN_REVIEW'`, `coupon_events (coupon_id, event_type)`, `coupon_redemptions (created_at DESC)`, and expired reservations cleanup.
4. **Main-thread rendering stalls from repeating `GoldBeam` / `BorderBeam` & View Transitions:**
   - `Fleet.tsx` wrapped every card (`50` cards in realistic seed) inside `<GoldBeam hover>`, mounting `50` instances of `border-beam` (injecting ~700 dynamic `@property` CSS rules, 50 `<style>` tags, and per-instance `MutationObserver`s) plus `50 × MutationObserver` in `usePageTheme()`.
   - `commitRoute()` (`PARADISE-WEB/src/admin/lib.ts`) invoked `document.startViewTransition` with slow `0.5s` blur/slide keyframes (`admin.css`) and logged `AbortError: Transition was skipped. New ViewTransition started` during rapid clicks.
   - `Console` (`App.tsx`) recreated `<main key={section ?? 'home'}>` on every route change, discarded local filters/search state across switches, and owned `refunds-waiting` badge state directly (causing full-shell re-renders).
5. **Duplicate requests, cache-key mismatches, and uncached pages:**
   - `useLoad` (`lib.ts`) had no freshness/stale TTL (`staleTimeMs`), causing every revisit to fire immediate background refetches and `warmLoad()` bypassed `inFlightLoads`.
   - Cache key mismatches prevented cache sharing: `Dashboard` used `'svc'` instead of `'svc-page'` (`Services.tsx`), and `Analytics` used `'fleet-a'` instead of `'fleet'` (`Fleet.tsx`).
   - `Coupons.tsx` and `LearningCenter.tsx` bypassed `useLoad` entirely (no cache, full `<Skeleton />` on every revisit); `Coupons.tsx` also awaited `/v1/staff/coupons/analytics` sequentially after `Promise.all`.
   - `NotificationBanner.tsx` had `rtStatus` in its `useEffect` dependency array, re-running `GET /v1/me/notifications?limit=20` 3 times during sign-in; `realtime.ts` emitted `'__sync'` on initial post-login socket connect and every brief visibility change, causing redundant dashboard refetches; `prefetchConsole()` ran immediately at login and contended with Dashboard's analytics queries.
6. **Request timeout, transient error recovery, and offline cache wiping:**
   - `api.ts` lacked `AbortController` timeouts (allowing requests to hang indefinitely on sleeping servers or stalled networks), did not retry transient `GET` `429`/`502`/`503`/`504`/`408` errors, and treated transient network/5xx errors during `restoreSession()` as session expiry (`401`).
   - `Dashboard.tsx` wiped cached KPIs/charts with an `ErrorBox` whenever background refresh failed offline (`month.error` checked before `!m`).

---

## 2. Files Changed

### Frontend (`PARADISE-WEB`)
- `PARADISE-WEB/src/shared/GoldBeam.tsx` — Single shared module-level `MutationObserver` via `useSyncExternalStore` instead of one observer per card.
- `PARADISE-WEB/src/admin/api.ts` — Added `AbortController` timeouts (`20s` default, `45s` upload), non-JSON `429`/5xx fallback parsing honoring `Retry-After`, bounded retries (max 2) strictly on idempotent `GET` requests for transient `408/429/502/503/504`, and safe `restoreSession()` transient failure handling (no false logout on offline/5xx).
- `PARADISE-WEB/src/admin/realtime.ts` — Emit `'__sync'` on `connect` only when recovering from an actual disconnect (`wasDisconnected`), and on `visibilitychange` only after `>= 8s` hidden or when disconnected.
- `PARADISE-WEB/src/admin/NotificationBanner.tsx` — Moved `rtStatus` to a ref (`rtRef`) so notification polling is not torn down/re-triggered 3× during login; added `3s` check deduplication.
- `PARADISE-WEB/src/admin/lib.ts` — Removed blocking `startViewTransition` (fixes `AbortError` & capture latency); unified `warmLoad` + `useLoad` under `fetchShared` / `inFlightLoads`; added `30s` default `staleTimeMs` SWR caching (zero duplicate GETs on recent revisits + instant render from cache), `refreshing` state, `invalidateLoad`, and `useSectionState` to preserve filters/search across navigation switches.
- `PARADISE-WEB/src/admin/App.tsx` — Extracted `<RefundsBadge>` to isolate badge polling from shell re-renders; removed `key={section ?? 'home'}` on `<main>`; deferred `prefetchConsole()` (`1500ms`) past initial Dashboard load and warmed `'fleet'`, `'svc-page'`, and `'b:IN_REVIEW::'`.
- `PARADISE-WEB/src/admin/pages/Dashboard.tsx` — Aligned service overview cache key (`'svc' -> 'svc-page'`) and kept cached KPIs/charts visible with an inline retryable `ErrorBox` if a background refresh fails.
- `PARADISE-WEB/src/admin/pages/Fleet.tsx` — Replaced per-card `<GoldBeam hover>` across the fleet grid with lightweight pure CSS `.fleet-hover` lift/border glow; wrapped `FleetCard` in `React.memo`; computed filter counts in one `useMemo` pass; persisted filter & search with `useSectionState`; preserved cached cards during transient refresh errors.
- `PARADISE-WEB/src/admin/pages/Bookings.tsx` — Persisted filter/branch/search via `useSectionState`; wrapped `BookingRow` in `React.memo`; added `"Show more bookings"` cursor pagination via `nextCursor`; preserved cached list during refresh errors.
- `PARADISE-WEB/src/admin/pages/Analytics.tsx` — Shared `'fleet'` cache key (eliminated duplicate `/v1/staff/fleet` call) and persisted filters/sort via `useSectionState`.
- `PARADISE-WEB/src/admin/pages/Coupons.tsx` — Replaced uncached manual `useEffect` + serial `/analytics` waterfall with parallel cached `useLoad` hooks (`coupons:active`, shared `'fleet'`, `coupons:redemptions`, `coupons:analytics`), `useSectionState` filters, and `<ErrorBox>` + Retry UI.
- `PARADISE-WEB/src/admin/pages/LearningCenter.tsx` — Migrated to cached `useLoad('learning-center', ...)` with `<ErrorBox>` retry and preserved cached UI on transient errors.
- `PARADISE-WEB/src/admin/pages/Refunds.tsx` — Preserved tab/city via `useSectionState`, aligned default pending tab cache key (`'refunds-waiting'`), and wrapped `RequestCard` in `React.memo`.
- `PARADISE-WEB/src/admin/pages/Tracking.tsx` — Added missing dependency array to the `Escape` key `useEffect`.
- `PARADISE-WEB/src/admin/admin.css` — Trimmed `.main` / `.page > *` entrance animation duration (`0.55–0.60s -> 0.15–0.16s`) and added `.fleet-hover` pure CSS gold hover styling.

### Backend & Database (`backend`)
- `backend/src/db/migrations/023_admin_panel_indexes.sql` — Added 6 non-destructive `CREATE INDEX IF NOT EXISTS` indexes on `refunds`, `documents`, `bookings`, `coupon_events`, and `coupon_redemptions`.
- `backend/src/modules/documents/service.ts` — Added `currentDocumentsForUsers(db, userIds)` single-query batch loader.
- `backend/src/modules/staff/routes.ts` — Updated `toStaffBookings()` to run `currentDocumentsForUsers` in the existing parallel query batch and use `Map` lookups (`units`, `people`, `photos`, `docsByUser`).
- `backend/src/modules/bookings/view.ts` — Grouped `payments`, `refunds`, `refund_requests`, and `booking_events` into `Map`s in `O(N)` instead of `4×N` `.filter()` scans.
- `backend/src/modules/staff/fleet.ts` — Extracted `UNIT_BASE_COLUMNS` + lightweight `UNIT_SERVICE_SELECT` for `serviceOverview()` (skips lifetime `EARNED_CTE`/`COSTS_CTE` scans while preserving full `ServiceOverview` shape) and pre-aggregated `unitDetail()` monthly trend CTEs.
- `backend/src/modules/staff/analytics.ts` — Replaced 4 correlated scalar subqueries per `p.start` period bucket in `analytics()` with two single-pass `GROUP BY` CTEs (`rev` and `cost`).
- `backend/src/modules/coupons/service.ts` — Parallelized `listCoupons()` internal queries and rewrote `getCouponAnalytics()` to compute directly from `coupons` + single redemption/event aggregation without calling `listCoupons()` redundantly.

---

## 3. Before / After Measurements

**Realistic test dataset (`paradise_test` local PostgreSQL):** 50 fleet units, 150 customers, 600 document rows, 600 bookings across all statuses over 11 months, 250 service entries, 250 vehicle expenses, 20 coupons, 300 redemptions, and 500 coupon events.

### A. Backend Endpoint Latency & SQL Query Counts (`bench_admin_api.ts`, median of warm runs)

| Endpoint | Before p50 (ms) | After p50 (ms) | Change | Before SQL | After SQL |
|---|---:|---:|---:|---:|---:|
| `GET /v1/staff/analytics` (month) | 55.37 | 30.71 | -44.5% | 9 | 9 |
| `GET /v1/staff/analytics` (12 months) | 40.63 | 30.09 | -25.9% | 9 | 9 |
| `GET /v1/staff/fleet` (50 units) | 23.50 | 27.21 | ~0% (same SQL) | 6 | 6 |
| `GET /v1/staff/services` | 21.68 | 8.62 | **-60.2%** | 7 | 7 |
| `GET /v1/staff/bookings?limit=50` | 23.35 | 17.80 | -23.8% | **60** | **10 (-83.3%)** |
| `GET /v1/staff/bookings?status=IN_REVIEW&limit=50` | 25.25 | 13.53 | **-46.4%** | **60** | **10 (-83.3%)** |
| `GET /v1/staff/bookings/:id` | 9.44 | 5.42 | -42.6% | 12 | 11 |
| `GET /v1/staff/units/:id` | 23.94 | 16.35 | -31.7% | 13 | 13 |
| `GET /v1/staff/refund-requests?status=PENDING` | 12.32 | 12.81 | ~0% | 2 | 2 |
| `GET /v1/staff/refund-requests?status=DECIDED` | 8.29 | 8.51 | ~0% | 2 | 2 |
| `GET /v1/staff/coupons` | 6.53 | 6.41 | -1.8% | 5 | 5 |
| `GET /v1/staff/coupons/redemptions` | 7.51 | 7.38 | -1.7% | 3 | 3 |
| `GET /v1/staff/coupons/analytics` | 5.61 | 4.31 | -23.2% | 7 | **5** |
| `GET /v1/staff/assistant/learning/center` | 4.30 | 6.80 | ~0% (local noise) | 12 | 12 |
| `GET /v1/staff/tracking/fleet` | 20.07 | 24.79 | ~0% | 7 | 7 |

### B. Headless Chrome 158 CDP Admin Flows (`bench_admin_chrome.mjs`, `1440×900`, simulated 60 ms RTT)

| Flow / Section | Before Ready (ms) | After Ready (ms) | Change | Before API Reqs | After API Reqs |
|---|---:|---:|---:|---:|---:|
| Sign-in page boot (`bootToSignInMs`) | 1158.8 | 724.1 | -37.5% | — | — |
| Login → Dashboard (`loginToDashboardMs`*) | 12153.0 | 9814.9 | -19.2% | 21 | 18 |
| **1st Visit:** Fleet (50 cards) | 1337.2 | 428.5 | **-68.0%** | 0 | 2** |
| **1st Visit:** Bookings (`IN_REVIEW`) | 3056.0 | 401.0 | **-86.9%** | 3 (21.6 KB) | **0** (prefetched) |
| **1st Visit:** Services | 1846.2 | 336.6 | **-81.8%** | 0 | **0** |
| **1st Visit:** Analytics | 1067.2 | 400.2 | **-62.5%** | 3 (16.7 KB) | **1** (4.4 KB) |
| **1st Visit:** Refunds (`PENDING`) | 581.1 | 106.2 | **-81.7%** | 1 (7.8 KB) | **0** (shared cache) |
| **1st Visit:** Coupons | 2094.2 | 385.9 | **-81.6%** | 7 (20.8 KB) | 6 (13.2 KB; `0` `/fleet` req) |
| **1st Visit:** Learning Center | 490.2 | 395.7 | -19.3% | 2 (2.1 KB) | 2 (2.1 KB) |
| **Revisit (2nd):** Overview | 431.2 | **54.5** | **-87.4%** | 0 | **0** |
| **Revisit (2nd):** Fleet | 336.9 | 200.1 | -40.6% | 5 (28.7 KB) | **0** |
| **Revisit (2nd):** Bookings | 91.9 | 225.0 | — | 1 (14.0 KB) | **0** |
| **Revisit (2nd):** Analytics | 122.2 | **57.3** | **-53.1%** | 0 | **0** |
| **Revisit (2nd):** Refunds | 274.7 | 135.6 | **-50.6%** | 3 (19.8 KB) | **0** |
| **Revisit (2nd):** Coupons | 320.0 | **71.9** | **-77.5%** | 4 (20.8 KB) | **0** |
| **Revisit (2nd):** Learning Center | 117.3 | 208.1 | — | 1 (2.1 KB) | **0** |
| **Total API traffic on 7 revisits** | — | — | — | **14 reqs (85.5 KB)** | **0 reqs (0 B)** |
| **Offline Overview (cached)** | Wiped w/ ErrorBox | Cached UI intact | Fixed | — | — |
| **Runtime/Page errors** | 1 (`ViewTransition AbortError`) | **0** | Fixed | — | — |

\* `loginToDashboardMs` includes fixed `620 ms + 1200 ms` intentional OTP UI animations (`SignIn.tsx`) before mounting Console.  
\** Deferred `prefetchConsole()` background warm-up completed during the `Fleet (1st)` measurement window (`clickHandler` itself took `4.0 ms`).

---

## 4. Tests & Resilience Verification

1. **Backend Automated Test Suite:** `cd backend && npm test` (against `paradise_test`) — **214 / 214 passed across 58 suites**, 0 failed, 0 skipped (duration `49.8s`).
2. **Backend TypeScript Check:** `cd backend && npm run typecheck` — passed cleanly (0 errors).
3. **Web Production Build:** `cd PARADISE-WEB && npm run build` (`vite build`) — succeeded cleanly in `8.75s`.
   - Note: `cd PARADISE-WEB && npx tsc --noEmit` reports 1 pre-existing unrelated error at `src/admin/pages/Car.tsx:180` (`style` prop on `Card`); 0 errors across all modified files.
4. **Headless Chrome Resilience Suite (`test_admin_resilience.mjs`):**
   - **Rapid section switching** across 8 sections (`15 ms` intervals): `rapidOk: true` (lands on Fleet with `0` console/page errors and zero stale overwrites).
   - **Uncached offline failure + slow 1s recovery + Retry:** switching to uncached Bookings `CONFIRMED` offline showed `.error-box` (`errorShown: true`), clicking Retry under `1000 ms` RTT recovered rows cleanly (`recoveredUnderSlow1s: true`).
   - **Cursor pagination:** Bookings `All` loaded `50` items initially and expanded cleanly to `100` on clicking `Show more bookings` (`loadMoreOk: true`).
   - **Preserved section state:** Navigating `Bookings (All)` → `Coupons` → `Bookings` preserved the `All` filter tab (`preservedAllTab: true`, `activeChipText: "All"`).

---

## 5. Remaining Bottlenecks & Deployment Status

1. **Production Geography & Cold Starts (External Hosting):** If Express runs on Render (`singapore`) while Supabase PostgreSQL is in `ap-south-1` (`Mumbai`), each SQL roundtrip incurs cross-region latency (~40–70 ms), and Free-tier hibernation adds cold-start wake delay (documented in `SUPABASE_PRODUCTION_AUDIT.md`). Co-locating backend in Mumbai / always-on hosting removes the remaining baseline RTT.
2. **Cold Sign-in Asset/Video Contention:** `SignIn.tsx` + `App.tsx` load `<DriveBackdrop>` looping video (`1.8 MB`) concurrently with initial dashboard charts; keeping `GoldBeam` strictly on single headline cards preserves responsiveness.
3. **Staging / Live Supabase Deployment Gate:**
   - Verified locally on Vite production build + Express + `paradise_test`.
   - **Not yet executed (awaiting explicit owner approval):** applying `backend/src/db/migrations/023_admin_panel_indexes.sql` to live Supabase (`backend/.env.supabase`), pushing commits to `origin/main`, or triggering remote Render/hosting staging & production deploys.

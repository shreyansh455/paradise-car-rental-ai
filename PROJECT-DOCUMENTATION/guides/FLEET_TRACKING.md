# Live fleet tracking (Pinpoint GPS), GPS-01

**Status (22 Nov 2026):** everything except the Pinpoint connection is built and tested with **labelled test data**. Live Pinpoint positions are **not** working yet: the vendor's API documentation and credentials have been requested by the owner and not yet received. Nothing here claims real tracker data has been received.

## 1. What the owner gets

- **Web admin → Live** (`/admin/#/tracking`): a full-height dark map (light in light mode) with every car, plus:
  - a vehicle sidebar with search by registration or car, filters (All / Available / Rented / Maintenance / Offline) and a city filter;
  - map tools: full-screen map (Esc leaves), map type (Auto / Dark / Light / Streets), fit all, zoom;
  - a live counter; the Online / Moving / Offline counts also filter the list;
  - labels of cars standing close together are tucked away (the chosen car and moving cars first) and come back on zoom or hover;
  - a detail panel for the chosen car: photo, registration, status, tracker connection, speed, ignition, last update, coordinates (copy), GPS time, tracker ID and the current booking;
  - actions: View on map, Navigate (Google Maps directions), History & trips, Vehicle details;
  - history: Today, Yesterday, Last 24 h, 7 days or a custom range; the route (gold line), trip starts (green) and ends (red), stops (amber); trips and stops lists; tapping a trip zooms to it;
  - linking or unlinking a tracker (device ID / IMEI) for staff with `vehicles:manage`.
- **Android admin → Live tab** (also the map button on the Fleet tab):
  - the same map with a draggable bottom sheet (small / half / full; drag or tap the handle) holding the list, search, filters, city chips, the car detail with the same actions (Navigate opens the Google Maps app), and history with presets plus any earlier day (today refreshes every minute);
  - map buttons ride on top of the sheet: full screen, map type, show all cars, centre on the chosen car;
  - **full screen:** the sheet, title, counts and tab bar slide away; tapping a car shows a small card (Details, Navigate); back leaves full screen;
  - back steps out one level at a time (map types → full screen → history → car).
- Both show **"Test data: positions are simulated…"** while `GPS_PROVIDER=simulated`, and a warning banner when the provider fails ("showing the last positions received").

## 2. Architecture

```
Pinpoint servers ──(official API, backend only, credentials in env)──► backend GPS service ──► PostgreSQL
                                                                         │  (poll every GPS_POLL_SECONDS,
                                                                         │   validate, store, cache latest)
Web admin ─┐                                                             │
           ├── HTTPS ── /v1/staff/tracking/* (staff RBAC, audit) ◄───────┘
Android ───┘
```

- `backend/src/modules/tracking/`
  - `providers.ts`: the `GpsProvider` interface (`latest(deviceIds)`, `history(deviceId, from, to)`); `pinpointProvider` (**empty on purpose**: it reports "not connected yet"; no endpoint is guessed); `simulatedProvider` (deterministic test cars around Bhilai, Durg and Rajnandgaon; development only, refused in production).
  - `normalize.ts`: every fix is validated. A fix is rejected for: no device ID; bad coordinates; 0,0 (no GPS lock); an unparseable or zone-less time; a time before 2015 or more than 5 minutes in the future; older than the retention period. Speeds over 250 km/h and headings outside 0–360° are dropped; the position is kept. Unreported fields stay `null`.
  - `trips.ts`: trips and stops derived **only** from recorded fixes. A stop is staying within 120 m for at least 5 minutes. A gap of more than 10 minutes splits the route and is never joined with a guessed line. A jump faster than 250 km/h adds no distance. Trips under 0.2 km are ignored.
  - `service.ts`: polling (`syncLatest`) with back-off (poll × 2^failures, at most 10 minutes) after failures; the latest fix is cached on the tracker row; fleet, unit and history reads; pruning.
  - `poller.ts`: starts with the API when `JOBS_ENABLED=true` and a provider is set.
  - `routes.ts`: the endpoints below.
- **Web:** `PARADISE-WEB/src/admin/pages/Tracking.tsx` (MapLibre GL 6.16.0, OpenFreeMap tiles; the map worker is bundled with the site).
- **Android:** `src/app/admin/(tabs)/live.tsx` → `src/components/fleet-map/LiveFleet.tsx`, and `src/components/fleet-map/FleetMapView.tsx` (the WebView bridge; it keeps the latest cars, route and selection and replays them if Android restarts the map's renderer). The map is MapLibre in a WebView, built into the app by `npm run build:map` (`map-src/` → `mapHtml.generated.ts`), so the app loads no third-party script, only tiles. The WebView holds no session, cannot navigate anywhere, and has file access off.
- **Live updates:** clients refresh every 10 s while the screen is open (paused in the background); markers glide to new positions. The backend polls the provider every 30 s by default. Webhooks or streaming will be used only if Pinpoint documents them.

## 3. API (staff only, mounted behind `staffOnly`)

| Method and path | Permission | Notes |
|---|---|---|
| `GET /v1/staff/tracking/fleet` | `tracking:view` | All active cars with tracker, last fix, connection, booking reference. Audited at most once per 10 min per person. |
| `GET /v1/staff/tracking/units/:unitId` | `tracking:view` | One car (same shape). Audited (throttled). |
| `GET /v1/staff/tracking/units/:unitId/history?from&to` | `tracking:history` | ISO-8601 with an offset, at most 7 days per request; at most 2,000 points (thinned); trips, stops, distance, data gaps, note. **Every request audited**; 120 per hour per person. |
| `GET /v1/staff/tracking/trackers` | `vehicles:manage` | Every tracker and its car. |
| `PUT /v1/staff/tracking/units/:unitId/tracker` `{deviceId, label?}` | `vehicles:manage` | Link (one tracker per car; 409 `TRACKER_IN_USE`). Audited. |
| `DELETE /v1/staff/tracking/units/:unitId/tracker` | `vehicles:manage` | Unlink; history is kept. Audited. |
| `POST /v1/staff/tracking/sync` | `vehicles:manage` | Refresh now; 6 per minute. |

New permissions: `tracking:view` (live map) and `tracking:history` (routes: where renters drove, so separate). Admins have all permissions. Customers get 403 and no token gets 401. Responses are `Cache-Control: no-store, private`. The map never shows customer names or phone numbers, only the booking reference.

## 4. Data

- **`gps_trackers`** (migration 008): `provider` (PINPOINT/SIMULATED), `device_id` (IMEI or vendor ID), `label`, `unit_id` (unique: one tracker per car), the cached latest fix (`last_lat`, `last_lng`, `last_speed_kmh`, `last_heading`, `last_ignition`, `last_fix_at` = device GPS time, `last_received_at` = server time), and `device_online` (when the provider reports it).
- **`gps_positions`**: `(tracker_id, fix_at)` primary key, lat/lng, speed, heading, ignition. Pruned after `GPS_HISTORY_DAYS`.
- **`gps_sync_state`**: last attempt, last success, last error and failure streak per provider.
- **Connection rules:** `ONLINE` = a fix within `GPS_OFFLINE_AFTER_MINUTES`; `OFFLINE` = older, or the provider says offline (the last known location is still shown); `NO_SIGNAL` = tracker linked, no valid fix ever; `NO_TRACKER`.
- Shared types: `shared/api-types.ts` (`TrackedVehicle`, `GpsFix`, `FleetTrackingResponse`, `TrackingHistoryResponse`, `TrackingTrip`, `TrackingStop`, `GpsTrackerSummary`).

## 5. Configuration (backend only)

| Variable | Default | Meaning |
|---|---|---|
| `GPS_PROVIDER` | `none` | `none`, `pinpoint` or `simulated` (test data; refused when `NODE_ENV=production`) |
| `GPS_POLL_SECONDS` | 30 | Provider poll interval (10–3600). Set within the vendor's rate limit. |
| `GPS_OFFLINE_AFTER_MINUTES` | 15 | When a tracker counts as offline |
| `GPS_HISTORY_DAYS` | 90 | Position history kept |
| `PINPOINT_API_URL`, `PINPOINT_API_KEY` | — | Vendor access (never sent to apps). Placeholders until the vendor replies. |

Local development and the Render test deployment use `GPS_PROVIDER=simulated`. Production CSP for the web admin: see `web-security-headers.md` (OpenFreeMap tiles, `worker-src blob:`).

## 6. Connecting Pinpoint (remaining work: blockers)

**Blocked on the vendor.** No public Pinpoint API documentation exists. Two Indian companies use the name: Pinpoint GPS (Viaberry Networks) and Pin Points (Ranchi). The owner has asked the vendor for:

1. API documentation: authentication, a "latest positions" endpoint, history, rate limits, and webhooks or streaming;
2. credentials for the owner's account;
3. which fields exist: speed, ignition, heading, online status, GPS time and its time zone.

Then:

1. Implement `pinpointProvider.latest/history` against the documented endpoints and map each record to `RawFix`.
2. Add a contract test with a recorded sample response.
3. Set `GPS_POLL_SECONDS` within the limit; use webhooks if offered.
4. Link each car's tracker (device ID / IMEI) from the admin.
5. Set `GPS_PROVIDER=pinpoint` and the credentials on the server.
6. **Verify real fixes arrive and match the vendor's own app before calling live tracking done.**

Do not scrape the vendor's dashboard or app.

## 7. Tests

- API `test/tracking.test.ts` (14 tests):
  - validation (coordinates, 0,0, time formats, future and ancient times, speed and heading limits);
  - trips and stops (distance, gaps, glitches, under 2 fixes);
  - RBAC (401, 403 customer, 403 without `tracking:view`, history needs `tracking:history`);
  - audit records;
  - tracker mapping (each tracker shows on its own car, one per car, 409, unlink);
  - online / offline / no signal / no tracker;
  - provider failure: reported, back-off, recovery;
  - invalid fixes dropped;
  - Pinpoint "not connected".
- Website `PARADISE-WEB/e2e/live-tracking.e2e.mjs` (headless Chrome, 52 checks; T-68 added full screen, "Fit all" not repeating, no overlapping labels, zoom, count-chip filters, keyboard and Esc, empty-map click, route and chosen trip across a map-type switch, 1024 px layout, phone car visibility):
  - map style and tiles load; a marker per car, labelled with its registration;
  - test-data banner; live movement without reload;
  - search, filters and city;
  - detail panel; Navigate link (`noopener noreferrer`);
  - history and trips;
  - no-tracker message;
  - light theme and phone layout;
  - no page errors; the browser contacts only the API, map tiles and car photos.
- Android `src/__tests__/tracking.test.ts` (route split at gaps, trip and stop marks, filters including the count chips, India-time day ranges, "x min ago").
- Android map page (`map-src`, built HTML) driven in headless Chrome like the app does (T-68): crowded labels, arrow turning, route and chosen trip across map types. On-phone check: see TESTING_LOG.

## 8. Map types and Mappls

Auto (follows the theme), Dark, Light and Streets come from OpenFreeMap. Satellite, hybrid and Mappls street maps are planned through a Mappls **web token** kept on the backend (D-033, task MAP-01). The Mappls `.a.conf`/`.a.olf` files are for Mappls' native Android SDK only and are not used.

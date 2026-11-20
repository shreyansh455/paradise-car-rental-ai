# Architecture

## One backend, several apps

```mermaid
flowchart LR
  subgraph Clients
    WEB["PARADISE-WEB<br/>React + Vite website"]
    AND["PARADISE-ANDROID<br/>Expo app (Android, later iOS)"]
    STAFF["Staff tools<br/>(in the app today; web panel planned)"]
  end
  API["backend/<br/>Central API · Node 24 + Express 5"]
  DB[("PostgreSQL<br/>single source of truth")]
  FILES[("Encrypted ID documents")]
  PRICE["services/pricing<br/>demand model (optional)"]
  subgraph External services
    RZP[Razorpay]
    SMS[MSG91 SMS]
    MAIL[Resend email]
    FCM[Firebase push]
    GEM[Google Gemini]
  end
  AND -- HTTPS JSON /v1 --> API
  STAFF -- HTTPS JSON /v1/staff --> API
  WEB -. "planned (WEB-02)" .-> API
  API --> DB
  API --> FILES
  API -- demand factor --> PRICE
  PRICE -- reads booking history --> DB
  API --> RZP
  RZP -- signed webhooks --> API
  API --> SMS & MAIL & FCM & GEM
  AND -- Razorpay checkout SDK --> RZP
```

Today the website still uses browser storage and the legacy socket server (`legacy/prototype-server`, port 5000). Moving it onto the API is WEB-02.

## Rules that keep the projects separate

1. **Apps hold no business rules.** Prices, availability, booking states, refunds and permissions are decided by `backend/` only. Each app displays what the API returns, so the website, Android and iOS cannot disagree.
2. **No code shared between frontends.** `PARADISE-WEB` and `PARADISE-ANDROID` never import each other. The only shared code is `shared/api-types.ts`, which holds type definitions only. The API and the Android app both type-check against it.
3. **Each project installs its own dependencies.** Each has its own `package.json`, `node_modules` and lock file. The repository root has no `package.json`.
4. **Secrets live only in the backend's environment.** Apps receive public values only: the API URL and the Razorpay key id, which comes from `/v1/config`.

## Backend modules (`backend/src/modules`)

| Module | Responsibility |
|---|---|
| `auth` | Phone/email OTP, password login, short-lived access tokens with rotating refresh tokens, revocation, reuse detection |
| `users` | Profile, documents upload, wishlist, notifications inbox, devices, payments list, support tickets, account deletion |
| `vehicles` | Catalogue, filters, home feed, availability calendar, quotes |
| `pricing` | Rules engine (weekend, early-bird, last-minute, duration, festival events, floor/ceiling) plus an optional demand factor from `services/pricing` |
| `bookings` | Booking state machine, holds, cancellation and refund policy, receipts |
| `payments` | Razorpay orders, signature checks, capture, webhooks, refunds |
| `documents` | Image checking, AES-256-GCM encryption, readiness checks |
| `notifications` | In-app inbox + FCM push |
| `staff` | Review queue, approvals, walk-in bookings, fleet, maintenance blocks, settings, audit log |
| `assistant` | Gemini with live tools (search, quote, my bookings, policies) |

## Booking lifecycle (owner decision D-001: staff approve before payment)

```mermaid
stateDiagram-v2
  [*] --> IN_REVIEW: customer submits (car held)
  IN_REVIEW --> APPROVED: staff approve (payment window opens)
  IN_REVIEW --> REJECTED: staff reject (car released)
  IN_REVIEW --> EXPIRED: review window lapses
  APPROVED --> CONFIRMED: payment verified
  APPROVED --> EXPIRED: payment window lapses
  CONFIRMED --> ON_RENT: staff hand over car
  ON_RENT --> COMPLETED: car returned
  IN_REVIEW --> CANCELLED
  APPROVED --> CANCELLED
  CONFIRMED --> CANCELLED: refund per policy
```

**Double booking is impossible at the database level.** An exclusion constraint on `allocations` refuses any two live holds or bookings whose time ranges overlap on the same car, including the turnaround buffer. This applies to every channel: app, website, and walk-in or phone bookings entered by staff.

## Data and money conventions

- Money is stored as whole paise (integers).
- Times are stored in UTC and shown in India time (IST), whatever the device's time zone.
- Every staff action, document view and settings change is written to the audit log.

## Environments

| | Local development | Production (to set up, BE-06) |
|---|---|---|
| API | `http://localhost:4000` (`backend/.env`) | HTTPS domain, Indian region |
| Database | PostgreSQL 17 on this Mac (`paradise_dev`, tests in `paradise_test`) | Managed PostgreSQL 15+ with point-in-time recovery |
| Android | `EXPO_PUBLIC_API_URL` = Mac LAN IP or `10.0.2.2` | HTTPS API URL baked into the release build |
| Website | `http://localhost:3000` | Static hosting from `PARADISE-WEB/dist` |

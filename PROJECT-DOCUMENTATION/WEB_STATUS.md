# Website status: `PARADISE-WEB/`

Last updated: 20 Nov 2026, session S-05.

## Update 21 Nov 2026: sign-in is real now

The sign-in page is rebuilt in the new design and talks to the central API:
- phone OTP
- email + password
- email one-time code
- create account
- forgot password
- Google (needs client ids)

Sessions survive reloads through a secure cookie. The old browser-only sign-in, with its backdoors, is removed. Bookings, documents and the car list still use the browser for now (WEB-02). Tested end to end: T-14.

## In one line

This is the original website, moved into its own folder with no changes. It runs and builds. It is **not yet connected to the central API**: accounts, bookings and the car list live in each visitor's own browser.

## Stack

React 19, Vite 6, TypeScript, Tailwind (loaded from a CDN at runtime), lucide icons, `@google/genai` (called directly from the browser), `socket.io-client` (to the legacy server on port 5000). Navigation is held in React state, not URLs, so pages can't be bookmarked or deep-linked.

## Run

```sh
cd PARADISE-WEB
npm install
npm run dev       # http://localhost:3000
npm run build     # → dist/
```

Optional live-update socket: `cd legacy/prototype-server && npm install && npm start` (port 5000).

## What works (verified 20 Nov 2026 in headless Chrome; TESTING_LOG T-05, T-06)

| Area | Result |
|---|---|
| Home page renders (desktop 1440 px, phone 390 px, tablet 820 px) | ✅ |
| Navigation: Home, Fleet (car list), Studio, Sign in | ✅ |
| Sign-in form refuses an unknown account ("USER NOT FOUND") | ✅ |
| Registration form creates an account and signs in | ✅, but stored only in that browser |
| Phone menu opens | ✅ (layout bug BUG-014) |
| No JavaScript exceptions during the run | ✅ |
| Production build | ✅ (698 kB bundle, size warning) |

## Not verified

- Car details → booking flow, dashboard, admin page, Creative Studio generation, AI assistant replies. The assistant and Studio call Gemini from the browser and no key is configured locally, so they cannot work here.
- Behaviour in Safari and Firefox.

## Known issues (details in DEVELOPMENT-LOGS/BUG_LOG.md)

| Bug | Issue |
|---|---|
| BUG-013 | 39 px sideways scroll at tablet width (820 px), caused by a full-screen overlay and decorative blobs |
| BUG-014 | Phone menu panel overlaps the header and part of it is off-screen |
| BUG-015 | One hot-linked car photo returns 403 |
| BUG-016 | **Security.** `vite.config.ts` copies `GEMINI_API_KEY` into the browser bundle; any build made with a key publishes it |
| BUG-017 | Data is per-browser (IndexedDB): staff cannot see customer bookings, and there are no real payments |
| — | Tailwind CDN warning in the console; no favicon |

## Next steps (see TASK_TRACKER)

1. **WEB-03:** stop shipping the Gemini key. Route assistant calls through the API's `/v1/assistant`, and revoke the old key.
2. **WEB-02:** switch data to the central API:
   - auth: OTP and password
   - `/v1/vehicles`, `/v1/home`, availability, quotes
   - bookings, documents, Razorpay payment
3. **WEB-04 – WEB-07:** layout bugs, images, Tailwind build.

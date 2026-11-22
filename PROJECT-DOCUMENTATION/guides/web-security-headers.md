# Website and admin panel: production security setup

Written 22 Nov 2026 after the security audit (BUG_LOG BUG-039 to BUG-043, TESTING_LOG T-56 to T-58). The development servers already send the basic headers (`PARADISE-WEB/vite.config.ts`). In production, the web host (for example nginx or Caddy on the VPS) must send all of the headers below.

## 1. Three separate hosts

| What | Example | Why |
|---|---|---|
| Customer website | `https://paradisecarrental.in` | Public pages, customer sign-in. |
| Admin panel | `https://admin.paradisecarrental.in` | Staff only. A separate origin, so nothing running on the customer site can reach a staff session. |
| API | `https://api.paradisecarrental.in` | Paradise API. |

API environment (`backend/.env` on the server):

```
NODE_ENV=production
HOST=127.0.0.1            # behind the reverse proxy
CORS_ORIGINS=https://paradisecarrental.in,https://admin.paradisecarrental.in
ADMIN_ORIGINS=https://admin.paradisecarrental.in
# DEV_SIGN_IN must not be set (the API refuses to start with it in production)
```

Website build: `VITE_ADMIN_URL=https://admin.paradisecarrental.in/`, so "Owner or staff? Sign in here" opens the admin host.

## 2. Headers for both hosts

```
Strict-Transport-Security: max-age=31536000; includeSubDomains
X-Frame-Options: DENY
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), geolocation=(), microphone=(self), payment=()
Cross-Origin-Opener-Policy: same-origin-allow-popups
```

## 3. Content-Security-Policy

**Customer website.** The site still loads Tailwind from its CDN and the Google sign-in script. Replace `<API>` with the API origin.

```
default-src 'self';
script-src 'self' https://cdn.tailwindcss.com https://accounts.google.com/gsi/client;
style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style;
font-src https://fonts.gstatic.com;
img-src 'self' data: blob: <API> https://lh3.googleusercontent.com https://images.91wheels.com https://imgd.aeplcdn.com https://www.transparenttextures.com;
media-src 'self';
connect-src 'self' <API> https://accounts.google.com/gsi/;
frame-src https://accounts.google.com/gsi/;
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

Next step: build Tailwind at build time instead of using the CDN script. That removes `https://cdn.tailwindcss.com` and `'unsafe-inline'`.

**Admin panel.** Move the small inline theme script in `admin/index.html` into a file first, or allow it by its hash.

```
default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com;
img-src 'self' data: blob: <API> https://tiles.openfreemap.org; connect-src 'self' <API> https://tiles.openfreemap.org;
worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

`tiles.openfreemap.org` and `worker-src` are for **Live fleet tracking** (GPS-01): map style, tiles, fonts and sprites come from OpenFreeMap, and the map draws in a web worker bundled with the site. The GPS vendor is never contacted from the browser; positions come only from `<API>`.

## 4. Checks before going live

- `curl -sI https://admin.…` shows every header above.
- `https://api.…/v1/config` has no `devSignIn` and `demoPayments: false`.
- A sign-in code request returns no `devCode`.
- Staff sign-in from the customer site's origin gets 403 `ADMIN_ORIGIN_ONLY`.
- The Android build uses `APP_ENV=production` and `EXPO_PUBLIC_API_URL=https://api.…`.
- The APK is signed with the private upload key; Play App Signing is recommended.

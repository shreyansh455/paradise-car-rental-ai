# Security

How the Paradise platform (API in `backend/`, Android/iOS app in `PARADISE-ANDROID/`) protects accounts, money and identity documents. Each control below is implemented and, where noted, covered by an automated test.

## Accounts and sessions

| Control | Implementation | Test |
|---|---|---|
| Passwords never stored in plain text | scrypt (N=2¹⁵, r=8, p=1, 16-byte salt), constant-time comparison; equal timing for unknown accounts | `auth.test.ts` checks the stored hash |
| Short-lived access tokens | HS256 JWT, 15 minutes, issuer/audience checked; session looked up on every request, so revocation is immediate | `auth.test.ts` tampered/missing tokens |
| Refresh-token rotation | Opaque 256-bit token, stored only as SHA-256; every refresh issues a new one and retires the old | `auth.test.ts` |
| Theft detection | Re-use of a retired refresh token (outside a 20 s race window) revokes the whole session family | `auth.test.ts` reuse test |
| Sign out | Per device (`/auth/logout`) and everywhere (`/auth/logout-all`); password change/reset signs out other devices | `auth.test.ts` |
| Role-based access | Roles `CUSTOMER`, `STAFF` (with explicit permissions), `ADMIN`; every staff endpoint checks a permission; role read from the database on each request | `auth.test.ts`, `bookings.test.ts` |
| Token storage on the phone | Refresh token in Android Keystore / iOS Keychain via SecureStore (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`); access token in memory only; nothing in AsyncStorage | code review |
| Optional biometric lock | Fingerprint/face/PIN on cold start and after 5 minutes in the background | manual |
| Account deletion | Erases profile, documents (files deleted), devices, notifications; ends sessions. Paid booking records are kept for tax law | `auth.test.ts` |

## OTP abuse protection

- Six-digit codes from a CSPRNG, stored as HMAC-SHA256 with a server pepper, valid 5 minutes, single use.
- Five wrong attempts kill a code; 60-second resend cooldown; at most 5 codes per number per hour and 20 per network per hour; 30 verification attempts per network per 10 minutes. Limits are stored in PostgreSQL so they hold across API instances.
- Password-reset and email-login codes are only sent to existing accounts, but the response is identical either way (no account enumeration).
- Registration requires proving ownership of the phone number with a code.
- In development, codes print to the console. `config.ts` refuses to start production with the console providers.

## Payments (Razorpay)

- Orders are created on the server for the amount the server calculated. The client never sends a price.
- Checkout results are accepted only with a valid HMAC signature, and the payment is then **fetched from Razorpay** and its order id, amount and currency compared before a booking is confirmed. Authorised payments are captured server-side.
- Webhooks are verified against the raw body with the webhook secret, processed once per event id, and re-read from Razorpay rather than trusting the webhook body.
- Late or duplicate payments that cannot be honoured are refunded automatically.
- Secret keys exist only in the API environment. The app receives the public key id only.
- Tests: `payments.test.ts` (forged signature, wrong amount, webhook signature and idempotency, failed payment, late payment, refunds).

## Identity documents (driving licence, Aadhaar)

- Photos are re-encoded on the phone before upload (resized JPEG), which strips EXIF metadata such as GPS location.
- The server checks the real file type from magic bytes (JPEG/PNG/WebP only) and size (5 MB).
- Files are encrypted with AES-256-GCM before reaching disk, stored under random ids outside any web root; the database holds only metadata and a SHA-256.
- Only staff with `documents:view` can fetch a document; the response is `no-store`; every view is written to the audit log. The staff app does not cache document images.
- Customers are told they may mask the first 8 Aadhaar digits. **Legal review is still required** before launch (see OPERATIONS.md).

## API hardening

- Input validation with zod on every endpoint; unknown fields are dropped. Body limit 100 KB (uploads 5 MB).
- Security headers (helmet, strict CSP for API responses), CORS allow-list for browsers only.
- Per-IP token bucket for general traffic plus stricter durable limits on sensitive actions.
- Errors returned to clients never include stack traces or SQL; each has a request id for support.
- The structured logger redacts phones, emails, addresses, codes, tokens, signatures and file contents.
- All SQL uses parameters. Dynamic column names are whitelisted.

## Inventory integrity

- A PostgreSQL exclusion constraint (`allocations_no_overlap`) makes overlapping live bookings for one car impossible, whatever the client or code path. Covered by a test that fires 30 simultaneous requests and asserts exactly one booking is created.
- Status changes use compare-and-set, so two staff members cannot act on the same booking at once.
- Every booking, allocation, payment, refund, document view and settings change is in the append-only `audit_log`.

## Production checklist

- [ ] Serve the API only over HTTPS; build the app with an `https://` `EXPO_PUBLIC_API_URL` (cleartext is then disabled automatically).
- [ ] Generate new `JWT_SECRET`, `OTP_PEPPER`, `DOCUMENT_ENCRYPTION_KEY` and keep them in a secret manager. Back up the encryption key separately from the data.
- [ ] Use a dedicated database user without superuser rights; enable TLS (`DATABASE_SSL=true`).
- [ ] Put `DOCUMENT_STORAGE_DIR` on an encrypted, backed-up volume (or move to S3-compatible storage; see `src/integrations/storage.ts`).
- [ ] Enable point-in-time recovery and daily backups; test a restore.
- [ ] Error monitoring (e.g. Sentry) for the API and the app.
- [ ] Rotate the Gemini key that the old website bundled into its JavaScript.
- [ ] Remove `BOOTSTRAP_ADMIN_*` after creating the first admin; give staff individual accounts with only the permissions they need.

## Website sessions and Google sign-in (added 21 Nov 2026)

- **Website tokens:** the access token is held in memory only. The refresh token is an `HttpOnly; SameSite=Strict; Path=/v1/auth` cookie (`Secure` in production). The API honours it only when the request also carries `X-Paradise-Client: web`, which needs a CORS preflight that only allow-listed origins pass. Tested in `test/signin.test.ts` and in the browser (`PARADISE-WEB/e2e`: no token is readable by page scripts).
- **Google ID tokens:** the signature is checked against Google's published keys, and issuer, audience (our client ids) and expiry are enforced. Unverified Google emails are refused.
- **Account linking:** Google links only to accounts whose email was already verified; otherwise the owner must sign in and connect Google from the profile. One Google account maps to at most one Paradise account.
- **Removed:** the old website's browser-only sign-in, which had a universal password and admin-by-email (BUG-021, BUG-022).

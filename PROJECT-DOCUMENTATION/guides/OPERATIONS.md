# Operations: credentials, business settings, launch tasks

## External accounts and credentials needed

| Service | What it enables | What to provide | Where it goes |
|---|---|---|---|
| **MSG91** (or another Indian SMS provider) | Real OTP SMS | Auth key; a **DLT-registered** OTP template id (TRAI DLT registration takes days to weeks, so start early) | `backend/.env`: `SMS_PROVIDER=msg91`, `MSG91_AUTH_KEY`, `MSG91_OTP_TEMPLATE_ID`, `MSG91_OTP_VARIABLE` |
| **Resend** (or other email API) | Email login codes and password reset | API key, verified sending domain | `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` |
| **Razorpay** | UPI, cards, net banking, refunds | Key id, key secret, webhook secret (activated account with KYC) | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`; webhook URL `https://<api>/v1/payments/webhook` |
| **Google Cloud (OAuth)** | "Continue with Google" on the website and app | OAuth client ids: a **Web** client (authorised JavaScript origins = your website URLs, e.g. `https://paradise.in`, `http://localhost:3000`) and an **Android** client (package `com.paradise.carrental` + the SHA-1 of your signing key). Consent screen: app name, logo, privacy policy URL | `backend/.env`: `GOOGLE_WEB_CLIENT_ID`, `GOOGLE_ANDROID_CLIENT_ID` (public ids, not secrets) |
| **Firebase** | Push notifications | Service account JSON (API); `google-services.json` (app) | `FCM_SERVICE_ACCOUNT_JSON`; `PARADISE-ANDROID/google-services.json` |
| **Google Gemini** | AI customer assistant | API key (create a new one: the old website exposed its key) | `GEMINI_API_KEY` |
| **Hosting** | Running the API and database in production | A server or container platform in an Indian region, managed PostgreSQL 15+, HTTPS domain | — |
| **Google Play Console** | Publishing | Developer account (an organisation account avoids the 12-tester, 14-day closed-test rule for new personal accounts) | — |

Without these, the related feature is switched off cleanly: the app explains that online payment or the assistant is not available yet, and the in-app notification inbox replaces push.

## Business settings (admins can change at runtime)

Defaults are in `backend/src/lib/settings.ts`. Change them with `PUT /v1/staff/settings` (permission `pricing:manage`); every change is audited.

| Setting | Default | Confirm with |
|---|---|---|
| GST on rental | 18% | Your chartered accountant: rental of motor vehicles without operator may attract a different rate; the SAC code and GSTIN must be set for tax invoices |
| Staff review window | 120 min | Operations: staff availability. Requests made out of hours expire if not reviewed |
| Payment window after approval | 120 min | Operations |
| Turnaround buffer between rentals | 120 min | Operations: cleaning and inspection time |
| Minimum notice before pickup | 120 min | Operations |
| Free cancellation | ≥ 24 h before pickup; later: 50% of rental + GST refunded, deposit always refunded | Business / legal |
| Aadhaar required | Yes (masked accepted) | **Legal advice**: the Aadhaar Act restricts collecting and storing Aadhaar; DigiLocker-based verification through a licensed KYC provider is safer |
| Weekend (Fri–Sun) | +10% | Business |
| Early booking (14+ days ahead) | −5% | Business |
| Last minute (< 24 h) | +8% | Business |
| Trip length 3+ / 7+ days | −5% / −10% | Business |
| Price floor / ceiling (when a car has none) | 85% / 140% of base | Business |
| Demand factor bounds | 0.90–1.20, active only once the model passes evaluation | — |

Festival and holiday pricing: add date ranges with `POST /v1/staff/pricing-events` (e.g. Diwali week ×1.15). Offers on the app's home screen are generated from these rules automatically, so advertised discounts always match what is charged.

## Fleet

The database starts with the website's 14 cars and prices, one physical unit each. Add more units of a model with `POST /v1/staff/vehicles/:id/units` (registration number optional), block a car for servicing with `POST /v1/staff/units/:id/blocks`. **Replace the car photos** (currently hot-linked from third-party sites) with your own before launch.

## Admin accounts: setup, sign-in, recovery

There is no public admin sign-up. Admin accounts are made on the server, by someone with shell and database access, with the setup command in `backend/`:

| Task | Command |
|---|---|
| Create the first Super Admin | `npm run admin -- create --email owner@yourdomain.in --name "Owner" --out ~/paradise-admin.txt` |
| Forgotten password (new temporary password) | `npm run admin -- reset-password --id owner@yourdomain.in --out ~/paradise-admin-reset.txt` |
| Unlock after too many wrong passwords | `npm run admin -- unlock --id owner@yourdomain.in` |
| List staff and admin accounts | `npm run admin -- list` |

- **Temporary password:** `create` and `reset-password` generate a strong random temporary password and write it, once, to the `--out` file. The file is new and readable only by you (mode 600); an existing file is never overwritten. Without `--out` the password is printed only in an interactive terminal, never into a pipe or log.
- **First sign-in:** sign in with the login ID and temporary password. The app and the web admin then ask for a new password (at least 12 characters, upper- and lower-case letters and a number). Nothing else works until it is changed. Then **delete the file**.
- **Where to sign in:**
  - **Android app:** on the sign-in screen, press and hold the PARADISE name for about a second, then sign in as staff.
  - **Website:** `<website address>/admin/` (on this computer: http://localhost:3000/admin/).
- **Recovery:**
  - A **reset** also signs the account out on every device.
  - A **lock** clears by itself (15 min, then 1 h, then 24 h for repeated failures), or immediately with `unlock`.
  - If the server itself is lost, restore the database backup. Admin passwords are only stored as Argon2id hashes, so they cannot be read back from a backup, only reset.
- **After the first admin exists:** remove `BOOTSTRAP_ADMIN_PASSWORD` from the server's `.env`. The setup command replaces it.

## Running in production

- API: `cd backend && npm ci && npm start` (Node 24.7+, for built-in Argon2id). Migrations run automatically on start. Run several instances behind a load balancer if needed; scheduled jobs use a database lock so only one runs them.
- Pricing service (optional): `cd services/pricing && pip install -r requirements.txt && uvicorn app:app --host 127.0.0.1 --port 8100`; run `python train.py` weekly; set `PRICING_SERVICE_URL`.
- Backups: daily PostgreSQL backups with point-in-time recovery, plus the document storage volume and the `DOCUMENT_ENCRYPTION_KEY` (stored separately).
- Monitoring: `/health` for uptime checks; add Sentry for errors.

## Legal and compliance before launch

- Privacy policy and terms covering the DPDP Act 2023 (consent, purpose, retention, deletion, grievance officer).
- Aadhaar handling approach (above). Document retention period after a rental ends.
- GST invoice format (GSTIN, SAC code, place of supply).
- Google Play Data safety form: phone, email, name, address, photos (ID documents), financial info (payment status), device ids.

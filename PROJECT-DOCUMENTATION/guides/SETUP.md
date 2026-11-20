# Setup and running

Requirements: Node.js 22.18+ (tested on 24), PostgreSQL 15+ (tested on 17), Java 17–21 and the Android SDK for Android builds, Python 3.11+ for the optional pricing service.

## 1. Database

```sh
brew install postgresql@17 && brew services start postgresql@17   # or any PostgreSQL 15+
psql -d postgres -c "CREATE ROLE paradise LOGIN PASSWORD 'choose-a-password';"
psql -d postgres -c "CREATE DATABASE paradise_dev OWNER paradise;"
psql -d paradise_dev -c "CREATE EXTENSION IF NOT EXISTS btree_gist; CREATE EXTENSION IF NOT EXISTS citext;"
```

(Managed databases usually allow `btree_gist` and `citext`; on PostgreSQL 13+ the database owner can create them.)

## 2. API (`backend/`)

```sh
cd backend
cp .env.example .env          # fill DATABASE_URL and generate the three secrets (commands are in the file)
npm install
npm run seed                  # migrates, loads cities and the 14-car fleet; creates an admin if BOOTSTRAP_ADMIN_* is set
npm run dev                   # http://localhost:4000, /health returns {"ok":true}
```

In development, OTP codes are printed in this terminal as `[DEV ONLY] SMS code for +91…`.

## 3. Android app (`PARADISE-ANDROID/`)

The app uses native modules (Razorpay, secure storage, biometrics), so it runs as a development build or an APK, not in Expo Go.

```sh
cd PARADISE-ANDROID
npm install
# Phone on the same Wi-Fi as the API:   EXPO_PUBLIC_API_URL=http://<computer LAN IP>:4000
# Android emulator:                    EXPO_PUBLIC_API_URL=http://10.0.2.2:4000
EXPO_PUBLIC_API_URL=http://10.0.2.2:4000 npx expo run:android      # builds, installs and starts with live reload
```

### Build an installable APK

```sh
cd PARADISE-ANDROID
EXPO_PUBLIC_API_URL=https://api.yourdomain.in npx expo prebuild --platform android --clean
cd android && ./gradlew assembleRelease
# → android/app/build/outputs/apk/release/app-release.apk
```

The generated `android/` folder is not committed (Expo regenerates it from `app.config.ts`).

**Signing.** Without extra setup the release APK is signed with the debug key, which is fine for testing but cannot be published. For Google Play, either build with EAS (`npx eas-cli@latest build -p android`, which manages the upload key) or create an upload keystore and configure release signing. Google Play requires an App Bundle: `./gradlew bundleRelease`.

### Push notifications

Create a Firebase project, add an Android app with package `com.paradise.carrental`, place `google-services.json` in `PARADISE-ANDROID/` and rebuild. Put the service-account JSON in the API's `FCM_SERVICE_ACCOUNT_JSON`.

## 4. Pricing service (optional, `services/pricing/`)

```sh
cd services/pricing
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
DATABASE_URL=postgres://… .venv/bin/python train.py      # evaluates the model on real history
.venv/bin/uvicorn app:app --host 127.0.0.1 --port 8100   # then set PRICING_SERVICE_URL=http://127.0.0.1:8100 in backend/.env
```

The model switches itself on only after 180+ days and 300+ confirmed bookings of real history and only if it beats a seasonal baseline. Until then the API prices with its published rules.

## 5. Website (`PARADISE-WEB/`)

```sh
cd PARADISE-WEB
npm install
npm run dev                   # http://localhost:3000
npm run build                 # → PARADISE-WEB/dist
```

The website is unchanged apart from its location and still keeps its data in the browser (IndexedDB). Moving it onto the central API is tracked as WEB-02 in [../TASK_TRACKER.md](../TASK_TRACKER.md); the API already supports it (CORS allow-list, the same endpoints the app uses).

Its live-update socket expects the old prototype server on port 5000. That server now lives in `legacy/prototype-server/` with its own dependencies:

```sh
cd legacy/prototype-server && npm install && npm start   # needs MongoDB for its data features; superseded by backend/
```

## Tests

See [TESTING.md](TESTING.md).

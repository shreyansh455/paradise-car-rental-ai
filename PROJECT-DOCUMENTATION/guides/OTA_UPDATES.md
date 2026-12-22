# Paradise Car Rental — Over-The-Air (OTA) App Updates Guide

## 1. Architecture Selected

`PARADISE-ANDROID/` uses **Expo SDK 58 (`~58.0.26`) + React Native `0.88.1` + Expo Router** with a prebuilt `android/` directory.

Therefore, **Expo Updates (`expo-updates@58.0.24`) + EAS Update** is the native, secure, production-supported OTA solution for this repository.

- **Runtime compatibility:** `runtimeVersion: { policy: 'appVersion' }` in `PARADISE-ANDROID/app.config.ts` (currently `"1.0.0"`).
- **Channels:** `development`, `staging`, `production` (defined in `PARADISE-ANDROID/eas.json`).
- **Safety:** JS `UpdateManagerHost` (`PARADISE-ANDROID/src/lib/updates.tsx`) checks on startup (3s delay), foreground resume (10 min throttle), and every 30 min; downloads silently; **never interrupts active booking, payment, or vehicle handover screens**; applies on next restart or explicit tap; preserves `SecureStore` sessions and cached data. Native crash recovery rollback stays enabled (`checkAutomatically: 'ON_ERROR_RECOVERY'`).
- **Credentials:** No EAS tokens or signing keys live in app code or PostgreSQL.

## 2. One-Time Bootstrap Setup (Required Before First Live OTA)

> **Important honesty note:** Adding `expo-updates` is a **native dependency change**, and live OTA delivery requires linking an Expo project ID. Currently `EAS_PROJECT_ID` is not set, so `Updates.isEnabled` stays safely `false` until you complete these 3 one-time steps:

```sh
cd PARADISE-ANDROID

# 1. Log in to your Expo account (free tier works for testing)
npx eas-cli login

# 2. Link this app to an EAS project (prints your real Project ID UUID)
npx eas-cli init

# 3. Export the Project ID and run npx expo prebuild --platform android so AndroidManifest.xml enables expo-updates
EAS_PROJECT_ID="<your-eas-project-id>" npx expo prebuild --platform android --no-install
```

Then build **one** bootstrap APK containing `expo-updates` (local Gradle or EAS Build):

```sh
cd PARADISE-ANDROID/android
env JAVA_HOME=/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home \
    ANDROID_HOME=/Users/shreyanshchoudhary1234gmail.com/Library/Android/sdk \
    APP_ENV=staging \
    EXPO_PUBLIC_UPDATE_CHANNEL=staging \
    EAS_PROJECT_ID="<your-eas-project-id>" \
    EXPO_PUBLIC_API_URL=https://paradise-api-d9st.onrender.com \
    ./gradlew assembleRelease --max-workers=2
```

(Or for production APK: use `APP_ENV=production EXPO_PUBLIC_UPDATE_CHANNEL=production`.)

Install that bootstrap APK on your test device. From that point onward, compatible JS/asset updates deliver over-the-air with **no APK reinstall**.

## 3. OTA Update vs New APK Matrix

| Change Type | Delivery |
|---|---|
| UI/design improvements, colours, spacing, layouts | **OTA** (`eas update`) |
| Button labels, Hindi/Hinglish/English copy, screen text | **OTA** |
| Booking, Admin Panel, Dashboard, Coupon, Handover JS/TS changes | **OTA** |
| Bug fixes in TypeScript/React Native code, hooks, state, API calls | **OTA** |
| Bundled JS images, icons, non-native JSON/assets | **OTA** |
| New native modules / npm packages with Android native code | **New APK/AAB** (bump `version`!) |
| Kotlin / Java / Gradle / `AndroidManifest.xml` changes | **New APK/AAB** (bump `version`!) |
| Android permissions (camera, mic, location, etc.) | **New APK/AAB** (bump `version`!) |
| Changing signing keystore, `app.config.ts` plugins, or Expo SDK | **New APK/AAB** (bump `version`!) |

## 4. Standard Deployment Workflow (Never Skip Staging)

1. **Make your compatible JS/UI/asset change** in `PARADISE-ANDROID/src/`.
2. **Verify locally (required before publishing):**
   ```sh
   cd PARADISE-ANDROID
   npx tsc --noEmit
   npx expo lint
   TZ=America/Los_Angeles npx jest
   ```
3. **Publish to `staging` first:**
   ```sh
   # IMPORTANT: eas update does NOT read env vars from eas.json build profiles — always pass API URL & channel (or use `npm run ota:staging -- --message "..."`).
   APP_ENV=staging EXPO_PUBLIC_UPDATE_CHANNEL=staging EXPO_PUBLIC_API_URL=https://paradise-api-d9st.onrender.com \
     npx eas-cli update --branch staging --platform android --message "Describe the change"
   ```
4. **Verify on an installed staging Android APK:**
   - Open the app → wait ~5–15 seconds → close & reopen (or tap **Restart** on the subtle **Update ready** banner).
   - Check **Admin → More → App Updates** to verify `Bundle source: OTA update` and the new `Current update ID`.
   - Confirm active booking/payment/handover flows are never interrupted.
5. **Promote/publish approved update to `production` (with optional rollout percentage):**
   ```sh
   # Full rollout (or `npm run ota:production -- --message "Approved: ..."`)
   APP_ENV=production EXPO_PUBLIC_UPDATE_CHANNEL=production EXPO_PUBLIC_API_URL=https://paradise-api-d9st.onrender.com \
     npx eas-cli update --branch production --platform android --message "Approved: describe the change"

   # Staged rollout (example: 25% of devices first)
   APP_ENV=production EXPO_PUBLIC_UPDATE_CHANNEL=production EXPO_PUBLIC_API_URL=https://paradise-api-d9st.onrender.com \
     npx eas-cli update --branch production --platform android --rollout-percentage 25 --message "Staged rollout"
   ```
6. **(Optional) Record release notes for Super Admins** via `POST /v1/staff/app-updates` (ADMIN only) so the in-app **App Updates** screen shows release notes and history.

## 5. Rollback Procedure

```sh
# List recent updates on production
npx eas-cli update:list --branch production

# Roll back immediately to the previous working update or embedded APK bundle
npx eas-cli update:rollback --branch production
```

Then optionally mark the release as `ROLLED_BACK` inside **Admin → More → App Updates** with a reason for your permanent audit log.

## 6. Known Limitations of Expo Updates / EAS Update

- Cannot modify native Android code, permissions, native SDKs, `AndroidManifest.xml`, or signing keys.
- Requires one bootstrap APK build **after** installing `expo-updates` and linking `EAS_PROJECT_ID`.
- Devices must run an APK whose `runtimeVersion` matches the published update (`policy: 'appVersion'`).
- Free-tier EAS Update has monthly active user (MAU) and bandwidth quotas (check Expo pricing before large customer rollouts).
- End-to-end live download/install/rollback **cannot be verified until `eas init` is completed and tested on an installed physical Android APK**.

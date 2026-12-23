# Voice Shortcuts Architecture — Google Assistant & Apple Siri

> **Honest status note:** Native OS voice shortcuts (Google Assistant App Actions XML and Apple Siri / App Intents Swift extensions) are **NOT active yet** on the installed staging APK or an iOS build. They require native project files, manifest/entitlement declarations, and a new native binary (APK / iOS build). **Expo EAS OTA updates alone cannot deliver native App Actions or Siri Intents.**

## Currently Available (JS / Deep-Link Layer — OTA-Compatible)

- Expo Router deep-link scheme `paradise://` is already configured in [`PARADISE-ANDROID/app.config.ts`](../../PARADISE-ANDROID/app.config.ts).
- Safe route targets protected by `AdminLayout` authentication and RBAC guards:
  - `paradise://admin/assistant` — Opens Paradise Intelligence (redirects unauthenticated users and customers back to `/(tabs)` without exposing fleet data).
  - `paradise://admin/(tabs)/bookings` — Opens the Admin bookings queue.
  - `paradise://admin/(tabs)/fleet` — Opens the fleet overview.

## Security Rules (Mandatory for Both Platforms)

1. **Authenticated session required:** Voice shortcuts must only open the app route and verify the existing signed-in `ADMIN`/`STAFF` session (JWT + OTP two-step auth). Never bypass login, OTP, or RBAC.
2. **Locked-device protection:** Never return booking amounts, customer phone numbers, driving licenses, or fleet details over a locked screen. Safe shortcuts only launch the in-app authenticated screen.
3. **In-app confirmation for mutations:** Voice commands from Google Assistant or Siri must never directly delete records, approve refunds, cancel bookings, or execute bulk price changes without an explicit in-app confirmation tap inside Paradise.

## Android — Google Assistant / App Shortcuts Roadmap (Requires New APK)

When ready for a native build (`runtimeVersion` bump from `1.0.0` to `1.1.0`):

1. Add an Expo config plugin generating `res/xml/shortcuts.xml` with:
   - Static shortcut: **Open Paradise Assistant** → `paradise://admin/assistant`
   - Static shortcut: **Today's Bookings** → `paradise://admin/(tabs)/bookings`
   - Static shortcut: **Available Cars** → `paradise://admin/(tabs)/fleet`
2. Add `<meta-data android:name="android.app.shortcuts" android:resource="@xml/shortcuts" />` on `MainActivity`.
3. Optionally declare Google App Actions `capabilities` (`actions.intent.OPEN_APP_FEATURE`) mapped to those deep links.
4. Rebuild a native Android APK/AAB with `eas build --platform android`.
5. Test on a physical Android device with both signed-in and signed-out states, plus locked-screen verification.

## Apple iOS — Siri Shortcuts / App Intents Roadmap (Future iOS App)

When preparing the iOS native target (requires Xcode + Apple Developer signing):

1. Add a Swift `AppIntents` target implementing safe, read-only launcher intents:
   - `OpenParadiseAssistantIntent` (`openAppWhenRun = true`) — Opens `paradise://admin/assistant`.
   - `ShowTodaysBookingsIntent` (`openAppWhenRun = true`) — Opens `paradise://admin/(tabs)/bookings`.
   - `CheckVehicleAvailabilityIntent` (`openAppWhenRun = true`) — Opens `paradise://admin/(tabs)/fleet`.
2. Register suggested phrases via `AppShortcutsProvider`:
   - `"Open Paradise Assistant"`
   - `"Show today's bookings in Paradise"`
   - `"Check available cars in Paradise"`
3. Keep `authenticationPolicy = .requiresUnlockedDevice` on every intent. Do not return PII or revenue figures in Siri dialog snippets while the device is locked.
4. Test on a physical iPhone (iOS 16+) for both authenticated and unauthenticated states.

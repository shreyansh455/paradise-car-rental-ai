# iOS release plan

The app in `PARADISE-ANDROID/` is a single React Native (Expo SDK 58) codebase. Every screen, the API client, sessions, booking flow, payments and notifications are shared. There is no Android-only business logic: prices, availability, booking rules and permissions all live in the API.

## Already iOS-ready

- `app.config.ts` sets `ios.bundleIdentifier = com.paradise.carrental`, camera/photo/Face ID usage strings, and the UPI app schemes Razorpay needs (`LSApplicationQueriesSchemes`).
- SecureStore uses the iOS Keychain (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`); biometric lock uses Face ID / Touch ID.
- The date pickers have an iOS inline sheet; everything else uses cross-platform components.
- Push: the API sends through FCM, which delivers to iOS once an APNs key is uploaded to the Firebase project. The app registers the native device token on both platforms.
- Account deletion is in the app (required by App Store guideline 5.1.1(v)).
- Car rental is a physical service used outside the app, so Razorpay is allowed instead of Apple in-app purchase.
- `users.apple_sub` is reserved for Sign in with Apple.

## Steps to ship on iOS

1. Apple Developer Program membership (organisation account recommended).
2. Firebase: add an iOS app with bundle id `com.paradise.carrental`, download `GoogleService-Info.plist` into `PARADISE-ANDROID/`, upload an APNs key in Firebase Cloud Messaging settings. Add `ios.googleServicesFile` in `app.config.ts` (same pattern as Android).
3. Build on a Mac with Xcode, or in the cloud with EAS: `npx eas-cli@latest build -p ios`.
4. Test on devices via TestFlight: OTP autofill, Razorpay UPI hand-off, Face ID lock, push, document photos.
5. App Store Connect: privacy nutrition labels (contact info, identifiers, financial info, photos), screenshots, review notes with a test account.

## Sign in with Apple

Required only if the app adds other third-party logins (Google, Facebook). Phone OTP and email/password accounts do not trigger the requirement. If added later: `expo-apple-authentication` in the app, and an API endpoint that verifies Apple's identity token and links `apple_sub`.

## Platform differences to check

- Android-specific UI: the notification channel, the hardware back button and the date picker dialogs. iOS-specific: the inline picker sheet and the swipe-back gesture (enabled by the native stack).
- Status bar and safe areas follow the system on both platforms.
- Universal links (`https://` deep links) need an `apple-app-site-association` file on your domain; the `paradise://` scheme works without it.

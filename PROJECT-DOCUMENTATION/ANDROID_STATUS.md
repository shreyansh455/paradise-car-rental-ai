# Android status: `PARADISE-ANDROID/`

Last updated: 20 Nov 2026, session S-05.

## In one line

The full customer and staff app is written and passes every static check and unit test. The release APK is being built now. **It has not yet been run on an emulator or a phone**, so no screen is marked done until it has.

## Stack

| Area | Choice |
|---|---|
| Framework | Expo SDK 58 (React Native 0.88, React 19.3), TypeScript 6 strict |
| Navigation | Expo Router with typed routes |
| Data | TanStack Query: the catalogue is cached for offline viewing; personal data is never cached |
| State | zustand |
| Security | Secure storage for the refresh token, biometrics |
| Device features | expo-notifications (FCM), image picker with EXIF stripping |
| Payments | `react-native-razorpay` |

- Package id: `com.paradise.carrental`; deep-link scheme `paradise://`.
- The iOS bundle id is the same; see `guides/IOS.md`.

## Run

```sh
cd PARADISE-ANDROID
npm install
EXPO_PUBLIC_API_URL=http://10.0.2.2:4000 npx expo run:android      # emulator, with live reload
```

Build an APK:

```sh
EXPO_PUBLIC_API_URL=<api url> npx expo prebuild --platform android --clean
cd android && ./gradlew assembleRelease
```

The APK lands in `android/app/build/outputs/apk/release/app-release.apk`.

## Screens and flows (all 🟡 built, not verified on a device)

| Area | Screens |
|---|---|
| Start | Splash and session restore, onboarding, biometric lock |
| Sign-in | Phone OTP; email + password; register (needs a verified phone); forgot password; complete profile |
| Home | City picker, search, featured, popular, recommended, offers (generated from real pricing rules), recently viewed |
| Explore | Filters (type, fuel, transmission, seats, max price, available only), sorting, paging |
| Vehicle | Gallery, specs, two-month availability calendar, live quote |
| Booking | Pickup and return date/time (India time), price breakdown (rent, GST, deposit), documents check, terms, submit for staff review |
| Booking detail | Status timeline, countdowns, pay (unlocked only after staff approval), cancel with a refund preview, receipt PDF, refunds |
| Account | Documents (DL front/back, Aadhaar), payments history, notifications, favourites, support tickets, profile edit, change password, settings (theme, biometrics), sign out of all devices, delete account |
| Assistant | Chat (English / Hindi / Hinglish) using live API data |
| Staff (by permission) | Booking queue, document review, approve / reject / start / complete / cancel, walk-in and phone bookings |

## Verified

| Check | Result | Log |
|---|---|---|
| TypeScript strict (with typed routes) | ✅ 0 errors | T-08 |
| `expo lint` (with React Compiler rules) | ✅ 0 problems | T-08 |
| Unit tests: money, India-time maths, API client refresh/errors | ✅ 12/12 | T-08 |
| `expo-doctor` | ✅ 20/20 | T-08 |
| Android JS bundle (Hermes) | ✅ 4.7 MB | T-03 |
| Release APK | ✅ built, 57 MB, debug-signed | T-11b |
| Runs on emulator / phone | ⬜ not yet | — |

## Needs credentials before it can be tested

| Feature | Needs |
|---|---|
| Real OTP SMS | MSG91 |
| Push notifications | Firebase |
| Payments | Razorpay keys |
| Assistant | Gemini key |
| Publishing | Upload key / Play Console |

Until then:
- Development OTP codes print in the API terminal.
- Payment shows "online payment not available yet".
- Notifications appear in the in-app inbox.

## Known limitations

- The current APK build points at `http://192.168.29.153:4000`, this Mac's network address, over plain HTTP. That suits local testing only. Production needs an HTTPS API address and a fresh build.
- The release APK is signed with the debug key, so it can be installed for testing but not published.
- There are no end-to-end UI tests yet (AND-04).

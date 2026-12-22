/// <reference types="node" />
import fs from 'node:fs';
import path from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Build-time configuration.
 *
 * EXPO_PUBLIC_API_URL  Base URL of the Paradise API. Production builds must use https://.
 *                      Defaults to the Android emulator's alias for the development machine.
 * google-services.json Firebase config for push notifications. Included automatically when present.
 */
const appEnv = process.env.APP_ENV ?? 'development';
const updateChannel = process.env.EXPO_PUBLIC_UPDATE_CHANNEL || (appEnv === 'production' ? 'production' : appEnv === 'staging' ? 'staging' : 'development');
// Only fall back to emulator loopback in local development; staging/production builds & OTA updates default to the hosted Render API.
const defaultApiUrl = updateChannel === 'staging' || updateChannel === 'production' || appEnv === 'staging' || appEnv === 'production'
  ? 'https://paradise-api-d9st.onrender.com'
  : 'http://10.0.2.2:4000';
const apiUrl = (process.env.EXPO_PUBLIC_API_URL ?? defaultApiUrl).replace(/\/+$/, '');
// EAS Update project ID for @shreyyyy22s-team/paradise-car-rental (never store EAS auth tokens in config or client code).
const easProjectId = process.env.EAS_PROJECT_ID?.trim() || 'e7964eea-0ebd-41f0-bfdd-c97f872bceea';
const updatesUrl = process.env.EXPO_UPDATES_URL?.trim() || `https://u.expo.dev/${easProjectId}`;
// A production build must talk to the API over HTTPS only (OTPs, tokens and ID documents travel on this connection).
// Mark one with APP_ENV=production; it refuses to build with an http:// API.
if (process.env.APP_ENV === 'production' && !apiUrl.startsWith('https://')) {
  throw new Error(`APP_ENV=production needs an https:// EXPO_PUBLIC_API_URL (got ${apiUrl}).`);
}
// Cleartext is allowed only for the development API host this build points at (plus the emulator and localhost).
const cleartextHosts = apiUrl.startsWith('http://') ? [...new Set([new URL(apiUrl).hostname, '10.0.2.2', 'localhost', '127.0.0.1'])] : [];
const googleServicesFile = fs.existsSync(path.join(__dirname, 'google-services.json')) ? './google-services.json' : undefined;
// The launch film's charcoal: the native splash is just this colour, so the film starts the moment the app opens.
const BRAND_BG = '#0A0A0D';

// Keeps Razorpay's checkout classes when R8 shrinks the release build (from Razorpay's Android integration guide).
const razorpayProguard = `
-keepclassmembers class * { @android.webkit.JavascriptInterface <methods>; }
-keepattributes JavascriptInterface
-keepattributes *Annotation*
-dontwarn com.razorpay.**
-keep class com.razorpay.** {*;}
-optimizations !method/inlining/*
-keepclasseswithmembers class * { public void onPayment*(...); }
`;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Paradise',
  slug: 'paradise-car-rental',
  owner: 'shreyyyy22s-team',
  scheme: 'paradise',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  backgroundColor: BRAND_BG,
  // Keeps OTA updates strictly compatible with the installed native binary version.
  // Bump `version` whenever native code, permissions, SDKs or native dependencies change.
  runtimeVersion: {
    policy: 'appVersion',
  },
  // Expo Updates is linked to @shreyyyy22s-team/paradise-car-rental (override via EAS_PROJECT_ID / EXPO_UPDATES_URL).
  // JS UpdateManagerHost owns background checks & safe non-interrupting prompts; native keeps crash rollback.
  updates: {
    enabled: Boolean(updatesUrl),
    checkAutomatically: 'ON_ERROR_RECOVERY',
    fallbackToCacheTimeout: 0,
    url: updatesUrl,
    requestHeaders: { 'expo-channel-name': updateChannel },
  },
  ios: {
    bundleIdentifier: 'com.paradise.carrental',
    supportsTablet: false,
    infoPlist: {
      NSCameraUsageDescription: 'Paradise uses the camera to photograph your driving licence and Aadhaar for booking verification.',
      NSPhotoLibraryUsageDescription: 'Paradise uses your photos to upload your driving licence and Aadhaar for booking verification.',
      NSFaceIDUsageDescription: 'Paradise uses Face ID to unlock your account.',
      // Lets Razorpay Checkout open installed UPI apps on iOS.
      LSApplicationQueriesSchemes: ['tez', 'phonepe', 'paytmmp', 'credpay', 'bhim'],
    },
  },
  android: {
    package: 'com.paradise.carrental',
    versionCode: 1,
    adaptiveIcon: {
      backgroundColor: BRAND_BG,
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    googleServicesFile,
    predictiveBackGestureEnabled: false,
    // RECORD_AUDIO is needed by the admin assistant's voice input (D-023); only the overlay permission is blocked.
    blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW'],
  },
  plugins: [
    'expo-router',
    './plugins/withHighRefreshRate',
    ['./plugins/withNetworkSecurity', { hosts: cleartextHosts }],
    './plugins/withReleaseSigning',
    // No logo on the native splash (owner's request): a blank image, so Android 12+ does not fall back to the app icon.
    ['expo-splash-screen', { backgroundColor: BRAND_BG, image: './assets/splash-blank.png', imageWidth: 1, dark: { backgroundColor: BRAND_BG, image: './assets/splash-blank.png' } }],
    'expo-secure-store',
    ['expo-notifications', { icon: './assets/notification-icon.png', color: '#F59E0B', defaultChannel: 'bookings' }],
    [
      'expo-image-picker',
      {
        photosPermission: 'Paradise uses your photos to upload your driving licence and Aadhaar for booking verification, and (for staff) car condition photos and receipts.',
        cameraPermission: 'Paradise uses the camera to photograph your driving licence and Aadhaar for booking verification, and (for staff) the car at pickup and return.',
        // Microphone: only the staff assistant's voice input uses it (expo-speech-recognition).
        microphonePermission: 'Staff can ask the Paradise Assistant questions by voice.',
      },
    ],
    ['expo-local-authentication', { faceIDPermission: 'Paradise uses Face ID to unlock your account.' }],
    'expo-font',
    'expo-image',
    'expo-sharing',
    'expo-web-browser',
    '@react-native-community/datetimepicker',
    [
      'expo-speech-recognition',
      {
        microphonePermission: 'Staff can ask the Paradise Assistant questions by voice. Audio is used only while you hold the microphone button.',
        speechRecognitionPermission: 'Staff can ask the Paradise Assistant questions by voice.',
        androidSpeechServicePackages: ['com.google.android.googlequicksearchbox'],
      },
    ],
    [
      'expo-build-properties',
      {
        android: {
          // Cleartext is never app-wide; see plugins/withNetworkSecurity.js (only the dev API host, when http://).
          usesCleartextTraffic: false,
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          extraProguardRules: razorpayProguard,
        },
      },
    ],
  ],
  experiments: { typedRoutes: true },
  extra: {
    apiUrl,
    updateChannel,
    appEnv,
    eas: { projectId: easProjectId },
  },
});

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
const apiUrl = (process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:4000').replace(/\/+$/, '');
const googleServicesFile = fs.existsSync(path.join(__dirname, 'google-services.json')) ? './google-services.json' : undefined;
const BRAND_BG = '#07070A';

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
  scheme: 'paradise',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  backgroundColor: BRAND_BG,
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
    ['expo-splash-screen', { backgroundColor: BRAND_BG, image: './assets/splash-icon.png', imageWidth: 260, dark: { backgroundColor: BRAND_BG, image: './assets/splash-icon.png' } }],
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
          // Plain HTTP is only allowed when the build points at a local development API.
          usesCleartextTraffic: apiUrl.startsWith('http://'),
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          extraProguardRules: razorpayProguard,
        },
      },
    ],
  ],
  experiments: { typedRoutes: true },
  extra: { apiUrl },
});

import { PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold } from '@expo-google-fonts/plus-jakarta-sans';
import { Syncopate_700Bold } from '@expo-google-fonts/syncopate';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ReducedMotionConfig } from 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { persistOptions, queryClient } from '@/api/queryClient';
import { RealtimeSyncHost } from '@/api/realtime';
import { onSignedOut, useSession } from '@/auth/session';
import { NotificationBannerHost } from '@/components/NotificationBanner';
import { PaymentResultHost } from '@/components/PaymentResult';
import { CinematicIntro } from '@/components/CinematicIntro';
import { useReduceMotionMode } from '@/lib/accessibility';
import { LockScreen } from '@/components/LockScreen';
import { OfflineBanner, ToastHost } from '@/components/Feedback';
import { UpdateManagerHost } from '@/lib/updates';
import { registerForPush, useNotificationLinks } from '@/lib/push';
import { usePrefs } from '@/store/prefs';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';

void SplashScreen.preventAutoHideAsync();
SplashScreen.setOptions({ duration: 300, fade: true });

const RELOCK_AFTER_MS = 5 * 60_000;

// The launch film plays once per cold start: not when the app comes back from the background, and not when the
// user returns to Home (this module is only loaded once per process).
let introPlayed = false;

function Navigator() {
  const c = useTheme();
  const status = useSession((s) => s.status);
  const userId = useSession((s) => s.user?.id);
  const biometricLock = usePrefs((s) => s.biometricLock);
  const backgroundedAt = useRef<number | null>(null);

  useNotificationLinks(status === 'signedIn');

  useEffect(() => {
    if (status === 'signedIn') void registerForPush(false);
  }, [status]);

  // Re-lock after the app has been in the background for a while.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') backgroundedAt.current = Date.now();
      if (state === 'active' && backgroundedAt.current && biometricLock && useSession.getState().status === 'signedIn' && Date.now() - backgroundedAt.current > RELOCK_AFTER_MS) {
        useSession.setState({ status: 'locked' });
      }
    });
    return () => sub.remove();
  }, [biometricLock]);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar style={c.scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: 'ios_from_right' }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="onboarding" options={{ animation: 'fade' }} />
        <Stack.Screen name="(auth)" options={{ presentation: 'modal', animation: 'fade_from_bottom' }} />
        <Stack.Screen name="filters" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
      </Stack>
      <OfflineBanner />
      <ToastHost />
      {status === 'signedIn' ? <NotificationBannerHost key={userId ?? 'me'} /> : null}
      {status === 'signedIn' ? <RealtimeSyncHost /> : null}
      <UpdateManagerHost />
      <PaymentResultHost />
      {status === 'locked' && <LockScreen />}
    </View>
  );
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
    Syncopate_700Bold,
  });
  const hydrated = usePrefs((s) => s.hydrated);
  const status = useSession((s) => s.status);

  useEffect(() => {
    if (hydrated && status === 'booting') void useSession.getState().bootstrap({ biometricLock: usePrefs.getState().biometricLock });
  }, [hydrated, status]);

  // Personal data is dropped from memory the moment the user signs out.
  useEffect(
    () =>
      onSignedOut(() => {
        queryClient.removeQueries({ predicate: (q) => !['config', 'home', 'vehicles', 'vehicle', 'availability'].includes(String(q.queryKey[0])) });
        usePrefs.getState().setBiometricLock(false);
      }),
    [],
  );

  const ready = fontsLoaded && hydrated && status !== 'booting';
  const motionMode = useReduceMotionMode();
  const [showIntro, setShowIntro] = useState(!introPlayed);
  // The native splash hands over to the launch film as soon as the fonts are in; the app keeps starting up
  // underneath (session restore etc.), so the film adds no waiting of its own.
  useEffect(() => {
    if (showIntro ? fontsLoaded : ready) SplashScreen.hide();
  }, [showIntro, fontsLoaded, ready]);
  // The film leaves only after the first screen has had a moment to draw underneath it, so the hand-over never
  // shows an empty dark frame (this matters most with "Remove animations" on, when the film itself is very short).
  // The first screen is built underneath only once the film reaches a calm moment (the car has stopped), so mounting
  // it never steals frames from the motion.
  const [mountApp, setMountApp] = useState(!showIntro);
  const appMounted = ready && (mountApp || !showIntro);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!appMounted) return;
    const timer = setTimeout(() => setSettled(true), 700);
    return () => clearTimeout(timer);
  }, [appMounted]);
  const mountNow = useCallback(() => setMountApp(true), []);
  const introDone = useCallback(() => {
    introPlayed = true;
    setShowIntro(false);
  }, []);
  if (!fontsLoaded || (!ready && !showIntro)) return null;

  return (
    <View style={{ flex: 1, backgroundColor: '#0A0A0D' }}>
      {/* Every animation made with ReduceMotion.System follows Settings → Interaction & haptics → Motion. */}
      <ReducedMotionConfig mode={motionMode} />
      {appMounted ? (
        <GestureHandlerRootView style={{ flex: 1 }}>
          <SafeAreaProvider>
            <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
              <ThemeProvider>
                <Navigator />
              </ThemeProvider>
            </PersistQueryClientProvider>
          </SafeAreaProvider>
        </GestureHandlerRootView>
      ) : null}
      {showIntro ? <CinematicIntro ready={settled} onMountApp={mountNow} onDone={introDone} /> : null}
    </View>
  );
}

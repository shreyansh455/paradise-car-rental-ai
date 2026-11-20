import { PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold } from '@expo-google-fonts/plus-jakarta-sans';
import { Syncopate_700Bold } from '@expo-google-fonts/syncopate';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import { AppState, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { persistOptions, queryClient } from '@/api/queryClient';
import { onSignedOut, useSession } from '@/auth/session';
import { LockScreen } from '@/components/LockScreen';
import { OfflineBanner, ToastHost } from '@/components/Feedback';
import { registerForPush, useNotificationLinks } from '@/lib/push';
import { usePrefs } from '@/store/prefs';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';

void SplashScreen.preventAutoHideAsync();
SplashScreen.setOptions({ duration: 300, fade: true });

const RELOCK_AFTER_MS = 5 * 60_000;

function Navigator() {
  const c = useTheme();
  const status = useSession((s) => s.status);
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
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: 'slide_from_right' }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="onboarding" options={{ animation: 'fade' }} />
        <Stack.Screen name="(auth)" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
        <Stack.Screen name="filters" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
      </Stack>
      <OfflineBanner />
      <ToastHost />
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
  useEffect(() => {
    if (ready) SplashScreen.hide();
  }, [ready]);
  if (!ready) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
          <ThemeProvider>
            <Navigator />
          </ThemeProvider>
        </PersistQueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

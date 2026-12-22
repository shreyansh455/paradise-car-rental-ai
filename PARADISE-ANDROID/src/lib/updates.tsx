/**
 * Safe background Over-The-Air (OTA) update manager powered by Expo Updates.
 *
 * Design guarantees:
 * - Checks on startup (after a short calm delay), on foreground resume (throttled), and every 30 min.
 * - Downloads compatible JS/asset updates silently in the background.
 * - Never interrupts active booking, payment, or vehicle handover flows (defers restart banner until user leaves).
 * - Never clears SecureStore auth tokens or user data; updates apply cleanly on next app restart or explicit tap.
 * - Degrades safely when offline or before `eas init` configures an update URL (`Updates.isEnabled === false`).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { usePathname } from 'expo-router';
import * as Updates from 'expo-updates';
import { useEffect, useRef } from 'react';
import { AppState, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { create } from 'zustand';
import { Text } from '@/components/Text';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';

const STORAGE_KEY = 'paradise.ota.meta.v1';
const CHECK_THROTTLE_MS = 10 * 60_000;
const PERIODIC_CHECK_MS = 30 * 60_000;
const STARTUP_DELAY_MS = 3_000;

export type OtaStatus = 'disabled' | 'idle' | 'checking' | 'downloading' | 'ready' | 'up-to-date' | 'error';

export interface OtaState {
  enabled: boolean;
  status: OtaStatus;
  appVersion: string;
  runtimeVersion: string | null;
  channel: string;
  currentUpdateId: string | null;
  isEmbeddedLaunch: boolean;
  availableUpdateId: string | null;
  lastCheckedAt: string | null;
  lastUpdatedAt: string | null;
  errorMessage: string | null;
  bannerDismissed: boolean;
}

const configChannel = (Constants.expoConfig?.extra?.updateChannel as string | undefined) ?? 'development';

export const useOtaState = create<OtaState>(() => ({
  enabled: Updates.isEnabled,
  status: Updates.isEnabled ? 'idle' : 'disabled',
  appVersion: Constants.expoConfig?.version ?? '1.0.0',
  runtimeVersion: Updates.runtimeVersion ?? Constants.expoConfig?.version ?? null,
  channel: Updates.channel ?? configChannel,
  currentUpdateId: Updates.updateId ?? null,
  isEmbeddedLaunch: Updates.isEmbeddedLaunch,
  availableUpdateId: null,
  lastCheckedAt: null,
  lastUpdatedAt: null,
  errorMessage: null,
  bannerDismissed: false,
}));

/** Routes where an automatic restart prompt must NEVER interrupt the user. */
export function isSensitiveFlow(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return (
    pathname.startsWith('/book/') ||
    pathname.startsWith('/booking/') ||
    pathname.startsWith('/staff/booking/') ||
    pathname.startsWith('/staff/new') ||
    pathname.includes('payment') ||
    pathname.includes('checkout')
  );
}

let inFlight = false;
let lastAttemptMs = 0;

async function persistMeta(patch: Partial<Pick<OtaState, 'lastCheckedAt' | 'lastUpdatedAt' | 'availableUpdateId'>>) {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    const prev = raw ? (JSON.parse(raw) as Record<string, string | null>) : {};
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {
    /* non-fatal */
  }
}

async function hydrateMeta() {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as { lastCheckedAt?: string | null; lastUpdatedAt?: string | null };
    useOtaState.setState({
      lastCheckedAt: saved.lastCheckedAt ?? null,
      lastUpdatedAt: saved.lastUpdatedAt ?? null,
    });
  } catch {
    /* non-fatal */
  }
}

/** Checks for a compatible update and downloads it silently in the background. */
export async function checkForOtaUpdate(opts: { manual?: boolean } = {}): Promise<void> {
  if (__DEV__ || !Updates.isEnabled) {
    useOtaState.setState({
      enabled: false,
      status: 'disabled',
      errorMessage: __DEV__ ? 'OTA checks are skipped in local development mode.' : 'OTA update server is not linked yet (run eas init and rebuild the bootstrap APK).',
    });
    return;
  }
  if (inFlight) return;
  const now = Date.now();
  if (!opts.manual && now - lastAttemptMs < CHECK_THROTTLE_MS) return;

  inFlight = true;
  lastAttemptMs = now;
  const checkedAt = new Date().toISOString();
  useOtaState.setState({ status: 'checking', errorMessage: null });

  try {
    const check = await Updates.checkForUpdateAsync();
    await persistMeta({ lastCheckedAt: checkedAt });
    useOtaState.setState({ lastCheckedAt: checkedAt });

    if (!check.isAvailable) {
      useOtaState.setState({ status: 'up-to-date', errorMessage: null });
      return;
    }

    const nextId = check.manifest?.id ?? null;
    useOtaState.setState({ status: 'downloading', availableUpdateId: nextId });
    const fetched = await Updates.fetchUpdateAsync();
    if (fetched.isNew) {
      const updatedAt = new Date().toISOString();
      const fetchedId = fetched.manifest?.id ?? nextId;
      await persistMeta({ lastUpdatedAt: updatedAt, availableUpdateId: fetchedId });
      useOtaState.setState({
        status: 'ready',
        availableUpdateId: fetchedId,
        lastUpdatedAt: updatedAt,
        bannerDismissed: false,
        errorMessage: null,
      });
    } else {
      useOtaState.setState({ status: 'up-to-date', errorMessage: null });
    }
  } catch (err) {
    useOtaState.setState({
      status: 'error',
      errorMessage: err instanceof Error ? err.message : 'Could not check for updates right now.',
    });
  } finally {
    inFlight = false;
  }
}

/** Restarts the app to apply the downloaded OTA update (blocked inside sensitive booking/payment/handover routes). */
export async function applyOtaUpdateNow(pathname?: string | null): Promise<boolean> {
  if (!Updates.isEnabled || useOtaState.getState().status !== 'ready') return false;
  if (isSensitiveFlow(pathname)) return false;
  await Updates.reloadAsync();
  return true;
}

/**
 * Mounted once in RootLayout: performs background checks safely and displays a subtle non-blocking banner
 * once an update is downloaded and the user is NOT inside a booking, payment or handover flow.
 */
export function UpdateManagerHost() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const status = useOtaState((s) => s.status);
  const dismissed = useOtaState((s) => s.bannerDismissed);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void hydrateMeta();
    if (__DEV__ || !Updates.isEnabled) return;

    timerRef.current = setTimeout(() => void checkForOtaUpdate(), STARTUP_DELAY_MS);
    const interval = setInterval(() => void checkForOtaUpdate(), PERIODIC_CHECK_MS);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkForOtaUpdate();
    });

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      clearInterval(interval);
      sub.remove();
    };
  }, []);

  if (status !== 'ready' || dismissed || isSensitiveFlow(pathname)) return null;

  return (
    <View
      accessibilityRole="alert"
      style={{
        position: 'absolute',
        left: space.md,
        right: space.md,
        bottom: Math.max(insets.bottom, space.md) + 78,
        zIndex: 90,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingHorizontal: space.md,
        paddingVertical: space.sm,
        borderRadius: radius.lg,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.accent,
      }}
    >
      <Ionicons name="cloud-done-outline" size={20} color={c.accentText} />
      <View style={{ flex: 1 }}>
        <Text variant="small" weight="bold">Update ready</Text>
        <Text variant="caption" tone="secondary">Applies on next restart, or tap to update now.</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Restart to apply update"
        onPress={() => void applyOtaUpdateNow(pathname)}
        style={{ paddingHorizontal: space.sm, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: c.accent }}
      >
        <Text variant="caption" weight="bold" tone="onAccent">Restart</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dismiss update notice"
        onPress={() => useOtaState.setState({ bannerDismissed: true })}
        hitSlop={8}
      >
        <Ionicons name="close" size={18} color={c.textTertiary} />
      </Pressable>
    </View>
  );
}

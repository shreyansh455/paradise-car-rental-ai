import Ionicons from '@expo/vector-icons/Ionicons';
import { onlineManager } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { Easing, FadeInUp, FadeOutUp, useAnimatedStyle, useSharedValue, withRepeat, withTiming, ReduceMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import { errorMessage } from '@/api/client';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Button, type IconName } from './Button';
import { Text } from './Text';

/**
 * Loading placeholder with a soft light sweeping across it (shimmer).
 * Runs on the UI thread; with "Remove animations" on it shows a still block.
 */
export function Skeleton({ width = '100%', height = 16, rounded = radius.sm, style }: { width?: DimensionValue; height?: number; rounded?: number; style?: StyleProp<ViewStyle> }) {
  const c = useTheme();
  const [w, setW] = useState(0);
  const x = useSharedValue(0);
  useEffect(() => {
    if (!w) return;
    x.set(0);
    x.set(
      withRepeat(
        withTiming(1, {
          duration: 1400,
          easing: Easing.inOut(Easing.quad),
          reduceMotion: ReduceMotion.System,
        }),
        -1,
        false,
      ),
    );
  }, [w, x]);
  const sweep = useAnimatedStyle(() => ({
    transform: [{ translateX: -w + x.value * 2 * w }],
  }));
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={(e) => setW(Math.round(e.nativeEvent.layout.width))}
      style={[
        {
          width,
          height,
          borderRadius: rounded,
          backgroundColor: c.skeleton,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      {w ? (
        <Animated.View style={[StyleSheet.absoluteFill, { width: w }, sweep]}>
          <LinearGradient colors={['transparent', c.skeletonHighlight, 'transparent']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
        </Animated.View>
      ) : null}
    </View>
  );
}

export function EmptyState({ icon, title, body, action, onAction }: { icon: IconName; title: string; body?: string; action?: string; onAction?: () => void }) {
  const c = useTheme();
  return (
    <View style={styles.center}>
      <View style={[styles.iconWrap, { backgroundColor: c.accentSoft }]}>
        <Ionicons name={icon} size={30} color={c.accentText} />
      </View>
      <Text variant="heading" align="center">
        {title}
      </Text>
      {body ? (
        <Text tone="secondary" align="center" style={{ maxWidth: 300 }}>
          {body}
        </Text>
      ) : null}
      {action && onAction ? <Button label={action} onPress={onAction} fullWidth={false} size="md" style={{ marginTop: space.sm }} /> : null}
    </View>
  );
}

export function ErrorState({ error, onRetry, compact }: { error: unknown; onRetry?: () => void; compact?: boolean }) {
  const c = useTheme();
  const offline = (error as { isNetwork?: boolean })?.isNetwork;
  return (
    <View style={[styles.center, compact && { paddingVertical: space.xl }]}>
      <View style={[styles.iconWrap, { backgroundColor: c.dangerSoft }]}>
        <Ionicons name={offline ? 'cloud-offline-outline' : 'alert-circle-outline'} size={30} color={c.danger} />
      </View>
      <Text variant="heading" align="center">
        {offline ? 'You are offline' : 'Something went wrong'}
      </Text>
      <Text tone="secondary" align="center" style={{ maxWidth: 300 }}>
        {errorMessage(error)}
      </Text>
      {onRetry ? <Button label="Try again" icon="refresh" variant="secondary" size="md" fullWidth={false} onPress={onRetry} style={{ marginTop: space.sm }} /> : null}
    </View>
  );
}

/** Thin banner shown across the app while the device has no connection. */
export function OfflineBanner() {
  const online = useSyncExternalStore(
    (cb) => onlineManager.subscribe(cb),
    () => onlineManager.isOnline(),
  );
  const insets = useSafeAreaInsets();
  const c = useTheme();
  if (online) return null;
  return (
    <Animated.View
      entering={FadeInUp}
      exiting={FadeOutUp}
      style={[
        styles.offline,
        {
          paddingTop: insets.top + 6,
          backgroundColor: c.surfaceRaised,
          borderColor: c.border,
        },
      ]}
      accessibilityLiveRegion="polite"
    >
      <Ionicons name="cloud-offline-outline" size={16} color={c.warning} />
      <Text variant="small" weight="semibold">
        Offline. Showing saved information.
      </Text>
    </Animated.View>
  );
}

// ---------------------------------------------------------------- toast

interface ToastState {
  message: string | null;
  tone: 'success' | 'error' | 'info';
  show: (message: string, tone?: ToastState['tone']) => void;
}
export const useToast = create<ToastState>((set) => ({
  message: null,
  tone: 'info',
  show: (message, tone = 'info') => {
    set({ message, tone });
    setTimeout(() => set((s) => (s.message === message ? { message: null } : s)), 3200);
  },
}));
export const toast = (message: string, tone?: ToastState['tone']) => useToast.getState().show(message, tone);

export function ToastHost() {
  const { message, tone } = useToast();
  const insets = useSafeAreaInsets();
  const c = useTheme();
  if (!message) return null;
  const icon: IconName = tone === 'success' ? 'checkmark-circle' : tone === 'error' ? 'alert-circle' : 'information-circle';
  const color = tone === 'success' ? c.success : tone === 'error' ? c.danger : c.accentText;
  return (
    <Animated.View
      entering={FadeInUp.duration(220)}
      exiting={FadeOutUp.duration(180)}
      pointerEvents="none"
      style={[
        styles.toast,
        {
          top: insets.top + 10,
          backgroundColor: c.surfaceRaised,
          borderColor: c.borderStrong,
        },
      ]}
      accessibilityLiveRegion="assertive"
    >
      <Ionicons name={icon} size={20} color={color} />
      <Text variant="small" weight="semibold" style={{ flex: 1 }}>
        {message}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingVertical: space.huge,
    paddingHorizontal: space.xxl,
  },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.sm,
  },
  offline: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  toast: {
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    zIndex: 100,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
});

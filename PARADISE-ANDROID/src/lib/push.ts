import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { api } from '@/api/client';

/**
 * Push notifications via Firebase Cloud Messaging (FCM on Android, APNs through FCM on iOS).
 * The device's native token is registered with our API, which sends messages with the FCM HTTP v1 API.
 * Requires google-services.json in the build; without it registration is skipped and the in-app
 * notification inbox still works.
 */

Notifications.setNotificationHandler({
  // A notification arriving while the app is open: no system banner on top of the app; the app's own banner shows it
  // (NotificationBanner, with one soft tick). It still goes into the phone's notification list.
  handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

let registeredToken: string | null = null;

async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('bookings', {
    name: 'Bookings and payments',
    description: 'Approval, payment, pickup reminders and refunds',
    // HIGH: shows as a banner at the top of the screen (heads-up) and on the lock screen, with sound and vibration.
    importance: AndroidImportance.HIGH,
    vibrationPattern: [0, 180, 120, 180],
    enableVibrate: true,
    enableLights: true,
    lightColor: '#F59E0B',
    showBadge: true,
  });
}

export type PushStatus = 'enabled' | 'denied' | 'unavailable';

/** Registers this device for push. Set `ask` to show the permission prompt (only at meaningful moments). */
export async function registerForPush(ask: boolean): Promise<PushStatus> {
  try {
    if (!Device.isDevice) return 'unavailable';
    await ensureChannel();
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted' && ask) status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return 'denied';
    const token = await Notifications.getDevicePushTokenAsync();
    const value = typeof token.data === 'string' ? token.data : JSON.stringify(token.data);
    if (value !== registeredToken) {
      await api.post('/v1/me/devices', { token: value, platform: Platform.OS === 'ios' ? 'ios' : 'android' });
      registeredToken = value;
    }
    return 'enabled';
  } catch {
    // Usually: Firebase is not configured in this build. The in-app inbox still works.
    return 'unavailable';
  }
}

export async function unregisterPush(): Promise<void> {
  if (!registeredToken) return;
  const token = registeredToken;
  registeredToken = null;
  await api.del('/v1/me/devices', { token }).catch(() => undefined);
}

export const SAFE_LINK = /^\/(booking|staff\/booking)\/[0-9a-f-]{36}$|^\/(notifications|trips)$/;

/** Opens the screen a tapped notification points to. Only known in-app paths are followed. */
export function useNotificationLinks(enabled: boolean) {
  const last = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!enabled || !last) return;
    const link = last.notification.request.content.data?.link;
    if (typeof link === 'string' && SAFE_LINK.test(link)) router.push(link as never);
  }, [enabled, last]);
}

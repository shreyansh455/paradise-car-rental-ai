import Ionicons from '@expo/vector-icons/Ionicons';
import * as Notifications from 'expo-notifications';
import { router, usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMarkNotificationsRead, useNotifications } from '@/api/hooks';
import { useReduceMotion } from '@/lib/accessibility';
import { interact } from '@/lib/feedback';
import { SAFE_LINK } from '@/lib/push';
import { useTheme } from '@/theme/ThemeProvider';
import { font, radius, space } from '@/theme/tokens';
import type { AppNotification } from '@shared/api-types';
import type { IconName } from './Button';

/*
 * In-app notification banner. When something new lands in your inbox while the app is open (booking approved,
 * payment received, pickup reminder...), a card drops in from the top (spring 380/30), stays 5 s (the thin line
 * shows how long), and goes. Tap it to open what it is about (and mark it read); flick it up to dismiss.
 * Only notifications that arrive during this session show; the inbox already holds the older ones.
 * Pushes that arrive while the app is open show here instead of as a system banner (see lib/push.ts).
 */

const SHOW_MS = 5000;

type Tone = 'success' | 'danger' | 'warning' | 'accent' | 'neutral';
const KINDS: Record<string, { icon: IconName; tone: Tone }> = {
  BOOKING_APPROVED: { icon: 'checkmark-circle', tone: 'success' },
  BOOKING_CONFIRMED: { icon: 'car-sport', tone: 'success' },
  BOOKING_COMPLETED: { icon: 'flag', tone: 'success' },
  BOOKING_SUBMITTED: { icon: 'paper-plane', tone: 'accent' },
  PICKUP_REMINDER: { icon: 'alarm', tone: 'accent' },
  REFUND_STARTED: { icon: 'wallet', tone: 'accent' },
  PAYMENT_FAILED: { icon: 'alert-circle', tone: 'danger' },
  BOOKING_REJECTED: { icon: 'close-circle', tone: 'danger' },
  BOOKING_CANCELLED: { icon: 'close-circle', tone: 'neutral' },
  BOOKING_EXPIRED: { icon: 'time', tone: 'warning' },
  STAFF_REVIEW_NEEDED: { icon: 'document-text', tone: 'accent' },
  STAFF_REVIEW_MISSED: { icon: 'hourglass', tone: 'warning' },
  STAFF_SUPPORT_TICKET: { icon: 'chatbubbles', tone: 'accent' },
};

function Banner({ n, more, onGone }: { n: AppNotification; more: number; onGone: () => void }) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const insets = useSafeAreaInsets();
  const markRead = useMarkNotificationsRead();
  const kind = KINDS[n.type] ?? { icon: 'notifications' as IconName, tone: 'accent' as Tone };
  const color = { success: c.success, danger: c.danger, warning: c.warning, accent: c.accentText, neutral: c.textSecondary }[kind.tone];
  const soft = { success: c.successSoft, danger: c.dangerSoft, warning: c.warningSoft, accent: c.accentSoft, neutral: c.surfaceSunken }[kind.tone];

  const y = useSharedValue(-160);
  const drag = useSharedValue(0);
  const life = useSharedValue(1);
  const [held, setHeld] = useState(false);

  const leave = () => {
    y.set(reduce ? withTiming(-160, { duration: 150 }) : withSpring(-160, { stiffness: 380, damping: 30, mass: 1 }, (done) => done && runOnJS(onGone)()));
    if (reduce) setTimeout(onGone, 160);
  };

  useEffect(() => {
    interact('notificationArrived');
    AccessibilityInfo.announceForAccessibility(`${n.title}. ${n.body}`);
    y.set(reduce ? withTiming(0, { duration: 150 }) : withSpring(0, { stiffness: 380, damping: 30, mass: 1 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Counts down while not held; holding a finger on it keeps it.
  useEffect(() => {
    if (held) return;
    life.set(withTiming(0, { duration: SHOW_MS * life.get(), easing: Easing.linear }));
    const t = setTimeout(leave, SHOW_MS * life.get());
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held]);

  const open = () => {
    markRead.mutate([n.id]);
    if (n.link && SAFE_LINK.test(n.link)) router.push(n.link as never);
    else router.push('/notifications');
    leave();
  };

  // Flick or drag it up to dismiss; a pull down just stretches a little.
  const pan = usePanGesture({
    activeOffsetY: [-6, 6],
    onUpdate: (e) => {
      'worklet';
      drag.set(e.translationY < 0 ? e.translationY : e.translationY * 0.2);
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY < -30 || e.velocityY < -500) {
        runOnJS(leave)();
      } else drag.set(withSpring(0, { stiffness: 380, damping: 30, mass: 1 }));
    },
  });

  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.value + drag.value }] }));
  const bar = useAnimatedStyle(() => ({ transform: [{ scaleX: life.value }] }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[styles.wrap, { top: insets.top + space.sm }, style]}>
        <Pressable
          onPress={open}
          onPressIn={() => setHeld(true)}
          onPressOut={() => setHeld(false)}
          accessibilityRole="button"
          accessibilityLabel={`${n.title}. ${n.body}. Opens the details.`}
          style={({ pressed }) => [styles.card, { backgroundColor: c.surface, borderColor: c.borderStrong, transform: [{ scale: pressed ? 0.985 : 1 }] }]}
        >
          <View style={[styles.icon, { backgroundColor: soft }]}>
            <Ionicons name={kind.icon} size={22} color={color} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <View style={styles.top}>
              <Animated.Text numberOfLines={1} style={[styles.title, { color: c.text }]}>
                {n.title}
              </Animated.Text>
              <Animated.Text style={[styles.when, { color: c.textTertiary }]}>now</Animated.Text>
            </View>
            <Animated.Text numberOfLines={2} style={[styles.body, { color: c.textSecondary }]}>
              {n.body}
            </Animated.Text>
            {more > 0 ? <Animated.Text style={[styles.more, { color: c.accentText }]}>{`+${more} more in your inbox`}</Animated.Text> : null}
          </View>
          <View style={[styles.track, { backgroundColor: c.border }]}>
            <Animated.View style={[styles.fill, { backgroundColor: color }, bar]} />
          </View>
        </Pressable>
      </Animated.View>
    </GestureDetector>
  );
}

/** Watches the inbox while the app is open and shows a banner for anything new. Mount once, when signed in. */
export function NotificationBannerHost() {
  const q = useNotifications();
  const path = usePathname();
  const data = q.data;
  const [seen, setSeen] = useState<Set<string> | null>(null);
  const [shown, setShown] = useState<{ n: AppNotification; more: number } | null>(null);
  const [prev, setPrev] = useState<typeof data>(undefined);

  // A push that arrives while the app is open: fetch the inbox now instead of waiting for the next poll.
  const refetch = q.refetch;
  useEffect(() => {
    const sub = Notifications.addNotificationReceivedListener(() => void refetch());
    return () => sub.remove();
  }, [refetch]);

  if (data && data !== prev) {
    setPrev(data);
    const ids = data.items.map((i) => i.id);
    if (!seen) setSeen(new Set(ids));
    else {
      const fresh = data.items.filter((i) => !seen.has(i.id) && !i.readAt);
      if (fresh.length) {
        setSeen(new Set([...seen, ...ids]));
        if (path !== '/notifications') setShown({ n: fresh[0]!, more: fresh.length - 1 });
      }
    }
  }

  return shown ? <Banner key={shown.n.id} n={shown.n} more={shown.more} onGone={() => setShown(null)} /> : null;
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: space.md, right: space.md, zIndex: 90, elevation: 24, maxWidth: 560, alignSelf: 'center' },
  card: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, paddingBottom: space.md + 4, borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 18, shadowOffset: { width: 0, height: 10 } },
  icon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  top: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { flex: 1, fontFamily: font.bold, fontSize: 15, lineHeight: 20 },
  when: { fontFamily: font.medium, fontSize: 12 },
  body: { fontFamily: font.medium, fontSize: 13, lineHeight: 18 },
  more: { fontFamily: font.semibold, fontSize: 12, marginTop: 2 },
  track: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 3 },
  fill: { flex: 1, transformOrigin: 'left center' },
});

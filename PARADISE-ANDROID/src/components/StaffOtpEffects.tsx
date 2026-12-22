import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming } from 'react-native-reanimated';
import { useReduceMotion } from '@/lib/accessibility';
import { DrawnCheck } from './DrawnCheck';
import { Text } from './Text';
import { useTheme } from '@/theme/ThemeProvider';
import { font, radius, space } from '@/theme/tokens';

const GOLD_LIGHT = '#F3DDAE';
const GOLD = '#D9BC86';
const EMERALD = '#10B981';
const EMERALD_DARK = '#0D9468';
const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);

/** Confirmation pill shown above the OTP boxes on step 2 (masked contact or authenticator). */
export function StaffOtpSentBanner({
  mode,
  sentTo,
  resentCount = 0,
}: {
  mode: 'otp' | 'verify' | 'enroll';
  sentTo?: string;
  resentCount?: number;
}) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const op = useSharedValue(reduce ? 1 : 0);
  const ty = useSharedValue(reduce ? 0 : -6);
  const check = useSharedValue(reduce ? 1 : 0);

  useEffect(() => {
    if (reduce) {
      op.set(1);
      ty.set(0);
      check.set(1);
      return;
    }
    op.set(0);
    ty.set(-6);
    check.set(0);
    op.set(withTiming(1, { duration: 300, easing: EASE_OUT }));
    ty.set(withSpring(0, { stiffness: 320, damping: 26, mass: 1 }));
    check.set(withDelay(140, withTiming(1, { duration: 380, easing: EASE_OUT })));
  }, [resentCount, reduce, op, ty, check]);

  const wrapStyle = useAnimatedStyle(() => ({ opacity: op.value, transform: [{ translateY: ty.value }] }));

  return (
    <Animated.View accessibilityLiveRegion="polite" style={[styles.banner, { backgroundColor: c.scheme === 'dark' ? 'rgba(217,188,134,0.12)' : 'rgba(201,163,106,0.16)', borderColor: 'rgba(217,188,134,0.4)' }, wrapStyle]}>
      <LinearGradient colors={[EMERALD, '#34D399']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.bannerBadge}>
        {mode === 'otp' ? <DrawnCheck size={13} progress={check} color="#062118" strokeWidth={2.5} /> : <Ionicons name="shield-checkmark" size={13} color="#062118" />}
      </LinearGradient>
      <Text variant="caption" weight="semibold" style={{ color: c.text, flexShrink: 1 }}>
        {mode === 'otp' ? (
          <>
            {resentCount > 0 ? 'New OTP sent to ' : 'OTP sent to '}
            <Text variant="caption" weight="extrabold" tabular style={{ color: c.scheme === 'dark' ? GOLD_LIGHT : c.accentText }}>
              {sentTo ?? 'your registered contact'}
            </Text>
          </>
        ) : mode === 'enroll' ? (
          'Authenticator setup ready'
        ) : (
          'Enter the code from your authenticator app'
        )}
      </Text>
    </Animated.View>
  );
}

/** Subtle champagne-gold expiry bar with live MM:SS countdown. */
export function StaffOtpExpiryBar({ secondsLeft, totalSeconds }: { secondsLeft: number; totalSeconds: number }) {
  const c = useTheme();
  const safeTotal = Math.max(1, totalSeconds);
  const pct = Math.max(0, Math.min(1, secondsLeft / safeTotal));
  const widthPct = useSharedValue(pct);

  useEffect(() => {
    widthPct.set(withTiming(pct, { duration: 850, easing: Easing.linear }));
  }, [pct, widthPct]);

  const fillStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: widthPct.value }] }));
  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;
  const expired = secondsLeft <= 0;
  const urgent = secondsLeft > 0 && secondsLeft <= 60;

  return (
    <View style={{ gap: 6 }}>
      <View style={[styles.track, { backgroundColor: c.scheme === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(30,24,12,0.09)' }]}>
        <Animated.View style={[styles.trackFill, { backgroundColor: expired ? c.danger : urgent ? c.warning : GOLD }, fillStyle]} />
      </View>
      <Text variant="caption" tabular style={{ color: expired ? c.danger : urgent ? c.warning : c.textSecondary }}>
        {expired ? 'Code expired — request a new one' : `Code expires in ${mins}:${String(secs).padStart(2, '0')}`}
      </Text>
    </View>
  );
}

/** Brief animated transition moment after password succeeds and OTP is dispatched. */
export function StaffOtpDispatchCard({ mode, sentTo }: { mode: 'otp' | 'verify' | 'enroll'; sentTo?: string }) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const scale = useSharedValue(reduce ? 1 : 0.72);
  const op = useSharedValue(reduce ? 1 : 0);
  const ring = useSharedValue(0);
  const check = useSharedValue(reduce ? 1 : 0);

  useEffect(() => {
    if (reduce) return;
    op.set(withTiming(1, { duration: 280, easing: EASE_OUT }));
    scale.set(withSpring(1, { stiffness: 300, damping: 20, mass: 1 }));
    ring.set(withTiming(1, { duration: 900, easing: EASE_OUT }));
    check.set(withDelay(110, withTiming(1, { duration: 420, easing: EASE_OUT })));
  }, [reduce, op, scale, ring, check]);

  const cardStyle = useAnimatedStyle(() => ({ opacity: op.value }));
  const coreStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const ringStyle = useAnimatedStyle(() => ({ opacity: ring.value > 0 ? 0.75 * (1 - ring.value) : 0, transform: [{ scale: 0.78 + ring.value * 0.6 }] }));

  return (
    <Animated.View accessibilityLiveRegion="polite" style={[styles.centerPanel, cardStyle]}>
      <View style={styles.orb}>
        <Animated.View style={[styles.pulseRing, { borderColor: GOLD_LIGHT }, ringStyle]} />
        <Animated.View style={[styles.dispatchCore, { backgroundColor: c.scheme === 'dark' ? '#18181C' : c.surface, borderColor: GOLD_LIGHT }, coreStyle]}>
          <DrawnCheck size={30} progress={check} color={c.scheme === 'dark' ? GOLD_LIGHT : c.accentText} strokeWidth={3} />
        </Animated.View>
      </View>
      <Text variant="title" align="center" style={{ marginTop: space.xs }}>
        {mode === 'otp' ? 'OTP Sent' : 'Verification Ready'}
      </Text>
      <Text tone="secondary" align="center">
        {mode === 'otp' ? (
          <>
            Sent securely to{' '}
            <Text weight="bold" tabular style={{ color: c.scheme === 'dark' ? GOLD_LIGHT : c.accentText }}>
              {sentTo ?? 'your mobile'}
            </Text>
          </>
        ) : mode === 'enroll' ? (
          'Preparing authenticator setup…'
        ) : (
          'Opening two-step verification…'
        )}
      </Text>
    </Animated.View>
  );
}

/** Premium success state rendered ONLY after backend confirms OTP verification. */
export function StaffOtpSuccessPanel({ title, roleLabel }: { title: string; roleLabel: 'Admin' | 'Staff' }) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const scale = useSharedValue(reduce ? 1 : 0.7);
  const op = useSharedValue(reduce ? 1 : 0);
  const ring = useSharedValue(0);
  const check = useSharedValue(reduce ? 1 : 0);
  const bar = useSharedValue(reduce ? 1 : 0);

  useEffect(() => {
    if (reduce) return;
    op.set(withTiming(1, { duration: 280, easing: EASE_OUT }));
    scale.set(withSpring(1, { stiffness: 280, damping: 18, mass: 1 }));
    ring.set(withTiming(1, { duration: 1050, easing: EASE_OUT }));
    check.set(withDelay(140, withTiming(1, { duration: 480, easing: EASE_OUT })));
    bar.set(withTiming(1, { duration: 1050, easing: EASE_OUT }));
  }, [reduce, op, scale, ring, check, bar]);

  const cardStyle = useAnimatedStyle(() => ({ opacity: op.value }));
  const circleStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const ringStyle = useAnimatedStyle(() => ({ opacity: ring.value > 0 ? 0.8 * (1 - ring.value) : 0, transform: [{ scale: 0.78 + ring.value * 0.68 }] }));
  const barStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: bar.value }] }));

  return (
    <Animated.View accessibilityLiveRegion="polite" style={[styles.centerPanel, cardStyle]}>
      <View style={styles.orb}>
        <Animated.View style={[styles.pulseRing, { borderColor: GOLD_LIGHT }, ringStyle]} />
        <View style={[styles.goldHalo, { borderColor: 'rgba(243,221,174,0.65)' }]} />
        <Animated.View style={circleStyle}>
          <LinearGradient colors={[EMERALD_DARK, EMERALD]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.successCircle}>
            <DrawnCheck size={34} progress={check} color="#FFFFFF" strokeWidth={3.2} />
          </LinearGradient>
        </Animated.View>
      </View>
      <Text variant="title" align="center" style={{ color: c.scheme === 'dark' ? GOLD_LIGHT : EMERALD_DARK, marginTop: space.xs, fontFamily: font.extrabold }}>
        {title}
      </Text>
      <Text tone="secondary" align="center">
        Opening your {roleLabel} dashboard…
      </Text>
      <View style={[styles.successTrack, { backgroundColor: c.scheme === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(30,24,12,0.09)' }]}>
        <Animated.View style={[styles.successFill, barStyle]}>
          <LinearGradient colors={[EMERALD, GOLD_LIGHT]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
        </Animated.View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 10,
    paddingVertical: 8,
    paddingLeft: 9,
    paddingRight: 14,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  bannerBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(243,221,174,0.75)',
  },
  track: {
    height: 3,
    borderRadius: 2,
    overflow: 'hidden',
  },
  trackFill: {
    height: '100%',
    borderRadius: 2,
    transformOrigin: 'left center',
  },
  centerPanel: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    paddingVertical: space.xxl,
    paddingHorizontal: space.md,
  },
  orb: {
    width: 92,
    height: 92,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseRing: {
    position: 'absolute',
    width: 88,
    height: 88,
    borderRadius: 44,
    borderWidth: 2,
  },
  goldHalo: {
    position: 'absolute',
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 1.5,
  },
  dispatchCore: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  successCircle: {
    width: 70,
    height: 70,
    borderRadius: 35,
    borderWidth: 2,
    borderColor: GOLD_LIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  successTrack: {
    width: 148,
    height: 3,
    borderRadius: 2,
    overflow: 'hidden',
    marginTop: space.xs,
  },
  successFill: {
    width: '100%',
    height: '100%',
    borderRadius: 2,
    overflow: 'hidden',
    transformOrigin: 'left center',
  },
});

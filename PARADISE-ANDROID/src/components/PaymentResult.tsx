import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AccessibilityInfo, BackHandler, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import { useReduceMotion } from '@/lib/accessibility';
import { interact } from '@/lib/feedback';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Button } from './Button';
import { Text } from './Text';

/*
 * The big payment moment, over the whole app. Shown only with the server's answer, never before:
 *   success: a green disc springs in (260/14, a small overshoot), the tick draws itself (short stroke, then long),
 *            three rings ripple out and sparks burst; the "success" vibration lands with the disc. Then it takes you
 *            to Trips (after 2.6 s, or at once with "View my trips" or Back).
 *   failure: a red disc with a cross that draws itself and a short shake, the "failed" vibration, and what happens
 *            to the money; "Try again" goes back to paying, "Close" stays on the booking.
 * Reduce motion: no rings, sparks or shake; the disc and the mark simply appear.
 * A cancelled checkout is not a failure and does not open this (a small note is enough).
 */

export interface PaymentOutcome {
  kind: 'success' | 'failure';
  /** e.g. "₹5,500" */
  amount: string;
  reference: string;
  /** Failure only: what happens to the money. */
  message?: string;
  /** Failure only: back to paying (e.g. reopen the checkout). */
  onRetry?: () => void;
  /** Override the heading (default "Payment successful" / "Payment failed"). */
  title?: string;
  /** Success: the line under the amount (default "Booking … is confirmed. Have a great drive."). */
  detail?: string;
  /** Success: where to go next instead of the customer's Trips (e.g. staff stay on the booking). */
  next?: { label: string; go?: () => void };
}

const usePaymentResult = create<{ outcome: PaymentOutcome | null; key: number }>(() => ({ outcome: null, key: 0 }));
export const showPaymentResult = (outcome: PaymentOutcome) => usePaymentResult.setState((s) => ({ outcome, key: s.key + 1 }));
const hide = () => usePaymentResult.setState({ outcome: null });

const DISC = 136;
const STROKE = 11;
const AUTO_GO_MS = 2600;
const S = DISC / 100; // marks are drawn in a 100-unit box centred on the disc

/** One stroke of a mark, from (x1, y1) to (x2, y2) in the 100-unit box, drawn from its start as `p` goes 0 → 1. */
function Stroke({ x1, y1, x2, y2, p }: { x1: number; y1: number; x2: number; y2: number; p: SharedValue<number> }) {
  const dx = (x2 - x1) * S;
  const dy = (y2 - y1) * S;
  const len = Math.hypot(dx, dy);
  const ang = Math.atan2(dy, dx);
  // Round caps: the bar starts half a stroke before the point and ends half a stroke after it.
  const sx = DISC / 2 + x1 * S - Math.cos(ang) * (STROKE / 2);
  const sy = DISC / 2 + y1 * S - Math.sin(ang) * (STROKE / 2);
  const style = useAnimatedStyle(() => {
    const t = Math.min(Math.max(p.value, 0), 1);
    return { width: STROKE + len * t, opacity: t > 0.001 ? 1 : 0 };
  });
  return <Animated.View style={[styles.stroke, { left: sx, top: sy - STROKE / 2, transform: [{ rotate: `${ang}rad` }] }, style]} />;
}

function Ring({ color, delay, go }: { color: string; delay: number; go: number }) {
  const t = useSharedValue(0);
  useEffect(() => {
    if (!go) return;
    t.set(0);
    t.set(withDelay(delay, withTiming(1, { duration: 1300, easing: Easing.out(Easing.cubic) })));
  }, [go, delay, t]);
  const style = useAnimatedStyle(() => ({ opacity: t.value > 0 ? 0.55 * (1 - t.value) : 0, transform: [{ scale: 1 + 1.6 * t.value }] }));
  return <Animated.View pointerEvents="none" style={[styles.ring, { borderColor: color }, style]} />;
}

// Sparks: evenly spread with a fixed jitter, so every success looks the same and balanced.
const SPARKS = Array.from({ length: 18 }, (_, i) => {
  const a = (i / 18) * Math.PI * 2 + (i % 3) * 0.13;
  return { a, d: 112 + ((i * 37) % 60), size: 5 + ((i * 7) % 5), gold: i % 3 === 0, delay: (i % 4) * 25 };
});
function Spark({ a, d, size, gold, delay, go }: (typeof SPARKS)[number] & { go: number }) {
  const c = useTheme();
  const t = useSharedValue(0);
  useEffect(() => {
    if (!go) return;
    t.set(0);
    t.set(withDelay(140 + delay, withTiming(1, { duration: 950, easing: Easing.out(Easing.quad) })));
  }, [go, delay, t]);
  const style = useAnimatedStyle(() => {
    const k = t.value;
    return {
      opacity: k > 0 ? 1 - k * k : 0,
      transform: [{ translateX: Math.cos(a) * d * k }, { translateY: Math.sin(a) * d * k + 26 * k * k }, { scale: 1 - 0.5 * k }],
    };
  });
  return <Animated.View pointerEvents="none" style={[styles.spark, { width: size, height: size, borderRadius: size / 2, backgroundColor: gold ? c.accent : c.success }, style]} />;
}

function Result({ outcome, seq }: { outcome: PaymentOutcome; seq: number }) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const insets = useSafeAreaInsets();
  const ok = outcome.kind === 'success';
  const tint = ok ? c.success : c.danger;

  const disc = useSharedValue(0);
  const a = useSharedValue(0); // first stroke
  const b = useSharedValue(0); // second stroke
  const shake = useSharedValue(0);
  const bar = useSharedValue(0);
  const left = useRef(false);

  const goToTrips = () => {
    if (left.current) return;
    left.current = true;
    hide();
    if (outcome.next) {
      outcome.next.go?.();
      return;
    }
    // One action: pop back to the tabs and open Trips in the same step (two separate calls landed on Home).
    router.dismissTo('/trips');
  };
  const close = () => {
    if (left.current) return;
    left.current = true;
    hide();
  };
  const retry = () => {
    close();
    outcome.onRetry?.();
  };

  useEffect(() => {
    if (reduce) {
      disc.set(withTiming(1, { duration: 160 }));
      a.set(1);
      b.set(1);
    } else {
      disc.set(withSpring(1, { stiffness: 260, damping: 14, mass: 1 }));
      a.set(withDelay(200, withTiming(1, { duration: ok ? 170 : 200, easing: Easing.out(Easing.quad) })));
      b.set(withDelay(ok ? 370 : 330, withTiming(1, { duration: ok ? 260 : 200, easing: Easing.out(Easing.cubic) })));
      if (!ok) shake.set(withDelay(560, withSequence(withTiming(-12, { duration: 60 }), withTiming(10, { duration: 70 }), withTiming(-7, { duration: 70 }), withTiming(4, { duration: 60 }), withTiming(0, { duration: 60 }))));
    }
    // The vibration lands with the disc (only ever after the server's answer: this screen is shown with it).
    const feel = setTimeout(() => interact(ok ? 'paymentSuccess' : 'paymentFailed'), reduce ? 0 : 130);
    AccessibilityInfo.announceForAccessibility(ok ? `${outcome.title ?? 'Payment successful'}. ${outcome.amount}. ${outcome.detail ?? `Booking ${outcome.reference} is confirmed.`}` : `Payment failed. ${outcome.message ?? ''}`);
    let go: ReturnType<typeof setTimeout> | undefined;
    if (ok) {
      bar.set(withDelay(700, withTiming(1, { duration: AUTO_GO_MS - 700, easing: Easing.linear })));
      go = setTimeout(goToTrips, AUTO_GO_MS);
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (ok) goToTrips();
      else close();
      return true;
    });
    return () => {
      clearTimeout(feel);
      if (go) clearTimeout(go);
      back.remove();
    };
    // One run per result shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq]);

  const discStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }, { scale: disc.value }] }));
  const glowStyle = useAnimatedStyle(() => ({ opacity: 0.22 * Math.min(disc.value, 1), transform: [{ scale: 0.6 + 0.9 * disc.value }] }));
  const barStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: bar.value }] }));
  const go = reduce ? 0 : seq;

  return (
    <Animated.View
      entering={FadeIn.duration(180)}
      exiting={FadeOut.duration(220)}
      style={[StyleSheet.absoluteFill, styles.root, { backgroundColor: c.bg, paddingTop: insets.top + space.huge, paddingBottom: insets.bottom + space.xl }]}
      accessibilityViewIsModal
    >
      <View style={styles.stage}>
        <Animated.View pointerEvents="none" style={[styles.glow, { backgroundColor: tint }, glowStyle]} />
        {ok ? (
          <>
            <Ring color={tint} delay={120} go={go} />
            <Ring color={tint} delay={320} go={go} />
            <Ring color={tint} delay={520} go={go} />
            {SPARKS.map((s, i) => (
              <Spark key={i} {...s} go={go} />
            ))}
          </>
        ) : (
          <Ring color={tint} delay={120} go={go} />
        )}
        <Animated.View style={[styles.disc, { backgroundColor: tint }, discStyle]}>
          {ok ? (
            <>
              <Stroke x1={-22} y1={2} x2={-7} y2={17} p={a} />
              <Stroke x1={-7} y1={17} x2={24} y2={-16} p={b} />
            </>
          ) : (
            <>
              <Stroke x1={-17} y1={-17} x2={17} y2={17} p={a} />
              <Stroke x1={17} y1={-17} x2={-17} y2={17} p={b} />
            </>
          )}
        </Animated.View>
      </View>

      <View style={styles.copy}>
        <Animated.View entering={FadeInDown.delay(380).duration(420)}>
          <Text variant="hero" align="center">
            {outcome.title ?? (ok ? 'Payment successful' : 'Payment failed')}
          </Text>
        </Animated.View>
        <Animated.View entering={FadeInDown.delay(480).duration(420)} style={{ alignItems: 'center', gap: space.xs }}>
          <Text align="center" style={[styles.amount, { color: ok ? c.success : c.text }]} tabular>
            {outcome.amount}
          </Text>
          <Text variant="body" tone="secondary" align="center">
            {ok ? (outcome.detail ?? `Booking ${outcome.reference} is confirmed. Have a great drive.`) : (outcome.message ?? 'The payment did not go through.')}
          </Text>
        </Animated.View>
      </View>

      <Animated.View entering={FadeInDown.delay(620).duration(420)} style={styles.actions}>
        {ok ? (
          <>
            <Button label={outcome.next?.label ?? 'View my trips'} iconRight="arrow-forward" onPress={goToTrips} />
            <View style={[styles.track, { backgroundColor: c.surfaceSunken }]}>
              <Animated.View style={[styles.fill, { backgroundColor: c.success }, barStyle]} />
            </View>
            <Text variant="caption" tone="tertiary" align="center">
              {outcome.next ? 'Continuing in a moment' : 'Taking you to your trips'}
            </Text>
          </>
        ) : (
          <>
            {outcome.onRetry ? <Button label="Try again" icon="refresh" onPress={retry} /> : null}
            <Button label={outcome.onRetry ? 'Close' : 'Back to booking'} variant={outcome.onRetry ? 'ghost' : 'primary'} onPress={close} />
          </>
        )}
      </Animated.View>
    </Animated.View>
  );
}

/** Mount once, above the navigator. */
export function PaymentResultHost() {
  const { outcome, key } = usePaymentResult();
  return outcome ? <Result key={key} seq={key} outcome={outcome} /> : null;
}

const styles = StyleSheet.create({
  root: { zIndex: 100, elevation: 100, paddingHorizontal: space.xl, justifyContent: 'space-between' },
  stage: { height: DISC * 2.6, alignItems: 'center', justifyContent: 'center' },
  glow: { position: 'absolute', width: DISC * 1.9, height: DISC * 1.9, borderRadius: DISC },
  ring: { position: 'absolute', width: DISC, height: DISC, borderRadius: DISC / 2, borderWidth: 2 },
  spark: { position: 'absolute' },
  disc: { width: DISC, height: DISC, borderRadius: DISC / 2 },
  stroke: { position: 'absolute', height: STROKE, borderRadius: STROKE / 2, backgroundColor: '#fff', transformOrigin: 'left center' },
  copy: { gap: space.md, alignItems: 'center' },
  amount: { fontSize: 40, lineHeight: 48, fontFamily: 'PlusJakartaSans_800ExtraBold', letterSpacing: -1 },
  actions: { gap: space.md, width: '100%', maxWidth: 420, alignSelf: 'center' },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { flex: 1, transformOrigin: 'left center' },
});

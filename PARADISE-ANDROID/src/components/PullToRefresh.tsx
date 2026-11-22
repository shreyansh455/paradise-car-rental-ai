import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, Easing, runOnJS, useAnimatedStyle, useFrameCallback, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useReduceMotion } from '@/lib/accessibility';
import { interact } from '@/lib/feedback';
import { useTheme } from '@/theme/ThemeProvider';
import { font } from '@/theme/tokens';

/*
 * Pull to refresh: the "Pull to Refresh" motion study (designbookmark.com/motion, pull-refresh) rebuilt for the app.
 * Pulling the list down meets rubber resistance (half speed for the first 180 px, then it stiffens). A gold drop
 * stretches out of a small handle and swells as you pull; past 88 px it pops (and you feel it), snaps off the handle
 * and, on release, turns into the spinner while the list waits 76 px down. When the update is in, the list springs home.
 * Springs (stiffness / damping, mass 1), from the original's tokens.css and pull.js:
 *   list held by the finger 900/50 (--spring-follow) · list springing back 260/18 (--pull-return)
 *   drop position 380/20 · drop size 420/18 · spinner 400/26
 * The springs are stepped by hand, as in the original (4 sub-steps a frame, at most 1/30 s), because the drop's
 * stretch and the pop at the threshold need their velocity. Reduce motion turns every spring critically damped.
 * The original's goo filter (an SVG blur) doesn't exist on Android, so a neck that thins and breaks as the drop
 * moves away does the same job.
 */

const TH = 88; // --pull-threshold
const HOLD = 76; // the list's offset while updating (the original's 64, plus room for the words under the spinner)
const HOLD_DROP = 30; // the spinner's centre while updating
const REST_Y = 5;
const REST_S = 0.25;
const MIN_HOLD_MS = 700; // a fast reply still shows the snap-off and the spinner
const SETTLE_MS = 600;
const SIZE = 32;
const NECK_H = 100;

const IDLE = 0;
const PULLING = 1;
const LOADING = 2;
const SETTLING = 3;

// Half speed at first so the threshold is easy to reach, then real resistance.
function rubber(d: number) {
  'worklet';
  const x = Math.max(0, d);
  return x <= 180 ? x * 0.55 : 99 + 60 * (1 - 1 / (((x - 180) * 0.55) / 60 + 1));
}
function clamp(v: number, a: number, b: number) {
  'worklet';
  return Math.max(a, Math.min(b, v));
}

export interface PullScrollProps {
  onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
  scrollEventThrottle: number;
}

export function PullToRefresh({
  refreshing,
  onRefresh,
  transparent,
  children,
}: {
  refreshing?: boolean;
  onRefresh: () => void;
  /** Let a background show through the list (the handle and drop then hide until you pull). */
  transparent?: boolean;
  children: (scroll: PullScrollProps) => ReactNode;
}) {
  const c = useTheme();
  const reduce = useReduceMotion();

  const mode = useSharedValue(IDLE);
  const armed = useSharedValue(false);
  const atTop = useSharedValue(true);
  // Springs: list offset (P), drop centre (D), drop size (S), spinner (G); x = value, v = velocity, t = target.
  const Px = useSharedValue(0);
  const Pv = useSharedValue(0);
  const Pt = useSharedValue(0);
  const Dx = useSharedValue(REST_Y);
  const Dv = useSharedValue(0);
  const Sx = useSharedValue(REST_S);
  const Sv = useSharedValue(0);
  const Gx = useSharedValue(0);
  const Gv = useSharedValue(0);
  const spin = useSharedValue(0);

  const [loading, setLoading] = useState(false);
  const [minDone, setMinDone] = useState(false);
  const minTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (minTimer.current && clearTimeout(minTimer.current)), []);

  // Frames run only while something moves (set from the gesture and the frame loop).
  const [frames, setFrames] = useState(false);
  const stopFrames = () => {
    if (mode.get() === IDLE) setFrames(false);
  };
  const startFrames = () => setFrames(true);

  const frame = useFrameCallback((f) => {
    'worklet';
    const dt = Math.min((f.timeSincePreviousFrame ?? 16) / 1000, 1 / 30) / 4;
    const m = mode.value;
    const damp = (k: number, d: number) => (reduce ? 2 * Math.sqrt(k) : d);
    const pk = m === PULLING ? 900 : 260;
    const pc = damp(pk, m === PULLING ? 50 : 18);
    let px = Px.value, pv = Pv.value, dx = Dx.value, dv = Dv.value, sx = Sx.value, sv = Sv.value, gx = Gx.value, gv = Gv.value;
    const pt = Pt.value;
    for (let i = 0; i < 4; i++) {
      const p = clamp(px / TH, 0, 1);
      let dt_ = REST_Y, st = REST_S, gt = 0;
      if (m === PULLING) {
        dt_ = Math.max(REST_Y, px * 0.5);
        st = REST_S + (1 - REST_S) * p;
      } else if (m === LOADING) {
        dt_ = HOLD_DROP;
        st = 1;
        gt = 1;
      }
      pv += (-pk * (px - pt) - pc * pv) * dt;
      px += pv * dt;
      dv += (-380 * (dx - dt_) - damp(380, 20) * dv) * dt;
      dx += dv * dt;
      sv += (-420 * (sx - st) - damp(420, 18) * sv) * dt;
      sx += sv * dt;
      gv += (-400 * (gx - gt) - damp(400, 26) * gv) * dt;
      gx += gv * dt;
    }
    Px.set(px);
    Pv.set(pv);
    Dx.set(dx);
    Dv.set(dv);
    Sx.set(sx);
    Sv.set(sv);
    Gx.set(gx);
    Gv.set(gv);
    // Everything is home: stop asking for frames.
    if (m === IDLE && Math.abs(px) < 0.1 && Math.abs(pv) < 0.1 && Math.abs(gx) < 0.01 && Math.abs(sx - REST_S) < 0.01 && Math.abs(dx - REST_Y) < 0.1) {
      Px.set(0);
      Pv.set(0);
      runOnJS(stopFrames)();
    }
  }, false);

  useEffect(() => {
    frame.setActive(frames);
  }, [frames, frame]);

  function startRefresh() {
    setLoading(true);
    setMinDone(false);
    AccessibilityInfo.announceForAccessibility('Updating');
    if (minTimer.current) clearTimeout(minTimer.current);
    minTimer.current = setTimeout(() => setMinDone(true), MIN_HOLD_MS);
    onRefresh();
  }

  // The spinner holds until the update is in (and for at least 0.7 s), then the list springs home.
  const done = loading && minDone && !refreshing;
  useEffect(() => {
    if (!done) return;
    mode.set(SETTLING);
    Pt.set(0);
    const t = setTimeout(() => {
      mode.set(IDLE);
      armed.set(false);
      setLoading(false);
      setMinDone(false);
    }, SETTLE_MS);
    return () => clearTimeout(t);
  }, [done, mode, Pt, armed]);

  // The spinner's arc turns once every 0.8 s, only while it is showing.
  useEffect(() => {
    if (loading) spin.set(withRepeat(withTiming(1, { duration: 800, easing: Easing.linear }), -1, false));
    else {
      cancelAnimation(spin);
      spin.set(0);
    }
  }, [loading, spin]);

  // Only switched on while the list is at its top: a downward drag then becomes a pull, an upward or sideways one
  // fails it straight away and stays a scroll or a swipe. Anywhere further down the list just scrolls.
  const pan = usePanGesture({
    enabled: atTop,
    activeOffsetY: 5,
    failOffsetY: -5,
    failOffsetX: [-12, 12],
    onActivate: () => {
      'worklet';
      if (mode.value !== IDLE) return; // already updating
      mode.set(PULLING);
      armed.set(false);
      runOnJS(startFrames)();
    },
    onUpdate: (e) => {
      'worklet';
      if (mode.value !== PULLING) return;
      const p = rubber(e.translationY);
      Pt.set(p);
      const over = p >= TH;
      if (over && !armed.value) {
        armed.set(true);
        if (!reduce) Sv.set(Sv.value + 4); // the drop pops
        runOnJS(interact)('pullToRefresh');
      } else if (!over && armed.value) armed.set(false);
    },
    onFinalize: () => {
      'worklet';
      if (mode.value !== PULLING) return;
      if (Pt.value >= TH) {
        mode.set(LOADING);
        Pt.set(HOLD);
        runOnJS(startRefresh)();
      } else {
        mode.set(IDLE);
        armed.set(false);
        Pt.set(0);
      }
    },
  });

  const list = useAnimatedStyle(() => ({ transform: [{ translateY: Px.value }] }));
  // Over a see-through list the handle would show at rest, so the whole drawing fades in with the pull.
  const layer = useAnimatedStyle(() => ({ opacity: transparent ? clamp(Px.value / 14, 0, 1) : 1 }));
  // The drop stretches along its path while it moves fast; it fades out under the spinner.
  const drop = useAnimatedStyle(() => {
    const st = reduce ? 1 : 1 + clamp(Math.abs(Dv.value) / 1600, 0, 0.35);
    return {
      opacity: 1 - clamp(Gx.value, 0, 1),
      transform: [{ translateY: Dx.value - SIZE / 2 }, { scaleX: Sx.value / st }, { scaleY: Sx.value * st }],
    };
  });
  // The neck that joins the drop to the handle: thins as the gap between them grows and breaks at 14 px.
  const neck = useAnimatedStyle(() => {
    const r = (SIZE / 2) * Sx.value;
    const gap = Dx.value - r - (REST_Y + 3);
    const f = clamp(1 - gap / 14, 0, 1) * (1 - clamp(Gx.value, 0, 1));
    return { opacity: f > 0.02 ? 1 : 0, transform: [{ scaleX: f * clamp(r / 7, 0, 1) }, { scaleY: clamp(Dx.value - REST_Y, 0, NECK_H) / NECK_H }] };
  });
  const spinner = useAnimatedStyle(() => ({
    opacity: clamp(Gx.value, 0, 1),
    transform: [{ translateY: Dx.value - SIZE / 2 }, { scale: 0.6 + 0.4 * Gx.value }],
  }));
  const arc = useAnimatedStyle(() => ({ transform: [{ rotate: `${45 + spin.value * 360}deg` }] }));
  // Words under the drop, once there is room for them.
  const words = useAnimatedStyle(() => ({ opacity: clamp((Px.value - 52) / 20, 0, 1), transform: [{ translateY: Dx.value + SIZE / 2 + 6 }] }));
  const wPull = useAnimatedStyle(() => ({ opacity: mode.value === PULLING && !armed.value ? 1 : 0 }));
  const wRelease = useAnimatedStyle(() => ({ opacity: mode.value === PULLING && armed.value ? 1 : 0 }));
  const wLoading = useAnimatedStyle(() => ({ opacity: mode.value === LOADING ? 1 : 0 }));
  const wDone = useAnimatedStyle(() => ({ opacity: mode.value === SETTLING ? 1 : 0 }));

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const top = e.nativeEvent.contentOffset.y <= 1;
    if (top !== atTop.get()) atTop.set(top);
  };
  const label = [styles.word, { color: c.textTertiary }];

  return (
    <View style={styles.wrap}>
      <Animated.View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={[styles.layer, layer]}>
        <View style={[styles.handle, { backgroundColor: c.accent }]} />
        <Animated.View style={[styles.neck, { backgroundColor: c.accent }, neck]} />
        <Animated.View style={[styles.drop, { backgroundColor: c.accent }, drop]} />
        <Animated.View style={[styles.drop, styles.spin, { backgroundColor: c.accent }, spinner]}>
          <Animated.View style={[styles.arc, { borderTopColor: c.onAccent }, arc]} />
        </Animated.View>
        <Animated.View style={[styles.words, words]}>
          <Animated.Text style={[label, wPull]}>Pull to refresh</Animated.Text>
          <Animated.Text style={[label, styles.over, wRelease]}>Release to refresh</Animated.Text>
          <Animated.Text style={[label, styles.over, wLoading]}>Updating…</Animated.Text>
          <Animated.Text style={[label, styles.over, wDone]}>Up to date</Animated.Text>
        </Animated.View>
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.list, { backgroundColor: transparent ? 'transparent' : c.bg }, list]}>{children({ onScroll, scrollEventThrottle: 16 })}</Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, overflow: 'hidden' },
  layer: { position: 'absolute', left: 0, right: 0, top: 0, height: 140 },
  handle: { position: 'absolute', top: REST_Y - 3, left: '50%', marginLeft: -22, width: 44, height: 6, borderRadius: 3 },
  neck: { position: 'absolute', top: REST_Y, left: '50%', marginLeft: -7, width: 14, height: NECK_H, borderRadius: 7, transformOrigin: 'top' },
  drop: { position: 'absolute', top: 0, left: '50%', marginLeft: -SIZE / 2, width: SIZE, height: SIZE, borderRadius: SIZE / 2 },
  spin: { alignItems: 'center', justifyContent: 'center' },
  arc: { width: 20, height: 20, borderRadius: 10, borderWidth: 3, borderColor: 'transparent' },
  words: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' },
  word: { fontFamily: font.medium, fontSize: 12, lineHeight: 16 },
  over: { position: 'absolute', top: 0 },
  list: { flex: 1 },
});

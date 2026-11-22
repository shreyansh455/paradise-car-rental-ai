import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, useExclusiveGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  Keyframe,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useReduceMotion } from '@/lib/accessibility';
import { interact } from '@/lib/feedback';
import { play } from '@/lib/haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { font } from '@/theme/tokens';

/*
 * Slide to confirm, rebuilt for React Native from Kokonut UI's "Slide to Confirm" (MIT, kokonutui.com,
 * @dorianbaffier), with its timing and movement:
 *   drag spring 520/42 · commit past 90 %, or a flick faster than 900 px/s from 45 % · rubber band 8 px past the
 *   ends · the ink floods the track in 0.36 s (ease-out 0.23,1,0.32,1) · at least 0.8 s of spinner · a tap nudges
 *   the thumb 28 px in 0.18 s to show the way · labels swap in 0.26 s · a rejected action springs the thumb home
 *   (the ink drains in 0.3 s) · the rewind runs 0.6 s ease-in-out (0.65,0,0.35,1).
 */

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const EASE_IN_OUT = Easing.bezier(0.65, 0, 0.35, 1);
const HEIGHT = 58;
const INSET = 4;
const THUMB = HEIGHT - INSET * 2;
const COMMIT_AT = 0.9;
/** Haptic detents along the track. */
const DETENTS = 12;
const FLICK_SPEED = 900;
const FLICK_FROM = 0.45;
const OVERDRAG = 8;
const TAP_SLOP = 4;

type Phase = 'idle' | 'dragging' | 'confirming' | 'done';

// Labels swap like the original: the new one rises 8 px into place while the old one rises away.
const LABEL_IN = new Keyframe({ 0: { opacity: 0, transform: [{ translateY: 8 }] }, 100: { opacity: 1, transform: [{ translateY: 0 }], easing: EASE_OUT } }).duration(260);
const LABEL_OUT = new Keyframe({ 0: { opacity: 1, transform: [{ translateY: 0 }] }, 100: { opacity: 0, transform: [{ translateY: -8 }], easing: EASE_OUT } }).duration(260);

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface SlideToConfirmProps {
  /** What sliding does, e.g. "Slide to pay ₹5,084". */
  label: string;
  /** Shown while `onConfirm` runs. */
  confirmingLabel?: string;
  /** Shown once it is done, e.g. "Paid". */
  doneLabel?: string;
  /** The real work. A rejected promise sends the thumb back to the start. */
  onConfirm: () => Promise<unknown>;
  /** Go back to the start this many ms after it is done. `null` stays done. */
  resetAfter?: number | null;
  disabled?: boolean;
  /** 'payment' uses the payment cues (verified success / gentle failure) instead of the generic ones. */
  kind?: 'payment' | 'action';
  /** false when a bigger result screen plays the success / failure feedback itself. */
  feedback?: boolean;
}

export function SlideToConfirm({ label, confirmingLabel = 'Processing', doneLabel = 'Done', onConfirm, resetAfter = null, disabled = false, kind = 'action', feedback = true }: SlideToConfirmProps) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const [phase, setPhase] = useState<Phase>('idle');
  const [armed, setArmed] = useState(false);
  const [W, setW] = useState(0);
  const x = useSharedValue(0);
  const cover = useSharedValue(0);
  const from = useSharedValue(0);
  const armedSV = useSharedValue(false);
  const detentSV = useSharedValue(0);
  const spin = useSharedValue(0);
  const run = useRef(0);
  const confirmRef = useRef(onConfirm);
  useEffect(() => {
    confirmRef.current = onConfirm;
  }, [onConfirm]);
  useEffect(
    () => () => {
      run.current += 1;
    },
    [],
  );
  const max = Math.max(0, W - THUMB - INSET * 2);

  const spring = (velocity = 0) => (reduce ? { duration: 150, easing: EASE_OUT } : { stiffness: 520, damping: 42, mass: 1, velocity });

  // The ink drains back behind the thumb as it springs home.
  const settleBack = (velocity = 0) => {
    setArmed(false);
    armedSV.set(false);
    setPhase('idle');
    cover.set(withTiming(0, { duration: reduce ? 0 : 300, easing: EASE_OUT }));
    x.set(reduce ? withTiming(0, { duration: 150, easing: EASE_OUT }) : withSpring(0, spring(velocity)));
  };
  // The reset nobody asked for runs slower, so it reads as a rewind.
  const rewind = () => {
    setArmed(false);
    armedSV.set(false);
    setPhase('idle');
    const d = reduce ? 0 : 600;
    cover.set(withTiming(0, { duration: d * 0.6, easing: EASE_OUT }));
    x.set(withTiming(0, { duration: d, easing: EASE_IN_OUT }));
  };

  // One motion from release to result: the thumb carries on to the end while the ink floods the track and the
  // label turns to "Paying"; the work starts at once instead of waiting for the thumb to land.
  const commit = async (velocity: number, glide = false) => {
    const id = ++run.current;
    const alive = () => run.current === id;
    setPhase('confirming');
    setArmed(true);
    play('press');
    x.set(glide && !reduce ? withTiming(max, { duration: 420, easing: EASE_IN_OUT }) : reduce ? withTiming(max, { duration: 150, easing: EASE_OUT }) : withSpring(max, spring(velocity)));
    cover.set(withTiming(1, { duration: reduce ? 0 : 360, easing: EASE_OUT }));
    try {
      // A floor on the wait, so a fast answer doesn't flash the spinner.
      await Promise.all([confirmRef.current(), wait(800)]);
    } catch {
      if (alive()) {
        // A gentle "no": the error cue in step with a small sideways shake as the thumb springs home.
        if (feedback) interact(kind === 'payment' ? 'paymentFailed' : 'actionFailed');
        if (!reduce) shake.set(withSequence(withTiming(-7, { duration: 55 }), withTiming(6, { duration: 65 }), withTiming(-3, { duration: 65 }), withTiming(0, { duration: 65 })));
        settleBack();
      }
      return;
    }
    if (!alive()) return;
    // Success comes only after the work resolved (for payments: after the server verified the payment).
    if (feedback) interact(kind === 'payment' ? 'paymentSuccess' : 'saved');
    setPhase('done');
    if (resetAfter === null) return;
    await wait(resetAfter);
    if (alive()) rewind();
  };

  const shake = useSharedValue(0);
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));

  // Icon states, 200 ms ease-out (the spinner appears 100 ms late, so quick answers don't flash it).
  const busyV = useSharedValue(0);
  const doneV = useSharedValue(0);
  const armedV = useSharedValue(0);
  useEffect(() => {
    const d = reduce ? 0 : 200;
    busyV.set(phase === 'confirming' ? withDelay(d ? 100 : 0, withTiming(1, { duration: d, easing: EASE_OUT })) : withTiming(0, { duration: d, easing: EASE_OUT }));
    doneV.set(withTiming(phase === 'done' ? 1 : 0, { duration: d, easing: EASE_OUT }));
  }, [phase, busyV, doneV, reduce]);
  useEffect(() => {
    armedV.set(withTiming(armed ? 1 : 0, { duration: reduce ? 0 : 200, easing: EASE_OUT }));
  }, [armed, armedV, reduce]);

  // The spinner turns once every 0.7 s while busy.
  useEffect(() => {
    if (phase === 'confirming') spin.set(withRepeat(withTiming(spin.value + 360, { duration: 700, easing: Easing.linear }), -1, false));
    else cancelAnimation(spin);
  }, [phase, spin]);

  const band = (raw: number, m: number) => {
    'worklet';
    if (raw > m) return m + OVERDRAG * (1 - Math.exp(-(raw - m) / 40));
    if (raw < 0) return -OVERDRAG * (1 - Math.exp(raw / 40));
    return raw;
  };
  const idle = phase === 'idle' && !disabled && W > 0;
  // Gestures stay on while dragging: turning them off when the drag starts would cancel that same drag.
  const canDrag = (phase === 'idle' || phase === 'dragging') && !disabled && W > 0;
  const pan = usePanGesture({
    enabled: canDrag,
    activeOffsetX: [-TAP_SLOP, TAP_SLOP],
    failOffsetY: [-16, 16],
    onActivate: () => {
      'worklet';
      cancelAnimation(x);
      from.set(x.value);
      detentSV.set(Math.floor((x.value / Math.max(1, max)) * DETENTS));
      runOnJS(setPhase)('dragging');
    },
    onUpdate: (e) => {
      'worklet';
      const raw = from.value + e.translationX;
      x.set(band(raw, max));
      const isArmed = raw >= max * COMMIT_AT;
      // Detents that get firmer along the track: light for the first third, medium, then heavy; reaching the
      // release point gives a firm confirm. They fire both ways, like a ratchet. (A fast slide skips most of them:
      // the HapticManager never repeats a cue within 90 ms.)
      const p = Math.min(Math.max(raw / Math.max(1, max), 0), 1);
      const detent = Math.floor(p * DETENTS);
      if (detent !== detentSV.value) {
        detentSV.set(detent);
        if (!isArmed && detent > 0) runOnJS(play)(p < 0.34 ? 'slideLight' : p < 0.67 ? 'slideMedium' : 'slideHeavy');
      }
      if (isArmed !== armedSV.value) {
        armedSV.set(isArmed);
        runOnJS(setArmed)(isArmed);
        if (isArmed) runOnJS(play)('success');
      }
    },
    onDeactivate: (e) => {
      'worklet';
      const progress = x.value / Math.max(1, max);
      const flicked = e.velocityX > FLICK_SPEED && progress > FLICK_FROM;
      if (progress >= COMMIT_AT || flicked) runOnJS(commit)(e.velocityX);
      else runOnJS(settleBack)(e.velocityX);
    },
  });
  // A tap shows which way to go: a short nudge that springs back.
  const tap = useTapGesture({
    enabled: canDrag,
    onDeactivate: (e) => {
      'worklet';
      if (e.canceled || reduce) return;
      x.set(withSequence(withTiming(28, { duration: 180, easing: EASE_OUT }), withSpring(0, { stiffness: 520, damping: 42, mass: 1 })));
    },
  });

  // A drag wins over a tap (a press that moves more than 4 px is a drag).
  const gesture = useExclusiveGestures(pan, tap);

  // The ink runs from the left edge to just past the thumb's middle, so the label turns light as the thumb wipes
  // over it; once committed it floods the rest. It is drawn as a window anchored at the left edge whose width
  // follows the thumb, over a fill (and label) that stays put. (A sliding window with counter-moving content was
  // tried first, but Android 11 did not move the clipped window.)
  const clip = () => {
    'worklet';
    return (1 - cover.value) * Math.max(0, W - x.value - INSET - THUMB / 2);
  };
  const inkWindow = useAnimatedStyle(() => ({ opacity: Math.min(1, Math.max(0, x.value / 20 + cover.value)), width: Math.max(0, W - clip()) }));
  const emptyLabel = useAnimatedStyle(() => ({ opacity: Math.max(0, 1 - (x.value / Math.max(1, max)) * 0.55) }));
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const spinner = useAnimatedStyle(() => ({ opacity: busyV.value, transform: [{ rotate: `${spin.value}deg` }] }));
  const arrowStyle = useAnimatedStyle(() => ({ opacity: 1 - Math.max(busyV.value, doneV.value), transform: [{ translateX: armedV.value * 2 + Math.max(busyV.value, doneV.value) * 6 }] }));
  const checkStyle = useAnimatedStyle(() => ({ opacity: doneV.value, transform: [{ scale: 0.5 + 0.5 * doneV.value }] }));

  const done = phase === 'done';
  const busy = phase === 'confirming';
  const stage = busy ? 'busy' : done ? 'done' : 'slide';
  const stageLabel = busy ? `${confirmingLabel}…` : done ? doneLabel : label;
  const ink = done ? c.success : c.accent;
  const onInk = done ? '#fff' : c.onAccent;
  const swap = (d: number) => (reduce ? undefined : d);

  return (
    <Animated.View
      onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityHint="Slide right to confirm, or double tap to confirm."
      accessibilityState={{ disabled: disabled || phase !== 'idle', busy }}
      accessibilityValue={{ text: busy ? `${confirmingLabel}…` : done ? doneLabel : '' }}
      accessibilityActions={[{ name: 'activate' }, { name: 'increment' }]}
      onAccessibilityAction={() => {
        if (idle) void commit(0, true);
      }}
      style={[styles.track, { backgroundColor: c.surfaceSunken, borderColor: c.border, opacity: disabled ? 0.5 : 1 }, shakeStyle]}
    >
      {/* The label as it reads on the empty track, nudged off the thumb by half its width. */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center, { paddingLeft: 24 }, emptyLabel]}>
        <Animated.Text style={[styles.label, { color: c.textSecondary }]} numberOfLines={1}>
          {label}
        </Animated.Text>
      </Animated.View>

      {/* The ink the thumb leaves behind, with the label on it. It turns green in place when the work is done. */}
      {W ? (
        <Animated.View pointerEvents="none" style={[styles.inkWindow, { borderTopRightRadius: HEIGHT / 2, borderBottomRightRadius: HEIGHT / 2 }, inkWindow]}>
          <Animated.View style={{ width: W, height: '100%', backgroundColor: ink }}>
            <Animated.View key={stage} entering={swap(260) ? LABEL_IN : undefined} exiting={swap(260) ? LABEL_OUT : undefined} style={[StyleSheet.absoluteFill, styles.center, stage === 'slide' ? { paddingLeft: 24 } : { paddingRight: 24 }]}>
              <Animated.Text style={[styles.label, { color: onInk }]} numberOfLines={1}>
                {stageLabel}
              </Animated.Text>
            </Animated.View>
          </Animated.View>
        </Animated.View>
      ) : null}

      <GestureDetector gesture={gesture}>
        <Animated.View style={[styles.thumb, { backgroundColor: c.surface, shadowColor: '#000' }, thumb]}>
          {/* Arrow, spinner and check share one spot and cross-fade (200 ms), as in the original. */}
          <View style={styles.iconBox}>
            <Animated.View style={[StyleSheet.absoluteFill, styles.center, arrowStyle]}>
              <Ionicons name="arrow-forward" size={21} color={c.accentText} />
            </Animated.View>
            <Animated.View style={[styles.spinner, { borderColor: c.border, borderTopColor: c.accentText }, spinner]} />
            <Animated.View style={[StyleSheet.absoluteFill, styles.center, checkStyle]}>
              <Ionicons name="checkmark" size={24} color={c.success} />
            </Animated.View>
          </View>
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  track: { height: HEIGHT, borderRadius: HEIGHT / 2, borderWidth: 1, overflow: 'hidden', justifyContent: 'center' },
  center: { alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: font.semibold, fontSize: 15 },
  inkWindow: { position: 'absolute', top: 0, bottom: 0, left: 0, overflow: 'hidden' },
  thumb: {
    position: 'absolute',
    left: INSET - 1,
    top: INSET - 1,
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.18,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  iconBox: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center' },
  spinner: { width: 22, height: 22, borderRadius: 11, borderWidth: 2.5 },
});

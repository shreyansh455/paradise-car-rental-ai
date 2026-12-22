import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { useReduceMotion } from '@/lib/accessibility';
import { play } from '@/lib/haptics';
import { DrawnCheck } from './DrawnCheck';
import { useTheme } from '@/theme/ThemeProvider';
import { font, radius } from '@/theme/tokens';

/*
 * Six-box code entry: the "OTP code" motion study (designbookmark.com/motion, otp-code) rebuilt for the app,
 * with the original spring values (stiffness / damping, mass 1):
 *   a new digit drops 14 px into place 520/16 and fades in 400/28; the active box lights up 300/26;
 *   on a full code the gaps close 260/24 (0.25 s later) and the boxes run into one pill;
 *   it turns green and says "Verified" (softened to 160/26 for a calmer, premium moment; only once the server has said
 *   yes): a white disc draws its tick, a green ring ripples out once, a sheen crosses the pill, and the phone gives a
 *   rich double pulse as the green lands.
 * A wrong code pulls the pill apart again, shakes it and tints it red.
 * One hidden input takes the keystrokes, so SMS autofill and paste still work.
 */

export type OtpStatus = 'idle' | 'checking' | 'verified' | 'error';

const N = 6;
const GAP = 8;
const H = 60;
const R = radius.md; // 14, the same corner as the original
const sp = (stiffness: number, damping: number, reduce: boolean) => ({ stiffness, damping: reduce ? 2 * Math.sqrt(stiffness) : damping, mass: 1 });

function Box({ i, digit, active, bw, m, g, err, reduce, staff }: { i: number; digit: string; active: boolean; bw: number; m: SharedValue<number>; g: SharedValue<number>; err: SharedValue<number>; reduce: boolean; staff: boolean }) {
  const c = useTheme();
  const y = useSharedValue(staff && !reduce ? 10 : 0);
  const o = useSharedValue(digit ? 1 : 0);
  const a = useSharedValue(active ? 1 : 0);
  const caret = useSharedValue(0);
  const enterOp = useSharedValue(staff && !reduce ? 0 : 1);
  // The last digit stays on screen while it fades out (updated during render, not in an effect).
  const [shown, setShown] = useState(digit);
  const [prev, setPrev] = useState(digit);
  if (digit !== prev) {
    setPrev(digit);
    if (digit) setShown(digit);
  }

  useEffect(() => {
    if (!staff || reduce) return;
    enterOp.set(withDelay(i * 42, withTiming(1, { duration: 280, easing: Easing.out(Easing.cubic) })));
    y.set(withDelay(i * 42, withSpring(0, sp(380, 24, reduce))));
  }, [staff, reduce, i, enterOp, y]);

  // A new digit drops in from 14 px above with a bounce; a removed one fades out.
  useEffect(() => {
    if (digit) {
      y.set(-14);
      y.set(withSpring(0, sp(520, 16, reduce)));
      o.set(0);
      o.set(withSpring(1, sp(400, 28, reduce)));
    } else {
      o.set(withSpring(0, sp(400, 28, reduce)));
    }
  }, [digit, y, o, reduce]);
  useEffect(() => {
    a.set(withSpring(active ? 1 : 0, sp(300, 26, reduce)));
  }, [active, a, reduce]);
  // The caret blinks in the active empty box: on for 0.67 s of every 1.11 s, as in the original.
  useEffect(() => {
    if (active && !digit) {
      caret.set(withRepeat(withSequence(withTiming(1, { duration: 0 }), withDelay(667, withTiming(0, { duration: 0 })), withDelay(444, withTiming(0, { duration: 0 }))), -1));
    } else caret.set(0);
  }, [active, digit, caret]);

  const first = i === 0;
  const last = i === N - 1;
  const box = useAnimatedStyle(() => {
    const mm = Math.min(Math.max(m.value, 0), 1);
    const gap = GAP * (1 - mm);
    const total = bw * N + gap * (N - 1);
    return { opacity: enterOp.value, transform: [{ translateX: i * (bw + gap) - (total - (bw * N + GAP * (N - 1))) / 2 }] };
  });
  // The fill stretches right to cover the closing gap; inner corners square off as the boxes join.
  const activeBg = staff ? 'rgba(217,188,134,0.16)' : c.accentSoft;
  const activeEdge = staff ? '#F3DDAE' : c.accent;
  const fill = useAnimatedStyle(() => {
    const mm = Math.min(Math.max(m.value, 0), 1);
    const r = R * (1 - mm);
    const gg = Math.min(Math.max(g.value, 0), 1);
    const aa = Math.min(Math.max(a.value, 0), 1);
    const base = interpolateColor(aa, [0, 1], [c.surface, activeBg]);
    const green = interpolateColor(gg, [0, 1], [base, c.success]);
    const bg = interpolateColor(err.value, [0, 1], [green, c.dangerSoft]);
    const edge = interpolateColor(err.value, [0, 1], [interpolateColor(aa * (1 - gg), [0, 1], [c.border, activeEdge]), c.danger]);
    return {
      backgroundColor: bg,
      // Joined boxes become one pill: their edges melt into the fill so no seams show between them.
      borderColor: interpolateColor(mm, [0, 1], [edge, bg]),
      borderTopLeftRadius: first ? R : r,
      borderBottomLeftRadius: first ? R : r,
      borderTopRightRadius: last ? R : r,
      borderBottomRightRadius: last ? R : r,
      // Grow into the closing gap without overlapping the next box (translucent fills would show seams).
      transform: [{ scaleX: last ? 1 : (bw + Math.min(GAP * mm, GAP * (1 - mm)) + 0.5) / bw }],
    };
  });
  const digitStyle = useAnimatedStyle(() => ({
    opacity: Math.min(Math.max(o.value, 0), 1) * (1 - Math.min(Math.max(g.value, 0), 1)),
    transform: [{ translateY: y.value }],
  }));
  const caretStyle = useAnimatedStyle(() => ({ opacity: a.value > 0.5 ? caret.value : 0 }));

  return (
    <Animated.View style={[styles.box, { width: bw }, box]}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.fill, fill]} />
      <Animated.Text style={[styles.digit, { color: c.text }, digitStyle]}>{shown}</Animated.Text>
      <Animated.View style={[styles.caret, { backgroundColor: staff ? '#F3DDAE' : c.text }, caretStyle]} />
    </Animated.View>
  );
}

export function OtpInput({
  value,
  onChange,
  error,
  status,
  autoFocus = true,
  variant = 'default',
  successLabel = 'Verified',
  shakeKey = 0,
  disabled = false,
}: {
  value: string;
  onChange: (v: string) => void;
  error?: boolean;
  status?: OtpStatus;
  autoFocus?: boolean;
  variant?: 'default' | 'staff';
  successLabel?: string;
  shakeKey?: number;
  disabled?: boolean;
}) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const staff = variant === 'staff';
  const ref = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [w, setW] = useState(0);
  const m = useSharedValue(0);
  const g = useSharedValue(0);
  const err = useSharedValue(0);
  const shake = useSharedValue(0);
  const tick = useSharedValue(0);
  const ring = useSharedValue(0);
  const sheen = useSharedValue(0);
  const st: OtpStatus = status ?? (error ? 'error' : 'idle');
  // Trigger a fresh shake whenever shakeKey increments (handles consecutive wrong codes).
  useEffect(() => {
    if (!shakeKey || reduce) return;
    shake.set(withSpring(0, { stiffness: 520, damping: 12, mass: 1, velocity: 700 }));
  }, [shakeKey, reduce, shake]);
  // The double pulse lands with the green, once per verification.
  useEffect(() => {
    if (st !== 'verified') return;
    const t = setTimeout(() => play('verified'), reduce ? 0 : 600);
    return () => clearTimeout(t);
  }, [st, reduce]);

  useEffect(() => {
    if (st === 'checking') {
      m.set(withDelay(300, withSpring(1, sp(200, 24, reduce))));
      err.set(withTiming(0, { duration: 150 }));
    } else if (st === 'verified') {
      m.set(withSpring(1, sp(200, 24, reduce)));
      g.set(withDelay(420, withSpring(1, sp(160, 26, reduce))));
      tick.set(0);
      tick.set(withDelay(640, withTiming(1, { duration: 480, easing: Easing.out(Easing.cubic) })));
      ring.set(0);
      ring.set(reduce ? 0 : withDelay(620, withTiming(1, { duration: 950, easing: Easing.out(Easing.cubic) })));
      sheen.set(0);
      sheen.set(reduce ? 0 : withDelay(900, withTiming(1, { duration: 900, easing: Easing.inOut(Easing.quad) })));
    } else if (st === 'error') {
      m.set(withSpring(0, sp(260, 24, reduce)));
      g.set(withSpring(0, sp(220, 28, reduce)));
      err.set(withSequence(withTiming(1, { duration: 120 }), withDelay(900, withTiming(0, { duration: 400 }))));
      // A quick sideways shake: a velocity kick on a stiff spring (when shakeKey is not driving it).
      if (!reduce && !shakeKey) shake.set(withSpring(0, { stiffness: 520, damping: 12, mass: 1, velocity: 700 }));
    } else {
      m.set(withSpring(0, sp(260, 24, reduce)));
      g.set(withSpring(0, sp(220, 28, reduce)));
    }
  }, [st, m, g, err, shake, shakeKey, reduce, tick, ring, sheen]);

  const bw = w ? Math.min(52, (w - GAP * (N - 1)) / N) : 0;
  const row = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));
  const ringStyle = useAnimatedStyle(() => ({ opacity: ring.value > 0 ? 0.7 * (1 - ring.value) : 0, transform: [{ scaleX: 1 + 0.06 * ring.value }, { scaleY: 1 + 0.45 * ring.value }] }));
  const sheenStyle = useAnimatedStyle(() => ({ opacity: sheen.value > 0 && sheen.value < 1 ? 1 : 0, transform: [{ translateX: -80 + sheen.value * ((w || 320) + 160) }, { rotate: '18deg' }] }));
  const discStyle = useAnimatedStyle(() => ({ transform: [{ scale: 0.55 + 0.45 * Math.min(1, tick.value * 2) }] }));
  const ok = useAnimatedStyle(() => {
    const gg = Math.min(Math.max(g.value, 0), 1);
    return { opacity: Math.min(Math.max(g.value * 1.6 - 0.5, 0), 1), transform: [{ translateY: (1 - gg) * 8 }] };
  });

  const activeIndex = Math.min(value.length, N - 1);
  return (
    <Pressable onPress={() => ref.current?.focus()} accessible={false}>
      <Animated.View onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)} style={[styles.row, row]}>
        {bw ? (
          <View style={{ width: bw * N + GAP * (N - 1), height: H, alignSelf: 'center' }}>
            {Array.from({ length: N }, (_, i) => (
              <Box key={i} i={i} digit={value[i] ?? ''} active={!disabled && st !== 'checking' && st !== 'verified' && i === activeIndex} bw={bw} m={m} g={g} err={err} reduce={reduce} staff={staff} />
            ))}
            {/* One emerald/champagne ring ripples out from the pill as it turns green. */}
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: R, borderWidth: 2, borderColor: staff ? '#F3DDAE' : c.success }, ringStyle]} />
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.ok, ok]}>
              <Animated.View style={[styles.disc, discStyle]}>
                <DrawnCheck size={24} progress={tick} color={c.success} strokeWidth={2.8} />
              </Animated.View>
              <Animated.Text style={styles.okText}>{successLabel}</Animated.Text>
            </Animated.View>
            {/* A soft sheen crosses the green pill once (clipped to it). */}
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: R, overflow: 'hidden' }]}>
              <Animated.View style={[styles.sheen, sheenStyle]}>
                <LinearGradient colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.34)', 'rgba(255,255,255,0)']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
              </Animated.View>
            </View>
          </View>
        ) : null}
      </Animated.View>
      <TextInput
        ref={ref}
        value={value}
        onChangeText={(t) => onChange(t.replace(/\D/g, '').slice(0, N))}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={N}
        autoFocus={autoFocus}
        editable={!disabled && st !== 'checking' && st !== 'verified'}
        accessibilityLabel={st === 'verified' ? 'Code verified' : '6-digit verification code'}
        style={styles.hidden}
        caretHidden
        selectionColor={c.accent}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { height: H, justifyContent: 'center' },
  box: { position: 'absolute', top: 0, left: 0, height: H, alignItems: 'center', justifyContent: 'center' },
  fill: { borderWidth: 1.5, transformOrigin: 'left' },
  digit: { fontFamily: font.bold, fontSize: 26, fontVariant: ['tabular-nums'] },
  caret: { position: 'absolute', width: 2, height: 26, borderRadius: 1, top: (H - 26) / 2 },
  ok: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  okText: { color: '#fff', fontFamily: font.bold, fontSize: 18, letterSpacing: 0.3 },
  disc: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  sheen: { position: 'absolute', top: -20, bottom: -20, left: 0, width: 70 },
  hidden: { position: 'absolute', opacity: 0, width: '100%', height: '100%' },
});

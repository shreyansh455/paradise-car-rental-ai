import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View, type LayoutChangeEvent, type TextInputProps } from 'react-native';
import Animated, {
  Easing,
  Keyframe,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withDelay,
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
import { Text } from './Text';

/*
 * Springy input: the "Springy input" motion study (designbookmark.com/motion, springy-input) rebuilt for the app.
 * The real TextInput stays in place (typing, paste, autofill, accessibility) with transparent text; a mirror draws
 * one view per character:
 *   - a new character lands with a bounce (0.5 s, cubic-bezier(.2,.8,.2,1)); a paste lands as a wave (18 ms apart);
 *   - a deleted one floats away (0.34 s);
 *   - a custom caret springs to its place (--input-caret 700/32) and stretches with its speed, trailing behind;
 *     it blinks once you stop typing;
 *   - the label floats up and shrinks (420/26);
 *   - a wrong entry shakes the characters in a wave and the field shakes (700/10);
 *   - success sends the characters up and the field morphs into a green pill (--input-morph, softened to 190/21 so
 *     the moment reads calmly); a white disc draws its tick, a sheen sweeps the pill once, and the phone gives a
 *     crisp "confirm" tap as the pill lands.
 * Springs are stepped like the original's motion.js: a = −k(x − target) − c·v, 4 sub-steps per frame.
 */

type Item = { id: number; ch: string };
const CARET = { k: 700, c: 32 };
const LABEL = { k: 420, c: 26 };
const SHAKE = { k: 700, c: 10 };
const MORPH = { k: 190, c: 21 };
const H = 62;
const PILL = 248;

const DROP = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: 14 }, { rotate: '-16deg' }, { scale: 0.5 }] },
  55: { opacity: 1, transform: [{ translateY: -3 }, { rotate: '4deg' }, { scale: 1.1 }], easing: Easing.bezier(0.2, 0.8, 0.2, 1) },
  80: { opacity: 1, transform: [{ translateY: 1 }, { rotate: '-1deg' }, { scale: 0.98 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }, { rotate: '0deg' }, { scale: 1 }] },
}).duration(500);
const OUT = new Keyframe({
  0: { opacity: 1, transform: [{ translateY: 0 }, { rotate: '0deg' }, { scale: 1 }] },
  100: { opacity: 0, transform: [{ translateY: -18 }, { rotate: '20deg' }, { scale: 0.5 }], easing: Easing.bezier(0.5, 0, 0.75, 0) },
}).duration(340);

function Char({ ch, index, enterDelay, nope, fly, gapAfter, onMeasure, reduce }: { ch: string; index: number; enterDelay: number; nope: number; fly: number; gapAfter: boolean; onMeasure: (i: number, x: number, w: number) => void; reduce: boolean }) {
  const c = useTheme();
  const tx = useSharedValue(0);
  const rot = useSharedValue(0);
  const ty = useSharedValue(0);
  const sc = useSharedValue(1);
  const op = useSharedValue(1);
  // Wrong entry: a little shake, one character after another (14 ms apart), 0.46 s each.
  useEffect(() => {
    if (!nope || reduce) return;
    const step = (v: number) => withTiming(v, { duration: 92, easing: Easing.inOut(Easing.ease) });
    tx.set(withDelay(index * 14, withSequence(step(-4), step(4), step(-2), step(1), step(0))));
    rot.set(withDelay(index * 14, withSequence(step(-8), step(6), step(0), step(0), step(0))));
  }, [nope, index, tx, rot, reduce]);
  // Success: the characters fly up and fade (0.42 s, 16 ms apart).
  useEffect(() => {
    if (!fly) return;
    const t = { duration: reduce ? 0 : 420, easing: Easing.bezier(0.5, 0, 0.75, 0) };
    ty.set(withDelay(index * 16, withTiming(-28, t)));
    sc.set(withDelay(index * 16, withTiming(0.6, t)));
    op.set(withDelay(index * 16, withTiming(0, t)));
  }, [fly, index, ty, sc, op, reduce]);
  const style = useAnimatedStyle(() => ({ opacity: op.value, transform: [{ translateX: tx.value }, { translateY: ty.value }, { rotate: `${rot.value}deg` }, { scale: sc.value }] }));
  return (
    <Animated.View
      entering={reduce ? undefined : DROP.delay(enterDelay)}
      exiting={reduce ? undefined : OUT}
      onLayout={(e: LayoutChangeEvent) => onMeasure(index, e.nativeEvent.layout.x, e.nativeEvent.layout.width)}
      style={[{ marginRight: gapAfter ? 7 : 0, transformOrigin: '50% 80%' }, style]}
    >
      <Animated.Text style={[styles.ch, { color: c.text }]}>{ch}</Animated.Text>
    </Animated.View>
  );
}

export interface SpringyInputProps extends Pick<TextInputProps, 'keyboardType' | 'textContentType' | 'autoComplete' | 'autoFocus' | 'returnKeyType' | 'autoCapitalize'> {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  /** Fixed text before the value once the label has floated, e.g. "+91". */
  prefix?: string;
  maxLength?: number;
  /** Visual gap after these character positions (e.g. [5] shows 98765 43210). */
  groups?: number[];
  /** Message under the field. */
  error?: string;
  /** Change this number to play the "wrong" shake again. */
  errorKey?: number;
  /** When set, the characters fly up and the field becomes a green pill saying this. */
  success?: string | null;
  /** The round arrow button inside the field. */
  canSubmit?: boolean;
  busy?: boolean;
  onSubmit?: () => void;
}

export function SpringyInput({ label, value, onChangeText, prefix, maxLength, groups = [], error, errorKey = 0, success, canSubmit, busy, onSubmit, ...inputProps }: SpringyInputProps) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const ref = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  const [items, setItems] = useState<Item[]>(() => [...value].map((ch, i) => ({ id: i + 1, ch })));
  const [prevValue, setPrevValue] = useState(value);
  const [nextId, setNextId] = useState(value.length + 1);
  const [pasteFrom, setPasteFrom] = useState(-1);
  const [fullW, setFullW] = useState(0);
  const [sel, setSel] = useState(value.length);
  const pos = useRef<{ x: number; w: number }[]>([]);
  const [prefixW, setPrefixW] = useState(0);

  // Keep one item per character: unchanged ones keep their view, new ones land, removed ones float away.
  if (value !== prevValue) {
    const prev = prevValue;
    let a = 0;
    while (a < prev.length && a < value.length && prev[a] === value[a]) a++;
    let b = 0;
    while (b < prev.length - a && b < value.length - a && prev[prev.length - 1 - b] === value[value.length - 1 - b]) b++;
    const ins = [...value.slice(a, value.length - b)].map((ch, i) => ({ id: nextId + i, ch }));
    const next = [...items];
    next.splice(a, prev.length - a - b, ...ins);
    setItems(next);
    setNextId(nextId + ins.length);
    setPasteFrom(ins.length > 1 ? a : -1);
    setPrevValue(value);
    setSel(value.length);
  }

  // Springs (same engine as the original).
  const C = useSharedValue(0);
  const Cv = useSharedValue(0);
  const Ct = useSharedValue(0);
  const LB = useSharedValue(value ? 1 : 0);
  const LBv = useSharedValue(0);
  const LBt = useSharedValue(value ? 1 : 0);
  const SH = useSharedValue(0);
  const SHv = useSharedValue(0);
  const W = useSharedValue(0);
  const Wv = useSharedValue(0);
  const Wt = useSharedValue(0);
  const lastMove = useSharedValue(0);
  const clock = useSharedValue(0);
  const caretOn = useSharedValue(0);
  const focusedSV = useSharedValue(false);

  useFrameCallback((info) => {
    'worklet';
    const dt = Math.min((info.timeSincePreviousFrame ?? 16) / 1000, 1 / 30);
    clock.value += dt;
    const d = (k: number, cc: number) => (reduce ? 2 * Math.sqrt(k) : cc);
    const h = dt / 4;
    for (let i = 0; i < 4; i++) {
      let a = -CARET.k * (C.value - Ct.value) - d(CARET.k, CARET.c) * Cv.value;
      Cv.value += a * h;
      C.value += Cv.value * h;
      a = -LABEL.k * (LB.value - LBt.value) - d(LABEL.k, LABEL.c) * LBv.value;
      LBv.value += a * h;
      LB.value += LBv.value * h;
      a = -SHAKE.k * SH.value - d(SHAKE.k, SHAKE.c) * SHv.value;
      SHv.value += a * h;
      SH.value += SHv.value * h;
      if (Wt.value > 0 || W.value > 0) {
        a = -MORPH.k * (W.value - Wt.value) - d(MORPH.k, MORPH.c) * Wv.value;
        Wv.value += a * h;
        W.value += Wv.value * h;
      }
    }
    // The caret blinks (1 s, on/off) once typing pauses for 0.55 s.
    const idle = clock.value - lastMove.value > 0.55 && Math.abs(Cv.value) < 5;
    caretOn.value = focusedSV.value ? (idle ? (Math.floor((clock.value - lastMove.value) * 2) % 2 === 0 ? 1 : 0) : 1) : 0;
  });

  useEffect(() => {
    LBt.set(focused || value ? 1 : 0);
    focusedSV.set(focused);
  }, [focused, value, LBt, focusedSV]);

  const measure = (i: number, x: number, w: number) => {
    pos.current[i] = { x, w };
    updateCaret();
  };
  const updateCaret = () => {
    const n = items.length;
    const i = Math.min(sel, n);
    // Character positions are measured in the same row as the prefix, so they already include its width.
    let x = prefixW;
    if (n && i < n && pos.current[i]) x = pos.current[i]!.x;
    else if (n && pos.current[n - 1]) x = pos.current[n - 1]!.x + pos.current[n - 1]!.w;
    Ct.set(x);
    lastMove.set(clock.value);
  };
  useEffect(updateCaret);

  // Wrong entry: wave (each character, keyed on errorKey) + field shake.
  const nope = errorKey;
  useEffect(() => {
    if (!errorKey) return;
    SHv.set(SHv.value + 420);
    ref.current?.focus();
  }, [errorKey, SHv]);

  // Success: letters fly, then the field morphs into the pill. (State follows the prop during render.)
  const [fly, setFly] = useState(0);
  const [ok, setOk] = useState(false);
  const [seen, setSeen] = useState(success ?? null);
  if ((success ?? null) !== seen) {
    setSeen(success ?? null);
    if (success) setFly(fly + 1);
    else setOk(false);
  }
  useEffect(() => {
    if (!success) {
      Wt.set(0);
      W.set(0);
      return;
    }
    const t = setTimeout(() => {
      W.set(fullW);
      Wv.set(0);
      // The pill hugs its message: wide enough for e.g. "Code sent to +91 98765 43210".
      Wt.set(Math.min(fullW, Math.max(PILL, fullW * 0.86)));
      setOk(true);
      ref.current?.blur();
    }, 250 + items.length * 16);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per success message
  }, [success]);

  // Full width normally; only the success morph animates the width (an undefined width collapsed the field on Android).
  const field = useAnimatedStyle(() => ({ width: W.value > 1 ? W.value : fullW || '100%', transform: [{ translateX: SH.value }] }));
  const labelStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -13 * LB.value }, { scale: 1 - 0.3 * LB.value }] }));
  const prefixStyle = useAnimatedStyle(() => ({ opacity: Math.max(0, LB.value * 1.4 - 0.4) }));
  const caret = useAnimatedStyle(() => {
    const speed = Math.abs(Cv.value);
    const stretch = Math.min(speed / 80, 7);
    return { opacity: caretOn.value, width: 2 + stretch, transform: [{ translateX: C.value - (Cv.value > 0 ? stretch : 0) }] };
  });
  const doneOp = useSharedValue(0);
  const doneSc = useSharedValue(0.9);
  const tick = useSharedValue(0);
  const shine = useSharedValue(0);
  useEffect(() => {
    const ease = Easing.bezier(0.16, 1, 0.3, 1);
    doneOp.set(ok ? withDelay(200, withTiming(1, { duration: 380 })) : withTiming(0, { duration: 150 }));
    doneSc.set(ok ? withDelay(200, withTiming(1, { duration: 700, easing: ease })) : withTiming(0.9, { duration: 150 }));
    // The tick draws itself just after the pill settles, then one soft sheen crosses the pill.
    tick.set(ok ? withDelay(320, withTiming(1, { duration: 460, easing: Easing.out(Easing.cubic) })) : withTiming(0, { duration: 120 }));
    shine.set(ok ? withDelay(620, withTiming(1, { duration: 950, easing: Easing.inOut(Easing.quad) })) : withTiming(0, { duration: 0 }));
    if (!ok) return;
    // The confirm tap lands with the pill (not when the request returns).
    const t = setTimeout(() => play('success'), 260);
    return () => clearTimeout(t);
  }, [ok, doneOp, doneSc, tick, shine]);
  const done = useAnimatedStyle(() => ({ opacity: doneOp.value, transform: [{ scale: doneSc.value }] }));
  const discStyle = useAnimatedStyle(() => ({ transform: [{ scale: 0.6 + 0.4 * Math.min(1, tick.value * 2.2) }] }));
  const shineStyle = useAnimatedStyle(() => ({ opacity: shine.value > 0 && shine.value < 1 ? 1 : 0, transform: [{ translateX: -90 + shine.value * ((fullW || 320) + 180) }, { rotate: '18deg' }] }));
  const goScale = useSharedValue(canSubmit ? 1 : 0.82);
  useEffect(() => {
    // The arrow wakes up (springy overshoot) once there is something valid to send.
    goScale.set(withSpring(canSubmit ? 1 : 0.82, { stiffness: 420, damping: 14, mass: 1 }));
  }, [canSubmit, goScale]);
  const go = useAnimatedStyle(() => ({ transform: [{ scale: goScale.value }], opacity: 0.35 + 0.65 * ((goScale.value - 0.82) / 0.18) }));

  const rim = ok ? c.success : error ? c.danger : focused ? c.accent : c.border;
  return (
    <View style={{ gap: 8 }} onLayout={(e) => setFullW(e.nativeEvent.layout.width)}>
      <Animated.View style={[styles.field, { backgroundColor: ok ? c.success : c.surface, borderColor: rim, borderWidth: focused || error || ok ? 1.5 : 1, alignSelf: 'center', width: '100%' }, field]}>
        <View style={[styles.inner, { opacity: ok ? 0 : 1 }]} pointerEvents={ok ? 'none' : 'auto'}>
          <Animated.Text style={[styles.label, { color: c.textTertiary }, labelStyle]} numberOfLines={1}>
            {label}
          </Animated.Text>
          <View style={styles.box}>
            <View style={styles.row}>
              {prefix ? (
                <Animated.View onLayout={(e) => setPrefixW(e.nativeEvent.layout.width)} style={[{ flexDirection: 'row', alignItems: 'center' }, prefixStyle]}>
                  <Text style={[styles.ch, { color: c.textSecondary }]}>{prefix}</Text>
                  <View style={[styles.sep, { backgroundColor: c.borderStrong }]} />
                </Animated.View>
              ) : null}
              {items.map((it, i) => (
                <Char key={it.id} ch={it.ch} index={i} enterDelay={pasteFrom >= 0 && i >= pasteFrom ? Math.min(i - pasteFrom, 30) * 18 : 0} nope={nope} fly={fly} gapAfter={groups.includes(i + 1)} onMeasure={measure} reduce={reduce} />
              ))}
            </View>
            <Animated.View pointerEvents="none" style={[styles.caret, { backgroundColor: c.accent }, caret]} />
          </View>
          <TextInput
            ref={ref}
            value={value}
            onChangeText={(t) => onChangeText(maxLength ? t.slice(0, maxLength) : t)}
            onSelectionChange={(e) => {
              setSel(e.nativeEvent.selection.end);
              lastMove.set(clock.value);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onSubmitEditing={onSubmit}
            // Keep the keyboard and focus on submit, so a wrong entry can be fixed straight away.
            submitBehavior="submit"
            maxLength={maxLength}
            caretHidden
            contextMenuHidden={false}
            selectionColor="transparent"
            accessibilityLabel={label}
            accessibilityHint={error}
            style={styles.hiddenInput}
            {...inputProps}
          />
          <Pressable accessibilityRole="button" accessibilityLabel="Send" disabled={!canSubmit || busy} onPress={onSubmit} hitSlop={6} style={styles.goWrap}>
            <Animated.View style={[styles.go, { backgroundColor: c.accent }, go]}>
              {busy ? <Ionicons name="ellipsis-horizontal" size={20} color={c.onAccent} /> : <Ionicons name="arrow-forward" size={20} color={c.onAccent} />}
            </Animated.View>
          </Pressable>
        </View>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.done, done]}>
          <Animated.View style={[styles.disc, discStyle]}>
            <DrawnCheck size={22} progress={tick} color={c.success} strokeWidth={2.6} />
          </Animated.View>
          <Text style={styles.doneText} numberOfLines={1} adjustsFontSizeToFit>
            {success ?? ''}
          </Text>
        </Animated.View>
        {ok ? (
          <Animated.View pointerEvents="none" style={[styles.shine, shineStyle]}>
            <LinearGradient colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.32)', 'rgba(255,255,255,0)']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
          </Animated.View>
        ) : null}
      </Animated.View>
      {error ? (
        <Text variant="small" tone="danger" style={{ paddingHorizontal: 4 }} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { height: H, borderRadius: radius.xl, overflow: 'hidden' },
  inner: { ...StyleSheet.absoluteFill },
  label: { position: 'absolute', left: 20, top: 20, fontFamily: font.medium, fontSize: 17, lineHeight: 22, transformOrigin: 'left top', includeFontPadding: false },
  box: { position: 'absolute', left: 20, right: 64, top: 28, height: 24 },
  row: { flexDirection: 'row', alignItems: 'center', height: 24 },
  ch: { fontFamily: font.medium, fontSize: 18, lineHeight: 24, includeFontPadding: false, fontVariant: ['tabular-nums'] },
  sep: { width: 1, height: 16, marginHorizontal: 8 },
  caret: { position: 'absolute', left: 0, top: 2, height: 20, borderRadius: 2 },
  // Invisible but still the real input (Android 11 drew 'transparent' text in black, so opacity is used instead).
  hiddenInput: { position: 'absolute', left: 0, right: 60, top: 0, bottom: 0, opacity: 0, fontSize: 18, paddingHorizontal: 20 },
  goWrap: { position: 'absolute', right: 9, top: 9 },
  go: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  done: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  disc: { width: 26, height: 26, borderRadius: 13, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  shine: { position: 'absolute', top: -20, bottom: -20, left: 0, width: 70 },
  doneText: { color: '#fff', fontFamily: font.semibold, fontSize: 15, flexShrink: 1 },
});

export type { SharedValue };

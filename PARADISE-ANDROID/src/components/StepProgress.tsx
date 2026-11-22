import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import { useReduceMotion } from '@/lib/accessibility';
import { useTheme } from '@/theme/ThemeProvider';
import { font } from '@/theme/tokens';

/*
 * Step progress: the "Step Progress" motion study (designbookmark.com/motion, step-progress) rebuilt for the app,
 * with its springs (stiffness / damping, mass 1):
 *   the gold line runs to the current step 160/22 · a finished step fills 260/24 and its tick draws itself 140/20
 *   (0.12 s later) · the step you arrive at pops (from 70 % with a kick, 500/14) · the current step lights up 300/26 ·
 *   names brighten in 0.3 s.
 * Colours: the line and finished steps in the brand gold with a dark tick; the current step in the text colour
 * (white in dark mode), as the original's "inverse" dot. Earlier steps can be tapped to go back.
 * Reduce motion: every spring settles without overshoot and there is no pop.
 */

const DOT = 32;
const INSET = 14; // the track runs from the first dot's centre to the last one's
const TICK_W = 2.4;
// The original tick, M5 12.5 l4.5 4.5 L19 7.5 in a 24-unit box, drawn 16 px wide in the 32 px dot.
const K = 16 / 24;
// (+8 centres the 16 px tick in the dot; -1 for the dot's 1 px border, inside which children are placed)
const P0 = { x: 5 * K + 7, y: 12.5 * K + 7 };
const P1 = { x: 9.5 * K + 7, y: 17 * K + 7 };
const P2 = { x: 19 * K + 7, y: 7.5 * K + 7 };
const L1 = Math.hypot(P1.x - P0.x, P1.y - P0.y);
const L2 = Math.hypot(P2.x - P1.x, P2.y - P1.y);

const sp = (stiffness: number, damping: number, reduce: boolean, velocity = 0) => ({ stiffness, damping: reduce ? 2 * Math.sqrt(stiffness) : damping, mass: 1, velocity });

function Seg({ a, b, from, len, t, color }: { a: { x: number; y: number }; b: { x: number; y: number }; from: number; len: number; t: SharedValue<number>; color: string }) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const style = useAnimatedStyle(() => {
    // How much of the whole tick is drawn, then how much of this stroke that is.
    const drawn = Math.min(Math.max(t.value, 0), 1) * (L1 + L2);
    const k = Math.min(Math.max((drawn - from) / len, 0), 1);
    return { width: TICK_W + len * k, opacity: k > 0.001 ? 1 : 0 };
  });
  return (
    <Animated.View
      style={[
        styles.seg,
        { backgroundColor: color, left: a.x - (Math.cos(ang) * TICK_W) / 2, top: a.y - (Math.sin(ang) * TICK_W) / 2 - TICK_W / 2, transform: [{ rotate: `${ang}rad` }] },
        style,
      ]}
    />
  );
}

function Dot({ i, x, current, complete, reduce, onPress }: { i: number; x: number; current: number; complete: boolean; reduce: boolean; onPress?: () => void }) {
  const c = useTheme();
  const done = complete || i < current;
  const on = i === current;
  const f = useSharedValue(done ? 1 : 0);
  const tick = useSharedValue(done ? 1 : 0);
  const pop = useSharedValue(1);
  const o = useSharedValue(on ? 1 : 0);

  useEffect(() => {
    f.set(withSpring(done ? 1 : 0, sp(260, 24, reduce)));
    tick.set(done ? withDelay(120, withSpring(1, sp(140, 20, reduce))) : withSpring(0, sp(140, 20, reduce)));
    o.set(withSpring(on && !done ? 1 : 0, sp(300, 26, reduce)));
  }, [done, on, f, tick, o, reduce]);
  // Arriving at this step: it pops (starts at 70 % and is kicked outward).
  useEffect(() => {
    if (!on || reduce) return;
    pop.set(0.7);
    pop.set(withSpring(1, sp(500, 14, false, 6)));
  }, [on, pop, reduce]);

  const dot = useAnimatedStyle(() => {
    const ff = Math.min(Math.max(f.value, 0), 1);
    const oo = Math.min(Math.max(o.value, 0), 1);
    const bg = ff > 0.01 ? interpolateColor(ff, [0, 1], [c.surfaceSunken, c.accent]) : interpolateColor(oo, [0, 1], [c.surfaceSunken, c.text]);
    return { backgroundColor: bg, borderColor: interpolateColor(Math.max(ff, oo), [0, 1], [c.borderStrong, 'transparent']), transform: [{ scale: pop.value }] };
  });
  const num = useAnimatedStyle(() => ({ opacity: 1 - Math.min(Math.max(f.value, 0), 1), color: o.value > 0.5 ? c.bg : c.textSecondary }));

  return (
    <Pressable onPress={onPress} disabled={!onPress} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Go back to step ${i + 1}`} accessibilityElementsHidden={!onPress} style={[styles.dotWrap, { left: x - DOT / 2 }]}>
      <Animated.View style={[styles.dot, dot]}>
        <Animated.Text style={[styles.num, num]}>{i + 1}</Animated.Text>
        <Seg a={P0} b={P1} from={0} len={L1} t={tick} color={c.onAccent} />
        <Seg a={P1} b={P2} from={L1} len={L2} t={tick} color={c.onAccent} />
      </Animated.View>
    </Pressable>
  );
}

function Name({ label, x, lit, onPress }: { label: string; x: number; lit: boolean; onPress?: () => void }) {
  const c = useTheme();
  const v = useSharedValue(lit ? 1 : 0);
  useEffect(() => {
    v.set(withTiming(lit ? 1 : 0, { duration: 300 }));
  }, [lit, v]);
  const style = useAnimatedStyle(() => ({ color: interpolateColor(v.value, [0, 1], [c.textTertiary, c.text]) }));
  return (
    <Pressable onPress={onPress} disabled={!onPress} hitSlop={8} importantForAccessibility="no" style={[styles.nameWrap, { left: x - 50 }]}>
      <Animated.Text numberOfLines={1} style={[styles.name, style]}>
        {label}
      </Animated.Text>
    </Pressable>
  );
}

/** Numbered steps joined by a line; `onStepPress` lets earlier steps be revisited. */
export function StepProgress({ steps, current, complete = false, onStepPress }: { steps: string[]; current: number; /** Every step done (e.g. the request was sent). */ complete?: boolean; onStepPress?: (i: number) => void }) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const [w, setW] = useState(0);
  const n = steps.length;
  const span = Math.max(0, w - INSET * 2);
  const L = useSharedValue(current / (n - 1));
  useEffect(() => {
    L.set(withSpring(current / (n - 1), sp(160, 22, reduce)));
  }, [current, n, L, reduce]);
  const bar = useAnimatedStyle(() => ({ transform: [{ scaleX: Math.min(Math.max(L.value, 0), 1) }] }));
  const xs = steps.map((_, i) => INSET + (span * i) / (n - 1));

  return (
    <View onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)} accessible accessibilityRole="progressbar" accessibilityLabel={`Step ${current + 1} of ${n}: ${steps[current]}`} accessibilityValue={{ min: 1, max: n, now: current + 1 }}>
      <View style={styles.track}>
        <View style={[styles.rail, { left: INSET, right: INSET, backgroundColor: c.border }]} />
        <Animated.View style={[styles.rail, styles.fill, { left: INSET, width: span, backgroundColor: c.accent }, bar]} />
        {w
          ? steps.map((s, i) => <Dot key={s} i={i} x={xs[i]!} current={current} complete={complete} reduce={reduce} onPress={i < current && onStepPress ? () => onStepPress(i) : undefined} />)
          : null}
      </View>
      <View style={styles.names}>{w ? steps.map((s, i) => <Name key={s} label={s} x={xs[i]!} lit={i <= current} onPress={i < current && onStepPress ? () => onStepPress(i) : undefined} />) : null}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: DOT },
  rail: { position: 'absolute', top: DOT / 2 - 2, height: 4, borderRadius: 2 },
  fill: { transformOrigin: 'left center' },
  dotWrap: { position: 'absolute', top: 0, width: DOT, height: DOT },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  num: { position: 'absolute', fontFamily: font.bold, fontSize: 13 },
  seg: { position: 'absolute', height: TICK_W, borderRadius: TICK_W / 2, transformOrigin: 'left center' },
  names: { height: 18, marginTop: 10 },
  nameWrap: { position: 'absolute', top: 0, width: 100, alignItems: 'center' },
  name: { fontFamily: font.medium, fontSize: 12, lineHeight: 16 },
});

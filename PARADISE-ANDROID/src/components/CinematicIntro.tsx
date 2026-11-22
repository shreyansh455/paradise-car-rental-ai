import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, runOnJS, useAnimatedReaction, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useReduceMotion } from '@/lib/accessibility';
import { font } from '@/theme/tokens';

/*
 * Cinematic approach: the app's launch film (about 4 s, once per cold start). It starts the moment the app opens:
 * the native splash is the film's own charcoal, with no logo.
 *
 *   0.0–0.6  charcoal night; a champagne-gold horizon light comes up; the camera starts a slow push-in
 *   0.6–1.5  two distant headlights appear; a black sedan approaches
 *   1.5–2.5  it grows as it nears; the headlights light the road; thin gold reflections and a restrained
 *            anamorphic flare
 *   2.5–3.1  it brakes gently (the nose dips), stops in the centre, the headlights "breathe" once; a gold halo
 *            forms behind it
 *   3.1–4.0  the scene settles back; the P emblem rises in with a soft bloom, PARADISE tightens into place,
 *            CAR RENTAL draws its rules; then a gentle push forward into Home
 *
 * The car is the one from the Paradise logo artwork, placed with a pinhole-camera projection: its width and its
 * height below the horizon both scale with 1/distance, so it comes down the road towards you (slowly at first, then
 * quickly) instead of just growing. Distance moves in log space on an ease-in-out curve: smooth acceleration, then
 * controlled deceleration.
 *
 * Performance: one clock on the UI thread drives everything (transforms and opacity, plus one letter-spacing tween
 * while the scene is still). Nothing runs on the JS thread during the film, so it keeps up with the display's
 * refresh rate (120 Hz where the phone has it). The app's first screen is only mounted underneath once the car has
 * stopped (`onMountApp`), so building it never steals frames from the motion. Tap to skip. With "Remove animations"
 * on, only the logo is shown.
 */

const BG = '#0A0A0D';
const GOLD = '#D9BC86';
const CAR = require('../../assets/intro/car.png');
const GLOW_WHITE = require('../../assets/intro/glow-white.png');
const GLOW_GOLD = require('../../assets/intro/glow-gold.png');
const EMBLEM = require('../../assets/intro/emblem-p.png');
const VIGNETTE = require('../../assets/intro/vignette.png');
const CAR_ASPECT = 240 / 700;
const HEADLIGHTS = [
  { x: 115 / 700, y: 170 / 240 },
  { x: 585 / 700, y: 170 / 240 },
];
const Z_FAR = 15; // the car starts 15× further away than where it stops
const END = 4;
const MOUNT_AT = 2.9; // the car has stopped: a calm moment to build the first screen underneath

// ---------------------------------------------------------------- worklet helpers
const clamp01 = (v: number) => {
  'worklet';
  return v < 0 ? 0 : v > 1 ? 1 : v;
};
const seg = (t: number, a: number, b: number) => {
  'worklet';
  return clamp01((t - a) / (b - a));
};
const easeOut = (u: number) => {
  'worklet';
  return 1 - (1 - u) * (1 - u) * (1 - u);
};
const smooth = (u: number) => {
  'worklet';
  return u * u * (3 - 2 * u);
};
/** 0 → 1 → 0 over [a, b] (a soft bump). */
const bump = (t: number, a: number, b: number) => {
  'worklet';
  return Math.sin(Math.PI * seg(t, a, b));
};
/** cubic-bezier(x1, y1, x2, y2) evaluated at x (Newton steps on x, then y). */
const bezier = (x: number, x1: number, y1: number, x2: number, y2: number) => {
  'worklet';
  let s = x;
  for (let i = 0; i < 6; i++) {
    const cx = 3 * x1 * s * (1 - s) * (1 - s) + 3 * x2 * s * s * (1 - s) + s * s * s - x;
    const dx = 3 * x1 * (1 - s) * (1 - 3 * s) + 3 * x2 * s * (2 - 3 * s) + 3 * s * s;
    if (Math.abs(dx) < 1e-5) break;
    s -= cx / dx;
  }
  s = clamp01(s);
  return 3 * y1 * s * (1 - s) * (1 - s) + 3 * y2 * s * s * (1 - s) + s * s * s;
};
/** Car scale (1 at the stop): distance shrinks from Z_FAR to 1 in log space, accelerating then braking. */
const approach = (t: number) => {
  'worklet';
  const s = bezier(seg(t, 0.6, 2.85), 0.42, 0, 0.18, 1);
  return Math.pow(Z_FAR, s) / Z_FAR;
};

// PARADISE settles into place letter by letter from wider tracking: each letter slides in towards the centre
// (transforms only, so it stays smooth; animating letterSpacing re-lays out the text and stepped on Android).
const WORD = 'PARADISE'.split('');
function Letter({ ch, i, t }: { ch: string; i: number; t: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const u = easeOut(seg(t.value, 3.3 + Math.abs(i - 3.5) * 0.015, 3.9));
    return { opacity: u, transform: [{ translateX: (i - 3.5) * 11 * (1 - u) }] };
  });
  return <Animated.Text style={[styles.letter, style]}>{ch}</Animated.Text>;
}

interface Geo {
  W: number;
  H: number;
  cx: number;
  horizon: number;
  drop: number; // how far below the horizon the car's base sits at the stop
  carW: number;
  carH: number;
}

/** One headlight: a warm-white glow that tightens and brightens as the car nears, its anamorphic flare and its gold road reflection. */
function Headlight({ t, g, i }: { t: SharedValue<number>; g: Geo; i: number }) {
  const hl = HEADLIGHTS[i]!;
  const SIZE = 120;
  const FLARE_W = 240;
  const STREAK_W = 12;
  const STREAK_H = 200;
  const pos = (tv: number) => {
    'worklet';
    const k = approach(tv);
    const w = g.carW * k;
    const base = g.horizon + g.drop * k;
    return { k, w, base, x: g.cx + (hl.x - 0.5) * w, y: base - (1 - hl.y) * w * CAR_ASPECT };
  };
  const glow = useAnimatedStyle(() => {
    const p = pos(t.value);
    const out = seg(t.value, 3.1, 3.45);
    const size = Math.max(14, p.w * 0.3) * (1 + 0.12 * bump(t.value, 2.75, 3.25));
    const on = smooth(seg(t.value, 0.6, 1.05));
    return {
      opacity: on * (0.95 - 0.2 * seg(t.value, 2.6, 3.1) + 0.15 * bump(t.value, 2.75, 3.25)) * (1 - out),
      transform: [{ translateX: p.x - SIZE / 2 }, { translateY: p.y - SIZE / 2 }, { scale: size / SIZE }],
    };
  });
  // A thin horizontal flare through the lamp, strongest as the car faces you up close; kept faint.
  const flare = useAnimatedStyle(() => {
    const p = pos(t.value);
    const out = seg(t.value, 3.1, 3.45);
    const len = p.w * 1.1;
    return {
      opacity: smooth(seg(t.value, 1.6, 2.5)) * (0.32 + 0.18 * bump(t.value, 2.75, 3.25)) * (1 - out),
      transform: [{ translateX: p.x - FLARE_W / 2 }, { translateY: p.y - 1 }, { scaleX: len / FLARE_W }],
    };
  });
  // Reflection on the road: a thin gold glint running down from under the lamp.
  const streak = useAnimatedStyle(() => {
    const p = pos(t.value);
    const out = seg(t.value, 3.1, 3.45);
    return {
      opacity: smooth(seg(t.value, 1.4, 2.3)) * 0.5 * (1 - out),
      transform: [{ translateX: p.x - STREAK_W / 2 }, { translateY: p.base + 2 }, { scaleX: Math.max(0.15, (p.w * 0.028) / STREAK_W) }, { scaleY: (p.w * 0.38) / STREAK_H }],
    };
  });
  return (
    <>
      <Animated.View pointerEvents="none" style={[styles.abs, { width: STREAK_W, height: STREAK_H, transformOrigin: '50% 0%' }, streak]}>
        <LinearGradient colors={['rgba(243,221,174,0.5)', 'rgba(217,188,134,0.12)', 'rgba(217,188,134,0)']} locations={[0, 0.3, 1]} style={[StyleSheet.absoluteFill, { borderRadius: STREAK_W / 2 }]} />
      </Animated.View>
      <Animated.View pointerEvents="none" style={[styles.abs, { width: FLARE_W, height: 2 }, flare]}>
        <LinearGradient colors={['rgba(255,244,220,0)', 'rgba(255,244,220,0.9)', 'rgba(255,244,220,0)']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
      </Animated.View>
      <Animated.View pointerEvents="none" style={[styles.abs, { width: SIZE, height: SIZE }, glow]}>
        <Image source={GLOW_WHITE} style={StyleSheet.absoluteFill} />
      </Animated.View>
    </>
  );
}

export function CinematicIntro({ ready, onMountApp, onDone }: { ready: boolean; onMountApp: () => void; onDone: () => void }) {
  const reduce = useReduceMotion();
  const { width: W, height: H } = useWindowDimensions();
  const t = useSharedValue(reduce ? 3.6 : 0);
  const exit = useSharedValue(0);
  const [played, setPlayed] = useState(false);

  // Geometry for any screen: the stopped car is at most 360 dp wide (or 78 % of a phone), centred; on wide or
  // landscape screens it is limited by the height instead.
  const g: Geo = useMemo(() => {
    const carW = Math.min(W * 0.78, 360, H * 0.55);
    return { W, H, cx: W / 2, horizon: H * 0.43, drop: H * 0.2, carW, carH: carW * CAR_ASPECT };
  }, [W, H]);

  useEffect(() => {
    t.set(withTiming(END, { duration: reduce ? 400 : 4000, easing: Easing.linear }, (finished) => {
      if (finished) runOnJS(setPlayed)(true);
    }));
    if (reduce) onMountApp();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- starts once
  }, []);
  // Ask for the app underneath once the car has stopped (or straight away when skipping).
  useAnimatedReaction(
    () => t.value >= MOUNT_AT,
    (now, before) => {
      if (now && !before) runOnJS(onMountApp)();
    },
  );
  // Leave once the film has played and the first screen is ready underneath (no extra waiting).
  useEffect(() => {
    if (played && ready) exit.set(withTiming(1, { duration: 450, easing: Easing.bezier(0.4, 0, 0.2, 1) }, (f) => {
      if (f) runOnJS(onDone)();
    }));
  }, [played, ready, exit, onDone]);
  const skip = () => {
    if (played) return;
    t.set(withTiming(END, { duration: 260, easing: Easing.out(Easing.cubic) }, (finished) => {
      if (finished) runOnJS(setPlayed)(true);
    }));
  };

  // Static road: two lane lines in perspective (dashes every few metres), fading into the distance.
  const dashes = useMemo(() => {
    const out: { x: number; y: number; len: number; angle: number; w: number; o: number }[] = [];
    const f = g.carW / 1.9; // px per metre at the stop distance (car = 1.9 m wide)
    for (const X of [-1.75, 1.75]) {
      for (let z = 1.15; z < Z_FAR; z *= 1.32) {
        const z2 = z * 1.18;
        const p = (zz: number) => ({ x: g.cx + (X * f) / zz, y: g.horizon + g.drop / zz });
        const a = p(z);
        const b = p(z2);
        if (a.y > g.H + 40) continue;
        out.push({ x: b.x, y: b.y, len: Math.hypot(a.x - b.x, a.y - b.y), angle: Math.atan2(a.y - b.y, a.x - b.x) - Math.PI / 2, w: Math.max(1, 4 / z), o: 0.16 / Math.sqrt(z) });
      }
    }
    return out;
  }, [g]);

  const scene = useAnimatedStyle(() => ({ opacity: 1 - exit.value }));
  // Camera: a slow push-in towards the horizon while the car approaches, then the scene settles back and dims for the mark.
  const world = useAnimatedStyle(() => {
    const push = 0.045 * smooth(seg(t.value, 0, 3.1));
    return { opacity: 1 - 0.55 * smooth(seg(t.value, 3.1, 3.7)), transform: [{ scale: 1 + push - 0.02 * smooth(seg(t.value, 3.1, 3.8)) }] };
  });
  const horizon = useAnimatedStyle(() => ({ opacity: smooth(seg(t.value, 0.05, 0.7)) }));
  const road = useAnimatedStyle(() => ({ opacity: smooth(seg(t.value, 0.35, 1.3)) * (1 - seg(t.value, 3.1, 3.6)) }));
  const roadGlow = useAnimatedStyle(() => {
    const k = approach(t.value);
    const w = g.carW * k;
    const base = g.horizon + g.drop * k;
    const gw = w * 1.7;
    return {
      opacity: smooth(seg(t.value, 1.3, 2.4)) * (0.45 + 0.1 * bump(t.value, 2.75, 3.25)) * (1 - seg(t.value, 3.1, 3.6)),
      transform: [{ translateX: g.cx - 128 }, { translateY: base + w * 0.05 - 128 }, { scaleX: gw / 256 }, { scaleY: (gw * 0.28) / 256 }],
    };
  });
  const halo = useAnimatedStyle(() => {
    const u = smooth(seg(t.value, 2.5, 3.1));
    const out = smooth(seg(t.value, 3.1, 3.8));
    const size = g.carW * (1.5 + 0.25 * u);
    const cy = g.horizon + g.drop - g.carH * 0.55;
    return { opacity: u * 0.4 * (1 - 0.5 * out), transform: [{ translateX: g.cx - 128 }, { translateY: cy - 128 }, { scale: size / 256 }] };
  });
  const car = useAnimatedStyle(() => {
    const k = approach(t.value);
    const out = smooth(seg(t.value, 3.1, 3.5));
    // Braking: the nose dips a few pixels and settles.
    const dip = Math.sin(Math.PI * seg(t.value, 2.45, 3.05)) * g.carH * 0.03;
    const body = smooth(seg(k, 0.1, 0.32)); // far away only the headlights show
    return {
      opacity: body * (1 - 0.96 * out),
      transform: [{ translateY: g.drop * (k - 1) + dip - g.carH * 0.25 * out }, { scale: k * (1 - 0.12 * out) }],
    };
  });

  // The mark: the emblem rises with a soft bloom, the word tightens into place, the rules draw outwards.
  const brand = useAnimatedStyle(() => ({ transform: [{ scale: 1 + 0.05 * exit.value }] }));
  const bloom = useAnimatedStyle(() => ({ opacity: 0.55 * bump(t.value, 3.1, 4.0) + 0.2 * seg(t.value, 3.5, 4.0) }));
  const emblem = useAnimatedStyle(() => {
    const u = easeOut(seg(t.value, 3.12, 3.62));
    return { opacity: u, transform: [{ translateY: (1 - u) * 14 }, { scale: 0.94 + 0.06 * u }] };
  });

  const sub = useAnimatedStyle(() => ({ opacity: easeOut(seg(t.value, 3.5, 3.95)) }));
  const ruleL = useAnimatedStyle(() => ({ transform: [{ scaleX: easeOut(seg(t.value, 3.55, 4.0)) }] }));
  const ruleR = useAnimatedStyle(() => ({ transform: [{ scaleX: easeOut(seg(t.value, 3.55, 4.0)) }] }));

  const emblemW = Math.min(W * 0.34, 150);
  const stopTop = g.horizon + g.drop - g.carH;
  const brandTop = H * 0.4 - emblemW * 0.67 * 0.5 - 20;
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: BG, zIndex: 100 }, scene]}>
      <StatusBar style="light" />
      <Pressable style={StyleSheet.absoluteFill} onPress={skip} accessibilityRole="button" accessibilityLabel="Paradise Car Rental. Tap to skip the intro.">
        {!reduce ? (
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { transformOrigin: `50% ${(g.horizon / H) * 100}%` }, world]}>
            {/* Sky and ground: deep charcoal, a touch lighter at the horizon. */}
            <LinearGradient colors={['#070709', '#0E0E12', '#111116', '#09090B']} locations={[0, 0.38, 0.45, 1]} style={StyleSheet.absoluteFill} />

            {/* Champagne-gold horizon light. */}
            <Animated.View style={[StyleSheet.absoluteFill, horizon]}>
              <Image source={GLOW_GOLD} style={{ position: 'absolute', left: -W * 0.1, width: W * 1.2, top: g.horizon - 44, height: 88, opacity: 0.32 }} contentFit="fill" />
              <LinearGradient colors={['rgba(217,188,134,0)', 'rgba(243,221,174,0.7)', 'rgba(217,188,134,0)']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ position: 'absolute', left: W * 0.04, right: W * 0.04, top: g.horizon - 0.5, height: 1.2 }} />
            </Animated.View>

            {/* The road in perspective. */}
            <Animated.View style={[StyleSheet.absoluteFill, road]}>
              {dashes.map((d, i) => (
                <View key={i} style={{ position: 'absolute', left: d.x - d.w / 2, top: d.y, width: d.w, height: d.len, backgroundColor: GOLD, opacity: d.o, transformOrigin: '50% 0%', transform: [{ rotate: `${d.angle}rad` }] }} />
              ))}
            </Animated.View>

            {/* Light on the road, then the halo that forms behind the stopped car. */}
            <Animated.View style={[styles.abs, { width: 256, height: 256 }, roadGlow]}>
              <Image source={GLOW_GOLD} style={StyleSheet.absoluteFill} />
            </Animated.View>
            <Animated.View style={[styles.abs, { width: 256, height: 256 }, halo]}>
              <Image source={GLOW_GOLD} style={StyleSheet.absoluteFill} />
            </Animated.View>

            {/* The car, scaled about its base so it travels down the road as it nears. */}
            <Animated.View style={[styles.abs, { left: g.cx - g.carW / 2, top: stopTop, width: g.carW, height: g.carH, transformOrigin: '50% 100%' }, car]}>
              <Image source={CAR} style={StyleSheet.absoluteFill} contentFit="contain" />
            </Animated.View>

            {HEADLIGHTS.map((_, i) => (
              <Headlight key={i} t={t} g={g} i={i} />
            ))}
          </Animated.View>
        ) : null}

        {/* Lens vignette over the whole frame. */}
        <Image source={VIGNETTE} style={StyleSheet.absoluteFill} contentFit="fill" pointerEvents="none" />

        {/* The Paradise mark. */}
        <Animated.View pointerEvents="none" style={[styles.brand, { top: brandTop }, brand]}>
          <Animated.View style={[{ position: 'absolute', top: -emblemW * 0.55, width: emblemW * 2.2, height: emblemW * 2.2 }, bloom]}>
            <Image source={GLOW_GOLD} style={StyleSheet.absoluteFill} />
          </Animated.View>
          <Animated.View style={emblem}>
            <Image source={EMBLEM} style={{ width: emblemW, height: emblemW * (294 / 440) }} contentFit="contain" />
          </Animated.View>
          <View style={styles.wordRow}>
            {WORD.map((ch, i) => (
              <Letter key={i} ch={ch} i={i} t={t} />
            ))}
          </View>
          <Animated.View style={[styles.subRow, sub]}>
            <Animated.View style={[styles.rule, { transformOrigin: '100% 50%' }, ruleL]} />
            <Animated.Text style={styles.sub}>CAR RENTAL</Animated.Text>
            <Animated.View style={[styles.rule, { transformOrigin: '0% 50%' }, ruleR]} />
          </Animated.View>
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  abs: { position: 'absolute', left: 0, top: 0 },
  brand: { position: 'absolute', left: 0, right: 0, alignItems: 'center', gap: 14 },
  wordRow: { flexDirection: 'row', marginLeft: 9 },
  letter: { color: '#F5F1E8', fontFamily: font.wordmark, fontSize: 28, marginRight: 9 },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: -6 },
  sub: { color: GOLD, fontFamily: font.semibold, fontSize: 12, letterSpacing: 5, marginLeft: 5 },
  rule: { width: 32, height: 1, backgroundColor: 'rgba(217,188,134,0.6)' },
});

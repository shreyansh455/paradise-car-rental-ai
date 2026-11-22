import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { useReduceMotion } from '@/lib/accessibility';
import { cityName } from '@/lib/format';
import { haptic } from '@/lib/haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { font, radius, space } from '@/theme/tokens';
import type { Booking, City } from '@shared/api-types';
import { Text } from './Text';

/*
 * Booking pass: the "Parallax ticket" motion study (designbookmark.com/motion, parallax-ticket) rebuilt for the app.
 * Same physics as the original: every value is a spring  a = −k(x − target) − c·v  (mass 1), stepped 4 times
 * per frame with the frame time capped at 1/30 s, using the original constants:
 *   tilt 220/18 · flip 170/15 (a little overshoot) · glare 300/26 · press lift 300/18 · tilt 14° · depth 12 px.
 * Touch and drag tilts the card towards your finger and the layers slide by depth; tap flips it to the back.
 * Untouched, it floats gently (rotateX = 4·sin(0.9t), rotateY = 7·cos(0.7t)) so the depth shows on its own.
 */

const TILT = 14; // --ticket-tilt (deg)
const DEPTH = 12; // --ticket-depth (px of parallax for the front layer)
const K = { tilt: 220, flip: 170, glare: 300, lift: 300 };
const C = { tilt: 18, flip: 15, glare: 26, lift: 18 };
const GLARE = require('../../assets/brand/glare.png');

const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });

export function BookingPass({ b, cities, width }: { b: Booking; cities?: City[]; width: number }) {
  const c = useTheme();
  const focused = useIsFocused();
  const reduce = useReduceMotion();
  const W = width;
  const H = Math.round((W * 356) / 264); // the original card's proportions

  // Spring state: position and velocity for each value.
  const rx = useSharedValue(0);
  const rxv = useSharedValue(0);
  const ry = useSharedValue(0);
  const ryv = useSharedValue(0);
  const fl = useSharedValue(0);
  const flv = useSharedValue(0);
  const g = useSharedValue(0);
  const gv = useSharedValue(0);
  const lift = useSharedValue(1);
  const liftv = useSharedValue(0);
  // Targets and input.
  const flipT = useSharedValue(0);
  const liftT = useSharedValue(1);
  const touching = useSharedValue(false);
  const nx = useSharedValue(0);
  const ny = useSharedValue(0);
  const clock = useSharedValue(0);

  const frame = useFrameCallback((info) => {
    'worklet';
    const dt = Math.min((info.timeSincePreviousFrame ?? 16) / 1000, 1 / 30);
    clock.value += dt;
    let rxT: number;
    let ryT: number;
    let gT: number;
    if (touching.value) {
      rxT = -ny.value * TILT;
      ryT = nx.value * TILT;
      gT = 1;
    } else {
      rxT = Math.sin(clock.value * 0.9) * 4;
      ryT = Math.cos(clock.value * 0.7) * 7;
      gT = 0.25;
    }
    // With reduced motion the original makes every spring critically damped (no overshoot): c = 2√k.
    const damp = (k: number, cc: number) => (reduce ? 2 * Math.sqrt(k) : cc);
    const h = dt / 4;
    for (let i = 0; i < 4; i++) {
      let a = -K.tilt * (rx.value - rxT) - damp(K.tilt, C.tilt) * rxv.value;
      rxv.value += a * h;
      rx.value += rxv.value * h;
      a = -K.tilt * (ry.value - ryT) - damp(K.tilt, C.tilt) * ryv.value;
      ryv.value += a * h;
      ry.value += ryv.value * h;
      a = -K.flip * (fl.value - flipT.value) - damp(K.flip, C.flip) * flv.value;
      flv.value += a * h;
      fl.value += flv.value * h;
      a = -K.glare * (g.value - gT) - damp(K.glare, C.glare) * gv.value;
      gv.value += a * h;
      g.value += gv.value * h;
      a = -K.lift * (lift.value - liftT.value) - damp(K.lift, C.lift) * liftv.value;
      liftv.value += a * h;
      lift.value += liftv.value * h;
    }
  }, false);

  // Run only while the screen is visible (no work in the background).
  useEffect(() => {
    frame.setActive(focused);
  }, [focused, frame]);

  const track = (x: number, y: number) => {
    'worklet';
    nx.set(Math.max(-1, Math.min(1, (x / W) * 2 - 1)));
    ny.set(Math.max(-1, Math.min(1, (y / H) * 2 - 1)));
  };
  const flip = () => {
    'worklet';
    flipT.set(flipT.value === 0 ? 180 : 0);
    liftv.set(liftv.value + 1.5); // the little bounce of the original
    runOnJS(haptic.tap)();
  };

  // Drag sideways to tilt (a vertical drag still scrolls the page). Touch-down already leans the card.
  const pan = usePanGesture({
    activeOffsetX: [-6, 6],
    failOffsetY: [-14, 14],
    onBegin: (e) => {
      'worklet';
      touching.set(true);
      track(e.x, e.y);
    },
    onUpdate: (e) => {
      'worklet';
      track(e.x, e.y);
    },
    onFinalize: () => {
      'worklet';
      touching.set(false);
    },
  });
  const tap = useTapGesture({
    onBegin: () => {
      'worklet';
      liftT.set(0.97);
    },
    onDeactivate: (e) => {
      'worklet';
      if (!e.canceled) flip();
    },
    onFinalize: () => {
      'worklet';
      liftT.set(1);
    },
  });
  const gesture = useSimultaneousGestures(pan, tap);

  const card = useAnimatedStyle(() => ({
    transform: [{ perspective: 900 }, { rotateX: `${rx.value}deg` }, { rotateY: `${ry.value + fl.value}deg` }, { scale: lift.value }],
  }));
  // Which side faces the viewer.
  const faces = () => {
    'worklet';
    const a = (((ry.value + fl.value) % 360) + 360) % 360;
    return a < 90 || a > 270;
  };
  const front = useAnimatedStyle(() => ({ opacity: faces() ? 1 : 0 }));
  const back = useAnimatedStyle(() => ({ opacity: faces() ? 0 : 1 }));
  // Parallax: layers slide by their depth against the tilt.
  const layer = (depth: number) => () => {
    'worklet';
    const ox = ry.value / TILT;
    const oy = -rx.value / TILT;
    return { transform: [{ translateX: ox * DEPTH * depth }, { translateY: oy * DEPTH * depth }] };
  };
  const bgLayer = useAnimatedStyle(layer(0.25));
  const textLayer = useAnimatedStyle(layer(0.9));
  const glare = useAnimatedStyle(() => {
    const ox = ry.value / TILT;
    const oy = -rx.value / TILT;
    const gx = touching.value ? (nx.value + 1) * 50 : 50 + ox * 30;
    const gy = touching.value ? (ny.value + 1) * 50 : 30 + oy * 30;
    return { opacity: Math.max(0, Math.min(1, g.value)), transform: [{ translateX: (gx / 100) * W - 240 }, { translateY: (gy / 100) * H - 240 }] };
  });

  const onTrip = b.status === 'ON_RENT';
  const city = cityName(b.pickupCity, cities);
  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={`Booking pass for ${b.vehicle.brand} ${b.vehicle.name}, ${b.reference}, pickup ${day(b.pickupAt)} ${time(b.pickupAt)} in ${city}`}
        accessibilityHint="Flips the pass to show your pickup code"
        onAccessibilityTap={() => {
          flipT.set(flipT.value === 0 ? 180 : 0);
        }}
        style={{ width: W, height: H, alignSelf: 'center' }}
      >
        <Animated.View style={[{ width: W, height: H }, card]}>
          {/* Front: the car, its name and the trip on one line. */}
          <Animated.View style={[styles.side, { backgroundColor: c.surface, borderColor: c.glassBorder }, front]}>
            <Animated.View style={[styles.bg, bgLayer]}>
              {b.vehicle.imageUrl ? <Image source={b.vehicle.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" /> : null}
            </Animated.View>
            <LinearGradient pointerEvents="none" colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.72)']} locations={[0.35, 1]} style={StyleSheet.absoluteFill} />
            <Animated.View style={[StyleSheet.absoluteFill, { padding: space.xl }, textLayer]}>
              <View style={styles.topRow}>
                <Text style={styles.kicker}>PARADISE · BOOKING PASS</Text>
                <View style={[styles.status, { backgroundColor: onTrip ? 'rgba(52,199,89,0.9)' : 'rgba(243,221,174,0.95)' }]}>
                  <Text style={styles.statusText}>{onTrip ? 'On trip' : 'Confirmed'}</Text>
                </View>
              </View>
              <View style={styles.titleBlock}>
                <Text style={styles.brand}>{b.vehicle.brand}</Text>
                <Text style={styles.title} numberOfLines={2}>
                  {b.vehicle.name}
                </Text>
              </View>
              <View style={styles.meta}>
                <Text style={styles.metaText} numberOfLines={1}>
                  {day(b.pickupAt)} · {time(b.pickupAt)} · {city}
                </Text>
                <Text style={styles.metaStrong}>No. {b.reference.replace(/^PCR-?/i, '')}</Text>
              </View>
            </Animated.View>
            <Animated.View pointerEvents="none" style={[styles.glare, glare]}>
              <Image source={GLARE} style={StyleSheet.absoluteFill} />
            </Animated.View>
          </Animated.View>

          {/* Back: what to show at the counter. */}
          <Animated.View style={[styles.side, styles.backSide, { backgroundColor: c.surface, borderColor: c.glassBorder, transform: [{ rotateY: '180deg' }] }, back]}>
            <View style={[styles.code, { width: Math.min(W - 64, 200) }]}>
              <Text style={styles.codeLabel}>PICKUP CODE</Text>
              <Text style={styles.codeValue} adjustsFontSizeToFit numberOfLines={1}>
                {b.reference}
              </Text>
              <Ionicons name="car-sport" size={22} color="#9A6E28" />
            </View>
            <View style={styles.seat}>
              <View style={styles.seatCell}>
                <Text variant="caption" tone="tertiary">
                  Days
                </Text>
                <Text style={[styles.seatValue, { color: c.text }]}>{b.breakdown.rentalDays}</Text>
              </View>
              <View style={styles.seatCell}>
                <Text variant="caption" tone="tertiary">
                  Pickup
                </Text>
                <Text style={[styles.seatValue, { color: c.text }]}>{time(b.pickupAt)}</Text>
              </View>
              <View style={styles.seatCell}>
                <Text variant="caption" tone="tertiary">
                  Return
                </Text>
                <Text style={[styles.seatValue, { color: c.text }]}>{day(b.dropAt).replace(/^\w+, /, '')}</Text>
              </View>
            </View>
            <Text variant="caption" tone="secondary" align="center">
              Show this at the Paradise counter in {city} with your original driving licence.
            </Text>
            <Text variant="caption" tone="tertiary">
              Tap to flip back
            </Text>
          </Animated.View>
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  // --r-card is 28 px in the original, the same as the app's radius.xxl.
  side: { ...StyleSheet.absoluteFill, borderRadius: radius.xxl, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth * 2 },
  bg: { position: 'absolute', top: -20, left: -20, right: -20, bottom: -20, backgroundColor: '#000' },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  kicker: { color: 'rgba(255,255,255,0.85)', fontFamily: font.bold, fontSize: 10, letterSpacing: 1.6, textShadowColor: 'rgba(0,0,0,0.5)', textShadowRadius: 6 },
  status: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
  statusText: { color: '#1d150a', fontFamily: font.bold, fontSize: 11 },
  titleBlock: { position: 'absolute', left: space.xl, right: space.xl, bottom: 64 },
  brand: { color: 'rgba(243,221,174,0.95)', fontFamily: font.semibold, fontSize: 13 },
  title: { color: '#fff', fontFamily: font.extrabold, fontSize: 34, lineHeight: 36, letterSpacing: -1.2 },
  meta: { position: 'absolute', left: space.xl, right: space.xl, bottom: 26, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  metaText: { flex: 1, color: 'rgba(255,255,255,0.78)', fontFamily: font.medium, fontSize: 13 },
  metaStrong: { color: '#fff', fontFamily: font.semibold, fontSize: 13, fontVariant: ['tabular-nums'] },
  glare: { position: 'absolute', left: 0, top: 0, width: 480, height: 480 },
  backSide: { alignItems: 'center', justifyContent: 'center', gap: space.lg, padding: space.xl },
  code: { backgroundColor: '#fff', borderRadius: 18, paddingVertical: space.lg, paddingHorizontal: space.md, alignItems: 'center', gap: 6 },
  codeLabel: { color: '#6B5A3A', fontFamily: font.bold, fontSize: 10, letterSpacing: 1.6 },
  codeValue: { color: '#111', fontFamily: font.extrabold, fontSize: 26, letterSpacing: 0.5, fontVariant: ['tabular-nums'] },
  seat: { flexDirection: 'row', gap: 22 },
  seatCell: { alignItems: 'center' },
  seatValue: { fontFamily: font.bold, fontSize: 18, marginTop: 2 },
});

import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, Keyframe, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { useReduceMotion } from '@/lib/accessibility';
import { cityName, rentalDays, shortDate, time } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { font, radius, space } from '@/theme/tokens';
import type { Booking, City } from '@shared/api-types';

/*
 * Rental pass: Kokonut UI's "Boarding Pass" (MIT, kokonutui.com, @dorianbaffier) rebuilt for a car booking, with the
 * original's timing:
 *   only the characters that changed roll over, one after another, like a departures board (0.32 s ease-out
 *   0.23,1,0.32,1, 0.06 s apart) · a changed value turns orange (0.3 s) and the old one appears under it, struck
 *   through (0.24 s, after 0.25 s) · the status pill and the note line slide to their new text (0.22 s).
 * "Changed" means different from what the pass said when this screen opened, so a pickup time or a car the staff
 * change while you look at it shows exactly what moved.
 * The tear line has notches on both sides; below it: a barcode drawn from the booking, the driver and the pickup code
 * to show at the counter.
 * Reduce motion: values switch at once, no rolling.
 */

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const NOTCH = 10;

type Tone = 'success' | 'accent' | 'warning' | 'neutral';
interface PassState {
  status: { label: string; tone: Tone };
  pickupTime: string;
  dropTime: string;
  days: string;
  seats: string;
  fuel: string;
  gear: string;
  note: string;
}

function stateOf(b: Booking, now: number): PassState {
  const pickup = new Date(b.pickupAt);
  const drop = new Date(b.dropAt);
  const sameDay = (d: Date) => new Date(now).toDateString() === d.toDateString();
  let status: PassState['status'] = { label: 'Confirmed', tone: 'success' };
  let note = `${shortDate(pickup)} · Bring your original driving licence and Aadhaar`;
  if (b.status === 'CONFIRMED' && sameDay(pickup)) {
    status = { label: 'Pickup today', tone: 'accent' };
    note = `Pickup today at ${time(pickup)} · Show this pass at the counter`;
  } else if (b.status === 'ON_RENT') {
    const late = drop.getTime() < now;
    status = late ? { label: 'Return overdue', tone: 'warning' } : { label: 'On trip', tone: 'accent' };
    note = late ? `Return was due ${shortDate(drop)}, ${time(drop)} · Please call us` : `Return by ${shortDate(drop)}, ${time(drop)} · Same fuel level as at pickup`;
  } else if (b.status === 'COMPLETED') {
    status = { label: 'Returned', tone: 'neutral' };
    note = 'Thanks for driving with Paradise';
  }
  return {
    status,
    pickupTime: time(pickup),
    dropTime: time(drop),
    days: String(rentalDays(pickup, drop)),
    seats: String(b.vehicle.seats),
    fuel: b.vehicle.fuel,
    gear: b.vehicle.transmission === 'Automatic' ? 'Auto' : 'Manual',
    note,
  };
}

/** The value before the last change (kept during render, not in an effect). */
function usePrevious(value: string) {
  const [s, setS] = useState({ now: value, was: null as string | null });
  if (s.now !== value) setS({ now: value, was: s.now });
  return s.was;
}

/** One character slot: the old character drops out below while the new one drops in from above. */
function Slot({ char, delay, size, color, reduce }: { char: string; delay: number; size: number; color: string; reduce: boolean }) {
  const was = usePrevious(char);
  const p = useSharedValue(1);
  useEffect(() => {
    if (was === null) return;
    p.set(0);
    p.set(reduce ? 1 : withDelay(delay, withTiming(1, { duration: 320, easing: EASE_OUT })));
  }, [char, was, delay, p, reduce]);
  const h = Math.round(size * 1.25);
  const inStyle = useAnimatedStyle(() => ({ opacity: p.value, transform: [{ translateY: (p.value - 1) * h }] }));
  const outStyle = useAnimatedStyle(() => ({ opacity: 1 - p.value, transform: [{ translateY: p.value * h }] }));
  const text = { fontSize: size, lineHeight: h, color };
  return (
    <View style={{ height: h, overflow: 'hidden' }}>
      <Animated.Text style={[styles.char, text, inStyle]}>{char === ' ' ? ' ' : char}</Animated.Text>
      {was !== null && was !== char ? <Animated.Text style={[styles.char, styles.out, text, outStyle]}>{was === ' ' ? ' ' : was}</Animated.Text> : null}
    </View>
  );
}

/** A value where only the characters that changed roll over, one after another. */
function Flap({ value, size, color, reduce }: { value: string; size: number; color: string; reduce: boolean }) {
  const was = usePrevious(value);
  let changed = 0;
  return (
    <View style={styles.flap} accessible accessibilityLabel={value}>
      {[...value].map((ch, i) => {
        const moved = was !== null && was[i] !== ch;
        const order = moved ? changed++ : 0;
        return <Slot key={`${i}-${value.length}`} char={ch} delay={order * 60} size={size} color={color} reduce={reduce} />;
      })}
    </View>
  );
}

/** A label and its value; a changed value turns orange with the old one struck through underneath. */
function Field({ label, value, issued, reduce, orange }: { label: string; value: string; issued: string; reduce: boolean; orange: string }) {
  const c = useTheme();
  const changed = issued !== value;
  const struck = useSharedValue(changed ? 1 : 0);
  useEffect(() => {
    struck.set(reduce ? (changed ? 1 : 0) : changed ? withDelay(250, withTiming(1, { duration: 240, easing: EASE_OUT })) : withTiming(0, { duration: 150 }));
  }, [changed, struck, reduce]);
  const oldStyle = useAnimatedStyle(() => ({ opacity: struck.value, transform: [{ translateY: (1 - struck.value) * -4 }] }));
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Animated.Text style={[styles.label, { color: c.textTertiary }]}>{label}</Animated.Text>
      <Flap value={value} size={19} color={changed ? orange : c.text} reduce={reduce} />
      <View style={{ height: 15 }}>
        {changed ? <Animated.Text style={[styles.struck, { color: c.textTertiary }, oldStyle]}>{issued}</Animated.Text> : null}
      </View>
    </View>
  );
}

/** A barcode drawn from the booking, so every pass gets its own. */
function Barcode({ seed, color }: { seed: string; color: string }) {
  const bars = useMemo(() => {
    let n = 7;
    for (const ch of seed) n = (n * 31 + ch.charCodeAt(0)) % 2_147_483_647;
    const out: { x: number; w: number }[] = [];
    let x = 0;
    while (x < 200) {
      n = (n * 16_807) % 2_147_483_647;
      const w = 1 + (n % 3);
      n = (n * 16_807) % 2_147_483_647;
      out.push({ x, w });
      x += w + 1 + (n % 3);
    }
    return out;
  }, [seed]);
  return (
    <View style={styles.barcode} importantForAccessibility="no-hide-descendants">
      {bars.map((b) => (
        <View key={b.x} style={{ position: 'absolute', top: 0, bottom: 0, left: `${(b.x / 200) * 100}%`, width: `${(b.w / 200) * 100}%`, backgroundColor: color }} />
      ))}
    </View>
  );
}

const pillIn = (reduce: boolean) =>
  new Keyframe({ 0: { opacity: 0, transform: [{ translateY: 8 }] }, 100: { opacity: 1, transform: [{ translateY: 0 }], easing: EASE_OUT } }).duration(reduce ? 0 : 220);
const pillOut = (reduce: boolean) =>
  new Keyframe({ 0: { opacity: 1, transform: [{ translateY: 0 }] }, 100: { opacity: 0, transform: [{ translateY: -8 }], easing: EASE_OUT } }).duration(reduce ? 0 : 220);
const noteIn = (reduce: boolean) =>
  new Keyframe({ 0: { opacity: 0, transform: [{ translateY: 4 }] }, 100: { opacity: 1, transform: [{ translateY: 0 }], easing: EASE_OUT } }).duration(reduce ? 0 : 220);
const noteOut = (reduce: boolean) =>
  new Keyframe({ 0: { opacity: 1, transform: [{ translateY: 0 }] }, 100: { opacity: 0, transform: [{ translateY: -4 }], easing: EASE_OUT } }).duration(reduce ? 0 : 220);

export function RentalPass({ b, cities }: { b: Booking; cities?: City[] }) {
  const c = useTheme();
  const reduce = useReduceMotion();
  // "Now" for the status ("Pickup today", "Return overdue"), refreshed every minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const s = stateOf(b, now);
  // What the pass said when this screen opened: the baseline for "changed".
  const [issued] = useState(s);
  const orange = c.scheme === 'dark' ? '#FF9F0A' : '#C2660A';

  const tone = {
    success: [c.successSoft, c.success],
    accent: [c.accentSoft, c.accentText],
    warning: [c.dangerSoft, c.danger],
    neutral: [c.surfaceSunken, c.textSecondary],
  }[s.status.tone];
  const pillBg = useAnimatedStyle(() => ({ backgroundColor: withTiming(tone[0]!, { duration: reduce ? 0 : 300 }) }));

  const city = cityName(b.pickupCity, cities);
  const code = city.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
  const timeColor = (v: string, was: string) => (v === was ? c.textSecondary : orange);

  return (
    <View style={{ width: '100%' }} accessibilityLabel={`Rental pass ${b.reference}, ${s.status.label}`}>
      <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
        <View style={styles.pad}>
          <View style={styles.head}>
            <View style={styles.brand}>
              <View style={[styles.badge, { backgroundColor: c.accent }]}>
                <Ionicons name="car-sport" size={13} color={c.onAccent} />
              </View>
              <Animated.Text style={[styles.brandText, { color: c.text }]}>Paradise</Animated.Text>
              <Animated.Text style={[styles.ref, { color: c.textTertiary }]}>{b.reference}</Animated.Text>
            </View>
            <Animated.View style={[styles.pill, pillBg]}>
              <Animated.Text key={s.status.label} entering={pillIn(reduce)} exiting={pillOut(reduce)} style={[styles.pillText, { color: tone[1] }]}>
                {s.status.label}
              </Animated.Text>
            </Animated.View>
          </View>
          <Animated.Text numberOfLines={1} style={[styles.car, { color: c.textSecondary }]}>
            {b.vehicle.brand} {b.vehicle.name}
          </Animated.Text>

          <View style={styles.route}>
            <View style={{ minWidth: 0 }}>
              <Animated.Text style={[styles.code, { color: c.text }]}>{code}</Animated.Text>
              <View style={styles.sub}>
                <Animated.Text style={[styles.subText, { color: c.textTertiary }]}>Pickup · </Animated.Text>
                <Flap value={s.pickupTime} size={12} color={timeColor(s.pickupTime, issued.pickupTime)} reduce={reduce} />
              </View>
            </View>
            <View style={styles.road}>
              <View style={[styles.dash, { borderColor: c.borderStrong }]} />
              <Ionicons name="car-sport-outline" size={15} color={c.textTertiary} />
              <View style={[styles.dash, { borderColor: c.borderStrong }]} />
            </View>
            <View style={{ minWidth: 0, alignItems: 'flex-end' }}>
              <Animated.Text style={[styles.code, { color: c.text }]}>{code}</Animated.Text>
              <View style={styles.sub}>
                <Flap value={s.dropTime} size={12} color={timeColor(s.dropTime, issued.dropTime)} reduce={reduce} />
                <Animated.Text style={[styles.subText, { color: c.textTertiary }]}> · Return</Animated.Text>
              </View>
            </View>
          </View>

          <View style={styles.fields}>
            <Field label="Days" value={s.days} issued={issued.days} reduce={reduce} orange={orange} />
            <Field label="Seats" value={s.seats} issued={issued.seats} reduce={reduce} orange={orange} />
            <Field label="Fuel" value={s.fuel} issued={issued.fuel} reduce={reduce} orange={orange} />
            <Field label="Gear" value={s.gear} issued={issued.gear} reduce={reduce} orange={orange} />
          </View>

          <View style={{ height: 16, marginTop: 2 }}>
            <Animated.Text key={s.note} entering={noteIn(reduce)} exiting={noteOut(reduce)} numberOfLines={1} style={[styles.note, { color: c.textTertiary }]}>
              {s.note}
            </Animated.Text>
          </View>
        </View>

        {/* The tear line, between the notches. */}
        <View style={styles.tearRow}>
          <View style={[styles.notchClip, { left: -1 }]}>
            <View style={[styles.notch, { left: -NOTCH, backgroundColor: c.bg, borderColor: c.border }]} />
          </View>
          <View style={[styles.tear, { borderColor: c.border }]} />
          <View style={[styles.notchClip, { right: -1 }]}>
            <View style={[styles.notch, { left: 0, backgroundColor: c.bg, borderColor: c.border }]} />
          </View>
        </View>

        <View style={[styles.pad, styles.bottom]}>
          <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
            <Barcode seed={`${b.customer.name}${b.reference}`} color={c.text} />
          </View>
          <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
            <Animated.Text style={[styles.label, { color: c.textTertiary }]}>Driver</Animated.Text>
            <Animated.Text numberOfLines={1} style={[styles.driver, { color: c.text }]}>
              {b.customer.name}
            </Animated.Text>
            <Animated.Text style={[styles.label, { color: c.textTertiary, marginTop: 6 }]}>Pickup code</Animated.Text>
            <Animated.Text style={[styles.pickupCode, { color: c.accentText }]}>{b.reference}</Animated.Text>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth },
  pad: { padding: space.lg + 4 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  badge: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  brandText: { fontFamily: font.semibold, fontSize: 14 },
  ref: { fontFamily: font.medium, fontSize: 14, fontVariant: ['tabular-nums'] },
  pill: { height: 24, borderRadius: radius.pill, paddingHorizontal: 10, justifyContent: 'center', overflow: 'hidden' },
  pillText: { fontFamily: font.semibold, fontSize: 11 },
  car: { fontFamily: font.medium, fontSize: 13, marginTop: 6 },
  route: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: space.md, marginTop: space.lg },
  code: { fontFamily: font.extrabold, fontSize: 36, lineHeight: 42, letterSpacing: -1 },
  sub: { flexDirection: 'row', alignItems: 'center' },
  subText: { fontFamily: font.medium, fontSize: 12, lineHeight: 15 },
  road: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 22 },
  dash: { flex: 1, height: 0, borderTopWidth: 1, borderStyle: 'dashed' },
  fields: { flexDirection: 'row', gap: space.md, marginTop: space.lg },
  label: { fontFamily: font.medium, fontSize: 11, lineHeight: 14 },
  struck: { fontFamily: font.medium, fontSize: 11, textDecorationLine: 'line-through', fontVariant: ['tabular-nums'] },
  note: { fontFamily: font.medium, fontSize: 12, lineHeight: 16 },
  flap: { flexDirection: 'row' },
  char: { fontFamily: font.bold, fontVariant: ['tabular-nums'], letterSpacing: -0.2 },
  out: { position: 'absolute', left: 0, top: 0 },
  tearRow: { height: NOTCH * 2, justifyContent: 'center' },
  tear: { marginHorizontal: space.lg, borderTopWidth: 2, borderStyle: 'dashed' },
  notchClip: { position: 'absolute', top: 0, width: NOTCH + 1, height: NOTCH * 2, overflow: 'hidden' },
  notch: { position: 'absolute', top: 0, width: NOTCH * 2, height: NOTCH * 2, borderRadius: NOTCH, borderWidth: StyleSheet.hairlineWidth },
  bottom: { flexDirection: 'row', alignItems: 'center', gap: space.lg, paddingTop: space.sm },
  barcode: { height: 44, width: '100%' },
  driver: { fontFamily: font.semibold, fontSize: 14, maxWidth: 140 },
  pickupCode: { fontFamily: font.extrabold, fontSize: 15, letterSpacing: 0.5, fontVariant: ['tabular-nums'] },
});

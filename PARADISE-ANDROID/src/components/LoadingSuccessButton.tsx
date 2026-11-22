import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { cancelAnimation, Easing, interpolateColor, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSpring, withTiming } from 'react-native-reanimated';
import { useReduceMotion } from '@/lib/accessibility';
import { interact, type Interaction } from '@/lib/feedback';
import { play } from '@/lib/haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { font, radius } from '@/theme/tokens';
import type { IconName } from './Button';

/*
 * Loading → success button: the "Loading to success" motion study (designbookmark.com/motion, loading-success)
 * rebuilt for the app, with its springs (stiffness / damping, mass 1):
 *   width 300/22 · label 400/30 · spinner 300/28 · success text 220/20 · green 200/30 · check drawing 120/20.
 * Press: the label drops away and the button closes into a circle with a spinner (one turn per 0.71 s). When the
 * work succeeds the circle opens into a green pill, the check draws itself (0.15 s later) and the message rises
 * in; then `onDone` runs. If the work fails it opens back into the button.
 */

const H = 56;
const DONE_W = 216;
const sp = (stiffness: number, damping: number, reduce: boolean) => ({ stiffness, damping: reduce ? 2 * Math.sqrt(stiffness) : damping, mass: 1 });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function LoadingSuccessButton({
  label,
  doneLabel,
  icon,
  onPress,
  onDone,
  disabled,
  holdMs = 1100,
  successFeedback = 'saved',
}: {
  label: string;
  doneLabel: string;
  icon?: IconName;
  /** The work. Resolve true for success; resolve false or throw to go back to the button. */
  onPress: () => Promise<boolean>;
  /** Runs once the success state has been shown for `holdMs`. */
  onDone?: () => void;
  disabled?: boolean;
  holdMs?: number;
  /** How success feels (e.g. 'bookingSubmitted'). */
  successFeedback?: Interaction;
}) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const [fullW, setFullW] = useState(0);
  const [state, setState] = useState<'idle' | 'load' | 'done'>('idle');
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  const W = useSharedValue(0);
  const R = useSharedValue<number>(radius.md);
  const T = useSharedValue(1);
  const P = useSharedValue(0);
  const D = useSharedValue(0);
  const G = useSharedValue(0);
  const K = useSharedValue(0);
  const rot = useSharedValue(0);

  // While idle the button follows its container's width.
  useEffect(() => {
    if (state === 'idle' && fullW) W.set(fullW);
  }, [fullW, state, W]);

  const press = async () => {
    if (state !== 'idle' || disabled) return;
    play('press');
    setState('load');
    T.set(withSpring(0, sp(400, 30, reduce)));
    W.set(withSpring(H, sp(300, 22, reduce)));
    R.set(withSpring(H / 2, sp(300, 22, reduce)));
    P.set(withSpring(1, sp(300, 28, reduce)));
    rot.set(withRepeat(withTiming(rot.value + 360, { duration: 714, easing: Easing.linear }), -1, false));
    let ok = false;
    try {
      // A floor on the wait, so a quick answer still shows the spinner instead of a flicker.
      const [result] = await Promise.all([onPress(), wait(700)]);
      ok = result;
    } catch {
      ok = false;
    }
    if (!alive.current) return;
    P.set(withSpring(0, sp(300, 28, reduce)));
    if (!ok) {
      interact('actionFailed');
      cancelAnimation(rot);
      W.set(withSpring(fullW, sp(300, 22, reduce)));
      R.set(withSpring(radius.md, sp(300, 22, reduce)));
      T.set(withDelay(120, withSpring(1, sp(400, 30, reduce))));
      setState('idle');
      return;
    }
    interact(successFeedback);
    setState('done');
    cancelAnimation(rot);
    W.set(withSpring(Math.min(fullW, DONE_W), sp(300, 22, reduce)));
    G.set(withSpring(1, sp(200, 30, reduce)));
    D.set(withSpring(1, sp(220, 20, reduce)));
    K.set(withDelay(150, withSpring(1, sp(120, 20, reduce))));
    await wait(holdMs);
    if (alive.current) onDone?.();
  };

  const shell = useAnimatedStyle(() => ({ width: W.value || '100%', borderRadius: R.value }));
  const gold = useAnimatedStyle(() => ({ opacity: 1 - Math.min(Math.max(G.value, 0), 1) }));
  const green = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(Math.min(Math.max(G.value, 0), 1), [0, 1], ['rgba(0,0,0,0)', c.success]) }));
  const text = useAnimatedStyle(() => ({ opacity: Math.min(Math.max(T.value, 0), 1), transform: [{ translateY: (1 - T.value) * 14 }] }));
  const spinner = useAnimatedStyle(() => ({ opacity: Math.min(Math.max(P.value, 0), 1), transform: [{ rotate: `${rot.value % 360}deg` }, { scale: 0.6 + 0.4 * Math.min(Math.max(P.value, 0), 1.2) }] }));
  const done = useAnimatedStyle(() => ({ opacity: Math.min(Math.max(D.value, 0), 1), transform: [{ translateY: (1 - D.value) * 12 }] }));
  // The check "draws itself": a window over it opens from left to right.
  const tick = useAnimatedStyle(() => ({ width: 22 * Math.min(Math.max(K.value, 0), 1) }));

  return (
    <View onLayout={(e: LayoutChangeEvent) => setFullW(e.nativeEvent.layout.width)} style={{ height: H, alignItems: 'center' }}>
      <Pressable
        onPress={() => void press()}
        disabled={disabled || state !== 'idle'}
        accessibilityRole="button"
        accessibilityLabel={state === 'done' ? doneLabel : label}
        accessibilityState={{ disabled: Boolean(disabled), busy: state === 'load' }}
        style={{ height: H }}
      >
        <Animated.View style={[styles.shell, { opacity: disabled ? 0.45 : 1, shadowColor: c.accent }, shell]}>
          <Animated.View style={[StyleSheet.absoluteFill, gold]}>
            <LinearGradient colors={[c.accent2, c.accent]} start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 1 }} style={StyleSheet.absoluteFill} />
          </Animated.View>
          <Animated.View style={[StyleSheet.absoluteFill, green]} />
          <Animated.View style={[StyleSheet.absoluteFill, styles.center, text]}>
            <View style={styles.row}>
              {icon ? <Ionicons name={icon} size={18} color={c.onAccent} /> : null}
              <Animated.Text style={[styles.label, { color: c.onAccent }]} numberOfLines={1}>
                {label}
              </Animated.Text>
            </View>
          </Animated.View>
          <Animated.View pointerEvents="none" style={[styles.spinner, { borderColor: c.onAccent, borderTopColor: 'transparent', borderRightColor: 'rgba(0,0,0,0)' }, spinner]} />
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center, done]}>
            <View style={styles.row}>
              <Animated.View style={[{ height: 22, overflow: 'hidden' }, tick]}>
                <Ionicons name="checkmark" size={22} color="#fff" />
              </Animated.View>
              <Animated.Text style={[styles.label, { color: '#fff' }]} numberOfLines={1}>
                {doneLabel}
              </Animated.Text>
            </View>
          </Animated.View>
        </Animated.View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { height: H, overflow: 'hidden', shadowOpacity: 0.35, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 4 },
  center: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { fontFamily: font.bold, fontSize: 16 },
  // Centred in the button whatever its width (it stays in the middle while the button closes and reopens).
  spinner: { position: 'absolute', left: '50%', marginLeft: -12, top: H / 2 - 12, width: 24, height: 24, borderRadius: 12, borderWidth: 2.5 },
});

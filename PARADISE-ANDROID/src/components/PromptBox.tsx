import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, TextInput, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useReduceMotion } from '@/lib/accessibility';
import { play } from '@/lib/haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { font, radius } from '@/theme/tokens';

/*
 * Prompt box: the "Prompt box" motion study (designbookmark.com/motion, prompt-box) rebuilt for the assistants,
 * with its springs (stiffness / damping, mass 1):
 *   the field grows with the text 420/34 (up to 4 lines) · the status line opens above it 380/30 ·
 *   Send turns into Stop 520/30 (the arrow shrinks and turns 90° as the square grows).
 * While an answer is on its way the status line shows a pulsing dot and a shimmer running across its words;
 * when it is done the dot turns green and the line says so, then closes after 1.6 s. Stop abandons the answer.
 */

type Phase = 'idle' | 'think' | 'done';
const LINE = 22;
const MAX_H = 88;
const sp = (stiffness: number, damping: number, reduce: boolean) => ({ stiffness, damping: reduce ? 2 * Math.sqrt(stiffness) : damping, mass: 1 });

/** The status words with a highlight sweeping across them (the original's "shine"), using transforms only. */
function Shimmer({ text, active }: { text: string; active: boolean }) {
  const c = useTheme();
  const [w, setW] = useState(0);
  const x = useSharedValue(-60);
  useEffect(() => {
    if (active && w) x.set(withRepeat(withSequence(withTiming(-60, { duration: 0 }), withTiming(w + 20, { duration: 1400, easing: Easing.linear })), -1));
    else {
      cancelAnimation(x);
      x.set(-60);
    }
  }, [active, w, x]);
  const win = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const inner = useAnimatedStyle(() => ({ transform: [{ translateX: -x.value }] }));
  return (
    <View onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}>
      <Animated.Text style={[styles.status, { color: active ? c.textTertiary : c.textSecondary }]} numberOfLines={1}>
        {text}
      </Animated.Text>
      {active ? (
        <Animated.View pointerEvents="none" style={[styles.shineWin, win]}>
          <Animated.Text style={[styles.status, { color: c.text, width: w }, inner]} numberOfLines={1}>
            {text}
          </Animated.Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

export function PromptBox({
  value,
  onChangeText,
  onSend,
  onStop,
  busy,
  placeholder,
  thinkingLabel,
  doneLabel,
  leading,
  trailingWhenEmpty,
  accessibilityLabel = 'Message',
}: {
  value: string;
  onChangeText: (v: string) => void;
  onSend: (text: string) => void;
  /** Called when the user presses Stop while an answer is on its way. */
  onStop: () => void;
  busy: boolean;
  placeholder: string;
  thinkingLabel: string;
  doneLabel: string;
  /** Shown left of the field (e.g. the voice language toggle). */
  leading?: ReactNode;
  /** Replaces the send button while the field is empty (e.g. the microphone). */
  trailingWhenEmpty?: ReactNode;
  accessibilityLabel?: string;
}) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const [phase, setPhase] = useState<Phase>('idle');
  const [label, setLabel] = useState(thinkingLabel);
  const [stopped, setStopped] = useState(false);
  const H = useSharedValue(LINE);
  const SH = useSharedValue(0);
  const M = useSharedValue(0);
  const dot = useSharedValue(1);
  const ready = busy || Boolean(value.trim());

  // Thinking → done: follows `busy`.
  const [wasBusy, setWasBusy] = useState(busy);
  if (busy !== wasBusy) {
    setWasBusy(busy);
    if (busy) {
      setStopped(false);
      setPhase('think');
      setLabel(thinkingLabel);
    } else {
      setPhase('done');
      setLabel(stopped ? 'Stopped' : doneLabel);
    }
  }
  useEffect(() => {
    M.set(withSpring(busy ? 1 : 0, sp(520, 30, reduce)));
    if (busy) SH.set(withSpring(1, sp(380, 30, reduce)));
  }, [busy, M, SH, reduce]);
  useEffect(() => {
    if (phase !== 'done') return;
    const timer = setTimeout(() => {
      SH.set(withSpring(0, sp(380, 30, reduce)));
      setPhase('idle');
    }, 1600);
    return () => clearTimeout(timer);
  }, [phase, SH, reduce]);
  // The dot pulses while thinking (1 s, down to 55 %).
  useEffect(() => {
    if (phase === 'think' && !reduce) dot.set(withRepeat(withSequence(withTiming(0.55, { duration: 500, easing: Easing.inOut(Easing.ease) }), withTiming(1, { duration: 500, easing: Easing.inOut(Easing.ease) })), -1));
    else {
      cancelAnimation(dot);
      dot.set(withTiming(1, { duration: 150 }));
    }
  }, [phase, dot, reduce]);

  const send = () => {
    if (busy) {
      setStopped(true);
      play('tick');
      onStop();
      return;
    }
    if (!value.trim()) return;
    onSend(value);
  };

  const field = useAnimatedStyle(() => ({ height: H.value }));
  const status = useAnimatedStyle(() => ({ height: Math.max(0, SH.value) * 30, opacity: Math.min(Math.max(SH.value, 0), 1) }));
  const arrow = useAnimatedStyle(() => {
    const m = Math.min(Math.max(M.value, 0), 1.2);
    return { transform: [{ scale: Math.max(0, 1 - m) }, { rotate: `${m * 90}deg` }] };
  });
  const stop = useAnimatedStyle(() => ({ transform: [{ scale: Math.max(0, Math.min(M.value, 1.2)) }] }));
  const dotStyle = useAnimatedStyle(() => ({ opacity: 0.5 + 0.5 * ((dot.value - 0.55) / 0.45), transform: [{ scale: dot.value }] }));
  const readyV = useSharedValue(ready ? 1 : 0);
  useEffect(() => {
    readyV.set(withTiming(ready ? 1 : 0, { duration: 200 }));
  }, [ready, readyV]);
  const btn = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(readyV.value, [0, 1], [c.surfaceSunken, c.accent]) }));

  const showTrailing = !busy && !value.trim() && trailingWhenEmpty;
  return (
    <View style={[styles.box, { backgroundColor: c.surface, borderColor: c.border }]}>
      <Animated.View style={[styles.statusRow, status]} accessibilityLiveRegion="polite">
        <Animated.View style={[styles.dot, { backgroundColor: phase === 'done' && label !== 'Stopped' ? c.success : c.accent }, dotStyle]} />
        <Shimmer text={label} active={phase === 'think'} />
      </Animated.View>
      <View style={styles.row}>
        {leading}
        <Animated.View style={[{ flex: 1, justifyContent: 'center', marginBottom: 5 }, field]}>
          <TextInput
            value={value}
            onChangeText={onChangeText}
            onContentSizeChange={(e) => H.set(withSpring(Math.min(Math.max(LINE, e.nativeEvent.contentSize.height), MAX_H), sp(420, 34, reduce)))}
            placeholder={placeholder}
            placeholderTextColor={c.textTertiary}
            multiline
            maxLength={1000}
            submitBehavior="submit"
            returnKeyType="send"
            onSubmitEditing={send}
            accessibilityLabel={accessibilityLabel}
            style={[styles.input, { color: c.text, fontFamily: font.medium }]}
          />
        </Animated.View>
        {showTrailing ? (
          trailingWhenEmpty
        ) : (
          <Pressable accessibilityRole="button" accessibilityLabel={busy ? 'Stop' : 'Send'} onPress={send} disabled={!ready} hitSlop={8}>
            <Animated.View style={[styles.send, btn]}>
              <Animated.View style={[StyleSheet.absoluteFill, styles.center, arrow]}>
                <Ionicons name="arrow-up" size={18} color={ready ? c.onAccent : c.textTertiary} />
              </Animated.View>
              <Animated.View style={[StyleSheet.absoluteFill, styles.center, stop]}>
                <View style={[styles.stopSquare, { backgroundColor: c.onAccent }]} />
              </Animated.View>
            </Animated.View>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, paddingTop: 10, paddingBottom: 10, paddingLeft: 18, paddingRight: 10 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, overflow: 'hidden' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  status: { fontFamily: font.medium, fontSize: 13 },
  shineWin: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 60, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  input: { fontSize: 15, lineHeight: LINE, padding: 0, includeFontPadding: false, textAlignVertical: 'top', maxHeight: MAX_H },
  send: { width: 34, height: 34, borderRadius: 17, overflow: 'hidden' },
  center: { alignItems: 'center', justifyContent: 'center' },
  stopSquare: { width: 11, height: 11, borderRadius: 2.5 },
});

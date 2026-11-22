import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { usePrefs } from '@/store/prefs';

/**
 * HapticManager: the one place that makes the phone vibrate.
 *
 * Every vibration in the app is a named *cue*, mapped per platform to the most fitting native effect. Screens and
 * components don't pick cues themselves: they report an interaction (see `lib/feedback.ts`), which maps to a cue.
 *
 * Android: light, frequent cues (ticks, clicks, toggles, confirm/reject) use the system's own haptic constants via
 * `performHapticFeedback`. Those follow the user's Android "Touch feedback"/"Vibration & haptics" settings, need no
 * VIBRATE permission and feel native on each phone. Constants newer than the phone fall back to older ones (e.g.
 * SEGMENT_TICK and TOGGLE_* need Android 14). The few rarer, important cues (payment success, warnings) use short
 * designed waveforms so they are recognisably different.
 * iOS: the matching UIKit generators (selection, impact, notification).
 *
 * Rules: off when the user turns haptics off in Settings; never repeats a cue within 90 ms or anything within
 * 40 ms (rapid taps don't buzz continuously); a lighter cue right after a stronger one is dropped, a stronger cue
 * right after a lighter one still plays; every call is fire-and-forget and silent on phones without a vibrator.
 */

export type Cue =
  | 'tick' // the lightest: a tab switch, opening a card
  | 'select' // choosing one option among several (city, date, car, filter)
  | 'press' // a primary button
  | 'toggleOn'
  | 'toggleOff'
  | 'transition' // an important state change on screen (pull-to-refresh fired, listening started)
  | 'success'
  | 'warning'
  | 'error'
  | 'booking' // a booking request sent / approved
  | 'paymentSuccess'
  | 'paymentFailure'
  // Slide to pay: a detent every few millimetres, getting firmer the further you slide (amplitude 30 → 50 → 70).
  | 'slideLight'
  | 'slideMedium'
  | 'slideHeavy'
  | 'verified'; // a sign-in code accepted: a rich double pulse, landing with the green "Verified" pill

/** Bigger number = more important. Used to let important cues through and drop trivial ones right after them. */
const RANK: Record<Cue, number> = { tick: 0, select: 1, press: 1, toggleOn: 1, toggleOff: 1, transition: 2, warning: 3, error: 3, success: 3, booking: 4, paymentFailure: 4, paymentSuccess: 5, slideLight: 0, slideMedium: 0, slideHeavy: 0, verified: 4 };

const A = Haptics.AndroidHaptics;
const api = typeof Platform.Version === 'number' ? Platform.Version : 0;
const android14 = api >= 34;
const android11 = api >= 30;

const androidSystem = (type: Haptics.AndroidHaptics) => Haptics.performAndroidHapticsAsync(type);
const later = (ms: number, f: () => Promise<unknown>) => setTimeout(() => void f().catch(() => undefined), ms);

const ANDROID: Record<Cue, () => Promise<unknown>> = {
  tick: () => androidSystem(A.Clock_Tick),
  select: () => androidSystem(android14 ? A.Segment_Tick : A.Clock_Tick),
  press: () => androidSystem(A.Context_Click),
  toggleOn: () => androidSystem(android14 ? A.Toggle_On : A.Context_Click),
  toggleOff: () => androidSystem(android14 ? A.Toggle_Off : A.Clock_Tick),
  transition: () => androidSystem(android11 ? A.Gesture_End : A.Context_Click),
  success: () => androidSystem(android11 ? A.Confirm : A.Context_Click),
  warning: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
  error: () => androidSystem(android11 ? A.Reject : A.Long_Press),
  // Booking: a confirm with a soft echo, a little richer than a plain success.
  booking: async () => {
    await androidSystem(android11 ? A.Confirm : A.Context_Click);
    later(140, () => androidSystem(A.Clock_Tick));
  },
  // Payment verified: the most celebratory cue in the app, a firm double pulse.
  paymentSuccess: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  // Payment failed: distinct from success, but gentle (a single soft reject, not a rattle).
  paymentFailure: () => androidSystem(android11 ? A.Reject : A.Long_Press),
  slideLight: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  slideMedium: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
  slideHeavy: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy),
  verified: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
};

const IOS: Record<Cue, () => Promise<unknown>> = {
  tick: () => Haptics.selectionAsync(),
  select: () => Haptics.selectionAsync(),
  press: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  toggleOn: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
  toggleOff: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  transition: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft),
  success: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  warning: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
  error: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error),
  booking: async () => {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    later(140, () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft));
  },
  paymentSuccess: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  paymentFailure: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error),
  slideLight: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  slideMedium: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
  slideHeavy: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy),
  verified: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
};

let last: { cue: Cue; at: number } | null = null;

/** Plays a cue (if haptics are on and it isn't a duplicate). Returns whether it played. */
export function play(cue: Cue): boolean {
  if (Platform.OS === 'web') return false;
  if (!usePrefs.getState().hapticsEnabled) return false;
  const now = Date.now();
  if (last) {
    const gap = now - last.at;
    if (last.cue === cue && gap < 90) return false;
    if (gap < 40 && RANK[cue] <= RANK[last.cue]) return false;
    if (gap < 250 && RANK[cue] < RANK[last.cue] && RANK[last.cue] >= 3) return false;
  }
  last = { cue, at: now };
  const run = Platform.OS === 'ios' ? IOS[cue] : ANDROID[cue];
  void run().catch(() => undefined);
  return true;
}

/** Older names, kept so existing code reads naturally. All go through `play`. */
export const haptic = {
  tap: () => void play('select'),
  press: () => void play('press'),
  success: () => void play('success'),
  warning: () => void play('warning'),
  error: () => void play('error'),
};

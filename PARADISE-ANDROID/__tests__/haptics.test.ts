/**
 * HapticManager rules (src/lib/haptics.ts) and the interaction table (src/lib/feedback.ts).
 * The native module is mocked: these tests check *which* effect is asked for and *when nothing* should play.
 */
const mockCalls: string[] = [];
let mockEnabled = true;
let mockFail = false;

jest.mock('expo-haptics', () => {
  const rec = (name: string) => (arg?: unknown) => {
    mockCalls.push(arg === undefined ? name : `${name}:${String(arg)}`);
    return mockFail ? Promise.reject(new Error('no vibrator')) : Promise.resolve();
  };
  return {
    AndroidHaptics: { Clock_Tick: 'clock-tick', Segment_Tick: 'segment-tick', Context_Click: 'context-click', Toggle_On: 'toggle-on', Toggle_Off: 'toggle-off', Gesture_End: 'gesture-end', Confirm: 'confirm', Reject: 'reject', Long_Press: 'long-press' },
    NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
    ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy', Soft: 'soft' },
    performAndroidHapticsAsync: rec('android'),
    notificationAsync: rec('notification'),
    impactAsync: rec('impact'),
    selectionAsync: rec('selection'),
  };
});
jest.mock('react-native', () => ({ Platform: { OS: 'android', Version: 30 } }));
jest.mock('@/store/prefs', () => ({ usePrefs: { getState: () => ({ hapticsEnabled: mockEnabled }) } }));

// eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded after the mocks above
const { play } = require('@/lib/haptics') as typeof import('@/lib/haptics');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { interact } = require('@/lib/feedback') as typeof import('@/lib/feedback');

let clock = 1_000_000;
beforeEach(() => {
  mockCalls.length = 0;
  mockEnabled = true;
  mockFail = false;
  clock += 10_000; // far from the previous test's cues
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
});
const wait = (ms: number) => {
  clock += ms;
};

test('each interaction maps to a native Android effect (Android 11 falls back where Android 14 effects are missing)', () => {
  interact('tabSwitch');
  wait(500);
  interact('citySelect');
  wait(500);
  interact('saved');
  wait(500);
  interact('actionFailed');
  wait(500);
  interact('paymentSuccess');
  expect(mockCalls).toEqual(['android:clock-tick', 'android:clock-tick', 'android:confirm', 'android:reject', 'notification:success']);
});

test('payment success and failure feel different from each other and from a plain success', () => {
  interact('paymentSuccess');
  wait(500);
  interact('paymentFailed');
  wait(500);
  interact('saved');
  expect(new Set(mockCalls).size).toBe(3);
});

test('nothing plays when haptics are turned off in Settings', () => {
  mockEnabled = false;
  expect(play('success')).toBe(false);
  interact('paymentSuccess');
  expect(mockCalls).toEqual([]);
});

test('rapid repeated taps do not buzz continuously', () => {
  for (let i = 0; i < 10; i++) {
    interact('citySelect');
    wait(20);
  }
  // 10 taps over 200 ms: the same cue is let through at most once per 90 ms.
  expect(mockCalls.length).toBeLessThanOrEqual(3);
  expect(mockCalls.length).toBeGreaterThanOrEqual(1);
});

test('a stronger cue right after a lighter one still plays; a trivial one right after an important one is dropped', () => {
  interact('primaryPress');
  wait(10);
  interact('bookingSubmitted');
  expect(mockCalls).toEqual(['android:context-click', 'android:confirm']);
  wait(100);
  interact('tabSwitch');
  expect(mockCalls).toHaveLength(2);
  wait(300);
  interact('tabSwitch');
  expect(mockCalls).toHaveLength(3);
});

test('a phone without a vibrator never throws', async () => {
  mockFail = true;
  expect(() => interact('saved')).not.toThrow();
  await Promise.resolve();
});

test('slide to pay: the detents get firmer along the track (light, then medium, then heavy)', () => {
  play('slideLight');
  wait(120);
  play('slideMedium');
  wait(120);
  play('slideHeavy');
  expect(mockCalls).toEqual(['impact:light', 'impact:medium', 'impact:heavy']);
});

test('slide to pay: a fast slide does not machine-gun the same detent', () => {
  for (let i = 0; i < 6; i++) {
    play('slideHeavy');
    wait(15);
  }
  expect(mockCalls.length).toBeLessThanOrEqual(2);
});

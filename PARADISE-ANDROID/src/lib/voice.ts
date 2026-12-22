import { requireOptionalNativeModule } from 'expo';

/**
 * Voice for the admin assistant: speech-to-text (expo-speech-recognition, Android's on-device / Google
 * recogniser) and text-to-speech (expo-speech). Both are native modules, so they exist only in builds made
 * after they were added. On an older build every function here reports "unavailable" instead of crashing,
 * and the assistant works by typing.
 */

type Subscription = { remove: () => void };
interface RecognitionModule {
  start(options: { lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number; contextualStrings?: string[]; volumeChangeEventOptions?: { enabled: boolean; intervalMillis?: number } }): void;
  stop(): void;
  abort(): void;
  isRecognitionAvailable(): boolean;
  requestPermissionsAsync(): Promise<{ granted: boolean }>;
  addListener(event: string, fn: (e: never) => void): Subscription;
}

const recognition = requireOptionalNativeModule<RecognitionModule>('ExpoSpeechRecognition');
const hasTts = Boolean(requireOptionalNativeModule('ExpoSpeech'));
// Loaded only when the native side exists, because expo-speech requires its native module on import.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a conditional load is the point here
const Speech: typeof import('expo-speech') | null = hasTts ? (require('expo-speech') as typeof import('expo-speech')) : null;

export type VoiceLang = 'en-IN' | 'hi-IN';

export function canListen(): boolean {
  try {
    return Boolean(recognition?.isRecognitionAvailable());
  } catch {
    return false;
  }
}

export const canSpeak = () => Speech !== null;

export interface ListenHandlers {
  onPartial: (text: string) => void;
  onFinal: (text: string) => void;
  /** Input level 0–1 for the orb and waveform. */
  onLevel: (level: number) => void;
  onEnd: () => void;
  onError: (message: string) => void;
}

const ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone permission is off. Allow it in Settings, or type your question.',
  'no-speech': 'I did not hear anything. Try again, a little closer to the phone.',
  'speech-timeout': 'I did not hear anything. Try again, a little closer to the phone.',
  network: 'Voice needs an internet connection on this phone. You can type instead.',
  'language-not-supported': 'This language is not available for voice on this phone. Try English, or type.',
  'service-not-allowed': 'Voice recognition is not available on this phone. Please type your question.',
};

/** Starts listening; returns a function that stops (and delivers the final text). */
export async function listen(lang: VoiceLang, h: ListenHandlers, contextualStrings?: string[]): Promise<() => void> {
  if (!recognition) {
    h.onError('Voice needs the latest app build. You can type your question.');
    return () => undefined;
  }
  const perm = await recognition.requestPermissionsAsync();
  if (!perm.granted) {
    h.onError(ERRORS['not-allowed']!);
    return () => undefined;
  }
  const subs: Subscription[] = [];
  let finished = false;
  const cleanup = () => {
    if (finished) return;
    finished = true;
    subs.forEach((s) => s.remove());
    h.onLevel(0);
    h.onEnd();
  };
  subs.push(
    recognition.addListener('result', (e: { results: { transcript: string }[]; isFinal: boolean }) => {
      const text = e.results[0]?.transcript ?? '';
      if (e.isFinal) h.onFinal(text);
      else h.onPartial(text);
    }),
    recognition.addListener('volumechange', (e: { value: number }) => h.onLevel(Math.max(0, Math.min(1, e.value / 10)))),
    recognition.addListener('error', (e: { error: string; message: string }) => {
      if (e.error !== 'aborted') h.onError(ERRORS[e.error] ?? e.message ?? 'Voice stopped. Please try again.');
      cleanup();
    }),
    recognition.addListener('end', cleanup),
  );
  recognition.start({ lang, interimResults: true, continuous: false, maxAlternatives: 1, ...(contextualStrings?.length ? { contextualStrings } : {}), volumeChangeEventOptions: { enabled: true, intervalMillis: 80 } });
  return () => {
    try {
      recognition.stop();
    } catch {
      cleanup();
    }
  };
}

/** Reads a reply aloud. Hindi and Hinglish replies use a Hindi (India) voice when the phone has one. */
export function speak(text: string, lang: 'en' | 'hi' | 'hinglish', on: { start: () => void; done: () => void }) {
  if (!Speech) return on.done();
  void Speech.stop();
  Speech.speak(text, { language: lang === 'en' ? 'en-IN' : 'hi-IN', rate: 1.0, pitch: 1.0, onStart: on.start, onDone: on.done, onStopped: on.done, onError: on.done });
}

export function stopSpeaking() {
  if (Speech) void Speech.stop();
}

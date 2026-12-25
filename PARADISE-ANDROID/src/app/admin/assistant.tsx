import AsyncStorage from '@react-native-async-storage/async-storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import Animated, { FadeInDown, useAnimatedKeyboard, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { errorMessage } from '@/api/client';
import { fetchAssistantConversation, fetchAssistantConversationList, useAdminAssistant, useAssistantConversations, useAssistantPreferences, useAssistantProposal, useDecideChangeRequest, useDeleteAssistantConversation, useFleet, useSttVocabulary, useUpdateAssistantLanguage } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { Button, IconButton } from '@/components/Button';
import { AssistantOrb, VoiceWave, type OrbState } from '@/components/AssistantOrb';
import { PromptBox } from '@/components/PromptBox';
import { PressableScale } from '@/components/PressableScale';
import { Text } from '@/components/Text';
import { interact } from '@/lib/feedback';
import { spring } from '@/lib/motion';
import { canListen, canSpeak, listen, speak, stopSpeaking, type VoiceLang } from '@/lib/voice';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { AdminAssistantResponse, AssistantConversationDetail } from '@shared/api-types';

type Turn =
  | { id: number; role: 'you'; text: string; animate?: boolean }
  | { id: number; role: 'assistant'; answer: AdminAssistantResponse; animate?: boolean }
  | { id: number; role: 'error'; text: string; animate?: boolean };

const STARTERS = ["Show today's revenue", 'Thar Roxx ka price 500 kam kardo', 'Kaunsi car sabse zyada profit de rahi hai?', 'Show vehicles due for servicing', 'Swift ka insurance 12000 add karo'];
const STATE_LABEL: Record<OrbState, string> = { idle: 'Ask about revenue, cars, services or bookings', listening: 'Listening…', processing: 'Looking it up…', speaking: 'Speaking…' };

/**
 * Paradise Assistant for admins. Answers come only from the database (POST /v1/staff/assistant); it never
 * changes anything. Voice: tap the mic and speak English, Hindi or Hinglish; replies can be read aloud.
 */
// Number of the latest question; an answer to a stopped question is dropped. One assistant screen exists at a time.
let latestAdminQuestion = 0;

const convStorageKey = (userId: string) => `paradise.asst.conv.${userId}`;

export default function AdminAssistant() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ unitId?: string }>();
  const userId = useSession((s) => s.user?.id);
  const fleet = useFleet();
  const ask = useAdminAssistant();
  const proposal = useAssistantProposal();
  const prefs = useAssistantPreferences();
  const sttVocab = useSttVocabulary();
  const setPrefLang = useUpdateAssistantLanguage();
  const decideCr = useDecideChangeRequest();
  const delConv = useDeleteAssistantConversation();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const historyList = useAssistantConversations(historyQuery, historyOpen);
  const [activeContextLabel, setActiveContextLabel] = useState<string | null>(null);
  const [crDecided, setCrDecided] = useState<Record<string, 'approved' | 'cancelled'>>({});
  const activePrefLang = prefs.data?.preferredLanguage ?? 'hinglish';
  // Proposals already confirmed or cancelled (their buttons disappear).
  const [decided, setDecided] = useState<Record<string, 'confirmed' | 'cancelled'>>({});
  const [wrongOpen, setWrongOpen] = useState<Record<string, boolean>>({});
  const [wrongNote, setWrongNote] = useState<Record<string, string>>({});
  const [unitId, setUnitId] = useState<string | undefined>(params.unitId);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [text, setText] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  // The last few turns go with each question so follow-ups ("aur Swift ka?") make sense to the assistant (D-039).
  const turnsRef = useRef<Turn[]>([]);
  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);
  const [orb, setOrb] = useState<OrbState>('idle');
  const [lang, setLang] = useState<VoiceLang>('en-IN');
  const [voiceOut, setVoiceOut] = useState(canSpeak());
  const level = useSharedValue(0);
  const stopRef = useRef<(() => void) | null>(null);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const nextId = useRef(1);
  const [waiting, setWaiting] = useState(false);
  const car = fleet.data?.find((u) => u.unitId === unitId);
  const micAvailable = canListen();
  const { width } = useWindowDimensions();
  // The input bar rides on top of the keyboard, frame by frame (edge-to-edge: the window is not resized).
  const keyboard = useAnimatedKeyboard();
  const keyboardLift = useAnimatedStyle(() => ({ paddingBottom: Math.max(0, keyboard.height.value - insets.bottom) }));

  const applyDetail = useCallback(
    (detail: AssistantConversationDetail) => {
      const next: Turn[] = [];
      for (const m of detail.messages) {
        if (m.role === 'user') next.push({ id: nextId.current++, role: 'you', text: m.content });
        else {
          next.push({
            id: nextId.current++,
            role: 'assistant',
            answer: {
              intent: (m.intent as AdminAssistantResponse['intent']) ?? 'ANSWER',
              language: activePrefLang,
              reply: m.content,
              speech: '',
              suggestions: [],
              conversationId: detail.id,
            },
          });
        }
      }
      setConversationId(detail.id);
      setTurns(next);
      setDecided({});
      setCrDecided({});
      const ents = detail.activeEntities ?? {};
      setActiveContextLabel(
        (ents.carLabel as string | undefined) ?? (ents.bookingReference as string | undefined) ?? (ents.branch as string | undefined) ?? null,
      );
      if (userId) void AsyncStorage.setItem(convStorageKey(userId), detail.id);
      setTimeout(() => scroll.current?.scrollToEnd({ animated: false }), 120);
    },
    [activePrefLang, userId],
  );

  // Restore this admin's last active conversation on mount / restart / user switch (falls back to latest server thread).
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    setTurns([]);
    setConversationId(undefined);
    setActiveContextLabel(null);
    void (async () => {
      const saved = await AsyncStorage.getItem(convStorageKey(userId)).catch(() => null);
      if (saved) {
        try {
          const detail = await fetchAssistantConversation(saved);
          if (alive) applyDetail(detail);
          return;
        } catch {
          await AsyncStorage.removeItem(convStorageKey(userId)).catch(() => undefined);
        }
      }
      try {
        const res = await fetchAssistantConversationList();
        const latest = res.items?.[0];
        if (latest && alive) {
          const detail = await fetchAssistantConversation(latest.id);
          if (alive) applyDetail(detail);
        }
      } catch {
        /* offline or no prior conversations yet */
      }
    })();
    return () => {
      alive = false;
    };
  }, [userId, applyDetail]);

  const startNewChat = () => {
    setTurns([]);
    setDecided({});
    setCrDecided({});
    setConversationId(undefined);
    setActiveContextLabel(null);
    setHistoryOpen(false);
    if (userId) void AsyncStorage.removeItem(convStorageKey(userId));
  };

  useEffect(
    () => () => {
      stopRef.current?.();
      stopSpeaking();
    },
    [],
  );

  const send = async (message: string) => {
    const m = message.trim();
    if (!m || waiting) return;
    const qid = ++latestAdminQuestion;
    setWaiting(true);
    setText('');
    stopSpeaking();
    setTurns((t) => [...t, { id: nextId.current++, role: 'you', text: m, animate: true }]);
    setOrb('processing');
    try {
      const history: { role: 'user' | 'assistant'; text: string }[] = [];
      for (const t of turnsRef.current.slice(-10)) {
        if (t.role === 'you') history.push({ role: 'user', text: t.text });
        else if (t.role === 'assistant') history.push({ role: 'assistant', text: t.answer.reply });
      }
      const idempotencyKey = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const answer = await ask.mutateAsync({ message: m, unitId, conversationId, history, idempotencyKey, channel: orb === 'listening' ? 'voice' : 'android' });
      if (answer.conversationId) {
        setConversationId(answer.conversationId);
        if (userId) void AsyncStorage.setItem(convStorageKey(userId), answer.conversationId);
      }
      if (qid !== latestAdminQuestion) return; // stopped: drop the late answer
      if (answer.intent === 'EXECUTED' || answer.intent === 'CANCELLED' || answer.intent === 'PROPOSAL') {
        // A spoken "haan"/"nahi" (or a new request) settles any proposal still showing buttons.
        setDecided((d) => {
          const next = { ...d };
          for (const turn of turns) if (turn.role === 'assistant' && turn.answer.proposal && !next[turn.answer.proposal.id]) next[turn.answer.proposal.id] = answer.intent === 'EXECUTED' ? 'confirmed' : 'cancelled';
          return next;
        });
      }
      setTurns((t) => [...t, { id: nextId.current++, role: 'assistant', answer, animate: true }]);
      interact('assistantDone'); // one response when the answer lands; nothing while it was thinking
      if (voiceOut) speak(answer.speech, answer.language, { start: () => setOrb('speaking'), done: () => setOrb('idle') });
      else setOrb('idle');
    } catch (err) {
      if (qid !== latestAdminQuestion) return;
      interact('assistantFailed');
      setTurns((t) => [...t, { id: nextId.current++, role: 'error', text: errorMessage(err) }]);
      setOrb('idle');
    } finally {
      if (qid === latestAdminQuestion) setWaiting(false);
    }
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 120);
  };
  const stopAsking = () => {
    latestAdminQuestion += 1;
    setWaiting(false);
    setOrb('idle');
  };

  const pushAnswer = (answer: AdminAssistantResponse) => {
    setTurns((t) => [...t, { id: nextId.current++, role: 'assistant', answer }]);
    if (voiceOut) speak(answer.speech, answer.language, { start: () => setOrb('speaking'), done: () => setOrb('idle') });
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 120);
  };

  const decide = async (p: NonNullable<AdminAssistantResponse['proposal']>, language: AdminAssistantResponse['language'], choice: 'confirm' | 'cancel', correctionText?: string) => {
    stopSpeaking();
    setDecided((d) => ({ ...d, [p.id]: choice === 'confirm' ? 'confirmed' : 'cancelled' }));
    try {
      if (choice === 'confirm') {
        setOrb('processing');
        const result = await proposal.confirm.mutateAsync({ id: p.id, language });
        interact(result.intent === 'EXECUTED' ? 'saved' : 'assistantFailed');
        pushAnswer(result);
        if (!voiceOut) setOrb('idle');
      } else {
        await proposal.cancel.mutateAsync({ id: p.id, correctionText });
        pushAnswer({
          intent: 'CANCELLED',
          language,
          reply: correctionText ? 'Feedback note kar liya! Kuch nahi badla.' : language === 'hi' ? 'रद्द कर दिया। कुछ नहीं बदला।' : language === 'hinglish' ? 'Cancel kar diya. Kuch nahi badla.' : 'Cancelled. Nothing was changed.',
          speech: '',
          suggestions: [],
        });
      }
    } catch (err) {
      setOrb('idle');
      setTurns((t) => [...t, { id: nextId.current++, role: 'error', text: errorMessage(err) }]);
    }
  };

  const toggleMic = async () => {
    if (orb === 'listening') {
      stopRef.current?.();
      return;
    }
    stopSpeaking();
    interact('assistantListen'); // one soft pulse as listening starts, never during it
    let heard = '';
    setOrb('listening');
    stopRef.current = await listen(
      lang,
      {
        onPartial: (t) => {
          heard = t;
          setText(t);
        },
        onFinal: (t) => {
          let fixed = t;
          for (const rule of [...(sttVocab.data?.corrections ?? [])].sort((a, b) => b.from.length - a.from.length)) {
            fixed = fixed.replace(new RegExp(`\\b${rule.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), rule.to);
          }
          heard = fixed;
          setText(fixed);
        },
        onLevel: (v) => level.set(withTiming(v, { duration: 90 })),
        onEnd: () => {
          stopRef.current = null;
          setOrb((s) => (s === 'listening' ? 'idle' : s));
          if (heard.trim()) void send(heard);
        },
        onError: (msg) => {
          setOrb('idle');
          setTurns((t) => [...t, { id: nextId.current++, role: 'error', text: msg }]);
        },
      },
      sttVocab.data?.hotwords,
    );
  };

  return (
    <Animated.View style={[{ flex: 1, backgroundColor: c.bg }, keyboardLift]}>
      <LinearGradient colors={c.scheme === 'dark' ? ['#17131F', c.bg, c.bg] : ['#EFE6D6', c.bg, c.bg]} locations={[0, 0.45, 1]} style={StyleSheet.absoluteFill} />
      <View style={[styles.header, { paddingTop: insets.top + space.sm }]}>
        <IconButton icon="chevron-back" label="Go back" tone={c.scheme === 'dark' ? 'clear' : 'default'} onPress={() => router.back()} />
        <Text variant="heading" style={{ flex: 1, textAlign: 'center' }}>
          Paradise AI
        </Text>
        <IconButton
          icon="time-outline"
          label="Chat history"
          tone={c.scheme === 'dark' ? 'clear' : 'default'}
          onPress={() => setHistoryOpen(true)}
        />
        <IconButton
          icon="analytics-outline"
          label="Learning Center"
          tone={c.scheme === 'dark' ? 'clear' : 'default'}
          onPress={() => router.push('/admin/learning' as never)}
        />
        <IconButton
          icon="add-outline"
          label="New chat"
          tone={c.scheme === 'dark' ? 'clear' : 'default'}
          onPress={startNewChat}
        />
        <IconButton
          icon={voiceOut ? 'volume-high-outline' : 'volume-mute-outline'}
          label={voiceOut ? 'Stop reading replies aloud' : 'Read replies aloud'}
          tone={c.scheme === 'dark' ? 'clear' : 'default'}
          onPress={() => {
            if (!canSpeak()) return;
            stopSpeaking();
            setVoiceOut((v) => !v);
          }}
        />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: space.xs, paddingBottom: space.xs }}>
        {(['hinglish', 'en', 'hi'] as const).map((code) => (
          <Pressable
            key={code}
            accessibilityRole="button"
            onPress={() => {
              setPrefLang.mutate(code);
              setLang(code === 'hi' ? 'hi-IN' : 'en-IN');
            }}
            style={[
              styles.lang,
              { width: 'auto', paddingHorizontal: space.md, height: 30, borderColor: activePrefLang === code ? c.accent : c.border, backgroundColor: activePrefLang === code ? c.accentSoft : 'transparent' },
            ]}
          >
            <Text variant="caption" weight="bold" tone={activePrefLang === code ? 'accent' : 'secondary'}>
              {code === 'hinglish' ? 'Hinglish' : code === 'en' ? 'English' : 'Hindi'}
            </Text>
          </Pressable>
        ))}
      </View>

      <ScrollView ref={scroll} contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.md, width: '100%', maxWidth: 760, alignSelf: 'center' }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={{ alignItems: 'center', marginTop: turns.length ? -space.xl : space.md }}>
          <AssistantOrb state={orb} level={level} size={turns.length ? 104 : 150} />
          <VoiceWave state={orb} level={level} />
          <Text tone="secondary" align="center" style={{ marginTop: space.sm }}>
            {STATE_LABEL[orb]}
          </Text>
        </View>

        {car ? (
          <View style={[styles.context, { backgroundColor: c.accentSoft, borderColor: c.border }]}>
            <Ionicons name="car-sport-outline" size={16} color={c.accentText} />
            <Text variant="small" weight="semibold" style={{ flex: 1 }} numberOfLines={1}>
              About {car.name}
              {car.registrationNumber ? ` · ${car.registrationNumber}` : ''}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Stop asking about this car" hitSlop={10} onPress={() => setUnitId(undefined)}>
              <Ionicons name="close-circle" size={18} color={c.textTertiary} />
            </Pressable>
          </View>
        ) : activeContextLabel ? (
          <View style={[styles.context, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}>
            <Ionicons name="bookmark-outline" size={15} color={c.accentText} />
            <Text variant="small" weight="semibold" style={{ flex: 1 }} numberOfLines={1}>
              Active context: {activeContextLabel}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Clear context chip" hitSlop={10} onPress={() => setActiveContextLabel(null)}>
              <Ionicons name="close-circle" size={18} color={c.textTertiary} />
            </Pressable>
          </View>
        ) : null}

        {turns.map((t) =>
          t.role === 'you' ? (
            <Animated.View key={t.id} entering={t.animate ? FadeInDown.springify().damping(spring.snappy.damping) : undefined} style={[styles.you, { backgroundColor: c.accent }]}>
              <Text tone="onAccent" weight="semibold">
                {t.text}
              </Text>
            </Animated.View>
          ) : t.role === 'error' ? (
            <Animated.View key={t.id} entering={t.animate ? FadeInDown : undefined} style={[styles.reply, { backgroundColor: c.dangerSoft, borderColor: c.border }]}>
              <Text tone="danger">{t.text}</Text>
            </Animated.View>
          ) : (
            <Animated.View key={t.id} entering={t.animate ? FadeInDown.springify().damping(spring.gentle.damping) : undefined} style={[styles.reply, { backgroundColor: c.surface, borderColor: c.glassBorder }]}>
              <Text style={{ lineHeight: 22 }}>{t.answer.reply}</Text>
              {t.answer.provider ? (
                <Text variant="caption" tone={t.answer.isFallback ? 'warning' : 'tertiary'}>
                  {t.answer.isFallback
                    ? `Live DB fallback (${t.answer.fallbackReason ?? 'rule-based'})`
                    : t.answer.provider === 'gemini'
                      ? 'Answered by Gemini'
                      : t.answer.provider}
                </Text>
              ) : null}
              {t.answer.period ? (
                <Text variant="caption" tone="tertiary">
                  {t.answer.period.from === t.answer.period.to ? t.answer.period.from : `${t.answer.period.from} → ${t.answer.period.to}`}
                </Text>
              ) : null}
              {t.answer.changeRequest ? (
                <View style={[styles.proposal, { borderColor: c.warning, backgroundColor: c.surfaceRaised }]}>
                  <Text variant="caption" weight="bold" tone="warning">
                    {t.answer.changeRequest.requestCategory.replace(/_/g, ' ')} · {t.answer.changeRequest.riskLevel} risk
                  </Text>
                  <Text variant="small" tone="secondary">
                    {t.answer.changeRequest.summary}
                  </Text>
                  <Text variant="caption" tone="tertiary">
                    Files: {t.answer.changeRequest.affectedFiles.slice(0, 4).join(', ')}
                  </Text>
                  {crDecided[t.answer.changeRequest.id] ? (
                    <Text variant="caption" weight="bold" tone={crDecided[t.answer.changeRequest.id] === 'approved' ? 'success' : 'tertiary'}>
                      Plan {crDecided[t.answer.changeRequest.id]} (code not modified yet)
                    </Text>
                  ) : (
                    <View style={{ flexDirection: 'row', gap: space.sm }}>
                      <View style={{ flex: 1 }}>
                        <Button
                          label="Cancel"
                          variant="secondary"
                          size="sm"
                          onPress={() =>
                            void decideCr
                              .mutateAsync({ id: t.answer.changeRequest!.id, decision: 'cancel' })
                              .then(() => setCrDecided((d) => ({ ...d, [t.answer.changeRequest!.id]: 'cancelled' })))
                              .catch((err) => setTurns((list) => [...list, { id: nextId.current++, role: 'error', text: errorMessage(err) }]))
                          }
                        />
                      </View>
                      <View style={{ flex: 1.4 }}>
                        <Button
                          label="Approve plan"
                          icon="checkmark"
                          size="sm"
                          onPress={() =>
                            void decideCr
                              .mutateAsync({ id: t.answer.changeRequest!.id, decision: 'approve' })
                              .then(() => setCrDecided((d) => ({ ...d, [t.answer.changeRequest!.id]: 'approved' })))
                              .catch((err) => setTurns((list) => [...list, { id: nextId.current++, role: 'error', text: errorMessage(err) }]))
                          }
                        />
                      </View>
                    </View>
                  )}
                </View>
              ) : null}
              {t.answer.proposal ? (
                <View style={[styles.proposal, { borderColor: c.accent, backgroundColor: c.accentSoft }]}>
                  {t.answer.proposal.riskTier ? (
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <Text
                        variant="caption"
                        weight="bold"
                        style={{
                          color: t.answer.proposal.riskTier === 'CRITICAL' ? c.danger : t.answer.proposal.riskTier === 'HIGH' ? '#fbbf24' : '#34d399',
                        }}
                      >
                        {t.answer.proposal.riskTier} RISK
                      </Text>
                      {t.answer.proposal.requiresUiTap ? (
                        <Text variant="caption" tone="secondary">
                          Tap Confirm required
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                  {t.answer.proposal.actions.map((a, i) => (
                    <View key={i} style={{ gap: 2 }}>
                      <Text variant="small" weight="bold">
                        {a.car}
                      </Text>
                      <Text variant="caption" tone="secondary">
                        {a.label}
                      </Text>
                      <Text variant="small" weight="semibold" tabular>
                        {a.before ? (
                          <>
                            <Text variant="small" tone="tertiary" style={{ textDecorationLine: 'line-through' }}>
                              {a.before}
                            </Text>
                            {'  →  '}
                          </>
                        ) : null}
                        <Text variant="small" weight="bold" tone="accent">
                          {a.after}
                        </Text>
                      </Text>
                    </View>
                  ))}
                  {decided[t.answer.proposal.id] ? (
                    <Text variant="caption" weight="bold" tone={decided[t.answer.proposal.id] === 'confirmed' ? 'success' : 'tertiary'}>
                      {decided[t.answer.proposal.id] === 'confirmed' ? 'Confirmed' : 'Cancelled / Rejected'}
                    </Text>
                  ) : (
                    <View style={{ gap: space.sm }}>
                      <View style={{ flexDirection: 'row', gap: space.sm }}>
                        <View style={{ flex: 1 }}>
                          <Button label="Galat hai" variant="secondary" size="sm" onPress={() => setWrongOpen((w) => ({ ...w, [t.answer.proposal!.id]: !w[t.answer.proposal!.id] }))} />
                        </View>
                        <View style={{ flex: 1.4 }}>
                          <Button label="Confirm" icon="checkmark" size="sm" loading={proposal.confirm.isPending} onPress={() => void decide(t.answer.proposal!, t.answer.language, 'confirm')} />
                        </View>
                      </View>
                      {wrongOpen[t.answer.proposal.id] ? (
                        <View style={{ flexDirection: 'row', gap: space.xs, alignItems: 'center' }}>
                          <TextInput
                            value={wrongNote[t.answer.proposal.id] ?? ''}
                            onChangeText={(val) => setWrongNote((n) => ({ ...n, [t.answer.proposal!.id]: val }))}
                            placeholder="Optional: kya galat tha?"
                            placeholderTextColor={c.textTertiary}
                            maxLength={200}
                            style={{ flex: 1, borderWidth: 1, borderColor: c.border, borderRadius: radius.md, paddingHorizontal: space.sm, paddingVertical: 6, color: c.text }}
                          />
                          <Button
                            label="Send"
                            variant="secondary"
                            size="sm"
                            onPress={() => void decide(t.answer.proposal!, t.answer.language, 'cancel', (wrongNote[t.answer.proposal!.id] ?? '').trim() || undefined)}
                          />
                        </View>
                      ) : null}
                    </View>
                  )}
                </View>
              ) : null}
              {!t.answer.proposal && t.answer.rows?.map((r, i) => (
                <PressableScale
                  key={`${t.id}-${i}`}
                  accessibilityRole="button"
                  scaleTo={0.98}
                  disabled={!r.unitId && !r.bookingId}
                  onPress={() => {
                    if (r.bookingId) router.push({ pathname: '/staff/booking/[id]', params: { id: r.bookingId } });
                    else if (r.unitId) router.push({ pathname: '/admin/car/[id]', params: { id: r.unitId } });
                  }}
                  style={[styles.row, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text variant="small" weight="semibold" numberOfLines={1}>
                      {r.title}
                    </Text>
                    {r.subtitle ? (
                      <Text variant="caption" tone="tertiary" numberOfLines={1}>
                        {r.subtitle}
                      </Text>
                    ) : null}
                  </View>
                  {r.value ? (
                    <Text variant="small" weight="bold" tone="accent" tabular>
                      {r.value}
                    </Text>
                  ) : null}
                </PressableScale>
              ))}
            </Animated.View>
          ),
        )}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.lg }} style={{ marginHorizontal: -space.lg }} keyboardShouldPersistTaps="handled">
          {(turns.findLast((t) => t.role === 'assistant') as Extract<Turn, { role: 'assistant' }> | undefined)?.answer.suggestions.concat().map((s) => (
            <Suggestion key={s} label={s} onPress={() => void send(s)} />
          )) ?? STARTERS.map((s) => <Suggestion key={s} label={s} onPress={() => void send(s)} />)}
        </ScrollView>
        <Text variant="caption" tone="tertiary" align="center">
          Figures come straight from your bookings, services and expenses. Changes (prices, deposits, services, expenses, maintenance) happen only after you confirm.
        </Text>
      </ScrollView>

      <View style={[styles.bar, { paddingBottom: insets.bottom + space.sm, backgroundColor: c.glass, borderColor: c.glassBorder, paddingHorizontal: Math.max(space.md, (width - 760) / 2) }]}>
        {micAvailable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Voice language: ${lang === 'en-IN' ? 'English' : 'Hindi'}. Tap to switch.`}
            onPress={() => setLang((l) => (l === 'en-IN' ? 'hi-IN' : 'en-IN'))}
            style={[styles.lang, { borderColor: c.border }]}
          >
            <Text variant="caption" weight="bold" tone="accent">
              {lang === 'en-IN' ? 'EN' : 'हिं'}
            </Text>
          </Pressable>
        ) : null}
        <View style={{ flex: 1 }}>
          <PromptBox
            value={text}
            onChangeText={setText}
            onSend={(t) => void send(t)}
            onStop={stopAsking}
            busy={waiting}
            placeholder="Ask in English, Hindi or Hinglish"
            thinkingLabel="Looking it up in your bookings and fleet"
            doneLabel="Answer ready"
            accessibilityLabel="Question for the assistant"
            trailingWhenEmpty={micAvailable ? <IconButton icon={orb === 'listening' ? 'stop' : 'mic'} label={orb === 'listening' ? 'Stop listening' : 'Ask by voice'} tone="accent" onPress={() => void toggleMic()} /> : undefined}
          />
        </View>
      </View>
      <Modal visible={historyOpen} animationType="slide" transparent onRequestClose={() => setHistoryOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { backgroundColor: c.surface, borderColor: c.border, paddingBottom: insets.bottom + space.md }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <Text variant="heading" style={{ flex: 1 }}>
                Chat History
              </Text>
              <Button label="New chat" variant="secondary" size="sm" onPress={startNewChat} />
              <IconButton icon="close" label="Close history" onPress={() => setHistoryOpen(false)} />
            </View>
            <View style={[styles.searchBox, { borderColor: c.border, backgroundColor: c.surfaceRaised }]}>
              <Ionicons name="search" size={16} color={c.textTertiary} />
              <TextInput
                value={historyQuery}
                onChangeText={setHistoryQuery}
                placeholder="Search past chats…"
                placeholderTextColor={c.textTertiary}
                maxLength={120}
                style={{ flex: 1, color: c.text, paddingVertical: 6 }}
              />
            </View>
            <ScrollView style={{ maxHeight: 380 }} contentContainerStyle={{ gap: space.xs }}>
              {historyList.isLoading ? (
                <Text variant="small" tone="secondary">
                  Loading conversations…
                </Text>
              ) : !(historyList.data?.items?.length) ? (
                <Text variant="small" tone="secondary">
                  No matching conversations found.
                </Text>
              ) : (
                historyList.data.items.map((item) => {
                  const carTag = typeof item.activeEntities?.carLabel === 'string' ? item.activeEntities.carLabel : null;
                  const active = item.id === conversationId;
                  return (
                    <View key={item.id} style={[styles.histRow, { backgroundColor: c.surfaceRaised, borderColor: active ? c.accent : c.border }]}>
                      <Pressable
                        accessibilityRole="button"
                        style={{ flex: 1, gap: 2 }}
                        onPress={() => {
                          void fetchAssistantConversation(item.id)
                            .then((detail) => {
                              applyDetail(detail);
                              setHistoryOpen(false);
                            })
                            .catch((err) => setTurns((t) => [...t, { id: nextId.current++, role: 'error', text: errorMessage(err) }]));
                        }}
                      >
                        <Text variant="small" weight="semibold" numberOfLines={1}>
                          {item.title || 'Untitled conversation'}
                        </Text>
                        <Text variant="caption" tone="tertiary" numberOfLines={1}>
                          {new Date(item.updatedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                          {item.messageCount ? ` · ${item.messageCount} msgs` : ''}
                          {carTag ? ` · ${carTag}` : ''}
                        </Text>
                      </Pressable>
                      <IconButton
                        icon="trash-outline"
                        label="Delete conversation"
                        onPress={() => {
                          void delConv.mutateAsync(item.id).then(() => {
                            if (item.id === conversationId) startNewChat();
                          });
                        }}
                      />
                    </View>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </Animated.View>
  );
}

function Suggestion({ label, onPress }: { label: string; onPress: () => void }) {
  const c = useTheme();
  return (
    <PressableScale accessibilityRole="button" onPress={onPress} scaleTo={0.96} style={[styles.suggestion, { borderColor: c.borderStrong, backgroundColor: c.surface }]}>
      <Text variant="small" weight="semibold">
        {label}
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md, gap: space.sm },
  context: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.md, paddingVertical: space.sm },
  you: { alignSelf: 'flex-end', maxWidth: '85%', borderRadius: radius.lg, borderBottomRightRadius: 6, paddingHorizontal: space.md, paddingVertical: space.sm },
  reply: { alignSelf: 'stretch', borderRadius: radius.xl, borderBottomLeftRadius: 8, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, padding: space.sm },
  proposal: { borderWidth: 1, borderRadius: radius.lg, padding: space.md, gap: space.md },
  suggestion: { borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.md, paddingVertical: space.sm },
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingTop: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
  lang: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  modalSheet: { borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, borderTopWidth: 1, padding: space.lg, gap: space.md, maxHeight: '78%' },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: space.xs, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.sm },
  histRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, borderWidth: 1, borderRadius: radius.md, padding: space.sm },
});

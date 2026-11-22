import Ionicons from '@expo/vector-icons/Ionicons';
import { useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { errorMessage } from '@/api/client';
import { useAssistant, useConfig } from '@/api/hooks';
import { IconButton } from '@/components/Button';
import { PromptBox } from '@/components/PromptBox';
import { EmptyState } from '@/components/Feedback';
import { Text } from '@/components/Text';
import { VehicleTile } from '@/components/VehicleCard';
import { useTabBarSpace } from '@/components/FloatingTabBar';
import { interact } from '@/lib/feedback';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { AssistantMessage, VehicleSummary } from '@shared/api-types';

interface Msg extends AssistantMessage {
  id: string;
  vehicles?: VehicleSummary[];
  error?: boolean;
}

const SUGGESTIONS = ['7-seater SUV for this weekend?', 'Booking ke liye kaunse documents chahiye?', 'मेरी बुकिंग का स्टेटस क्या है?', 'How does the security deposit work?'];

// Number of the latest question; a reply to an older (stopped) question is dropped. One assistant screen exists at a time.
let latestQuestion = 0;

export default function Assistant() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const tabSpace = useTabBarSpace();
  const config = useConfig();
  const chat = useAssistant();
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Msg[]>([]);
  const list = useRef<FlatList<Msg>>(null);

  // Each question gets a number; Stop (in the prompt box) moves on, so a late answer to a stopped question is dropped.
  const [waiting, setWaiting] = useState(false);
  const send = async (text: string) => {
    const t = text.trim();
    if (!t || waiting) return;
    const id = ++latestQuestion;
    const user: Msg = { id: `u${Date.now()}`, role: 'user', text: t };
    const history = [...messages.filter((m) => !m.error), user];
    setMessages((m) => [...m, user]);
    setInput('');
    setWaiting(true);
    try {
      const res = await chat.mutateAsync(history.slice(-12).map(({ role, text: x }) => ({ role, text: x })));
      if (id !== latestQuestion) return;
      interact('assistantDone');
      setMessages((m) => [...m, { id: `a${Date.now()}`, role: 'assistant', text: res.reply, vehicles: res.vehicles }]);
    } catch (err) {
      if (id !== latestQuestion) return;
      interact('assistantFailed');
      setMessages((m) => [...m, { id: `e${Date.now()}`, role: 'assistant', text: errorMessage(err), error: true }]);
    } finally {
      if (id === latestQuestion) setWaiting(false);
    }
  };
  const stop = () => {
    latestQuestion += 1;
    setWaiting(false);
  };

  if (config.data && !config.data.assistantEnabled) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top, justifyContent: 'center' }}>
        <EmptyState icon="chatbubbles-outline" title="Assistant coming soon" body="Our AI assistant is not switched on yet. For help now, open Profile → Help & support." />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg, paddingBottom: tabSpace }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={{ paddingTop: insets.top + space.sm, paddingHorizontal: space.lg, paddingBottom: space.sm, flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View style={[styles.avatar, { backgroundColor: c.accentSoft }]}>
          <Ionicons name="sparkles" size={20} color={c.accentText} />
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="heading">Paradise Assistant</Text>
          <Text variant="caption" tone="tertiary">
            English · हिन्दी · Hinglish
          </Text>
        </View>
        {messages.length ? <IconButton icon="refresh" label="New conversation" onPress={() => setMessages([])} /> : null}
      </View>

      <FlatList
        ref={list}
        data={messages}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: space.lg, gap: space.md, flexGrow: 1 }}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Animated.View entering={FadeIn} style={{ flex: 1, justifyContent: 'flex-end', gap: space.md }}>
            <Text variant="title">How can I help?</Text>
            <Text tone="secondary">I can check which cars are free, quote exact prices, explain the rules and look up your bookings. I only share what our system says.</Text>
            <View style={{ gap: space.sm, marginTop: space.md }}>
              {SUGGESTIONS.map((s) => (
                <Pressable key={s} accessibilityRole="button" onPress={() => void send(s)} style={({ pressed }) => [styles.suggestion, { borderColor: c.border, backgroundColor: c.surface, opacity: pressed ? 0.8 : 1 }]}>
                  <Text variant="small" weight="semibold">
                    {s}
                  </Text>
                  <Ionicons name="arrow-up-circle-outline" size={18} color={c.accentText} />
                </Pressable>
              ))}
            </View>
          </Animated.View>
        }
        renderItem={({ item }) => (
          <Animated.View entering={FadeInDown.duration(200)} style={{ alignItems: item.role === 'user' ? 'flex-end' : 'flex-start', gap: space.sm }}>
            <View
              style={[
                styles.bubble,
                item.role === 'user'
                  ? { backgroundColor: c.accent, borderBottomRightRadius: 4 }
                  : { backgroundColor: item.error ? c.dangerSoft : c.surface, borderBottomLeftRadius: 4, borderColor: c.border, borderWidth: StyleSheet.hairlineWidth },
              ]}
            >
              <Text selectable style={{ color: item.role === 'user' ? c.onAccent : item.error ? c.danger : c.text }}>
                {item.text}
              </Text>
            </View>
            {item.vehicles?.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
                {item.vehicles.map((v) => (
                  <VehicleTile key={v.id} v={v} width={200} />
                ))}
              </ScrollView>
            ) : null}
          </Animated.View>
        )}
        ListFooterComponent={
          waiting ? (
            <View style={[styles.bubble, { backgroundColor: c.surface, alignSelf: 'flex-start', marginTop: space.md }]}>
              <Text tone="tertiary">Checking…</Text>
            </View>
          ) : undefined
        }
      />

      <View style={[styles.composer, { paddingBottom: space.sm, borderColor: c.border, backgroundColor: c.bg }]}>
        <View style={{ flex: 1 }}>
          <PromptBox
            value={input}
            onChangeText={setInput}
            onSend={(t) => void send(t)}
            onStop={stop}
            busy={waiting}
            placeholder="Ask about cars, prices or your trip"
            thinkingLabel="Checking cars and prices"
            doneLabel="Answer ready"
          />
        </View>
      </View>
      <Text variant="caption" tone="tertiary" align="center" style={{ paddingBottom: space.sm }}>
        Answers come from live Paradise data. Do not share OTPs or ID numbers.
      </Text>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  avatar: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  suggestion: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, padding: space.md, borderRadius: radius.md, borderWidth: 1 },
  bubble: { maxWidth: '86%', paddingHorizontal: space.md, paddingVertical: space.sm + 2, borderRadius: 18 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
});

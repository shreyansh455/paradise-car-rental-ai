import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { ApiError, errorMessage } from '@/api/client';
import { useConfig, useCreateTicket, useTickets } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { Card, Divider, ListRow, Pill, SectionHeader } from '@/components/Surface';
import { Text } from '@/components/Text';
import { relative } from '@/lib/format';
import { haptic } from '@/lib/haptics';
import { space } from '@/theme/tokens';

export default function Support() {
  const { ref } = useLocalSearchParams<{ ref?: string }>();
  const config = useConfig();
  const signedIn = useSession((s) => s.status === 'signedIn');
  const tickets = useTickets();
  const create = useCreateTicket();
  const [form, setForm] = useState({ subject: ref ? `Help with ${ref}` : '', message: '', bookingReference: ref ?? '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const s = config.data?.support;

  const submit = async () => {
    try {
      await create.mutateAsync({ subject: form.subject.trim(), message: form.message.trim(), bookingReference: form.bookingReference.trim() || undefined });
      haptic.success();
      toast('Message sent. We will get back to you soon.', 'success');
      setForm({ subject: '', message: '', bookingReference: '' });
      setErrors({});
    } catch (err) {
      setErrors(err instanceof ApiError && Object.keys(err.fields).length ? err.fields : { form: errorMessage(err) });
    }
  };

  return (
    <Screen back title="Help and support">
      {s && (s.phone || s.whatsapp || s.email) ? (
        <Card padded={false}>
          {s.phone ? <ListRow icon="call-outline" title="Call us" subtitle={s.phone} onPress={() => void Linking.openURL(`tel:${s.phone}`)} /> : null}
          {s.whatsapp ? (
            <>
              <Divider inset={64} />
              <ListRow icon="logo-whatsapp" title="WhatsApp" subtitle={s.whatsapp} onPress={() => void Linking.openURL(`https://wa.me/${s.whatsapp!.replace(/\D/g, '')}`)} />
            </>
          ) : null}
          {s.email ? (
            <>
              <Divider inset={64} />
              <ListRow icon="mail-outline" title="Email" subtitle={s.email} onPress={() => void Linking.openURL(`mailto:${s.email}`)} />
            </>
          ) : null}
        </Card>
      ) : null}

      <Card padded={false}>
        <ListRow icon="sparkles-outline" title="Ask the assistant" subtitle="Instant answers in English, Hindi or Hinglish" onPress={() => router.push('/assistant')} />
      </Card>

      {signedIn ? (
        <>
          <SectionHeader title="Send us a message" />
          <Field label="Subject" value={form.subject} onChangeText={(subject) => setForm({ ...form, subject })} error={errors.subject} />
          <Field label="Booking reference (optional)" value={form.bookingReference} onChangeText={(b) => setForm({ ...form, bookingReference: b.toUpperCase() })} autoCapitalize="characters" placeholder="PCR100001" error={errors.bookingReference} />
          <Field label="How can we help?" value={form.message} onChangeText={(message) => setForm({ ...form, message })} multiline error={errors.message} hint="For accidents or breakdowns during a trip, call us directly." />
          {errors.form ? (
            <Text variant="small" tone="danger">
              {errors.form}
            </Text>
          ) : null}
          <Button label="Send message" icon="send" onPress={submit} loading={create.isPending} disabled={form.subject.trim().length < 3 || form.message.trim().length < 10} />

          {tickets.data?.length ? (
            <View style={{ gap: space.sm }}>
              <SectionHeader title="Your messages" />
              {tickets.data.map((t) => (
                <Card key={t.id} style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
                    <Text variant="bodyStrong" style={{ flex: 1 }}>
                      {t.subject}
                    </Text>
                    <Pill label={t.status === 'OPEN' ? 'Open' : 'Resolved'} tone={t.status === 'OPEN' ? 'info' : 'success'} />
                  </View>
                  <Text variant="small" tone="secondary" numberOfLines={3}>
                    {t.message}
                  </Text>
                  <Text variant="caption" tone="tertiary">
                    {[t.bookingReference, relative(t.createdAt)].filter(Boolean).join(' · ')}
                  </Text>
                </Card>
              ))}
            </View>
          ) : null}
        </>
      ) : (
        <Text tone="secondary">Sign in to send us a message about a booking.</Text>
      )}
    </Screen>
  );
}

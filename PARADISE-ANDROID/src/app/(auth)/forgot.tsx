import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api, errorMessage } from '@/api/client';
import { Button } from '@/components/Button';
import { toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { OtpInput } from '@/components/OtpInput';
import { Screen } from '@/components/Screen';
import { Chip } from '@/components/Surface';
import { Text } from '@/components/Text';
import { haptic } from '@/lib/haptics';
import { space } from '@/theme/tokens';
import type { OtpChallenge } from '@shared/api-types';

export default function ForgotPassword() {
  const [channel, setChannel] = useState<'SMS' | 'EMAIL'>('SMS');
  const [destination, setDestination] = useState('');
  const [challenge, setChallenge] = useState<OtpChallenge | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);

  const request = async () => {
    setLoading(true);
    setError(undefined);
    try {
      setChallenge(await api.post<OtpChallenge>('/v1/auth/otp/request', { channel, destination: destination.trim(), purpose: 'RESET_PASSWORD' }, { auth: false }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const reset = async () => {
    setLoading(true);
    setError(undefined);
    try {
      await api.post('/v1/auth/password/reset', { challengeId: challenge!.challengeId, code, newPassword: password }, { auth: false });
      haptic.success();
      toast('Password updated. Please sign in.', 'success');
      router.replace('/email');
    } catch (err) {
      haptic.error();
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  if (!challenge) {
    return (
      <Screen narrow back footer={<Button label="Send reset code" onPress={request} loading={loading} disabled={destination.trim().length < 5} />}>
        <View style={{ gap: space.sm, marginTop: space.md }}>
          <Text variant="hero">Reset your password</Text>
          <Text tone="secondary">We will send a code to the mobile number or email on your account.</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Chip label="Mobile" icon="call-outline" selected={channel === 'SMS'} onPress={() => setChannel('SMS')} />
          <Chip label="Email" icon="mail-outline" selected={channel === 'EMAIL'} onPress={() => setChannel('EMAIL')} />
        </View>
        <Field
          label={channel === 'SMS' ? 'Mobile number' : 'Email'}
          prefix={channel === 'SMS' ? '+91' : undefined}
          value={destination}
          onChangeText={setDestination}
          keyboardType={channel === 'SMS' ? 'phone-pad' : 'email-address'}
          autoCapitalize="none"
          error={error}
        />
      </Screen>
    );
  }

  return (
    <Screen back footer={<Button label="Set new password" onPress={reset} loading={loading} disabled={code.length !== 6 || password.length < 8} />}>
      <View style={{ gap: space.sm, marginTop: space.md }}>
        <Text variant="hero">Check your {channel === 'SMS' ? 'messages' : 'inbox'}</Text>
        <Text tone="secondary">If {challenge.maskedDestination} has an account, a code is on its way.</Text>
      </View>
      <OtpInput value={code} onChange={setCode} error={Boolean(error)} />
      <Field label="New password" icon="lock-closed-outline" value={password} onChangeText={setPassword} secure autoComplete="new-password" hint="At least 8 characters, with a letter and a number." error={error} />
      <Text variant="caption" tone="tertiary">
        For your security, you will be signed out on every device.
      </Text>
    </Screen>
  );
}

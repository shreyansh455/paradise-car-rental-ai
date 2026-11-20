import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { api, ApiError, errorMessage } from '@/api/client';
import { useAuthFlow } from '@/auth/flow';
import { Button, IconButton } from '@/components/Button';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { Text, Wordmark } from '@/components/Text';
import { haptic } from '@/lib/haptics';
import { space } from '@/theme/tokens';
import type { OtpChallenge } from '@shared/api-types';

export default function SignIn() {
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const valid = /^[6-9]\d{9}$/.test(phone);

  const send = async () => {
    if (!valid) return setError('Enter a valid 10-digit mobile number.');
    setLoading(true);
    setError(undefined);
    try {
      const ch = await api.post<OtpChallenge>('/v1/auth/otp/request', { channel: 'SMS', destination: phone, purpose: 'LOGIN' }, { auth: false });
      router.push({ pathname: '/verify', params: { mode: 'login', challengeId: ch.challengeId, destination: ch.maskedDestination, raw: phone, resendAt: ch.resendAvailableAt } });
    } catch (err) {
      haptic.error();
      setError(err instanceof ApiError && err.fields.destination ? err.fields.destination : errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen
      right={<IconButton icon="close" label="Close" onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))} />}
      footer={
        <>
          <Button label="Send code" iconRight="arrow-forward" onPress={send} loading={loading} disabled={!valid} />
          <Text variant="caption" tone="tertiary" align="center">
            By continuing you agree to the rental terms and privacy policy.
          </Text>
        </>
      }
    >
      <View style={{ gap: space.sm, marginTop: space.lg }}>
        <Wordmark size={12} />
        <Text variant="hero">Sign in with your mobile</Text>
        <Text tone="secondary">We will text you a 6-digit code. New here? Your account is created automatically.</Text>
      </View>
      <Field
        label="Mobile number"
        prefix="+91"
        icon="call-outline"
        value={phone}
        onChangeText={(t) => {
          setPhone(t.replace(/\D/g, '').slice(-10));
          setError(undefined);
        }}
        keyboardType="phone-pad"
        textContentType="telephoneNumber"
        autoComplete="tel"
        maxLength={14}
        placeholder="98765 43210"
        autoFocus
        error={error}
        returnKeyType="send"
        onSubmitEditing={send}
      />
      <Pressable accessibilityRole="button" onPress={() => router.push('/email')} style={{ alignSelf: 'center', padding: space.sm }}>
        <Text variant="small" tone="accent" weight="bold">
          Use email and password instead
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          useAuthFlow.getState().setRegister(null);
          router.push('/register');
        }}
        style={{ alignSelf: 'center', padding: space.sm }}
      >
        <Text variant="small" tone="secondary">
          Prefer a password? <Text variant="small" tone="accent" weight="bold">Create an account</Text>
        </Text>
      </Pressable>
    </Screen>
  );
}

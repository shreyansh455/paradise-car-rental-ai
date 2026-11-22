import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { api, ApiError, errorMessage } from '@/api/client';
import { useAuthFlow } from '@/auth/flow';
import { Button, IconButton } from '@/components/Button';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { AuthHero } from '@/components/AuthHero';
import { BrandLogo } from '@/components/BrandLogo';
import { Card } from '@/components/Surface';
import { Text } from '@/components/Text';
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
      router.push({ pathname: '/verify', params: { mode: 'login', challengeId: ch.challengeId, destination: ch.maskedDestination, raw: phone, resendAt: ch.resendAvailableAt, devCode: ch.devCode ?? '' } });
    } catch (err) {
      haptic.error();
      setError(err instanceof ApiError && err.fields.destination ? err.fields.destination : errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen narrow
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
      <AuthHero
        title="Sign in with your mobile"
        subtitle="We will text you a 6-digit code. New here? Your account is created automatically."
        top={
          // Press and hold the logo to open staff sign-in. Deliberately unlabelled: customers never need it.
          <Pressable
            onLongPress={() => {
              haptic.press();
              router.push('/staff-sign-in');
            }}
            delayLongPress={900}
            hitSlop={12}
            accessible={false}
            style={{ alignSelf: 'flex-start' }}
          >
            <BrandLogo size={84} />
          </Pressable>
        }
      />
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
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View style={{ flex: 1, height: 1, backgroundColor: 'rgba(127,127,127,0.25)' }} />
        <Text variant="caption" tone="tertiary">
          or
        </Text>
        <View style={{ flex: 1, height: 1, backgroundColor: 'rgba(127,127,127,0.25)' }} />
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Card onPress={() => router.push('/email')} accessibilityLabel="Sign in with email and password" style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong">Email & password</Text>
          <Text variant="caption" tone="tertiary">
            Already have a password
          </Text>
        </Card>
        <Card
          onPress={() => {
            useAuthFlow.getState().setRegister(null);
            router.push('/register');
          }}
          accessibilityLabel="Create an account"
          style={{ flex: 1, gap: 2 }}
        >
          <Text variant="bodyStrong" tone="accent">
            Create account
          </Text>
          <Text variant="caption" tone="tertiary">
            Name, email, password
          </Text>
        </Card>
      </View>
    </Screen>
  );
}

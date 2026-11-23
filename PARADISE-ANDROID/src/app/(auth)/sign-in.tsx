import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { enter } from '@/lib/motion';
import { api, ApiError, errorMessage } from '@/api/client';
import { useAuthFlow } from '@/auth/flow';
import { Button, IconButton } from '@/components/Button';
import { SpringyInput } from '@/components/SpringyInput';
import { Screen } from '@/components/Screen';
import { AuthHero } from '@/components/AuthHero';
import { BrandLogo } from '@/components/BrandLogo';
import { Card } from '@/components/Surface';
import { Text } from '@/components/Text';
import { haptic, play } from '@/lib/haptics';
import { space } from '@/theme/tokens';
import type { OtpChallenge } from '@shared/api-types';

export default function SignIn() {
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [errorKey, setErrorKey] = useState(0);
  const [sent, setSent] = useState<string | null>(null);
  const valid = /^[6-9]\d{9}$/.test(phone);
  // Coming back to this screen (e.g. "Change number") brings the field back from its "Code sent" pill.
  useFocusEffect(
    useCallback(() => {
      setSent(null);
    }, []),
  );
  const fail = (message: string) => {
    haptic.error();
    setError(message);
    setErrorKey((k) => k + 1);
  };
  const send = async () => {
    if (loading || sent) return;
    if (!valid) return fail(phone ? 'That number looks off. Mobile numbers have 10 digits and start with 6–9.' : 'Type your mobile number first.');
    setLoading(true);
    setError(undefined);
    try {
      const ch = await api.post<OtpChallenge>('/v1/auth/otp/request', { channel: 'SMS', destination: phone, purpose: 'LOGIN' }, { auth: false });
      // A light tick as the digits fly up; the field's own "confirm" tap lands with the green "Code sent" pill.
      play('tick');
      setSent(`Code sent to +91 ${phone.slice(0, 5)} ${phone.slice(5)}`);
      // Long enough to see the pill settle, its tick draw and the sheen pass, then the code screen opens.
      await new Promise((r) => setTimeout(r, 1900));
      useAuthFlow.getState().setCode({ mode: 'login', challengeId: ch.challengeId, destination: ch.maskedDestination, raw: phone, resendAt: ch.resendAvailableAt, devCode: ch.devCode });
      router.push('/verify');
    } catch (err) {
      fail(err instanceof ApiError && err.fields.destination ? err.fields.destination : errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen backdrop narrow
      right={<IconButton icon="close" label="Close" onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))} />}
      footer={
        <Animated.View entering={enter(5)} style={{ gap: space.sm }}>
          <Button label="Send code" iconRight="arrow-forward" onPress={() => void send()} loading={loading} disabled={Boolean(sent)} />
          <Text variant="caption" tone="tertiary" align="center">
            By continuing you agree to the rental terms and privacy policy.
          </Text>
        </Animated.View>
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
      <Animated.View entering={enter(3)}>
      <SpringyInput
        label="Mobile number"
        prefix="+91"
        groups={[5]}
        value={phone}
        onChangeText={(t) => {
          // Autofill and paste may bring "+91" or spaces: keep the last 10 digits.
          setPhone(t.replace(/\D/g, '').slice(-10));
          setError(undefined);
        }}
        keyboardType="phone-pad"
        textContentType="telephoneNumber"
        autoComplete="tel"
        maxLength={14}
        autoFocus
        returnKeyType="send"
        error={error}
        errorKey={errorKey}
        success={sent}
        canSubmit={valid && !loading}
        busy={loading}
        onSubmit={() => void send()}
      />
      </Animated.View>
      <Animated.View entering={enter(4)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View style={{ flex: 1, height: 1, backgroundColor: 'rgba(127,127,127,0.25)' }} />
        <Text variant="caption" tone="tertiary">
          or
        </Text>
        <View style={{ flex: 1, height: 1, backgroundColor: 'rgba(127,127,127,0.25)' }} />
      </Animated.View>
      <Animated.View entering={enter(5)} style={{ flexDirection: 'row', gap: space.sm }}>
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
      </Animated.View>
      {/* Owners and staff sign in on their own screen (customer forms refuse staff accounts, BUG-060). Visible now, as on
          the website: the owner could not find the hidden long-press (BUG-065). */}
      <Animated.View entering={enter(6)} style={{ alignItems: 'center' }}>
        <Button label="Owner or staff? Sign in here" variant="ghost" size="sm" icon="shield-checkmark-outline" fullWidth={false} onPress={() => router.push('/staff-sign-in')} />
      </Animated.View>
    </Screen>
  );
}

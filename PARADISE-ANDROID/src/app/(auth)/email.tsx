import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { api, errorMessage } from '@/api/client';
import { finishSignIn } from '@/auth/flow';
import { deviceInfo, useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { haptic } from '@/lib/haptics';
import { space } from '@/theme/tokens';
import type { AuthResponse } from '@shared/api-types';

export default function EmailSignIn() {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const completeSignIn = useSession((s) => s.completeSignIn);

  const submit = async () => {
    if (!identifier || !password) return;
    setLoading(true);
    setError(undefined);
    try {
      const res = await api.post<AuthResponse>('/v1/auth/login', { identifier: identifier.trim(), password, device: deviceInfo() }, { auth: false });
      await completeSignIn(res);
      haptic.success();
      finishSignIn(false);
    } catch (err) {
      haptic.error();
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen back footer={<Button label="Sign in" onPress={submit} loading={loading} disabled={!identifier || !password} />}>
      <View style={{ gap: space.sm, marginTop: space.md }}>
        <Text variant="hero">Welcome back</Text>
        <Text tone="secondary">Sign in with your email or mobile number and password.</Text>
      </View>
      <Field label="Email or mobile" icon="mail-outline" value={identifier} onChangeText={setIdentifier} autoCapitalize="none" autoComplete="username" textContentType="username" keyboardType="email-address" placeholder="you@example.com" />
      <Field
        label="Password"
        icon="lock-closed-outline"
        value={password}
        onChangeText={setPassword}
        secure
        autoComplete="current-password"
        textContentType="password"
        error={error}
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      <Pressable accessibilityRole="button" onPress={() => router.push('/forgot')} style={{ alignSelf: 'flex-end' }} hitSlop={8}>
        <Text variant="small" tone="accent" weight="bold">
          Forgot password?
        </Text>
      </Pressable>
    </Screen>
  );
}

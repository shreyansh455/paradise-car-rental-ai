import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable } from 'react-native';
import { api, ApiError, errorMessage } from '@/api/client';
import { finishSignIn, useAuthFlow } from '@/auth/flow';
import { deviceInfo, useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { AuthHero } from '@/components/AuthHero';
import { Text } from '@/components/Text';
import { haptic } from '@/lib/haptics';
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
      // A staff member typed their staff ID and the right password here. The API only says so after checking the
      // password, so nothing is revealed to anyone else: hand the same details to staff sign-in (which applies its
      // own lockout and audit) and open the admin app.
      if (err instanceof ApiError && err.code === 'USE_STAFF_SIGN_IN') {
        try {
          const staff = await api.post<AuthResponse>('/v1/auth/staff/login', { identifier: identifier.trim(), password, device: deviceInfo() }, { auth: false });
          if (useSession.getState().status !== 'signedOut') await useSession.getState().signOut({ remote: true });
          await completeSignIn(staff);
          haptic.success();
          useAuthFlow.getState().reset();
          if (router.canDismiss()) router.dismissAll();
          router.replace('/admin');
          return;
        } catch (staffErr) {
          haptic.error();
          setError(errorMessage(staffErr));
          return;
        }
      }
      haptic.error();
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen backdrop narrow back footer={<Button label="Sign in" onPress={submit} loading={loading} disabled={!identifier || !password} />}>
      <AuthHero title="Welcome back" subtitle="Sign in with your email or mobile number and password." />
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
      {/* Staff accounts are refused here with the same answer as a wrong password (BUG-060): show the way (BUG-065). */}
      <Pressable accessibilityRole="button" onPress={() => router.push('/staff-sign-in')} style={{ alignSelf: 'center', paddingVertical: 12 }} hitSlop={8}>
        <Text variant="small" tone={error ? 'accent' : 'tertiary'} weight={error ? 'bold' : undefined}>
          Owner or staff? Use staff sign-in
        </Text>
      </Pressable>
    </Screen>
  );
}

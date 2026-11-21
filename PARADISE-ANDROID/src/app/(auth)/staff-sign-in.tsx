import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { api, errorMessage } from '@/api/client';
import { useAuthFlow } from '@/auth/flow';
import { deviceInfo, useSession } from '@/auth/session';
import { Button, IconButton } from '@/components/Button';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { Text, Wordmark } from '@/components/Text';
import { haptic } from '@/lib/haptics';
import { enter } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { AuthResponse } from '@shared/api-types';

/**
 * Staff and admin sign-in. Not linked from anywhere a customer looks: it opens by pressing and holding
 * the PARADISE wordmark on the sign-in screen (or the paradise://staff-sign-in link).
 * Staff use their staff ID (work email or mobile) and password; codes and Google are refused for staff.
 */
export default function StaffSignIn() {
  const c = useTheme();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const completeSignIn = useSession((s) => s.completeSignIn);

  const submit = async () => {
    if (!identifier || !password || loading) return;
    setLoading(true);
    setError(undefined);
    try {
      const res = await api.post<AuthResponse>('/v1/auth/staff/login', { identifier: identifier.trim(), password, device: deviceInfo() }, { auth: false });
      // End any customer session on this phone first (only after the staff sign-in has succeeded).
      if (useSession.getState().status !== 'signedOut') await useSession.getState().signOut({ remote: true });
      await completeSignIn(res);
      haptic.success();
      useAuthFlow.getState().reset();
      if (router.canDismiss()) router.dismissAll();
      router.replace('/admin');
    } catch (err) {
      haptic.error();
      setPassword('');
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen
      right={<IconButton icon="close" label="Close" onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))} />}
      footer={
        <>
          <Button label="Sign in to staff console" icon="lock-closed" onPress={submit} loading={loading} disabled={!identifier || !password} />
          <Text variant="caption" tone="tertiary" align="center">
            For the Paradise team only. Every staff sign-in is recorded.
          </Text>
        </>
      }
    >
      <Animated.View entering={enter(0)} style={{ gap: space.md, marginTop: space.md }}>
        <View style={[styles.badge, { borderColor: c.glassBorder, shadowColor: c.accent }]}>
          <LinearGradient colors={[c.accent2, c.accent]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[StyleSheet.absoluteFill, { borderRadius: radius.lg }]} />
          <Ionicons name="shield-checkmark" size={30} color={c.onAccent} />
        </View>
        <Wordmark size={12} />
        <Text variant="hero">Staff sign-in</Text>
        <Text tone="secondary">Use the staff ID and password given to you by Paradise. Customer codes and Google don’t work here.</Text>
      </Animated.View>
      <Animated.View entering={enter(1)} style={{ gap: space.lg }}>
        <Field
          label="Staff ID"
          icon="id-card-outline"
          value={identifier}
          onChangeText={(t) => {
            setIdentifier(t);
            setError(undefined);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          textContentType="username"
          keyboardType="email-address"
          placeholder="Work email or mobile"
        />
        <Field
          label="Password"
          icon="key-outline"
          value={password}
          onChangeText={(t) => {
            setPassword(t);
            setError(undefined);
          }}
          secure
          autoComplete="current-password"
          textContentType="password"
          error={error}
          returnKeyType="go"
          onSubmitEditing={submit}
        />
      </Animated.View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  badge: { width: 64, height: 64, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, shadowOpacity: 0.4, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
});

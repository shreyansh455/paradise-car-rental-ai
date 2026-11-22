import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable } from 'react-native';
import { api, ApiError, errorMessage } from '@/api/client';
import { useAuthFlow } from '@/auth/flow';
import { Button } from '@/components/Button';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { AuthHero } from '@/components/AuthHero';
import { Text } from '@/components/Text';
import { space } from '@/theme/tokens';
import type { OtpChallenge } from '@shared/api-types';
import { BrandLogo } from '@/components/BrandLogo';
import { enter } from '@/lib/motion';
import Animated from 'react-native-reanimated';

export default function Register() {
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const set = (k: keyof typeof form) => (v: string) => {
    setForm((f) => ({ ...f, [k]: k === 'phone' ? v.replace(/\D/g, '').slice(-10) : v }));
    setErrors((e) => ({ ...e, [k]: '' }));
  };

  const validate = () => {
    const e: Record<string, string> = {};
    if (form.name.trim().length < 2) e.name = 'Enter your full name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email.trim())) e.email = 'Enter a valid email address.';
    if (!/^[6-9]\d{9}$/.test(form.phone)) e.phone = 'Enter a valid 10-digit mobile number.';
    if (form.password.length < 8 || !/[A-Za-z]/.test(form.password) || !/\d/.test(form.password)) e.password = 'Use at least 8 characters with a letter and a number.';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async () => {
    if (!validate()) return;
    setLoading(true);
    try {
      const ch = await api.post<OtpChallenge>('/v1/auth/otp/request', { channel: 'SMS', destination: form.phone, purpose: 'VERIFY_CONTACT' }, { auth: false });
      useAuthFlow.getState().setRegister({ name: form.name.trim(), email: form.email.trim(), phone: form.phone, password: form.password });
      // devCode: development only (SMS not set up); the code screen fills it in. Without it sign-up could not finish.
      useAuthFlow.getState().setCode({ mode: 'register', challengeId: ch.challengeId, destination: ch.maskedDestination, raw: form.phone, resendAt: ch.resendAvailableAt, devCode: ch.devCode });
      router.push('/verify');
    } catch (err) {
      setErrors(err instanceof ApiError && err.fields.destination ? { phone: err.fields.destination } : { form: errorMessage(err) });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen
      backdrop
      narrow
      back
      footer={
        <Animated.View entering={enter(5)}>
          <Button label="Verify mobile number" iconRight="arrow-forward" onPress={submit} loading={loading} />
        </Animated.View>
      }
    >
      <AuthHero title="Create your account" subtitle="Four details, then we verify your mobile number with a code." top={<BrandLogo size={72} />} />
      <Animated.View entering={enter(3)}>
        <Field label="Full name (as on licence)" icon="person-outline" value={form.name} onChangeText={set('name')} autoComplete="name" textContentType="name" autoCapitalize="words" returnKeyType="next" error={errors.name} />
      </Animated.View>
      <Animated.View entering={enter(4)}>
        <Field label="Email" icon="mail-outline" value={form.email} onChangeText={set('email')} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" returnKeyType="next" error={errors.email} />
      </Animated.View>
      <Animated.View entering={enter(5)}>
        <Field label="Mobile number" prefix="+91" icon="call-outline" value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" autoComplete="tel" maxLength={14} error={errors.phone} />
      </Animated.View>
      <Animated.View entering={enter(6)}>
        <Field label="Password" icon="lock-closed-outline" value={form.password} onChangeText={set('password')} secure autoComplete="new-password" textContentType="newPassword" hint="At least 8 characters, with a letter and a number." error={errors.password} returnKeyType="go" onSubmitEditing={submit} />
      </Animated.View>
      <Animated.View entering={enter(5)} style={{ alignSelf: 'center' }}>
      <Pressable accessibilityRole="button" onPress={() => router.replace('/email')} style={{ alignSelf: 'center', padding: space.sm }}>
        <Text variant="small" tone="secondary">
          Already have an account? <Text variant="small" tone="accent" weight="bold">Sign in</Text>
        </Text>
      </Pressable>
      </Animated.View>
      {errors.form ? (
        <Text variant="small" tone="danger">
          {errors.form}
        </Text>
      ) : null}
    </Screen>
  );
}

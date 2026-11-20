import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api, ApiError, errorMessage } from '@/api/client';
import { useAuthFlow } from '@/auth/flow';
import { Button } from '@/components/Button';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { space } from '@/theme/tokens';
import type { OtpChallenge } from '@shared/api-types';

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
      router.push({ pathname: '/verify', params: { mode: 'register', challengeId: ch.challengeId, destination: ch.maskedDestination, raw: form.phone, resendAt: ch.resendAvailableAt } });
    } catch (err) {
      setErrors(err instanceof ApiError && err.fields.destination ? { phone: err.fields.destination } : { form: errorMessage(err) });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen back footer={<Button label="Verify mobile number" onPress={submit} loading={loading} />}>
      <View style={{ gap: space.sm, marginTop: space.md }}>
        <Text variant="hero">Create your account</Text>
        <Text tone="secondary">We will verify your mobile number with a code.</Text>
      </View>
      <Field label="Full name (as on licence)" icon="person-outline" value={form.name} onChangeText={set('name')} autoComplete="name" textContentType="name" error={errors.name} />
      <Field label="Email" icon="mail-outline" value={form.email} onChangeText={set('email')} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" error={errors.email} />
      <Field label="Mobile number" prefix="+91" icon="call-outline" value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" autoComplete="tel" error={errors.phone} />
      <Field label="Password" icon="lock-closed-outline" value={form.password} onChangeText={set('password')} secure autoComplete="new-password" textContentType="newPassword" hint="At least 8 characters, with a letter and a number." error={errors.password} />
      {errors.form ? (
        <Text variant="small" tone="danger">
          {errors.form}
        </Text>
      ) : null}
    </Screen>
  );
}

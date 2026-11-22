import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { ApiError, errorMessage } from '@/api/client';
import { useConfig, useUpdateMe } from '@/api/hooks';
import { useAuthFlow } from '@/auth/flow';
import { Button } from '@/components/Button';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { Chip } from '@/components/Surface';
import { Text } from '@/components/Text';
import { space } from '@/theme/tokens';

export default function CompleteProfile() {
  const config = useConfig();
  const update = useUpdateMe();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const done = () => {
    const { returnTo } = useAuthFlow.getState();
    useAuthFlow.getState().reset();
    if (router.canDismiss()) router.dismissAll();
    if (returnTo) router.push(returnTo as never);
  };

  const save = async () => {
    if (name.trim().length < 2) return setErrors({ name: 'Enter your full name.' });
    try {
      await update.mutateAsync({ name: name.trim(), email: email.trim() || null, cityCode: city });
      done();
    } catch (err) {
      setErrors(err instanceof ApiError ? { ...err.fields, form: Object.keys(err.fields).length ? '' : err.message } : { form: errorMessage(err) });
    }
  };

  return (
    <Screen narrow footer={<Button label="Continue" onPress={save} loading={update.isPending} />}>
      <View style={{ gap: space.sm, marginTop: space.xl }}>
        <Text variant="hero">Welcome to Paradise</Text>
        <Text tone="secondary">A few details so your bookings are ready to go.</Text>
      </View>
      <Field label="Full name (as on licence)" icon="person-outline" value={name} onChangeText={setName} autoComplete="name" error={errors.name} autoFocus />
      <Field label="Email (optional)" icon="mail-outline" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" hint="For booking receipts." error={errors.email} />
      <View style={{ gap: space.sm }}>
        <Text variant="label" tone="secondary">
          Your city
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {config.data?.cities.map((c) => (
            <Chip key={c.code} label={c.name} selected={city === c.code} onPress={() => setCity(c.code)} />
          ))}
        </View>
      </View>
      {errors.form ? (
        <Text variant="small" tone="danger">
          {errors.form}
        </Text>
      ) : null}
    </Screen>
  );
}

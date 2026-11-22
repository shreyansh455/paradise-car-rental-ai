import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { ApiError, errorMessage } from '@/api/client';
import { useConfig, useUpdateMe } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { Chip } from '@/components/Surface';
import { Text } from '@/components/Text';
import { prettyPhone } from '@/lib/format';
import { space } from '@/theme/tokens';

export default function EditProfile() {
  const user = useSession((s) => s.user);
  const config = useConfig();
  const update = useUpdateMe();
  const [form, setForm] = useState({
    name: user?.name ?? '',
    email: user?.email ?? '',
    address: user?.address ?? '',
    emergencyContact: (user?.emergencyContact ?? '').replace('+91', ''),
    cityCode: user?.cityCode ?? null,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  const save = async () => {
    try {
      await update.mutateAsync({
        name: form.name.trim(),
        email: form.email.trim() || null,
        address: form.address.trim() || null,
        emergencyContact: form.emergencyContact.trim() || null,
        cityCode: form.cityCode,
      });
      toast('Saved', 'success');
      router.back();
    } catch (err) {
      setErrors(err instanceof ApiError && Object.keys(err.fields).length ? err.fields : { form: errorMessage(err) });
    }
  };

  return (
    <Screen narrow back title="Personal details" footer={<Button label="Save" onPress={save} loading={update.isPending} />}>
      <Field label="Full name" icon="person-outline" value={form.name} onChangeText={(name) => setForm({ ...form, name })} error={errors.name} />
      <Field label="Mobile number" icon="call-outline" value={prettyPhone(user?.phone)} editable={false} hint="Your sign-in number. Contact support to change it." />
      <Field label="Email" icon="mail-outline" value={form.email} onChangeText={(email) => setForm({ ...form, email })} keyboardType="email-address" autoCapitalize="none" error={errors.email} />
      <Field label="Address" icon="home-outline" value={form.address} onChangeText={(address) => setForm({ ...form, address })} multiline error={errors.address} />
      <Field label="Emergency contact" prefix="+91" icon="medkit-outline" value={form.emergencyContact} onChangeText={(e) => setForm({ ...form, emergencyContact: e.replace(/\D/g, '').slice(-10) })} keyboardType="phone-pad" error={errors.emergencyContact} />
      <View style={{ gap: space.sm }}>
        <Text variant="label" tone="secondary">
          Home city
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {config.data?.cities.map((c) => (
            <Chip key={c.code} label={c.name} selected={form.cityCode === c.code} onPress={() => setForm({ ...form, cityCode: c.code })} />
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

import { router } from 'expo-router';
import { useState } from 'react';
import { api, ApiError, errorMessage } from '@/api/client';
import { useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { haptic } from '@/lib/haptics';

export default function ChangePassword() {
  const hasPassword = useSession((s) => s.user?.hasPassword);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  const save = async () => {
    setLoading(true);
    try {
      await api.post('/v1/auth/password/change', { currentPassword: hasPassword ? current : undefined, newPassword: next });
      haptic.success();
      toast(hasPassword ? 'Password changed. Other devices were signed out.' : 'Password set. You can now sign in with email and password.', 'success');
      router.back();
    } catch (err) {
      setErrors(err instanceof ApiError && Object.keys(err.fields).length ? err.fields : { form: errorMessage(err) });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen narrow back title={hasPassword ? 'Change password' : 'Set a password'} footer={<Button label="Save password" onPress={save} loading={loading} disabled={next.length < 8 || (hasPassword && !current)} />}>
      {!hasPassword ? <Text tone="secondary">You sign in with OTP today. A password lets you also sign in with your email.</Text> : null}
      {hasPassword ? <Field label="Current password" value={current} onChangeText={setCurrent} secure autoComplete="current-password" error={errors.currentPassword} /> : null}
      <Field label="New password" value={next} onChangeText={setNext} secure autoComplete="new-password" hint="At least 8 characters, with a letter and a number." error={errors.newPassword ?? errors.form} />
    </Screen>
  );
}

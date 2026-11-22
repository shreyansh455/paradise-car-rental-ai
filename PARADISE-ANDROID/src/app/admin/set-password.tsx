import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import { api, ApiError, errorMessage } from '@/api/client';
import { useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { Card } from '@/components/Surface';
import { Text } from '@/components/Text';
import { haptic } from '@/lib/haptics';
import { enter } from '@/lib/motion';
import { staffPasswordRules } from '@/lib/staffPassword';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

/**
 * First sign-in with a temporary password (from the setup command or a reset): the admin tools stay locked
 * until the staff member chooses their own password.
 */
export default function SetStaffPassword() {
  const c = useTheme();
  const user = useSession((s) => s.user);
  const setUser = useSession((s) => s.setUser);
  const signOut = useSession((s) => s.signOut);
  const forced = user?.mustChangePassword === true;
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const rules = staffPasswordRules(next, current);
  const ready = current.length > 0 && rules.every((r) => r.ok) && next === confirm;

  const save = async () => {
    if (!ready || loading) return;
    setLoading(true);
    setErrors({});
    try {
      await api.post('/v1/auth/password/change', { currentPassword: current, newPassword: next });
      haptic.success();
      if (user) setUser({ ...user, mustChangePassword: false, hasPassword: true });
      toast('Password saved. Welcome to the admin app.', 'success');
      router.replace('/admin');
    } catch (err) {
      haptic.error();
      setErrors(err instanceof ApiError && Object.keys(err.fields).length ? err.fields : { form: errorMessage(err) });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen narrow
      back={!forced}
      title={forced ? 'Set your password' : 'Change password'}
      subtitle={forced ? 'You signed in with a temporary password. Choose your own to unlock the admin app.' : undefined}
      footer={
        <View style={{ gap: space.sm }}>
          <Button label="Save and continue" icon="lock-closed" onPress={save} loading={loading} disabled={!ready} />
          {forced ? <Button label="Sign out" variant="ghost" onPress={() => void signOut({ remote: true }).then(() => router.replace('/(tabs)'))} /> : null}
        </View>
      }
    >
      <Animated.View entering={enter(0)} style={{ gap: space.md }}>
        <Field label={forced ? 'Temporary password' : 'Current password'} value={current} onChangeText={setCurrent} secure autoComplete="current-password" error={errors.currentPassword} />
        <Field label="New password" value={next} onChangeText={setNext} secure autoComplete="new-password" error={errors.newPassword} />
        <Field label="Type it again" value={confirm} onChangeText={setConfirm} secure autoComplete="new-password" error={confirm && confirm !== next ? 'The two passwords do not match.' : undefined} />
      </Animated.View>
      <Animated.View entering={enter(1)}>
        <Card style={{ gap: space.sm }}>
          {rules.map((r) => (
            <View key={r.label} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <Ionicons name={r.ok ? 'checkmark-circle' : 'ellipse-outline'} size={18} color={r.ok ? c.success : c.textTertiary} />
              <Text tone={r.ok ? 'primary' : 'secondary'}>{r.label}</Text>
            </View>
          ))}
        </Card>
      </Animated.View>
      {errors.form ? <Text tone="danger">{errors.form}</Text> : null}
      <Text variant="small" tone="tertiary">
        Forgot the temporary password? Ask the owner to run the reset command on the server; it issues a new one.
      </Text>
    </Screen>
  );
}

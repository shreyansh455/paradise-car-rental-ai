import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Linking, Switch, View } from 'react-native';
import { api, errorMessage } from '@/api/client';
import { useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { Card, Chip, Divider, ListRow, SectionHeader } from '@/components/Surface';
import { Text } from '@/components/Text';
import { authenticate, biometricAvailable } from '@/lib/biometric';
import { registerForPush, unregisterPush, type PushStatus } from '@/lib/push';
import { usePrefs } from '@/store/prefs';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

export default function Settings() {
  const c = useTheme();
  const { theme, setTheme, biometricLock, setBiometricLock } = usePrefs();
  const [canBio, setCanBio] = useState(false);
  const [push, setPush] = useState<PushStatus | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    void biometricAvailable().then(setCanBio);
    void registerForPush(false).then(setPush);
  }, []);

  const toggleBio = async (on: boolean) => {
    if (on && !(await authenticate('Confirm to turn on fingerprint unlock'))) return;
    setBiometricLock(on);
    toast(on ? 'Fingerprint unlock is on' : 'Fingerprint unlock is off', 'success');
  };

  const enablePush = async () => {
    const r = await registerForPush(true);
    setPush(r);
    if (r === 'denied') Alert.alert('Notifications are off', 'Turn on notifications for Paradise in your phone settings.', [{ text: 'Not now', style: 'cancel' }, { text: 'Open settings', onPress: () => void Linking.openSettings() }]);
  };

  const deleteAccount = async () => {
    setDeleting(true);
    try {
      await unregisterPush();
      await api.del('/v1/me');
      await useSession.getState().signOut({ remote: false });
      router.replace('/(tabs)');
      toast('Your account has been deleted.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Screen back title="Settings and security">
      <SectionHeader title="Appearance" />
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {(['system', 'dark', 'light'] as const).map((t) => (
          <Chip key={t} label={t === 'system' ? 'Automatic' : t === 'dark' ? 'Dark' : 'Light'} icon={t === 'dark' ? 'moon-outline' : t === 'light' ? 'sunny-outline' : 'phone-portrait-outline'} selected={theme === t} onPress={() => setTheme(t)} />
        ))}
      </View>

      <SectionHeader title="Security" />
      <Card padded={false}>
        <ListRow
          icon="finger-print-outline"
          title="Fingerprint or face unlock"
          subtitle={canBio ? 'Ask for your fingerprint when opening the app' : 'Set up a fingerprint or face on your phone first'}
          trailing={<Switch value={biometricLock} onValueChange={(v) => void toggleBio(v)} disabled={!canBio} trackColor={{ true: c.accent, false: c.border }} thumbColor="#fff" />}
        />
        <Divider inset={64} />
        <ListRow icon="key-outline" title="Change password" onPress={() => router.push('/change-password')} />
        <Divider inset={64} />
        <ListRow
          icon="phone-portrait-outline"
          title="Sign out of all devices"
          onPress={() =>
            Alert.alert('Sign out everywhere?', 'You will need to sign in again on every phone, including this one.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Sign out all',
                style: 'destructive',
                onPress: async () => {
                  await api.post('/v1/auth/logout-all').catch(() => undefined);
                  await useSession.getState().signOut({ remote: false });
                },
              },
            ])
          }
        />
      </Card>

      <SectionHeader title="Notifications" />
      <Card padded={false}>
        <ListRow
          icon="notifications-outline"
          title="Push notifications"
          subtitle={push === 'enabled' ? 'On: approvals, payments and reminders' : push === 'denied' ? 'Off in phone settings' : push === 'unavailable' ? 'Not available in this build. Updates still appear in your inbox.' : 'Checking…'}
          trailing={push === 'enabled' ? undefined : <Button label="Turn on" size="sm" fullWidth={false} variant="secondary" onPress={enablePush} disabled={push === 'unavailable'} />}
        />
      </Card>

      <SectionHeader title="Account" />
      {!deleteOpen ? (
        <Card padded={false}>
          <ListRow icon="trash-outline" title="Delete my account" subtitle="Erases your profile and documents" destructive onPress={() => setDeleteOpen(true)} />
        </Card>
      ) : (
        <Card style={{ gap: space.md, borderColor: c.danger }}>
          <Text variant="bodyStrong" tone="danger">
            Delete your account?
          </Text>
          <Text variant="small" tone="secondary">
            We will erase your profile, documents and saved cars. Records of past paid bookings are kept as required by tax law. Active bookings must be finished or cancelled first.
          </Text>
          <Field label='Type "DELETE" to confirm' value={confirmText} onChangeText={setConfirmText} autoCapitalize="characters" />
          <Button label="Delete account permanently" variant="danger" onPress={deleteAccount} loading={deleting} disabled={confirmText !== 'DELETE'} />
          <Button label="Keep my account" variant="ghost" onPress={() => setDeleteOpen(false)} />
        </Card>
      )}
    </Screen>
  );
}
